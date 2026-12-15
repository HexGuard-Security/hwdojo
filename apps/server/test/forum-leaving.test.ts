import { and, eq, sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { AccountService } from '../src/account/service.ts';
import { forumPosts, forumReports, forumThreads, users } from '../src/schema.ts';
import { forumSetup, GAP, post, thread } from './forum-helpers.ts';
import { useTestDatabase } from './test-database.ts';

// Leaving HW101, or deleting the Account, removes what the Member wrote and keeps threads readable (plan 3a, task 4).
const database = useTestDatabase();
const db = () => database.current.db;
const found = async (word: string, threadId?: number) =>
  (
    await db()
      .select({ id: forumPosts.id })
      .from(forumPosts)
      .where(and(sql`${forumPosts.search} @@ plainto_tsquery('english', ${word})`, threadId === undefined ? undefined : eq(forumPosts.threadId, threadId)))
  ).length;

async function conversation() {
  const ctx = await forumSetup(database.current);
  const author = await ctx.person();
  const other = await ctx.person();
  const t = (await (await post(author.browser, '/threads', thread('Dumping SPI flash with a clip', 'quokka words in the opener'))).json()) as { threadId: number; postId: number };
  ctx.later(GAP);
  await post(other.browser, `/threads/${t.threadId}/posts`, { body: 'A reply by someone else' });
  ctx.later(GAP);
  await post(author.browser, `/threads/${t.threadId}/posts`, { body: 'quokka again in a reply' });
  ctx.later(GAP);
  await post(author.browser, `/posts/${(await db().select().from(forumPosts).where(eq(forumPosts.authorId, other.id)))[0]!.id}/report`, { reason: 'other' });
  return { ...ctx, author, other, t };
}

async function expectRemoved(c: Awaited<ReturnType<typeof conversation>>) {
  const posts = await db().select().from(forumPosts).where(eq(forumPosts.threadId, c.t.threadId)).orderBy(forumPosts.id);
  expect(posts).toHaveLength(3);
  expect(posts[0]).toMatchObject({ authorId: null, body: '', bodyHtml: '' });
  expect(posts[1]).toMatchObject({ authorId: c.other.id, body: 'A reply by someone else' });
  expect(posts[2]).toMatchObject({ authorId: null, body: '', bodyHtml: '' });
  const [t] = await db().select().from(forumThreads).where(eq(forumThreads.id, c.t.threadId));
  expect(t).toMatchObject({ title: 'Dumping SPI flash with a clip', authorId: null });
  expect(await found('quokka', c.t.threadId)).toBe(0);
  expect(await found('someone', c.t.threadId)).toBe(1);
}

describe('what a Member wrote, when they go', () => {
  it('Leave HW101 removes their posts\' text and authorship, keeps the thread and others\' replies, and keeps the Account', async () => {
    const c = await conversation();
    expect(await found('quokka', c.t.threadId)).toBe(2);
    expect((await c.author.browser.fetch('/api/community/leave', { method: 'POST', json: { handle: c.author.handle } })).status).toBe(200);
    await expectRemoved(c);
    expect(await db().select().from(users).where(eq(users.id, c.author.id))).toHaveLength(1);
    // Their report stays for the Moderators, without them.
    const reports = await db()
      .select({ reporterId: forumReports.reporterId })
      .from(forumReports)
      .innerJoin(forumPosts, eq(forumPosts.id, forumReports.postId))
      .where(eq(forumPosts.threadId, c.t.threadId));
    expect(reports).toEqual([{ reporterId: c.author.id }]);
  });

  it('deleting the Account on hwdojo.com does the same', async () => {
    const c = await conversation();
    expect(await new AccountService(db(), { send: async () => ({}) }, c.clock).delete(c.author.id)).toBeNull();
    await expectRemoved(c);
    const reports = await db()
      .select({ reporterId: forumReports.reporterId })
      .from(forumReports)
      .innerJoin(forumPosts, eq(forumPosts.id, forumReports.postId))
      .where(eq(forumPosts.threadId, c.t.threadId));
    expect(reports).toEqual([{ reporterId: null }]);
  });
});
