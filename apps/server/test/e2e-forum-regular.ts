/**
 * Browser tests only: takes a Member past the HW101 forum's new-member limits, as three days and three
 * posts would (e2e/hw101.spec.ts). Usage: DATABASE_URL=… node apps/server/test/e2e-forum-regular.ts <handle>
 */
import { eq } from 'drizzle-orm';
import { createDatabase } from '../src/db.ts';
import { communityMembers, forumPosts, forumThreads } from '../src/schema.ts';

const handle = process.argv[2] ?? '';
const database = createDatabase(process.env.DATABASE_URL ?? '');
const then = new Date(Date.now() - 3 * 24 * 60 * 60 * 1000);
const [member] = await database.db.update(communityMembers).set({ joinedAt: then }).where(eq(communityMembers.handle, handle)).returning();
if (!member) throw new Error(`no Member ${handle}`);
const [thread] = await database.db.insert(forumThreads).values({ category: 'off-topic', title: `Earlier posts by ${handle}`, slug: `earlier-posts-by-${handle}`, authorId: member.userId, createdAt: then, lastPostAt: then, replyCount: 2 }).returning();
await database.db.insert(forumPosts).values([0, 1, 2].map((i) => ({ threadId: thread!.id, authorId: member.userId, isOpener: i === 0, body: 'Earlier.', bodyHtml: '<p>Earlier.</p>', createdAt: then })));
await database.close();
