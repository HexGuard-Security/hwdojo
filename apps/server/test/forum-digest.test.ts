import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { Digest, weekOf } from '../src/community/digest.ts';
import { EmailLinks } from '../src/community/email-links.ts';
import type { Email } from '../src/email/mailer.ts';
import { communityMembers, forumDigests, forumPosts, forumThreads, users } from '../src/schema.ts';
import { HW101_URL } from './auth-harness.ts';
import { DAY, forumSetup, post, thread } from './forum-helpers.ts';
import { useTestDatabase } from './test-database.ts';

// The weekly forum digest (plan 3b, task 4).
const database = useTestDatabase();
const db = () => database.current.db;

async function setup() {
  // Each test starts with an empty forum and nobody subscribed.
  await db().delete(forumThreads);
  await db().update(communityMembers).set({ digest: false });
  const ctx = await forumSetup(database.current);
  const sent: Email[] = [];
  let failFor: string | null = null;
  const digest = () =>
    new Digest({
      db: db(),
      clock: ctx.clock,
      origin: HW101_URL,
      links: new EmailLinks('secret', HW101_URL),
      pauseMs: 0,
      mailer: {
        async send(email) {
          if (email.to === failFor) throw new Error('provider down');
          sent.push(email);
        },
      },
    });
  const subscriber = async () => {
    const p = await ctx.person();
    await db().update(communityMembers).set({ digest: true }).where(eq(communityMembers.userId, p.id));
    return p;
  };
  const author = await ctx.person();
  const start = async (title: string) => (await (await post(author.browser, '/threads', thread(title))).json()) as { threadId: number; postId: number; url: string };
  return { ...ctx, sent, digest, subscriber, author, start, failFor: (to: string | null) => (failFor = to) };
}

describe('the week a digest is for', () => {
  it('is named by its Monday, in UTC', () => {
    expect(weekOf(new Date('2026-12-14T00:00:00Z'))).toBe('2026-12-14');
    expect(weekOf(new Date('2026-12-20T23:59:59Z'))).toBe('2026-12-14');
    expect(weekOf(new Date('2027-01-01T12:00:00Z'))).toBe('2026-12-28');
  });
});

describe('the weekly digest', () => {
  it('goes to those who turned it on, with the week\'s threads, most replies first, and none of their text', async () => {
    const c = await setup();
    const me = await c.subscriber();
    await c.start('An old thread from before');
    c.later(8 * DAY);
    const quiet = await c.start('A quiet <b>thread</b> title');
    c.later(60_000);
    const busy = await c.start('A busy thread this week');
    await db().update(forumThreads).set({ replyCount: 4 }).where(eq(forumThreads.id, busy.threadId));
    expect(await c.digest().run()).toEqual({ sent: 1, skipped: 0, failed: 0 });
    expect(c.sent).toHaveLength(1);
    const email = c.sent[0]!;
    expect(email).toMatchObject({ to: me.email, kind: 'forum-digest', from: 'HW101 <no-reply@hw101.me>', replyTo: 'hello@hw101.me', headers: { 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' } });
    // If the provider took it but its answer got lost, a second run sends nothing new.
    expect(email.idempotencyKey).toBe(`forum-digest-${weekOf(c.clock.now())}-${me.id}`);
    for (const part of [email.text, email.html]) {
      expect(part.indexOf(`${HW101_URL}${busy.url}`)).toBeGreaterThan(-1);
      expect(part.indexOf(`${HW101_URL}${quiet.url}`)).toBeGreaterThan(part.indexOf(`${HW101_URL}${busy.url}`));
      expect(part).toContain('4 replies');
      expect(part).toContain('k=digest');
      expect(part).not.toContain('An old thread');
      expect(part).not.toContain('Three pads');
    }
    expect(email.html).toContain('A quiet &lt;b&gt;thread&lt;/b&gt; title');
  });

  it('holds at most 10 threads, leaving out those hidden, deleted or left by their author', async () => {
    const c = await setup();
    await c.subscriber();
    const now = c.clock.now();
    const made = await db().insert(forumThreads).values(Array.from({ length: 14 }, (_, i) => ({ category: 'help', title: `Numbered thread ${i}.`, slug: `numbered-${i}`, authorId: c.author.id, createdAt: now, lastPostAt: now, replyCount: 20 - i }))).returning({ id: forumThreads.id });
    await db().insert(forumPosts).values(made.map(({ id }, i) => ({ threadId: id, isOpener: true, authorId: i === 2 ? null : c.author.id, body: 'x', bodyHtml: '<p>x</p>', createdAt: now, hiddenAt: i === 0 ? now : null, deletedAt: i === 1 ? now : null })));
    await c.digest().run();
    const numbers = [...c.sent[0]!.text.matchAll(/Numbered thread (\d+)\./g)].map((m) => Number(m[1]));
    expect(numbers).toEqual([3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
  });

  it('is sent once a week to each person, even run twice, or at the same time', async () => {
    const c = await setup();
    await c.subscriber();
    await c.start('Something new this week');
    await Promise.all([c.digest().run(), c.digest().run()]);
    c.later(2 * DAY);
    expect(await c.digest().run()).toMatchObject({ sent: 0 });
    expect(c.sent).toHaveLength(1);
    c.later(7 * DAY);
    await c.start('Something new the week after');
    expect(await c.digest().run()).toMatchObject({ sent: 1 });
  });

  it('picks up after a failure where it stopped', async () => {
    const c = await setup();
    const [a, b] = [await c.subscriber(), await c.subscriber()];
    await c.start('Something new this week');
    c.failFor(a.email);
    expect(await c.digest().run()).toEqual({ sent: 1, skipped: 0, failed: 1 });
    expect(await db().select().from(forumDigests).where(eq(forumDigests.userId, a.id))).toEqual([]);
    c.failFor(null);
    expect(await c.digest().run()).toEqual({ sent: 1, skipped: 1, failed: 0 });
    expect(c.sent.map((e) => e.to)).toEqual([b.email, a.email]);
  });

  it('isn\'t sent to disabled Accounts, addresses that bounced, or anyone in a week without threads', async () => {
    const c = await setup();
    const [banned, bounced, fine] = [await c.subscriber(), await c.subscriber(), await c.subscriber()];
    expect(await c.digest().run()).toEqual({ sent: 0, skipped: 0, failed: 0 });
    await c.start('Something new this week');
    await db().update(users).set({ banned: true }).where(eq(users.id, banned.id));
    await db().update(users).set({ emailUndeliverable: true }).where(eq(users.id, bounced.id));
    await c.digest().run();
    expect(c.sent.map((e) => e.to)).toEqual([fine.email]);
  });
});
