import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { forumPosts, forumThreads } from '../src/schema.ts';
import { HW101_URL } from './auth-harness.ts';
import { renderMarkdown } from '../src/community/markdown.ts';
import { forumSetup, GAP, post, thread } from './forum-helpers.ts';
import { useTestDatabase } from './test-database.ts';

// The forum's pages, rendered per request into the hw101 shell (plan 3a, task 5; ADR 0010).
const database = useTestDatabase();
const db = () => database.current.db;

async function setup() {
  const ctx = await forumSetup(database.current);
  const get = (path: string) => ctx.app.request(path, { headers: { host: 'hw101.localhost' } });
  const html = async (path: string) => {
    const res = await get(path);
    if (res.status !== 200) throw new Error(`${path}: ${res.status}`);
    return res.text();
  };
  return { ...ctx, get, html };
}

describe('/forum', () => {
  it('lists the categories and the latest threads, the same for everyone, cached briefly', async () => {
    const c = await setup();
    const a = await c.person();
    await post(a.browser, '/threads', thread('Glitching the village badge', 'It resets at 2.1 V'));
    const res = await c.get('/forum');
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('public, max-age=0, s-maxage=30');
    expect(res.headers.get('set-cookie')).toBeNull();
    const html = await res.text();
    expect(html).toContain('<title>Forum · HW101</title>');
    expect(html).toContain(`<link rel="canonical" href="${HW101_URL}/forum">`);
    for (const name of ['Start here', 'Badges &amp; villages', 'Teardowns &amp; projects', 'Help', 'Talks &amp; write-ups', 'Off topic']) expect(html).toContain(name);
    expect(html).toMatch(/href="\/forum\/t\/\d+-glitching-the-village-badge"/);
    expect(html).toContain(`@${a.handle}`);
    expect(html).not.toContain(a.email);
    expect(html).toContain('href="/forum/new"');
  });
});

describe('a category', () => {
  it('lists its threads by latest post, 30 a page', async () => {
    const c = await setup();
    const a = await c.person();
    await post(a.browser, '/threads', thread('Where do I start with UART?', 'New here', 'start-here'));
    c.later(GAP);
    await post(a.browser, '/threads', thread('Off topic: favourite solder?', 'Tin-lead or not', 'off-topic'));
    const html = await c.html('/forum/start-here');
    expect(html).toContain('<title>Start here · Forum · HW101</title>');
    expect(html).toContain('Where do I start with UART?');
    expect(html).not.toContain('favourite solder');
    expect(html).toContain('href="/forum/new?category=start-here"');
    expect((await c.get('/forum/no-such-category')).status).toBe(404);
    expect((await c.get('/forum/start-here?page=9')).status).toBe(404);
  });

  it('has one address: uppercase is moved to lowercase, keeping the page', async () => {
    const c = await setup();
    const res = await c.get('/forum/Start-Here?page=1');
    expect(res.status).toBe(301);
    expect(res.headers.get('location')).toBe('/forum/start-here?page=1');
    expect((await c.get('/forum/No-Such')).status).toBe(404);
  });

  it('counts only threads people can see', async () => {
    const c = await setup();
    const a = await c.person();
    const count = async () => Number(/href="\/forum\/talks-and-write-ups">[\s\S]*?<p class="meta">(\d+) threads?<\/p>/.exec(await c.html('/forum'))?.[1]);
    const before = await count();
    const t = (await (await post(a.browser, '/threads', thread('A talk about fault injection', 'Slides soon', 'talks-and-write-ups'))).json()) as { postId: number };
    expect(await count()).toBe(before + 1);
    await db().update(forumPosts).set({ hiddenAt: c.clock.now() }).where(eq(forumPosts.id, t.postId));
    expect(await count()).toBe(before);
  });
});

describe('a thread', () => {
  it('shows the opener and replies in order, with authors, times and edit marks', async () => {
    const c = await setup();
    const a = await c.person();
    const b = await c.person();
    const t = (await (await post(a.browser, '/threads', thread('Reading an SPI flash in circuit', 'Use a **clip**.'))).json()) as { threadId: number; slug: string; url: string };
    c.later(GAP);
    await post(b.browser, `/threads/${t.threadId}/posts`, { body: 'Mind the 3.3 V rail.' });
    const res = await c.get(t.url);
    expect(res.headers.get('cache-control')).toBe('public, max-age=0, s-maxage=30');
    const html = await res.text();
    expect(html).toContain('<title>Reading an SPI flash in circuit · HW101</title>');
    expect(html).toContain(`<link rel="canonical" href="${HW101_URL}${t.url}">`);
    expect(html).toContain('<meta name="description" content="Use a clip.">');
    expect(html).toContain(`data-thread="${t.threadId}"`);
    expect(html).toContain('<strong>clip</strong>');
    expect(html.indexOf('Use a')).toBeLessThan(html.indexOf('Mind the 3.3 V rail'));
    expect(html).toContain(`href="/u/${b.handle}"`);
    expect(html).toMatch(/<time datetime="2026-12-01T10:00:\d\dZ">1 Dec 2026<\/time>/);
    expect(html).not.toContain(a.email);
  });

  it('has one address: a wrong or missing slug moves to the right one, keeping the page', async () => {
    const c = await setup();
    const a = await c.person();
    const t = (await (await post(a.browser, '/threads', thread('Address test thread title'))).json()) as { threadId: number; url: string };
    for (const path of [`/forum/t/${t.threadId}`, `/forum/t/${t.threadId}-wrong`]) {
      const res = await c.get(path);
      // Not for good: the title, and so the address, can change back.
      expect(res.status, path).toBe(302);
      expect(res.headers.get('cache-control')).toBe('no-cache');
      expect(res.headers.get('location')).toBe(t.url);
    }
    expect((await c.get(`/forum/t/${t.threadId}-wrong?page=1`)).headers.get('location')).toBe(`${t.url}?page=1`);
    expect((await c.get('/forum/t/999999-nothing')).status).toBe(404);
    expect((await c.get('/forum/t/abc')).status).toBe(404);
    expect((await c.get(`${t.url}?page=2`)).status).toBe(404);
  });

  it('shows hidden, deleted and departed posts for what they are, never their text', async () => {
    const c = await setup();
    const a = await c.person();
    const b = await c.person();
    const t = (await (await post(a.browser, '/threads', thread('Hidden opener thread title', 'secret-spam-words'))).json()) as { threadId: number; postId: number; url: string };
    c.later(GAP);
    const r = (await (await post(b.browser, `/threads/${t.threadId}/posts`, { body: 'deleted-reply-words' })).json()) as { url: string };
    const replyId = Number(r.url.split('#post-')[1]);
    await b.browser.fetch(`/api/community/forum/posts/${replyId}`, { method: 'DELETE' });
    await db().update(forumPosts).set({ hiddenAt: c.clock.now() }).where(eq(forumPosts.id, t.postId));
    const html = await c.html(`/forum/t/${t.threadId}`);
    expect(html).not.toContain('secret-spam-words');
    expect(html).not.toContain('Hidden opener thread title');
    expect(html).toContain('A hidden thread');
    expect(html).toContain('Hidden by a moderator.');
    expect(html).toContain('This post was deleted.');
    // Nobody can reply to it.
    expect(html).not.toContain('data-reply-slot');
    // A hidden opener keeps the thread out of the lists.
    expect(await c.html('/forum')).not.toContain('Hidden opener thread title');
    expect(await c.html('/forum/help')).not.toContain('Hidden opener thread title');
  });

  it('never shows a hidden thread\'s title, not even in its address', async () => {
    const c = await setup();
    const a = await c.person();
    const t = (await (await post(a.browser, '/threads', thread('Buy cheap pills at spam dot com', 'spam'))).json()) as { threadId: number; postId: number; url: string };
    await db().update(forumPosts).set({ hiddenAt: c.clock.now() }).where(eq(forumPosts.id, t.postId));
    for (const path of [t.url, `/forum/t/${t.threadId}-anything`]) {
      const res = await c.get(path);
      expect(res.status, path).toBe(302);
      expect(res.headers.get('location')).toBe(`/forum/t/${t.threadId}`);
    }
    const res = await c.get(`/forum/t/${t.threadId}`);
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).not.toMatch(/buy-cheap-pills|Buy cheap pills/i);
    expect(html).toContain(`<link rel="canonical" href="${HW101_URL}/forum/t/${t.threadId}">`);
  });

  it('says when it is locked', async () => {
    const c = await setup();
    const a = await c.person();
    const t = (await (await post(a.browser, '/threads', thread('A thread to be locked'))).json()) as { threadId: number; url: string };
    await db().update(forumThreads).set({ lockedAt: c.clock.now() }).where(eq(forumThreads.id, t.threadId));
    const html = await c.html(t.url);
    expect(html).toContain('This thread is locked');
    expect(html).toContain('data-locked');
  });

  it('escapes titles', async () => {
    const c = await setup();
    const a = await c.person();
    const t = (await (await post(a.browser, '/threads', thread('<script>x</script> in a title'))).json()) as { url: string };
    const html = await c.html(t.url);
    expect(html).toContain('&lt;script&gt;x&lt;/script&gt; in a title');
    expect(html).not.toContain('<script>x');
  });

  it('pages replies 50 at a time', async () => {
    const c = await setup();
    const a = await c.person();
    const t = (await (await post(a.browser, '/threads', thread('A very long thread here', 'opener'))).json()) as { threadId: number; url: string };
    const now = c.clock.now();
    await db()
      .insert(forumPosts)
      .values(Array.from({ length: 55 }, (_, i) => ({ threadId: t.threadId, authorId: a.id, body: `r${i}`, bodyHtml: `<p>reply-${i}-end</p>`, createdAt: new Date(now.getTime() + i * 1000) })));
    const first = await c.html(t.url);
    expect(first).toContain('reply-48-end');
    expect(first).not.toContain('reply-49-end');
    expect(first).toContain(`href="${t.url}?page=2"`);
    const second = await c.html(`${t.url}?page=2`);
    expect(second).toContain('reply-49-end');
    expect(second).toContain('reply-54-end');
  });
});

describe('search', () => {
  it('finds visible posts and titles, never hidden or deleted text, with escaped snippets, kept out of search engines', async () => {
    const c = await setup();
    const a = await c.person();
    await post(a.browser, '/threads', thread('Bypassing secure boot on the badge', 'The <b>bootloader</b> trusts a fuse'));
    c.later(GAP);
    const h = (await (await post(a.browser, '/threads', thread('Another thread about bootloaders', 'hidden bootloader words'))).json()) as { postId: number };
    await db().update(forumPosts).set({ hiddenAt: c.clock.now() }).where(eq(forumPosts.id, h.postId));
    const res = await c.get('/forum/search?q=bootloader');
    expect(res.status).toBe(200);
    expect(res.headers.get('x-robots-tag')).toContain('noindex');
    const html = await res.text();
    expect(html).toContain('Bypassing secure boot on the badge');
    expect(html).not.toContain('Another thread about bootloaders');
    expect(html).toContain('<mark>bootloader</mark>');
    expect(html).not.toContain('<b>bootloader');
    expect(html).toContain('value="bootloader"');
    const empty = await c.html('/forum/search');
    expect(empty).toContain('name="q"');
    const nothing = await c.html('/forum/search?q=%22%3Cscript%3E');
    expect(nothing).toContain('No posts match');
    expect(nothing).not.toContain('<script>');
  });

  it('shows the 20 best threads, each once, with its snippet', async () => {
    const c = await setup();
    const a = await c.person();
    const word = `zqx${Date.now()}`;
    const now = c.clock.now();
    const { html } = await renderMarkdown(`about ${word} here`);
    const made = await db().insert(forumThreads).values(Array.from({ length: 25 }, (_, i) => ({ category: 'help', title: `Search thread number ${i}`, slug: `search-thread-number-${i}`, authorId: a.id, createdAt: now, lastPostAt: now }))).returning({ id: forumThreads.id });
    await db().insert(forumPosts).values(made.flatMap(({ id }) => [true, false].map((isOpener) => ({ threadId: id, authorId: a.id, isOpener, body: `about ${word} here`, bodyHtml: html, createdAt: now }))));
    // The oldest thread says it most: best beats newest.
    await db().update(forumPosts).set({ body: `${word} ${word} ${word} ${word}` }).where(eq(forumPosts.threadId, made[0]!.id));
    const page = await c.html(`/forum/search?q=${word}`);
    expect(/\/forum\/t\/(\d+)/.exec(page.slice(page.indexOf('class="results"')))?.[1]).toBe(String(made[0]!.id));
    expect(page.match(/<li class="result">/g)).toHaveLength(20);
    for (const result of page.split('<li class="result">').slice(1)) expect(result).toContain(`<mark>${word}</mark>`);
    expect(new Set(page.match(/\/forum\/t\/\d+/g)).size).toBe(20);
  });
});

describe('the latest threads, for the home page', () => {
  it('are the 5 newest by last post, as JSON anyone can read', async () => {
    const c = await setup();
    const a = await c.person();
    for (let i = 0; i < 6; i += 1) {
      c.later(GAP);
      await post(a.browser, '/threads', thread(`Recent thread number ${i}`));
      c.later(24 * 60 * 60 * 1000);
    }
    const res = await c.get('/api/community/forum/recent');
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('public, max-age=0, s-maxage=30');
    const body = (await res.json()) as { threads: { title: string; url: string; category: string; replies: number; lastPostAt: string }[] };
    expect(body.threads.map((t) => t.title)).toEqual([5, 4, 3, 2, 1].map((i) => `Recent thread number ${i}`));
    expect(body.threads[0]?.url).toMatch(/^\/forum\/t\/\d+-recent-thread-number-5$/);
  });
});

describe('a profile', () => {
  it('lists the Member\'s threads', async () => {
    const c = await setup();
    const a = await c.person();
    await post(a.browser, '/threads', thread('My teardown of a smart plug'));
    const html = await c.html(`/u/${a.handle}`);
    expect(html).toContain('My teardown of a smart plug');
  });
});
