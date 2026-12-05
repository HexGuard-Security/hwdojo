import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fixedClock } from '@hwdojo/shared';
import { eq, sql } from 'drizzle-orm';
import sharp from 'sharp';
import { beforeEach, describe, expect, it } from 'vitest';
import { ContentAdmin } from '../src/content/admin.ts';
import { copyContent, peopleIn } from '../src/content/copy-content.ts';
import { MediaStore } from '../src/content/media.ts';
import { MAX_WAIT_MS, Releases } from '../src/content/releases.ts';
import { ContentReviews } from '../src/content/reviews.ts';
import { importContent } from '../src/content/store.ts';
import { contentComments, contentItems, contentRevisions, media, redirects, users } from '../src/schema.ts';
import { lessonMd, tree, validTree } from './content-tree.ts';
import { useTestDatabase } from './test-database.ts';

// Staging gets production's content (spec #139, ticket #161). Two databases: "production" and "staging".
const prod = useTestDatabase();
const staging = useTestDatabase();
const NOW = new Date('2026-12-05T09:00:00Z');
const NO_LABS = { contentSet: 'test', urls: [], paths: [], redirects: [], termsVersion: null, lessons: [], labs: [], pricing: { placeholder: true, checkoutOpen: false, plans: [] }, checkpoints: {} } as never;
const ok = { build: async () => ({ ok: true as const, releaseDir: '/x' }), rollback: async () => ({ ok: true as const }) };

beforeEach(async () => {
  for (const d of [prod, staging]) {
    await d.current.db.execute(sql`truncate content_items, content_revisions, content_media, media, releases, release_items, redirects, published_urls, content_moves, site_pages restart identity cascade`);
    await d.current.db.execute(sql`delete from users where id = 'ed-1'`);
    await d.current.db.insert(users).values({ id: 'ed-1', name: 'Eve', email: 'eve@test.hwdojo.com', role: 'editor' });
  }
});

describe('copying production’s content to staging', { timeout: 120_000 }, () => {
  it('copies items, every Revision and the media they use, with nobody in it; staging’s Fixtures stay; rerunning is safe', async () => {
    const clock = fixedClock(NOW);
    const prodMedia = mkdtempSync(join(tmpdir(), 'hwdojo-prod-media-'));
    const stagingMedia = mkdtempSync(join(tmpdir(), 'hwdojo-staging-media-'));

    // Production: real content (no Fixtures), with an image, unpublished changes, a comment and a redirect.
    const p = prod.current.db;
    const dir = tree(validTree({ 'paths/p/lessons/a/index.md': lessonMd('Live words.', { title: 'Lesson A' }) }));
    await importContent(p, dir, 'production', NOW);
    const store = new MediaStore(p, clock, prodMedia);
    const content = new ContentAdmin(p, clock, dir, NO_LABS, store);
    const releases = new Releases(p, clock);
    const [a] = await p.select().from(contentItems).where(eq(contentItems.slug, 'a'));
    const up = await store.upload(await sharp({ create: { width: 30, height: 20, channels: 3, background: '#2a6' } }).png().toBuffer(), 'board.png', 'ed-1');
    if (typeof up === 'string') throw new Error(up);
    await content.attach(a!.id, up.sha256, 'ed-1');
    await content.save(a!.id, { body: 'Unpublished words, with ![A board](./board.png).\n' }, 'ed-1');
    await new ContentReviews(p, clock, { send: async () => undefined }, 'https://hwdojo.com').ask(a!.id, 'ed-1', 'Please look');
    await p.insert(redirects).values({ from: '/paths/old', to: '/paths/p', kind: 'manual', reason: 'Renamed', createdBy: 'ed-1' });
    const draft = await content.createDraft({ kind: 'article', title: 'A Draft Article' }, 'ed-1');
    if (typeof draft === 'string') throw new Error(draft);
    await releases.request('ed-1');
    clock.advance(MAX_WAIT_MS + 1);
    while ((await releases.runDue(ok)) !== 'idle');

    // Staging: its Fixtures, and some older real content that the copy replaces.
    const s = staging.current.db;
    // (Seeded through the test set: staging no longer imports Fixtures, but the copy must leave any it finds.)
    await importContent(s, tree(validTree({ 'fixtures/paths/fx/path.md': '---\ntitle: Fixture Path\nlevel: CHH\nsummary: S.\nstatus: published\nmodules:\n  - slug: m\n    title: M\n    items:\n      - lesson: f\n---\nIntro.\n', 'fixtures/paths/fx/lessons/f/index.md': lessonMd('Fixture.', { title: 'Fixture Lesson' }), 'paths/p/lessons/stale/index.md': lessonMd('Stale.', { title: 'Stale' }) })), 'test', NOW);

    const report = await copyContent(p, s, { fromMedia: prodMedia, toMedia: stagingMedia, now: NOW });
    expect(report).toMatchObject({ items: 4, media: 1, files: 1, redirects: 1 });
    const copied = await s.select().from(contentItems).orderBy(contentItems.fixture, contentItems.slug);
    expect(copied.map((i) => [i.slug, i.fixture])).toEqual([
      ['a', false],
      ['a-draft-article', false],
      ['b', false],
      ['p', false],
      ['f', true],
      ['fx', true],
    ]);
    // Published words and unpublished changes both come across.
    const [ca] = copied.filter((i) => i.slug === 'a');
    const [working] = await s.select().from(contentRevisions).where(eq(contentRevisions.id, ca!.workingRevisionId!));
    expect(working!.body).toContain('Unpublished words');
    expect(new MediaStore(s, clock, stagingMedia).pathOf(up.sha256)).toBeTruthy();
    expect(await new MediaStore(s, clock, stagingMedia).read(up.sha256)).not.toBeNull();
    // Nothing personal: no authors, uploaders or reviewers, no comments, no Accounts.
    expect(await peopleIn(s)).toBe(0);
    expect((await s.select().from(media))[0]!.uploadedBy).toBeNull();
    expect(await s.select().from(contentComments)).toEqual([]);
    expect((await s.select().from(users)).map((u) => u.id)).toEqual(['ed-1']);

    // Again: the same result.
    await copyContent(p, s, { fromMedia: prodMedia, toMedia: stagingMedia, now: NOW });
    expect((await s.select().from(contentItems)).length).toBe(6);
    expect((await s.select().from(redirects)).length).toBe(1);
  });

  it('Fixtures are imported into test databases only; a staging import removes any left from earlier builds', async () => {
    const files = validTree({ 'fixtures/paths/fx/path.md': '---\ntitle: Fixture Path\nlevel: CHH\nsummary: S.\nstatus: draft\nmodules:\n  - slug: m\n    title: M\n    items:\n      - lesson: f\n---\nIntro.\n', 'fixtures/paths/fx/lessons/f/index.md': lessonMd('Fixture.', { status: 'draft' }) });
    await importContent(prod.current.db, tree(files), 'production', NOW);
    expect(await prod.current.db.select().from(contentItems).where(eq(contentItems.fixture, true))).toEqual([]);
    // Earlier builds put Fixtures into staging; the next staging import takes them out, addresses and all.
    await importContent(staging.current.db, tree(files), 'test', NOW);
    expect((await staging.current.db.select().from(contentItems).where(eq(contentItems.fixture, true))).map((i) => i.slug).sort()).toEqual(['f', 'fx']);
    expect(await importContent(staging.current.db, tree(files), 'staging', NOW)).toMatchObject({ fixturesRemoved: 2 });
    expect(await staging.current.db.select().from(contentItems).where(eq(contentItems.fixture, true))).toEqual([]);
    expect(await importContent(staging.current.db, tree(files), 'staging', NOW)).not.toHaveProperty('fixturesRemoved');
  });
});
