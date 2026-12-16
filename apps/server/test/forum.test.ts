import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { communitySuspensions, forumPosts, forumReports, forumThreads, sessions, users } from '../src/schema.ts';
import { Forum } from '../src/community/forum.ts';
import { DAY, del, forumSetup, GAP, patch, post, thread } from './forum-helpers.ts';
import { useTestDatabase } from './test-database.ts';

// Posting on the HW101 forum (plan 3a, task 3): every permission rule against real Postgres.
const database = useTestDatabase();
const db = () => database.current.db;

/** A Member past the new-member limits: 3 visible posts and a day in. */
async function regular(ctx: Awaited<ReturnType<typeof forumSetup>>) {
  const m = await ctx.person();
  const t = (await (await post(m.browser, '/threads', thread())).json()) as { threadId: number };
  for (let i = 0; i < 2; i += 1) {
    ctx.later(GAP);
    await post(m.browser, `/threads/${t.threadId}/posts`, { body: `Reply ${i}` });
  }
  ctx.later(DAY);
  return { ...m, threadId: t.threadId };
}

describe('who can post', () => {
  it('needs a signed-in HW101 Member', async () => {
    const ctx = await forumSetup(database.current);
    const { hw101Browser } = await import('./auth-harness.ts');
    const stranger = hw101Browser(ctx.app, '198.51.100.250');
    expect((await post(stranger, '/threads', thread())).status).toBe(401);
    const notJoined = await ctx.person({ join: false });
    const res = await post(notJoined.browser, '/threads', thread());
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ code: 'NOT_MEMBER' });
  });

  it('refuses a session still waiting for its two-step code', async () => {
    const ctx = await forumSetup(database.current);
    const m = await ctx.person();
    await db().update(sessions).set({ mfaPending: true }).where(eq(sessions.userId, m.id));
    expect((await post(m.browser, '/threads', thread())).status).toBe(401);
  });

  it('refuses a disabled Account', async () => {
    const ctx = await forumSetup(database.current);
    const m = await ctx.person();
    await db().update(users).set({ banned: true }).where(eq(users.id, m.id));
    expect((await post(m.browser, '/threads', thread())).status).toBe(403);
  });

  it('refuses a suspended Member until the suspension ends; an indefinite one until it is lifted', async () => {
    const ctx = await forumSetup(database.current);
    const m = await ctx.person();
    await db().insert(communitySuspensions).values({ userId: m.id, until: new Date(ctx.clock.now().getTime() + DAY), reason: 'spam', actorId: null, createdAt: ctx.clock.now() });
    const res = await post(m.browser, '/threads', thread());
    expect(res.status).toBe(403);
    expect(await res.json()).toMatchObject({ code: 'SUSPENDED' });
    ctx.later(DAY + 1000);
    expect((await post(m.browser, '/threads', thread())).status).toBe(201);
    await db().update(communitySuspensions).set({ until: null }).where(eq(communitySuspensions.userId, m.id));
    ctx.later(GAP);
    expect((await post(m.browser, '/threads', thread())).status).toBe(403);
  });

  it('refuses writes from another site', async () => {
    const ctx = await forumSetup(database.current);
    const m = await ctx.person();
    const res = await m.browser.fetch('/api/community/forum/threads', { method: 'POST', headers: { origin: 'https://evil.example' }, json: thread() });
    expect(res.status).toBe(403);
  });
});

describe('starting a thread and replying', () => {
  it('makes a thread with its opening post, and replies count and move it up', async () => {
    const ctx = await forumSetup(database.current);
    const a = await ctx.person();
    const res = await post(a.browser, '/threads', thread('Glitching an STM32 at the village!', 'We got **RDP** down.'));
    expect(res.status).toBe(201);
    const made = (await res.json()) as { threadId: number; slug: string; postId: number; url: string };
    expect(made.slug).toBe('glitching-an-stm32-at-the-village');
    expect(made.url).toBe(`/forum/t/${made.threadId}-${made.slug}`);
    const [opener] = await db().select().from(forumPosts).where(eq(forumPosts.id, made.postId));
    expect(opener).toMatchObject({ isOpener: true, body: 'We got **RDP** down.', authorId: a.id });
    expect(opener?.bodyHtml).toContain('<strong>RDP</strong>');

    const b = await ctx.person();
    ctx.later(GAP);
    const reply = await post(b.browser, `/threads/${made.threadId}/posts`, { body: 'Nice. Which voltage?' });
    expect(reply.status).toBe(201);
    expect(await reply.json()).toMatchObject({ url: expect.stringMatching(new RegExp(`^/forum/t/${made.threadId}-${made.slug}#post-\\d+$`)) });
    const [t] = await db().select().from(forumThreads).where(eq(forumThreads.id, made.threadId));
    expect(t).toMatchObject({ replyCount: 1, lastPostAt: ctx.clock.now() });
  });

  it('checks the title, body and category', async () => {
    const ctx = await forumSetup(database.current);
    const m = await ctx.person();
    for (const [body, code] of [
      [thread('Too short'.slice(0, 7)), 'INVALID'],
      [thread('x'.repeat(141)), 'INVALID'],
      [thread('Two\nlines here'), 'INVALID'],
      [thread(undefined, 'x'.repeat(20_001)), 'INVALID'],
      [thread(undefined, '   '), 'INVALID'],
      [thread(undefined, undefined, 'general'), 'NO_CATEGORY'],
    ] as const) {
      const res = await post(m.browser, '/threads', body);
      expect(res.status, JSON.stringify(body).slice(0, 50)).toBe(400);
      expect(await res.json()).toMatchObject({ code });
    }
  });

  it('keeps 20 seconds between posts', async () => {
    const ctx = await forumSetup(database.current);
    const m = await ctx.person();
    const t = (await (await post(m.browser, '/threads', thread())).json()) as { threadId: number };
    const fast = await post(m.browser, `/threads/${t.threadId}/posts`, { body: 'again' });
    expect(fast.status).toBe(429);
    expect(await fast.json()).toEqual({ code: 'TOO_FAST' });
    ctx.later(GAP);
    expect((await post(m.browser, `/threads/${t.threadId}/posts`, { body: 'again' })).status).toBe(201);
  });

  it('holds the limits for posts sent at the same moment', async () => {
    const ctx = await forumSetup(database.current);
    const m = await ctx.person();
    // Straight at the service, so nothing in front staggers them.
    const forum = new Forum(db(), ctx.clock);
    const results = await Promise.all(Array.from({ length: 20 }, (_, i) => forum.startThread(m.id, thread(`Parallel thread number ${i}`))));
    expect(results.filter((r) => 'threadId' in r)).toHaveLength(1);
    expect(await db().select().from(forumThreads).where(eq(forumThreads.authorId, m.id))).toHaveLength(1);
  });

  it('refuses replies to a locked or unknown thread', async () => {
    const ctx = await forumSetup(database.current);
    const m = await ctx.person();
    const t = (await (await post(m.browser, '/threads', thread())).json()) as { threadId: number };
    await db().update(forumThreads).set({ lockedAt: ctx.clock.now() }).where(eq(forumThreads.id, t.threadId));
    ctx.later(GAP);
    expect(await (await post(m.browser, `/threads/${t.threadId}/posts`, { body: 'hi' })).json()).toEqual({ code: 'LOCKED' });
    ctx.later(GAP);
    expect((await post(m.browser, '/threads/999999/posts', { body: 'hi' })).status).toBe(404);
  });

  it('refuses replies to a thread whose opening post a Moderator hid', async () => {
    const ctx = await forumSetup(database.current);
    const a = await ctx.person();
    const b = await ctx.person();
    const t = (await (await post(a.browser, '/threads', thread())).json()) as { threadId: number; postId: number };
    await db().update(forumPosts).set({ hiddenAt: ctx.clock.now() }).where(eq(forumPosts.id, t.postId));
    const res = await post(b.browser, `/threads/${t.threadId}/posts`, { body: 'hi' });
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ code: 'HIDDEN' });
  });
});

describe('new-member limits', () => {
  it('allow 3 threads and 10 replies a day and 2 links a post, until 3 visible posts and a day as a Member', async () => {
    const ctx = await forumSetup(database.current);
    const m = await ctx.person();
    const ids: number[] = [];
    for (let i = 0; i < 3; i += 1) {
      ctx.later(GAP);
      const res = await post(m.browser, '/threads', thread(`Thread number ${i} here`));
      expect(res.status).toBe(201);
      ids.push(((await res.json()) as { threadId: number }).threadId);
    }
    ctx.later(GAP);
    expect(await (await post(m.browser, '/threads', thread('Thread number four'))).json()).toEqual({ code: 'TOO_MANY' });
    for (let i = 0; i < 10; i += 1) {
      ctx.later(GAP);
      expect((await post(m.browser, `/threads/${ids[0]}/posts`, { body: `r${i}` })).status).toBe(201);
    }
    ctx.later(GAP);
    expect(await (await post(m.browser, `/threads/${ids[0]}/posts`, { body: 'r10' })).json()).toEqual({ code: 'TOO_MANY' });
    ctx.later(GAP);
    const links = await post(m.browser, `/threads/${ids[1]}/posts`, { body: 'https://a.example https://b.example https://c.example' });
    expect(links.status).toBe(400);
    expect(await links.json()).toEqual({ code: 'TOO_MANY_LINKS' });

    // A day later, with more than 3 visible posts: no limits but the gap.
    ctx.later(DAY);
    expect((await post(m.browser, `/threads/${ids[1]}/posts`, { body: 'https://a.example https://b.example https://c.example' })).status).toBe(201);
    for (let i = 0; i < 4; i += 1) {
      ctx.later(GAP);
      expect((await post(m.browser, '/threads', thread(`Later thread number ${i}`))).status).toBe(201);
    }
  });

  it('count only posts that weren\'t hidden', async () => {
    const ctx = await forumSetup(database.current);
    const m = await ctx.person();
    const t = (await (await post(m.browser, '/threads', thread())).json()) as { threadId: number };
    for (let i = 0; i < 3; i += 1) {
      ctx.later(GAP);
      await post(m.browser, `/threads/${t.threadId}/posts`, { body: `r${i}` });
    }
    await db().update(forumPosts).set({ hiddenAt: ctx.clock.now() }).where(eq(forumPosts.authorId, m.id));
    ctx.later(DAY);
    // (Someone else's thread: their own has a hidden opening post now, so it takes no replies.)
    const other = await ctx.person();
    const open = (await (await post(other.browser, '/threads', thread())).json()) as { threadId: number };
    const res = await post(m.browser, `/threads/${open.threadId}/posts`, { body: 'https://a.example https://b.example https://c.example' });
    expect(await res.json()).toEqual({ code: 'TOO_MANY_LINKS' });
  });
});

describe('editing and deleting', () => {
  it('lets the author edit within 24 hours, marking edits made after the first 5 minutes', async () => {
    const ctx = await forumSetup(database.current);
    const m = await regular(ctx);
    ctx.later(GAP);
    const made = (await (await post(m.browser, '/threads', thread('An editable thread title'))).json()) as { postId: number; threadId: number };
    expect((await patch(m.browser, `/posts/${made.postId}`, { body: 'fixed a typo' })).status).toBe(200);
    let [row] = await db().select().from(forumPosts).where(eq(forumPosts.id, made.postId));
    expect(row).toMatchObject({ body: 'fixed a typo', editedAt: null });
    ctx.later(10 * 60 * 1000);
    expect((await patch(m.browser, `/posts/${made.postId}`, { body: 'changed later', title: 'A better thread title' })).status).toBe(200);
    [row] = await db().select().from(forumPosts).where(eq(forumPosts.id, made.postId));
    expect(row?.editedAt).toEqual(ctx.clock.now());
    const [t] = await db().select().from(forumThreads).where(eq(forumThreads.id, made.threadId));
    expect(t).toMatchObject({ title: 'A better thread title', slug: 'a-better-thread-title' });
    ctx.later(DAY);
    const late = await patch(m.browser, `/posts/${made.postId}`, { body: 'too late' });
    expect(late.status).toBe(409);
    expect(await late.json()).toEqual({ code: 'EDIT_WINDOW_CLOSED' });
  });

  it('never lets anyone edit or delete someone else\'s post', async () => {
    const ctx = await forumSetup(database.current);
    const a = await ctx.person();
    const b = await ctx.person();
    const made = (await (await post(a.browser, '/threads', thread())).json()) as { postId: number };
    expect(await (await patch(b.browser, `/posts/${made.postId}`, { body: 'mine now' })).json()).toEqual({ code: 'NOT_YOURS' });
    expect((await del(b.browser, `/posts/${made.postId}`)).status).toBe(403);
  });

  it('deleting keeps the post in its place, empty, and out of search', async () => {
    const ctx = await forumSetup(database.current);
    const m = await ctx.person();
    const made = (await (await post(m.browser, '/threads', thread(undefined, 'unique-word-zebrafish'))).json()) as { postId: number };
    expect((await del(m.browser, `/posts/${made.postId}`)).status).toBe(200);
    const [row] = await db().select().from(forumPosts).where(eq(forumPosts.id, made.postId));
    expect(row).toMatchObject({ body: '', bodyHtml: '', deletedAt: ctx.clock.now() });
    expect((await patch(m.browser, `/posts/${made.postId}`, { body: 'back' })).status).toBe(404);
  });

  it('lists a Member\'s own posts in a thread, for their edit and delete buttons', async () => {
    const ctx = await forumSetup(database.current);
    const a = await ctx.person();
    const b = await ctx.person();
    const made = (await (await post(a.browser, '/threads', thread())).json()) as { postId: number; threadId: number };
    ctx.later(GAP);
    await post(b.browser, `/threads/${made.threadId}/posts`, { body: 'hello' });
    const mine = (await (await a.browser.fetch(`/api/community/forum/mine?thread=${made.threadId}`)).json()) as { posts: { id: number; editable: boolean }[] };
    // Their own Markdown comes with it, for the edit box (the page only has the HTML).
    expect(mine.posts).toEqual([{ id: made.postId, editable: true, isOpener: true, body: 'Three pads near the SoC. Which is TX?', title: 'How do I find UART on this board?' }]);
  });
});

describe('reporting', () => {
  it('records a report once per reporter while it is open, never on your own post', async () => {
    const ctx = await forumSetup(database.current);
    const a = await ctx.person();
    const b = await ctx.person();
    const made = (await (await post(a.browser, '/threads', thread())).json()) as { postId: number };
    expect((await post(b.browser, `/posts/${made.postId}/report`, { reason: 'spam', note: 'Link farm' })).status).toBe(201);
    const again = await post(b.browser, `/posts/${made.postId}/report`, { reason: 'abuse' });
    expect(again.status).toBe(409);
    expect(await again.json()).toEqual({ code: 'ALREADY_REPORTED' });
    expect(await (await post(a.browser, `/posts/${made.postId}/report`, { reason: 'spam' })).json()).toEqual({ code: 'OWN_POST' });
    expect((await post(b.browser, `/posts/${made.postId}/report`, { reason: 'because' })).status).toBe(400);
    const rows = await db().select().from(forumReports).where(eq(forumReports.postId, made.postId));
    expect(rows).toEqual([expect.objectContaining({ reporterId: b.id, reason: 'spam', note: 'Link farm', resolvedAt: null })]);
  });

  it('a suspended Member can\'t report', async () => {
    const ctx = await forumSetup(database.current);
    const a = await ctx.person();
    const b = await ctx.person();
    const made = (await (await post(a.browser, '/threads', thread())).json()) as { postId: number };
    await db().insert(communitySuspensions).values({ userId: b.id, until: null, reason: 'x', actorId: null, createdAt: ctx.clock.now() });
    expect((await post(b.browser, `/posts/${made.postId}/report`, { reason: 'spam' })).status).toBe(403);
  });
});
