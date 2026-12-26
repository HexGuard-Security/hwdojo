import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { buildContent, type ContentSet, filesSource, secretsOf } from '@hwdojo/content';
import { eq, sql } from 'drizzle-orm';
import sharp from 'sharp';
import { beforeEach, describe, expect, it } from 'vitest';
import { draftLeaks, importContent, postgresSource } from '../src/content/store.ts';
import { contentItems, contentRevisions, media } from '../src/schema.ts';
import { lessonMd, oneModule, pathMd, tree, validTree } from './content-tree.ts';
import { useTestDatabase } from './test-database.ts';

// Paths and Lessons live in Postgres (spec #139, ticket #142).
const database = useTestDatabase();
const NOW = new Date('2026-12-04T09:00:00Z');
const REPO_CONTENT = resolve(import.meta.dirname, '../../../content');

beforeEach(async () => {
  await database.current.db.execute(sql`truncate content_items, content_revisions, content_media, media, redirects, published_urls, content_moves restart identity cascade`);
});

/** Builds `contentDir` for `set` from the files, and again from Postgres after importing it. */
async function bothWays(contentDir: string, set: ContentSet) {
  const mediaDir = () => mkdtempSync(join(tmpdir(), 'hwdojo-media-'));
  const filesMedia = mediaDir();
  const dbMedia = mediaDir();
  const files = await buildContent({ contentDir, contentSet: set, media: { dir: filesMedia, urlPrefix: '/media' }, source: filesSource(contentDir, set, { withholdDrafts: true }) });
  await importContent(database.current.db, contentDir, set, NOW);
  const fromDb = await buildContent({ contentDir, contentSet: set, media: { dir: dbMedia, urlPrefix: '/media' }, source: await postgresSource(database.current.db, contentDir, set) });
  return { files, fromDb, media: [readdirSync(filesMedia).sort(), readdirSync(dbMedia).sort()] };
}

describe("today's content, through Postgres", { timeout: 120_000 }, () => {
  for (const set of ['production', 'staging', 'test'] as const) {
    it(`builds byte-identically to the content files (${set})`, async () => {
      const { files, fromDb, media } = await bothWays(REPO_CONTENT, set);
      expect(JSON.stringify(fromDb.content, null, 1)).toBe(JSON.stringify(files.content, null, 1));
      expect(JSON.stringify(fromDb.manifest, null, 1)).toBe(JSON.stringify(files.manifest, null, 1));
      expect(media[1]).toEqual(media[0]);
      expect(fromDb.warnings).toEqual(files.warnings);
    });
  }

  it.each(['test', 'production'] as const)('builds without the real Path and Lesson files (%s)', async (set) => {
    const db = database.current.db;
    const answer = 'synthetic-console-code';
    const contentDir = tree(
      validTree({
        'paths/p/lessons/a/index.md': lessonMd('![Console pins](./pins.png)', { title: 'Lesson A' }),
        'paths/p/lessons/a/checkpoint.yaml': `questions:\n  - id: code\n    kind: short\n    prompt: What code appears?\n    accepted: [${answer}]\n    explanation: Read the console.\n`,
        'fixtures/catalogue.yaml': 'CHH:\n  - fx\n',
        'fixtures/paths/fx/path.md': pathMd({ title: 'Fixture Path', modules: oneModule('one') }),
        'fixtures/paths/fx/lessons/one/index.md': lessonMd('Fixture words.', { title: 'Fixture Lesson' }),
      }),
    );
    try {
      const png = await sharp({ create: { width: 80, height: 60, channels: 3, background: '#2a6' } }).png().toBuffer();
      writeFileSync(join(contentDir, 'paths/p/lessons/a/pins.png'), png);
      const build = async (source: ReturnType<typeof filesSource>) => {
        const dir = mkdtempSync(join(contentDir, 'media-'));
        const result = await buildContent({ contentDir, contentSet: set, media: { dir, urlPrefix: '/media' }, source });
        const media = readdirSync(dir).sort().map((name) => ({ name, bytes: readFileSync(join(dir, name)) }));
        return { content: result.content, manifest: result.manifest, media };
      };
      const before = await build(filesSource(contentDir, set, { withholdDrafts: true }));
      // Include Fixtures in the database so production must filter them out.
      await importContent(db, contentDir, 'test', NOW);
      rmSync(join(contentDir, 'paths/p'), { recursive: true });

      const after = await build(await postgresSource(db, contentDir, set));
      expect(after).toEqual(before);
      expect(after.media.length).toBeGreaterThan(0);
      expect(after.content.lessons.find((l) => l.slug === 'a')?.html).toContain('/media/');
      expect(JSON.stringify(after.manifest.checkpoints)).toContain(answer);
      expect(JSON.stringify(after.content)).not.toContain(answer);
      expect(after.manifest.urls).toContain('/paths/p');
      expect(after.manifest.urls.includes('/paths/fx')).toBe(set === 'test');
      expect(after.manifest.urls.includes('/paths/fx/one')).toBe(set === 'test');
      expect(JSON.stringify(after.content).includes('Fixture words.')).toBe(set === 'test');
    } finally {
      rmSync(contentDir, { recursive: true, force: true });
    }
  });

  it.each(['production', 'test'] as const)('re-imports after retiring the root catalogue and Paths (%s)', async (set) => {
    const db = database.current.db;
    const fixtureLesson = 'fixtures/paths/fx/lessons/one/index.md';
    const dir = tree(validTree({
      'catalogue.yaml': 'CHH: [q, p]',
      'paths/q/path.md': pathMd({ title: 'Second Path', modules: oneModule('c') }),
      'paths/q/lessons/c/index.md': lessonMd('Third.', { title: 'Lesson C' }),
      'fixtures/catalogue.yaml': 'CHH: [fx]',
      'fixtures/paths/fx/path.md': pathMd({ title: 'Fixture Path', modules: oneModule('one') }),
      [fixtureLesson]: lessonMd('Fixture words.', { title: 'Fixture Lesson' }),
    }));
    const options = { contentDir: dir, contentSet: set, media: { dir: join(dir, 'output'), urlPrefix: '/media' } };
    const build = async () => buildContent({ ...options, source: await postgresSource(db, dir, set) });
    const rows = async () => ({
      items: await db.select().from(contentItems).orderBy(contentItems.id),
      revisions: await db.select().from(contentRevisions).orderBy(contentRevisions.id),
    });
    try {
      await importContent(db, dir, set, NOW);
      const before = await build();
      const stored = await rows();
      rmSync(join(dir, 'paths'), { recursive: true });
      rmSync(join(dir, 'catalogue.yaml'));
      await expect(buildContent(options)).rejects.toThrow('catalogue.yaml: missing');

      for (let run = 1; run <= 2; run++) {
        expect(await importContent(db, dir, set, new Date(NOW.getTime() + run * 1000))).toMatchObject({ imported: 0, fixturesSynced: 0, differs: [] });
        expect(await rows()).toEqual(stored);
        const after = await build();
        expect(after.content).toEqual(before.content);
        expect(after.manifest).toEqual(before.manifest);
        expect(after.content.catalogue.flatMap((level) => level.paths.map((p) => p.slug))).toEqual(set === 'test' ? ['q', 'p', 'fx'] : ['q', 'p']);
      }
      if (set === 'test') {
        writeFileSync(join(dir, fixtureLesson), lessonMd('Changed fixture words.', { title: 'Fixture Lesson' }));
        expect(await importContent(db, dir, set, NOW)).toMatchObject({ fixturesSynced: 1 });
        expect((await build()).content.lessons.find((l) => l.slug === 'one')?.html).toContain('Changed fixture words.');
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  for (const set of ['production', 'test'] as const) {
    it.each(['paths', 'catalogue.yaml'])('refuses a missing %s before writing (' + set + ')', async (missing) => {
      const db = database.current.db;
      const dir = tree(validTree());
      try {
        rmSync(join(dir, missing), { recursive: true });
        await expect(importContent(db, dir, set, NOW)).rejects.toThrow(missing + ' missing alongside');
        expect(await db.select().from(contentItems)).toEqual([]);
        expect(await db.select().from(contentRevisions)).toEqual([]);
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    });
  }

  it('keeps Checkpoint answers server-only', async () => {
    const { fromDb } = await bothWays(REPO_CONTENT, 'production');
    expect(Object.keys(fromDb.manifest.checkpoints).length).toBeGreaterThan(0);
    const publicModel = JSON.stringify(fromDb.content);
    const secrets = secretsOf(fromDb.manifest).filter((s) => s.text.trim().length >= 12);
    expect(secrets.length).toBeGreaterThan(0);
    expect(secrets.filter((s) => publicModel.includes(s.text)).map((s) => s.label)).toEqual([]);
  });

  it('a real file that takes over a renamed Fixture’s slug makes the item real: a Draft, never built as a Fixture', async () => {
    const db = database.current.db;
    const term = (title: string, status: string, related = '') => `---\ntitle: ${title}\ndefinition: A short definition.\nstatus: ${status}\n${related}---\nBody.\n`;
    // Before: a published Fixture term "uart".
    const before = tree(validTree({ 'fixtures/glossary/uart/index.md': term('UART', 'published') }));
    await importContent(db, before, 'test', NOW);
    // After: the Fixture is renamed, and a real Draft "uart" links to another real Draft.
    const after = tree(
      validTree({
        'fixtures/glossary/fixture-uart/index.md': term('UART', 'published'),
        'glossary/uart/index.md': term('UART', 'draft', 'related:\n  - term:baud-rate\n'),
        'glossary/baud-rate/index.md': term('Baud rate', 'draft'),
      }),
    );
    const report = await importContent(db, after, 'test', NOW);
    expect(report).toMatchObject({ imported: 3, differs: [] });
    const [uart] = await db.select().from(contentItems).where(eq(contentItems.slug, 'uart'));
    expect(uart).toMatchObject({ fixture: false, state: 'draft', publishedRevisionId: null });
    // The test build from Postgres succeeds: the real Drafts aren't built, the renamed Fixture is.
    const built = await buildContent({ contentDir: after, contentSet: 'test', media: { dir: mkdtempSync(join(tmpdir(), 'hwdojo-media-')), urlPrefix: '/media' }, source: await postgresSource(db, after, 'test') });
    expect(built.content.terms.map((t) => t.slug)).toEqual(['fixture-uart']);
    expect(await importContent(db, after, 'test', NOW)).toMatchObject({ imported: 0, fixturesSynced: 0, differs: [] });
  });

  it('imports Paths, Lessons, Checkpoints and media once: running it again changes nothing', async () => {
    const db = database.current.db;
    const first = await importContent(db, REPO_CONTENT, 'test', NOW);
    const counts = async () => (await db.execute(sql`select (select count(*) from content_items) items, (select count(*) from content_revisions) revisions, (select count(*) from media) media`)).rows[0];
    const before = await counts();
    const second = await importContent(db, REPO_CONTENT, 'test', NOW);
    expect(first.imported).toBeGreaterThan(10);
    expect(second).toEqual({ imported: 0, skipped: first.imported, fixturesSynced: 0, differs: [], redirects: 0 });
    expect(await counts()).toEqual(before);
    expect(Number((before as { media: string }).media)).toBeGreaterThan(0);
    const fixtures = await db.select().from(contentItems).where(eq(contentItems.fixture, true));
    expect(fixtures.length).toBeGreaterThan(0);
  });

  it('on later runs, syncs Fixture items from their files and lists real items whose files have drifted', async () => {
    const { writeFileSync } = await import('node:fs');
    const dir = tree(
      validTree({
        'fixtures/catalogue.yaml': 'CHH:\n  - fx\n',
        'fixtures/paths/fx/path.md': pathMd({ title: 'Fixture Path', modules: oneModule('one') }),
        'fixtures/paths/fx/lessons/one/index.md': lessonMd('Fixture words.', { title: 'Fixture Lesson' }),
      }),
    );
    const db = database.current.db;
    await importContent(db, dir, 'test', NOW);
    writeFileSync(join(dir, 'fixtures/paths/fx/lessons/one/index.md'), lessonMd('Changed fixture words.', { title: 'Fixture Lesson' }));
    writeFileSync(join(dir, 'paths/p/lessons/a/index.md'), lessonMd('Edited in git.', { title: 'Lesson A' }));
    const report = await importContent(db, dir, 'test', NOW);
    expect(report).toMatchObject({ imported: 0, fixturesSynced: 1, differs: ['/paths/p/a'] });

    const built = await buildContent({ contentDir: dir, contentSet: 'test', media: { dir: mkdtempSync(join(tmpdir(), 'm-')), urlPrefix: '/media' }, source: await postgresSource(db, dir, 'test') });
    const html = (slug: string) => built.content.lessons.find((l) => l.slug === slug)?.html ?? '';
    expect(html('one')).toContain('Changed fixture words.');
    expect(html('a')).toContain('First.'); // the git edit to a real item is not taken
    expect(html('a')).not.toContain('Edited in git.');
  });

  it('takes the Path order from catalogue.yaml on every run, so a Path merged before it was listed gets its place', async () => {
    const { writeFileSync } = await import('node:fs');
    const dir = tree(
      validTree({
        'paths/q/path.md': pathMd({ title: 'Later Path', status: 'draft', modules: oneModule('c') }),
        'paths/q/lessons/c/index.md': lessonMd('Third.', { title: 'Lesson C', status: 'draft' }),
      }),
    );
    const db = database.current.db;
    const positions = async () => Object.fromEntries((await db.select({ slug: contentItems.slug, position: contentItems.position }).from(contentItems).where(eq(contentItems.kind, 'path'))).map((r) => [r.slug, r.position]));
    await importContent(db, dir, 'production', NOW);
    expect(await positions()).toEqual({ p: 0, q: null });
    writeFileSync(join(dir, 'catalogue.yaml'), 'CHH:\n  - q\n  - p\n');
    const report = await importContent(db, dir, 'production', NOW);
    expect(report).toMatchObject({ imported: 0, differs: [] });
    expect(await positions()).toEqual({ p: 1, q: 0 });
  });

  it('never brings Fixture content into a production import', async () => {
    await importContent(database.current.db, REPO_CONTENT, 'production', NOW);
    expect(await database.current.db.select().from(contentItems).where(eq(contentItems.fixture, true))).toEqual([]);
  });
});

describe('Drafts and unpublished changes', { timeout: 60_000 }, () => {
  const draftFiles = () =>
    validTree({
      'paths/p/path.md': pathMd({ modules: oneModule('a', 'b', 'secret') }),
      'paths/p/lessons/secret/index.md': lessonMd('Unreleased material.', { title: 'Secret Lesson', status: 'draft' }),
      'paths/d/path.md': pathMd({ title: 'Draft Path', status: 'draft', modules: oneModule('x') }),
      'paths/d/lessons/x/index.md': lessonMd('Draft path lesson.', { title: 'Draft Path Lesson', status: 'draft' }),
      'catalogue.yaml': 'CHH:\n  - p\n  - d\n',
    });
  const root = () => tree(draftFiles());

  it('no build contains a real Draft Path or Lesson; only the test set builds Fixture Drafts', async () => {
    const dir = tree({
      ...draftFiles(),
      'fixtures/catalogue.yaml': 'CHH:\n  - fx\n',
      'fixtures/paths/fx/path.md': pathMd({ title: 'Fixture Path', modules: oneModule('fxp', 'fxd') }),
      'fixtures/paths/fx/lessons/fxp/index.md': lessonMd('Fixture published.', { title: 'Fixture Published Lesson' }),
      'fixtures/paths/fx/lessons/fxd/index.md': lessonMd('Fixture draft.', { title: 'Fixture Draft Lesson', status: 'draft' }),
    });
    await importContent(database.current.db, dir, 'test', NOW);
    const media = () => ({ dir: mkdtempSync(join(tmpdir(), 'm-')), urlPrefix: '/media' });
    for (const set of ['production', 'staging', 'test'] as const) {
      const built = await buildContent({ contentDir: dir, contentSet: set, media: media(), source: await postgresSource(database.current.db, dir, set) });
      const json = JSON.stringify(built.content);
      expect(json, set).not.toContain('Secret Lesson');
      expect(json, set).not.toContain('Unreleased material');
      expect(json, set).not.toContain('Draft Path Lesson');
      expect(built.manifest.urls, set).not.toContain('/paths/p/secret');
      expect(built.manifest.urls.includes('/paths/fx/fxd'), set).toBe(set === 'test');
      if (set === 'production') expect(await draftLeaks(database.current.db, built)).toEqual([]);
    }
  });

  it('the draft-leak check refuses a production build that contains Draft content', async () => {
    await importContent(database.current.db, root(), 'production', NOW);
    // A build that (wrongly) carried the Draft Lesson must be refused.
    const leaky = { content: { paths: [], lessons: [{ title: 'Secret Lesson' }] }, manifest: { urls: ['/paths/p', '/paths/p/secret'] } };
    expect(await draftLeaks(database.current.db, leaky)).toEqual(
      expect.arrayContaining(['Draft lesson /paths/p/secret is in a production build', 'the Draft lesson title "Secret Lesson" is in a production build']),
    );
  });

  it("a Published Lesson's unpublished working Revision is never built", async () => {
    const dir = tree(validTree());
    const db = database.current.db;
    await importContent(db, dir, 'test', NOW);
    const [lesson] = await db.select().from(contentItems).where(eq(contentItems.slug, 'a'));
    const [working] = await db
      .insert(contentRevisions)
      .values({ itemId: lesson!.id, status: 'working', fields: { title: 'Rewritten title', summary: 'S', minutes: 5 }, body: 'Not yet published.\n' })
      .returning({ id: contentRevisions.id });
    await db.update(contentItems).set({ workingRevisionId: working!.id }).where(eq(contentItems.id, lesson!.id));
    for (const set of ['production', 'staging', 'test'] as const) {
      const built = await buildContent({ contentDir: dir, contentSet: set, media: { dir: mkdtempSync(join(tmpdir(), 'm-')), urlPrefix: '/media' }, source: await postgresSource(db, dir, set) });
      expect(built.content.lessons.find((l) => l.slug === 'a')?.title).toBe('Lesson A');
      expect(JSON.stringify(built.content)).not.toContain('Not yet published');
    }
  });

  it('keeps media with the Revision that uses it, by content hash', async () => {
    await importContent(database.current.db, REPO_CONTENT, 'production', NOW);
    const revisions = await database.current.db.select({ media: contentRevisions.media }).from(contentRevisions);
    const used = revisions.flatMap((r) => Object.values(r.media));
    expect(used.length).toBeGreaterThan(0);
    const stored = await database.current.db.select({ sha256: media.sha256 }).from(media);
    expect(new Set(stored.map((m) => m.sha256))).toEqual(new Set(used));
  });
});
