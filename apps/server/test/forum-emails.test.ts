import { and, eq, like } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { AccountService } from '../src/account/service.ts';
import type { Email } from '../src/email/mailer.ts';
import { sinkMailer } from '../src/email/sink.ts';
import { communityMembers, emailLog, emailOutbox, forumNotices, forumPosts, users } from '../src/schema.ts';
import { HW101_URL } from './auth-harness.ts';
import { forumSetup, GAP, post, thread } from './forum-helpers.ts';
import { useTestDatabase } from './test-database.ts';

// Emails about replies on the HW101 forum, and turning them off (plan 3b, task 3).
const database = useTestDatabase();
const db = () => database.current.db;
const HOUR = 60 * 60 * 1000;

async function setup() {
  const sent: Email[] = [];
  let broken = false;
  const sink = sinkMailer(db());
  const ctx = await forumSetup(database.current, {
    mailer: {
      async send(email) {
        if (email.kind !== 'forum-reply') return sink.send(email);
        if (broken) throw new Error('provider down');
        sent.push(email);
      },
    },
  });
  const a = await ctx.person();
  const b = await ctx.person();
  const t = (await (await post(a.browser, '/threads', thread('Which <script> probe do I need?', 'opener-secret-words'))).json()) as { threadId: number; postId: number; url: string };
  ctx.later(GAP);
  const reply = async (who: typeof a, body = 'reply-secret-words') => {
    const res = await post(who.browser, `/threads/${t.threadId}/posts`, { body });
    await ctx.settled();
    ctx.later(GAP);
    return { status: res.status, ...((await res.json()) as { postId: number; url: string }) };
  };
  /** Who got an email since the last time this was asked. */
  const got = () => sent.splice(0).map((e) => e.to).sort();
  return { ...ctx, a, b, t, reply, sent, got, fail: (on: boolean) => (broken = on) };
}

/** The address a mail client posts to for one-click unsubscribing, as a path. */
const oneClick = (email: Email) => {
  const url = new URL(/^<(.+)>$/.exec(email.headers!['List-Unsubscribe']!)![1]!);
  return { origin: url.origin, path: url.pathname + url.search };
};

describe('who gets an email about a reply', () => {
  it('the thread\'s author and everyone who replied, never the person replying', async () => {
    const c = await setup();
    await c.reply(c.b);
    expect(c.got()).toEqual([c.a.email]);
    const d = await c.person();
    c.later(HOUR);
    await c.reply(d);
    expect(c.got()).toEqual([c.a.email, c.b.email].sort());
    c.later(HOUR);
    await c.reply(c.a);
    expect(c.got()).toEqual([c.b.email, d.email].sort());
  });

  it('at most once an hour about one thread', async () => {
    const c = await setup();
    await c.reply(c.b);
    await c.reply(c.b);
    await c.reply(c.b);
    expect(c.got()).toEqual([c.a.email]);
    c.later(HOUR);
    await c.reply(c.b);
    expect(c.got()).toEqual([c.a.email]);
  });

  it('once, when replies come at the same moment', async () => {
    const c = await setup();
    const others = await Promise.all([1, 2, 3, 4].map(() => c.person()));
    await Promise.all(others.map((o) => post(o.browser, `/threads/${c.t.threadId}/posts`, { body: 'me too' })));
    await c.settled();
    expect(c.got().filter((to) => to === c.a.email)).toEqual([c.a.email]);
  });

  it('not a disabled Account, someone who turned them off, or someone who left', async () => {
    const c = await setup();
    const [off, gone, banned] = [await c.person(), await c.person(), await c.person()];
    for (const p of [off, gone, banned]) await c.reply(p);
    c.got();
    c.later(HOUR);
    expect((await off.browser.fetch('/api/community/me', { method: 'PATCH', json: { notifyReplies: false } })).status).toBe(200);
    expect((await gone.browser.fetch('/api/community/leave', { method: 'POST', json: { handle: gone.handle } })).status).toBe(200);
    await db().update(users).set({ banned: true }).where(eq(users.id, banned.id));
    await c.reply(c.b);
    expect(c.got()).toEqual([c.a.email]);
  });

  it('not someone whose posts there were all deleted or hidden', async () => {
    const c = await setup();
    const [deleted, hidden] = [await c.person(), await c.person()];
    const r1 = await c.reply(deleted);
    const r2 = await c.reply(hidden);
    await deleted.browser.fetch(`/api/community/forum/posts/${r1.postId}`, { method: 'DELETE' });
    await db().update(forumPosts).set({ hiddenAt: c.clock.now() }).where(eq(forumPosts.id, r2.postId));
    c.got();
    c.later(HOUR);
    await c.reply(c.b);
    expect(c.got()).toEqual([c.a.email]);
  });
});

describe('the email', () => {
  it('names the replier and the thread, links to the post, and holds none of its text', async () => {
    const c = await setup();
    const r = await c.reply(c.b);
    const email = c.sent[0]!;
    expect(email).toMatchObject({ to: c.a.email, kind: 'forum-reply', from: 'HW101 <no-reply@hw101.me>', replyTo: 'hello@hw101.me' });
    expect(email.subject).toBe(`@${c.b.handle} replied in “Which <script> probe do I need?”`);
    expect(email.idempotencyKey).toBe(`forum-reply-${r.postId}-${c.a.id}`);
    // The 90-day email record doesn't keep who replied, or where.
    const [logged] = await db().select().from(emailLog).where(and(eq(emailLog.userId, c.a.id), eq(emailLog.kind, 'forum-reply')));
    expect(logged?.subject).toBe('New reply in a thread');
    for (const part of [email.text, email.html]) {
      expect(part).toContain(`@${c.b.handle}`);
      expect(part).toContain(`${HW101_URL}${r.url}`);
      expect(part).toContain(`${HW101_URL}/email-preferences?`);
      expect(part).not.toContain('secret-words');
      expect(part).not.toMatch(/hwdojo/i);
    }
    expect(email.html).toContain('Which &lt;script&gt; probe');
    expect(email.html).not.toContain('<script>');
    expect(email.headers).toMatchObject({ 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' });
    expect(oneClick(email).origin).toBe(HW101_URL);
  });

  it('that can\'t be sent leaves the reply posted, and the next reply tries again', async () => {
    const c = await setup();
    c.fail(true);
    expect((await c.reply(c.b)).status).toBe(201);
    expect(await db().select().from(forumNotices).where(eq(forumNotices.userId, c.a.id))).toEqual([]);
    c.fail(false);
    await c.reply(c.b);
    expect(c.got()).toEqual([c.a.email]);
  });
});

describe('turning emails off', () => {
  it('works from a mail client\'s one click: signed out, from no origin, as often as it likes', async () => {
    const c = await setup();
    await c.reply(c.b);
    const { path } = oneClick(c.sent[0]!);
    for (let i = 0; i < 2; i += 1) {
      const res = await c.app.request(path, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: 'List-Unsubscribe=One-Click' });
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ off: 'replies' });
    }
    expect(await (await c.app.request(path.replace('/unsubscribe', '/status'))).json()).toEqual({ kind: 'replies', on: false });
    c.got();
    c.later(HOUR);
    await c.reply(c.b);
    expect(c.got()).toEqual([]);
  });

  it('refuses a forged link, and one for another person or kind', async () => {
    const c = await setup();
    await c.reply(c.b);
    const { path } = oneClick(c.sent[0]!);
    const url = new URL(path, HW101_URL);
    for (const [k, v] of [['s', 'x'.repeat(32)], ['s', ''], ['u', c.b.id], ['k', 'digest'], ['k', 'everything']] as const) {
      const bad = new URL(url);
      bad.searchParams.set(k, v);
      for (const [p, method] of [[bad.pathname, 'POST'], [bad.pathname.replace('/unsubscribe', '/status'), 'GET']] as const) {
        const res = await c.app.request(p + bad.search, { method });
        expect(res.status, `${k}=${v}`).toBe(400);
        expect(await res.json()).toEqual({ code: 'BAD_LINK' });
      }
    }
    const rows = await db().select().from(communityMembers).where(eq(communityMembers.notifyReplies, false));
    expect(rows.filter((r) => [c.a.id, c.b.id].includes(r.userId))).toEqual([]);
  });

  it('never turns anything on by opening the link', async () => {
    const c = await setup();
    await c.reply(c.b);
    expect((await c.app.request(oneClick(c.sent[0]!).path)).status).toBe(404);
    const [row] = await db().select().from(communityMembers).where(eq(communityMembers.userId, c.a.id));
    expect(row?.notifyReplies).toBe(true);
  });
});

describe('the settings', () => {
  it('start with replies on and the digest off, change, and come with the Account export', async () => {
    const c = await setup();
    const me = async () => ((await (await c.a.browser.fetch('/api/community/me')).json()) as { member: object }).member;
    expect(await me()).toMatchObject({ notifyReplies: true, digest: false });
    const res = await c.a.browser.fetch('/api/community/me', { method: 'PATCH', json: { notifyReplies: false, digest: true } });
    expect(await res.json()).toMatchObject({ notifyReplies: false, digest: true });
    expect(await me()).toMatchObject({ notifyReplies: false, digest: true });
    expect((await c.a.browser.fetch('/api/community/me', { method: 'PATCH', json: { digest: 'yes' } })).status).toBe(400);
    const data = await new AccountService(db(), { send: async () => ({}) }, c.clock).export(c.a.id);
    expect(data?.community).toMatchObject({ emailAboutReplies: false, weeklyDigest: true });
  });

  it('are never on the public profile', async () => {
    const c = await setup();
    const html = await (await c.app.request(`/u/${c.a.handle}`)).text();
    expect(html).not.toMatch(/notifyReplies|digest/i);
    expect(await db().select().from(emailOutbox).where(and(eq(emailOutbox.to, c.a.email), like(emailOutbox.kind, 'forum-%')))).toEqual([]);
  });
});
