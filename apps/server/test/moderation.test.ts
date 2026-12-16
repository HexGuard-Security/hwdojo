import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { communityActions, communitySuspensions, contactMessages, forumPosts, forumReports, forumThreads, users } from '../src/schema.ts';
import { Browser, HW101_URL } from './auth-harness.ts';
import { DAY, forumSetup, GAP, post, thread } from './forum-helpers.ts';
import { useTestDatabase } from './test-database.ts';

// Moderating the HW101 forum from hwdojo.com's admin (plan 3a, task 6).
const database = useTestDatabase();
const db = () => database.current.db;
let n = 0;

async function setup() {
  const ctx = await forumSetup(database.current);
  /** A person signed in on hwdojo.com, with roles. */
  const staff = async (role: string | null) => {
    n += 1;
    const email = `staff${n}-${Date.now()}@test.hwdojo.com`;
    const browser = new Browser(ctx.hwdojo, `203.0.113.${(n % 200) + 30}`);
    await browser.signInWithCode(database.current, email);
    await db().update(users).set({ role }).where(eq(users.email, email));
    const [row] = await db().select({ id: users.id }).from(users).where(eq(users.email, email));
    return { browser, id: row!.id };
  };
  const a = await ctx.person();
  const b = await ctx.person();
  const t = (await (await post(a.browser, '/threads', thread('A thread that gets reported', 'Buy cheap pills here'))).json()) as { threadId: number; postId: number; url: string };
  ctx.later(GAP);
  await post(b.browser, `/posts/${t.postId}/report`, { reason: 'spam', note: 'pills' });
  const api = (who: Browser, method: string, path: string, json?: unknown) =>
    who.fetch(`/api/admin/community${path}`, { method, ...(json === undefined ? {} : { json }) });
  return { ...ctx, staff, a, b, t, api };
}

describe('who can moderate', () => {
  it('Moderators and Admins use Community; Editors and Reviewers can\'t; Moderators can use nothing else', async () => {
    const c = await setup();
    const mod = await c.staff('moderator');
    const admin = await c.staff('admin');
    const editor = await c.staff('editor,reviewer');
    expect((await c.api(mod.browser, 'GET', '/reports')).status).toBe(200);
    expect((await c.api(admin.browser, 'GET', '/reports')).status).toBe(200);
    expect((await c.api(editor.browser, 'GET', '/reports')).status).toBe(403);
    for (const path of ['/api/admin/accounts', '/api/admin/content', '/api/admin/support', '/api/admin/payments', '/api/admin/audit']) {
      expect((await mod.browser.fetch(path)).status, path).toBe(403);
    }
    expect(await (await mod.browser.fetch('/api/admin/me')).json()).toMatchObject({ roles: ['moderator'], sections: ['community'] });
    const learner = await c.staff(null);
    expect((await c.api(learner.browser, 'GET', '/reports')).status).toBe(404);
  });

  it('keeps invites to Admins', async () => {
    const c = await setup();
    await db().insert(contactMessages).values({ email: 'org@example.org', topic: 'invite', site: 'hw101', message: 'Come to our con', createdAt: c.clock.now() });
    const mod = await c.staff('moderator');
    const admin = await c.staff('admin');
    expect((await c.api(mod.browser, 'GET', '/invites')).status).toBe(403);
    const res = await c.api(admin.browser, 'GET', '/invites');
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ invites: [expect.objectContaining({ email: 'org@example.org', message: 'Come to our con' })] });
  });
});

describe('the report queue', () => {
  it('lists reported posts with their thread and reports, oldest first', async () => {
    const c = await setup();
    const mod = await c.staff('moderator');
    const body = (await (await c.api(mod.browser, 'GET', '/reports')).json()) as { items: { post: { id: number; bodyHtml: string; author: string | null }; thread: { title: string; url: string }; reports: { reason: string; note: string; reporter: string | null }[] }[] };
    expect(body.items.filter((i) => i.post.id === c.t.postId)).toEqual([
      expect.objectContaining({
        post: expect.objectContaining({ id: c.t.postId, author: c.a.handle, bodyHtml: expect.stringContaining('Buy cheap pills') }),
        thread: expect.objectContaining({ title: 'A thread that gets reported', url: `${HW101_URL}${c.t.url}#post-${c.t.postId}` }),
        reports: [expect.objectContaining({ reason: 'spam', note: 'pills', reporter: c.b.handle })],
      }),
    ]);
  });
});

describe('actions, each recorded once with its reason', () => {
  const recorded = async (action: string, threadId?: number) =>
    (await db().select().from(communityActions).where(eq(communityActions.action, action))).filter((a) => threadId === undefined || a.threadId === threadId);

  it('needs a reason and a request from the admin\'s own origin', async () => {
    const c = await setup();
    const mod = await c.staff('moderator');
    expect((await c.api(mod.browser, 'POST', `/posts/${c.t.postId}/hide`, { reason: '' })).status).toBe(400);
    const foreign = await mod.browser.fetch(`/api/admin/community/posts/${c.t.postId}/hide`, { method: 'POST', headers: { origin: 'https://evil.example' }, json: { reason: 'spam' } });
    expect(foreign.status).toBe(403);
  });

  it('hide resolves the post\'s reports; unhide brings it back', async () => {
    const c = await setup();
    const mod = await c.staff('moderator');
    expect((await c.api(mod.browser, 'POST', `/posts/${c.t.postId}/hide`, { reason: 'Spam link' })).status).toBe(200);
    const [p] = await db().select().from(forumPosts).where(eq(forumPosts.id, c.t.postId));
    expect(p).toMatchObject({ hiddenBy: mod.id });
    expect(p?.hiddenAt).toBeTruthy();
    const [r] = await db().select().from(forumReports).where(eq(forumReports.postId, c.t.postId));
    expect(r).toMatchObject({ outcome: 'hidden', resolvedBy: mod.id });
    expect(await recorded('hide', c.t.threadId)).toEqual([expect.objectContaining({ actorId: mod.id, targetUserId: c.a.id, postId: c.t.postId, threadId: c.t.threadId, reason: 'Spam link' })]);
    expect((await c.api(mod.browser, 'POST', `/posts/${c.t.postId}/hide`, { reason: 'again' })).status).toBe(409);
    expect((await c.api(mod.browser, 'POST', `/posts/${c.t.postId}/unhide`, { reason: 'Mistake' })).status).toBe(200);
    expect((await db().select().from(forumPosts).where(eq(forumPosts.id, c.t.postId)))[0]?.hiddenAt).toBeNull();
    expect(await recorded('unhide', c.t.threadId)).toHaveLength(1);
    const queue = (await (await c.api(mod.browser, 'GET', '/reports')).json()) as { items: { post: { id: number } }[] };
    expect(queue.items.filter((i) => i.post.id === c.t.postId)).toEqual([]);
  });

  it('dismiss closes the reports and leaves the post', async () => {
    const c = await setup();
    const admin = await c.staff('admin');
    expect((await c.api(admin.browser, 'POST', `/posts/${c.t.postId}/dismiss`, { reason: 'Not spam' })).status).toBe(200);
    const [r] = await db().select().from(forumReports).where(eq(forumReports.postId, c.t.postId));
    expect(r).toMatchObject({ outcome: 'dismissed' });
    expect((await db().select().from(forumPosts).where(eq(forumPosts.id, c.t.postId)))[0]?.hiddenAt).toBeNull();
    expect(await recorded('dismiss-report', c.t.threadId)).toHaveLength(1);
  });

  it('lock, unlock and move a thread', async () => {
    const c = await setup();
    const mod = await c.staff('moderator');
    expect((await c.api(mod.browser, 'POST', `/threads/${c.t.threadId}/lock`, { reason: 'Heated' })).status).toBe(200);
    expect((await db().select().from(forumThreads).where(eq(forumThreads.id, c.t.threadId)))[0]?.lockedBy).toBe(mod.id);
    expect((await c.api(mod.browser, 'POST', `/threads/${c.t.threadId}/unlock`, { reason: 'Calm now' })).status).toBe(200);
    expect((await c.api(mod.browser, 'POST', `/threads/${c.t.threadId}/move`, { category: 'off-topic', reason: 'Not help' })).status).toBe(200);
    expect((await db().select().from(forumThreads).where(eq(forumThreads.id, c.t.threadId)))[0]?.category).toBe('off-topic');
    expect((await c.api(mod.browser, 'POST', `/threads/${c.t.threadId}/move`, { category: 'nowhere', reason: 'x y z' })).status).toBe(400);
    expect(await recorded('move', c.t.threadId)).toEqual([expect.objectContaining({ details: { from: 'help', to: 'off-topic' } })]);
  });

  it('suspends a Member from the forum for a time or until lifted, leaving HWDOJO alone', async () => {
    const c = await setup();
    const mod = await c.staff('moderator');
    expect((await c.api(mod.browser, 'POST', `/members/${c.a.handle}/suspend`, { days: 1, reason: 'Spam' })).status).toBe(200);
    const [s] = await db().select().from(communitySuspensions).where(eq(communitySuspensions.userId, c.a.id));
    expect(s?.until?.getTime()).toBe(c.clock.now().getTime() + DAY);
    expect((await post(c.a.browser, `/threads/${c.t.threadId}/posts`, { body: 'more pills' })).status).toBe(403);
    c.later(DAY + GAP);
    expect((await post(c.a.browser, `/threads/${c.t.threadId}/posts`, { body: 'back again' })).status).toBe(201);
    expect((await c.api(mod.browser, 'POST', `/members/${c.a.handle}/suspend`, { days: null, reason: 'Again' })).status).toBe(200);
    // (A week on: the admin's 12-hour sign-in rule counts from the session's real start.)
    c.later(7 * DAY);
    expect((await post(c.a.browser, `/threads/${c.t.threadId}/posts`, { body: 'still' })).status).toBe(403);
    expect((await c.api(mod.browser, 'POST', `/members/${c.a.handle}/unsuspend`, { reason: 'Appeal' })).status).toBe(200);
    expect(await db().select().from(communitySuspensions).where(eq(communitySuspensions.userId, c.a.id))).toEqual([]);
    expect((await c.api(mod.browser, 'POST', `/members/${c.a.handle}/suspend`, { days: 3, reason: 'x y z' })).status).toBe(400);
    expect((await c.api(mod.browser, 'POST', '/members/nobody-here/suspend', { days: 1, reason: 'x y z' })).status).toBe(404);
    expect((await c.api(mod.browser, 'GET', `/members/${c.a.handle}`)).status).toBe(200);
    // Still signed in on hw101.me, Account untouched.
    expect((await c.a.browser.fetch('/api/auth/get-session')).status).toBe(200);
    expect((await db().select().from(users).where(eq(users.id, c.a.id)))[0]?.banned).not.toBe(true);
  });

  it('leaves Admins and Moderators to Admins', async () => {
    const c = await setup();
    const mod = await c.staff('moderator');
    const admin = await c.staff('admin');
    for (const role of ['moderator', 'admin', 'editor,moderator']) {
      await db().update(users).set({ role }).where(eq(users.id, c.a.id));
      const res = await c.api(mod.browser, 'POST', `/members/${c.a.handle}/suspend`, { days: 1, reason: 'Disagreement' });
      expect(res.status, role).toBe(403);
      expect(await res.json()).toEqual({ code: 'STAFF' });
    }
    expect(await db().select().from(communitySuspensions).where(eq(communitySuspensions.userId, c.a.id))).toEqual([]);
    expect((await c.api(admin.browser, 'POST', `/members/${c.a.handle}/suspend`, { days: 7, reason: 'Cooling off' })).status).toBe(200);
    // Nor can a Moderator lift what an Admin decided about staff.
    expect((await c.api(mod.browser, 'POST', `/members/${c.a.handle}/unsuspend`, { reason: 'My friend' })).status).toBe(403);
    expect((await c.api(admin.browser, 'POST', `/members/${c.a.handle}/unsuspend`, { reason: 'Done' })).status).toBe(200);
  });

  it('keeps the record, newest first, with no way to change it', async () => {
    const c = await setup();
    const mod = await c.staff('moderator');
    await c.api(mod.browser, 'POST', `/threads/${c.t.threadId}/lock`, { reason: 'First' });
    await c.api(mod.browser, 'POST', `/threads/${c.t.threadId}/unlock`, { reason: 'Second' });
    const body = (await (await c.api(mod.browser, 'GET', '/actions')).json()) as { actions: { action: string; reason: string; threadId: number | null }[] };
    expect(body.actions.filter((a) => a.threadId === c.t.threadId).map((a) => a.reason)).toEqual(['Second', 'First']);
    for (const method of ['PATCH', 'DELETE', 'PUT']) expect((await c.api(mod.browser, method, '/actions/1', { reason: 'x' })).status, method).toBe(404);
  });
});
