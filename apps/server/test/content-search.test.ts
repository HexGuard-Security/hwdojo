import { buildContent } from '@hwdojo/content';
import { fixedClock } from '@hwdojo/shared';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { eq, sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { ContentAdmin } from '../src/content/admin.ts';
import { MAX_WAIT_MS, Releases } from '../src/content/releases.ts';
import { SitePagesAdmin } from '../src/content/site-pages.ts';
import { importContent, postgresSource } from '../src/content/store.ts';
import { contentItems, contentRevisions, releases as releasesTable, users } from '../src/schema.ts';
import { tree, validTree } from './content-tree.ts';
import { useTestDatabase } from './test-database.ts';

// Search & sharing fields (spec #139, ticket #157).
const database = useTestDatabase();
const NOW = new Date('2026-12-04T09:00:00Z');
const NO_LABS = { contentSet: 'test', urls: [], paths: [], redirects: [], termsVersion: null, lessons: [], labs: [], pricing: { placeholder: true, checkoutOpen: false, plans: [] }, checkpoints: {} } as never;

beforeEach(async () => {
  const db = database.current.db;
  await db.execute(sql`truncate content_items, content_revisions, content_media, media, redirects, published_urls, content_moves, releases, release_items, site_pages restart identity cascade`);
  await db.execute(sql`delete from users where id = 'priya'`);
  await db.insert(users).values({ id: 'priya', name: 'Priya', email: 'priya@test.hwdojo.com' });
});

async function setup() {
  const dir = tree(validTree());
  const db = database.current.db;
  await importContent(db, dir, 'test', NOW);
  const clock = fixedClock(NOW);
  const content = new ContentAdmin(db, clock, dir, NO_LABS);
  const releases = new Releases(db, clock);
  const idOf = async (slug: string) => (await db.select().from(contentItems).where(eq(contentItems.slug, slug)))[0]!.id;
  /** What a content Release would build now. */
  const build = async () => {
    const media = mkdtempSync(join(tmpdir(), 'hwdojo-search-test-'));
    try {
      return (await buildContent({ contentDir: dir, contentSet: 'production', media: { dir: media, urlPrefix: '/media' }, source: await postgresSource(db, dir, 'production') })).content;
    } finally {
      rmSync(media, { recursive: true, force: true });
    }
  };
  const fieldsOf = async (id: number) => {
    const [item] = await db.select().from(contentItems).where(eq(contentItems.id, id));
    const [rev] = await db.select().from(contentRevisions).where(eq(contentRevisions.id, item!.workingRevisionId ?? item!.publishedRevisionId!));
    return rev!.fields as Record<string, unknown>;
  };
  /** Publishes and lets the content Release go live, as the worker would. */
  const publish = async (id: number) => {
    await releases.publish(id, 'priya');
    clock.advance(MAX_WAIT_MS + 1);
    await releases.runDue({ build: async () => ({ ok: true, releaseDir: '/x' }), rollback: async () => ({ ok: true }) });
  };
  return { db, dir, clock, content, releases, idOf, build, fieldsOf, publish };
}

describe('Search & sharing fields', { timeout: 60_000 }, () => {
  it('overrides change the page’s search title, description and robots; empty falls back to the defaults', async () => {
    const { content, idOf, build, fieldsOf, publish } = await setup();
    const a = await idOf('a');
    const before = (await build()).lessons.find((l) => l.slug === 'a')!;
    expect(before.search).toEqual({ title: `${before.title} · ${before.pathTitle} · hwdojo`, description: before.summary, hidden: false });

    await content.save(a, { fields: { searchTitle: 'Find the UART console', searchDescription: 'Ground, TX and RX, found with a multimeter in five minutes.', hideFromSearch: true } }, 'priya');
    await publish(a);
    expect((await build()).lessons.find((l) => l.slug === 'a')!.search).toEqual({ title: 'Find the UART console', description: 'Ground, TX and RX, found with a multimeter in five minutes.', hidden: true });

    // Cleared (Use defaults, the switch off): the keys go, and the defaults come back.
    await content.save(a, { fields: { searchTitle: null, searchDescription: '', hideFromSearch: false } }, 'priya');
    expect(await fieldsOf(a)).not.toHaveProperty('searchTitle');
    expect(await fieldsOf(a)).not.toHaveProperty('searchDescription');
    expect(await fieldsOf(a)).not.toHaveProperty('hideFromSearch');
    await publish(a);
    expect((await build()).lessons.find((l) => l.slug === 'a')!.search).toEqual(before.search);
  });

  it('the editor gets a Lesson’s Path title for its default search title', async () => {
    const { content, idOf } = await setup();
    const item = (await content.get(await idOf('a')))!;
    expect(item.pathTitle).toEqual(expect.any(String));
    expect(item.fields).toMatchObject({ searchTitle: null, searchDescription: null, hideFromSearch: null });
  });

  it('Publish warns on what the page will show: a long search title, a short description, a search title another page has', async () => {
    const { content, idOf } = await setup();
    const a = await idOf('a');
    const b = await idOf('b');
    await content.save(a, { fields: { searchTitle: 'A search title written long enough that Google is sure to cut it off' } }, 'priya');
    await content.save(b, { fields: { searchTitle: 'A search title written long enough that Google is sure to cut it off', searchDescription: 'Too short.' } }, 'priya');
    const warnings = (await content.check([a, b])).warnings.join('\n');
    expect(warnings).toMatch(/the search title \(“A search title written long enough[^”]*”\) is over 60 characters/);
    expect(warnings).toMatch(/search description is under 50 characters/);
    expect(warnings).toMatch(/another page has the same search title/);

    // Short enough, unique, with a good description: no search warnings.
    await content.save(a, { fields: { searchTitle: 'UART consoles', searchDescription: 'Find ground, TX and RX on a board and read its boot log.' } }, 'priya');
    expect((await content.check([a])).warnings).toEqual([]);
  });
});

describe('Site pages in Search & links', { timeout: 60_000 }, () => {
  it('a saved change joins the pending content Release and that build shows it; empty goes back to the default', async () => {
    const { db, clock, releases, build } = await setup();
    const site = new SitePagesAdmin(db, clock, releases);
    expect((await site.list()).map((p) => p.page)).toEqual(['home', 'paths', 'labs', 'articles', 'glossary', 'pricing']);
    expect((await build()).sitePages).toEqual({});

    const { releaseId } = await site.save('paths', { title: 'Hardware hacking Paths · hwdojo', description: null }, 'priya');
    const [pending] = await db.select().from(releasesTable).where(eq(releasesTable.id, releaseId));
    expect(pending).toMatchObject({ kind: 'content', status: 'pending', requestedBy: 'priya' });
    expect((await site.list()).find((p) => p.page === 'paths')).toMatchObject({ title: 'Hardware hacking Paths · hwdojo', description: null, changedBy: 'Priya' });
    expect((await build()).sitePages).toEqual({ paths: { title: 'Hardware hacking Paths · hwdojo' } });

    // A second change before it runs joins the same Release.
    expect((await site.save('paths', { title: '  ', description: null }, 'priya')).releaseId).toBe(releaseId);
    expect((await build()).sitePages).toEqual({});
  });
});
