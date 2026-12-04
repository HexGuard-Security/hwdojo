import { fixedClock } from '@hwdojo/shared';
import { eq, sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { ContentAdmin } from '../src/content/admin.ts';
import { externalLinks, LinkChecker, USER_AGENT } from '../src/content/link-check.ts';
import { Releases } from '../src/content/releases.ts';
import { importContent } from '../src/content/store.ts';
import { Counting } from '../src/metrics/counting.ts';
import { contentItems, contentRevisions, dailyCounters, redirects } from '../src/schema.ts';
import { lessonMd, tree, validTree } from './content-tree.ts';
import { useTestDatabase } from './test-database.ts';

// Broken links and missing pages (spec #139, ticket #159).
const database = useTestDatabase();
const NOW = new Date('2026-12-07T05:00:00Z');
const NO_LABS = { contentSet: 'test', urls: [], paths: [], redirects: [], termsVersion: null, lessons: [], labs: [], pricing: { placeholder: true, checkoutOpen: false, plans: [] }, checkpoints: {} } as never;

beforeEach(async () => {
  const db = database.current.db;
  await db.execute(sql`truncate content_items, content_revisions, content_media, media, releases, release_items, redirects, published_urls, content_moves, broken_links restart identity cascade`);
  await db.execute(sql`delete from daily_counters where metric = 'not_found'`);
  await db.execute(sql`delete from app_meta where key like 'link-check:%'`);
});

describe('finding links', () => {
  it('takes links to other sites from Markdown, without trailing punctuation or our own site', () => {
    const md = 'See [the datasheet](https://example.com/ds.pdf), <https://b.example/x>, and https://c.example/y.\n\n[ref]: https://d.example/z_(v2)\n\n[ours](https://hwdojo.com/paths) [lesson](lesson:p/a)';
    expect(externalLinks(md)).toEqual(['https://example.com/ds.pdf', 'https://b.example/x', 'https://c.example/y', 'https://d.example/z_(v2)']);
  });
});

describe('the weekly link check', { timeout: 60_000 }, () => {
  async function setup() {
    const a = lessonMd('Read [one](https://slow.example/1), [two](https://slow.example/2) and [three](https://slow.example/3).', { title: 'Lesson A' });
    const b = lessonMd('Also [gone](https://gone.example/x), [one](https://slow.example/1) and [dns](https://nowhere.example/).', { title: 'Lesson B' });
    const dir = tree(validTree({ 'paths/p/lessons/a/index.md': a, 'paths/p/lessons/b/index.md': b }));
    const db = database.current.db;
    await importContent(db, dir, 'test', NOW);
    const clock = fixedClock(NOW);
    return { db, dir, clock, checker: new LinkChecker(db, clock), content: new ContentAdmin(db, clock, dir, NO_LABS), releases: new Releases(db, clock) };
  }

  /** A pretend Internet that records every request and checks no site gets two at once. */
  function web(answers: Record<string, number | 'timeout' | 'dns'>) {
    const calls: { method: string; url: string; ua: string }[] = [];
    const busy = new Set<string>();
    let overlapped = false;
    const doFetch = (async (input: string, init: RequestInit) => {
      const host = new URL(input).host;
      if (busy.has(host)) overlapped = true;
      busy.add(host);
      calls.push({ method: String(init.method), url: input, ua: (init.headers as Record<string, string>)['user-agent']! });
      await new Promise((r) => setTimeout(r, 2));
      busy.delete(host);
      const a = answers[input] ?? 200;
      if (a === 'timeout') throw Object.assign(new Error('timed out'), { name: 'TimeoutError' });
      if (a === 'dns') throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ENOTFOUND' } });
      if (a === 405 && init.method === 'GET') return new Response(null, { status: 200 });
      return new Response(null, { status: a, statusText: a === 404 ? 'Not Found' : '' });
    }) as unknown as typeof fetch;
    return { doFetch, calls, overlapped: () => overlapped };
  }

  it('asks each link once, one at a time per site with a pause, and records only failures, without touching content', async () => {
    const { db, checker } = await setup();
    const before = await db.select({ id: contentRevisions.id, body: contentRevisions.body }).from(contentRevisions).orderBy(contentRevisions.id);
    const net = web({ 'https://slow.example/2': 404, 'https://gone.example/x': 'timeout', 'https://nowhere.example/': 'dns', 'https://slow.example/3': 405 });
    const sleeps: number[] = [];
    const result = await checker.run({ fetch: net.doFetch, perHostDelayMs: 1500, sleep: async (ms) => void sleeps.push(ms) });

    expect(result).toEqual({ links: 5, broken: 3, sites: 3 });
    expect(net.overlapped()).toBe(false);
    // slow.example has three links: two pauses between them.
    expect(sleeps).toEqual([1500, 1500]);
    expect(net.calls.every((c) => c.ua === USER_AGENT)).toBe(true);
    // HEAD refused (405): asked again with GET, which worked.
    expect(net.calls.filter((c) => c.url === 'https://slow.example/3').map((c) => c.method)).toEqual(['HEAD', 'GET']);

    const report = await checker.report();
    expect(report.lastRun).toBe(NOW.toISOString());
    expect(report.links.map((l) => [l.page.url, l.url, l.error])).toEqual(
      expect.arrayContaining([
        ['/paths/p/a', 'https://slow.example/2', '404 Not Found'],
        ['/paths/p/b', 'https://gone.example/x', 'timed out after 15 s'],
        ['/paths/p/b', 'https://nowhere.example/', 'the site couldn’t be found'],
      ]),
    );
    expect(report.links).toHaveLength(3);
    expect(await db.select({ id: contentRevisions.id, body: contentRevisions.body }).from(contentRevisions).orderBy(contentRevisions.id)).toEqual(before);
  });

  it('keeps when a failure was first seen; a link that works again leaves the list', async () => {
    const { checker, clock } = await setup();
    await checker.run({ fetch: web({ 'https://slow.example/2': 404, 'https://gone.example/x': 500 }).doFetch, sleep: async () => undefined });
    clock.advance(7 * 86_400_000);
    await checker.run({ fetch: web({ 'https://slow.example/2': 404 }).doFetch, sleep: async () => undefined });
    const links = (await checker.report()).links;
    expect(links.map((l) => [l.url, l.firstSeen, l.lastSeen])).toEqual([['https://slow.example/2', NOW.toISOString(), new Date(NOW.getTime() + 7 * 86_400_000).toISOString()]]);
  });

  it('checks Published pages only: a Draft’s or unpublished change’s links wait for Publish', async () => {
    const { db, checker, content } = await setup();
    const [a] = await db.select().from(contentItems).where(eq(contentItems.slug, 'a'));
    await content.save(a!.id, { body: 'Only [new](https://new.example/) here.' }, null as never);
    const net = web({});
    await checker.run({ fetch: net.doFetch, sleep: async () => undefined });
    expect(net.calls.some((c) => c.url.includes('new.example'))).toBe(false);
  });
});

describe('missing pages', () => {
  it('counts a page that wasn’t found by its path and day only; API calls, posts and prefetches don’t count', async () => {
    const db = database.current.db;
    const clock = fixedClock(NOW);
    const counting = new Counting(db, clock, 'https://hwdojo.com');
    const req = (method = 'GET', headers: Record<string, string> = {}) => new Request('https://hwdojo.com/x', { method, headers: { 'user-agent': 'Mozilla/5.0', 'x-forwarded-for': '203.0.113.9', referer: 'https://elsewhere.example/', ...headers } });
    await counting.notFound(req(), '/paths/old-uart/');
    await counting.notFound(req(), '/paths/old-uart');
    await counting.notFound(req('POST'), '/paths/old-uart');
    await counting.notFound(req(), '/api/nope');
    await counting.notFound(req('GET', { 'sec-purpose': 'prefetch' }), '/paths/old-uart');
    clock.advance(86_400_000);
    await counting.notFound(req(), '/paths/old-uart');
    await counting.notFound(req(), '/wp-login.php');

    const rows = await db.select().from(dailyCounters).where(eq(dailyCounters.metric, 'not_found')).orderBy(dailyCounters.day, dailyCounters.key);
    // Nothing but the day, the path and a count: no address, referrer or agent anywhere.
    expect(rows).toEqual([
      { day: '2026-12-07', metric: 'not_found', key: '/paths/old-uart', count: 2 },
      { day: '2026-12-08', metric: 'not_found', key: '/paths/old-uart', count: 1 },
      { day: '2026-12-08', metric: 'not_found', key: '/wp-login.php', count: 1 },
    ]);
    expect(await counting.missingPages()).toEqual([
      { path: '/paths/old-uart', count: 3, lastDay: '2026-12-08' },
      { path: '/wp-login.php', count: 1, lastDay: '2026-12-08' },
    ]);
    // One with a redirect now is dealt with; old counts age out.
    await db.insert(redirects).values({ from: '/paths/old-uart', to: '/paths', kind: 'manual', reason: 'x' });
    expect((await counting.missingPages()).map((p) => p.path)).toEqual(['/wp-login.php']);
    clock.advance(91 * 86_400_000);
    expect(await counting.deleteOldMissing()).toBe(3);
  });
});
