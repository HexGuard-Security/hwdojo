import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fixedClock } from '@hwdojo/shared';
import { eq, sql } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MediaStore, sha256Of, UnreadableMedia } from '../src/content/media.ts';
import { describeReport, exitCodeOf, retireCheck, type RetireReport, type RetireType, UnreadableFiles } from '../src/content/retire-check.ts';
import { importContent } from '../src/content/store.ts';
import type { Db } from '../src/db.ts';
import { contentItems, contentMedia, contentRevisions, media, publishedUrls, redirects } from '../src/schema.ts';
import { lessonMd, oneModule, pathMd, tree, validTree } from './content-tree.ts';
import { withDatabase } from './db-urls.ts';
import { useTestDatabase } from './test-database.ts';

// Before any content file goes, Postgres must hold everything the files do (issue #3).
const database = useTestDatabase();
const NOW = new Date('2026-12-04T09:00:00Z');
const REPO_CONTENT = resolve(import.meta.dirname, '../../../content');
const CLI = resolve(import.meta.dirname, '../src/content/retire-check-cli.ts');

const page = (title: string, status = 'published') => `---\ntitle: ${title}\nsummary: S.\ndefinition: D.\nstatus: ${status}\n---\nWords.\n`;
const LAB = {
  'labs/l/lab.md': '---\ntitle: A Lab\nsummary: S.\nminutes: 15\nstatus: published\naccess: free\nboard: arduino-uno\n---\nLab intro.\n',
  'labs/l/steps/01-first.md': '---\ntitle: First\nhints:\n  - A hint.\n---\nDo it.\n',
};
/** One of everything the check covers; Lesson "a" has a Checkpoint and an image, Lesson "secret" is a Draft. */
const everything = {
  ...validTree(),
  ...LAB,
  'paths/p/path.md': pathMd({ modules: oneModule('a', 'b', 'secret') }),
  'paths/p/lessons/a/checkpoint.yaml': 'questions:\n  - answer: hidden answer\n',
  'paths/p/lessons/a/figure.svg': '<svg xmlns="http://www.w3.org/2000/svg"><title>retire check</title></svg>\n',
  'paths/p/lessons/secret/index.md': lessonMd('Unreleased words.', { title: 'Secret title', status: 'draft' }),
  'articles/art/index.md': page('An Article'),
  'glossary/uart/index.md': page('UART'),
  'pricing.yaml': 'checkoutOpen: false\n',
  'redirects.yaml': '- from: /paths/old\n  to: /paths/p\n',
  'published-urls.txt': '/paths/p\n/paths/p/a\n',
};

// The import writes images to MEDIA_DIR, and the command reads them there.
let mediaDir: string;
beforeEach(async () => {
  mediaDir = mkdtempSync(join(tmpdir(), 'hwdojo-retire-media-'));
  vi.stubEnv('MEDIA_DIR', mediaDir);
  await database.current.db.execute(sql`truncate content_items, content_revisions, content_media, media, redirects, published_urls, content_moves restart identity cascade`);
});
afterEach(() => {
  vi.unstubAllEnvs();
  rmSync(mediaDir, { recursive: true, force: true });
});

const setup = async (files: Record<string, string> = everything) => {
  const dir = tree(files);
  await importContent(database.current.db, dir, 'production', NOW);
  return dir;
};
const check = (dir: string) => retireCheck(database.current.db, dir, 'production', mediaDir);
const item = async (kind: string, slug: string) => (await database.current.db.select().from(contentItems).where(sql`${contentItems.kind} = ${kind} and ${contentItems.slug} = ${slug}`))[0]!;
const missing = (r: RetireReport) => Object.entries(r.types).flatMap(([type, t]) => t.missing.map((m) => `${type} ${m.address}: ${m.why}`));
const different = (r: RetireReport) => Object.values(r.types).flatMap((t) => t.different);

/** Every row of every table, with the transaction that last wrote it. */
async function snapshot(db: Db) {
  const tables = (await db.execute(sql`select tablename as name from pg_tables where schemaname = 'public' order by 1`)).rows as { name: string }[];
  const out: Record<string, unknown> = {};
  for (const { name } of tables) out[name] = (await db.execute(sql`select t.xmin::text as written, t::text as row from ${sql.identifier(name)} t order by 2`)).rows;
  return out;
}

/** Every file and folder under `dir`, with its bytes, mode and when it was last changed. */
const filesIn = (dir: string) =>
  ['.', ...readdirSync(dir, { recursive: true, encoding: 'utf8' }).sort()].map((name) => {
    const { mode, mtimeMs, ctimeMs, ino } = statSync(join(dir, name));
    return { name, mode, mtimeMs, ctimeMs, ino, bytes: statSync(join(dir, name)).isFile() ? sha256Of(readFileSync(join(dir, name))) : null };
  });

describe('the check that content files are safe to retire', () => {
  it('passes after a clean import, Drafts included and Fixtures left out', async () => {
    const dir = await setup({ ...everything, 'fixtures/glossary/fixture-uart/index.md': page('Fixture') });
    await database.current.db.insert(contentItems).values({ kind: 'term', slug: 'fixture-spi', state: 'published', fixture: true, createdAt: NOW, updatedAt: NOW });
    const report = await check(dir);
    expect(missing(report)).toEqual([]);
    expect(different(report)).toEqual([]);
    expect(Object.fromEntries(Object.entries(report.types).map(([k, t]) => [k, [t.files, t.onlyInPostgres]]))).toEqual({
      path: [1, 0], lesson: [3, 0], lab: [1, 0], setting: [1, 0], redirect: [1, 0], url: [2, 0], article: [1, 0], term: [1, 0],
    });
    expect(exitCodeOf(report)).toBe(0);
  });

  it('changes no rows, and Postgres refuses a write in its transaction', async () => {
    const db = database.current.db;
    const dir = await setup();
    await db.delete(contentItems).where(eq(contentItems.slug, 'uart'));
    const before = await snapshot(db);
    let refused: unknown;
    // retireCheck is given nothing but this, so every query it makes is in this transaction.
    const only: Pick<Db, 'transaction'> = {
      transaction: (run, config) =>
        db.transaction(async (tx) => {
          const result = await run(tx);
          refused = await tx.delete(contentItems).then(() => null, (e: { cause?: { code?: string } }) => e.cause?.code);
          return result;
        }, config),
    };
    expect(missing(await retireCheck(only, dir, 'production', mediaDir))).toEqual(['term /glossary/uart: not in Postgres']);
    expect(refused).toBe('25006'); // read_only_sql_transaction
    expect(await snapshot(db)).toEqual(before);
  });

  it.each<[RetireType, string, string]>([
    ['path', 'p', '/paths/p'],
    ['lesson', 'secret', '/paths/p/secret'],
    ['lab', 'l', '/labs/l'],
    ['setting', 'pricing', 'settings:pricing'],
    ['article', 'art', '/articles/art'],
    ['term', 'uart', '/glossary/uart'],
  ])('reports a missing %s', async (kind, slug, address) => {
    const dir = await setup();
    await database.current.db.delete(contentItems).where(eq(contentItems.id, (await item(kind, slug)).id));
    const report = await check(dir);
    expect(missing(report)).toEqual([`${kind} ${address}: not in Postgres`]);
    expect(exitCodeOf(report)).toBe(1);
  });

  it('reports a missing redirect and Published URL', async () => {
    const dir = await setup();
    await database.current.db.delete(redirects);
    await database.current.db.delete(publishedUrls).where(eq(publishedUrls.url, '/paths/p/a'));
    expect(missing(await check(dir))).toEqual(['redirect /paths/old: not in Postgres', 'url /paths/p/a: not in Postgres']);
  });

  it('reports a changed Path position as different and leaves the catalogue untouched', async () => {
    const db = database.current.db;
    const dir = await setup();
    const clean = await check(dir);
    expect(missing(clean)).toEqual([]);
    expect(different(clean)).toEqual([]);
    const path = await item('path', 'p');
    await db.update(contentItems).set({ position: 1 }).where(eq(contentItems.id, path.id));
    const before = await snapshot(db);
    const report = await check(dir);
    expect(report.types.path).toEqual({ files: 1, missing: [], different: ['/paths/p'], onlyInPostgres: 0 });
    expect(different(report)).toEqual(['/paths/p']);
    expect(missing(report)).toEqual([]);
    expect(exitCodeOf(report)).toBe(0);
    const text = describeReport(report);
    expect(text).toContain('different: /paths/p');
    expect(text + JSON.stringify(report)).not.toMatch(/A Path|A summary|Intro\.|Secret title|Unreleased|hidden answer|A hint/);
    expect(await snapshot(db)).toEqual(before);
  });

  it.each(['published', 'draft'])('reports a listed %s Path with no stored position as missing, and changes nothing', async (state) => {
    const db = database.current.db;
    const dir = await setup({ ...everything, 'paths/p/path.md': pathMd({ status: state, modules: oneModule('a', 'b', 'secret') }) });
    expect(exitCodeOf(await check(dir))).toBe(0);
    await db.update(contentItems).set({ position: null }).where(eq(contentItems.id, (await item('path', 'p')).id));
    const before = await snapshot(db);
    const report = await check(dir);
    expect(missing(report)).toEqual(['path /paths/p: no place in the Path order']);
    expect(exitCodeOf(report)).toBe(1);
    const text = describeReport(report);
    expect(text).toContain('missing: /paths/p (no place in the Path order)');
    expect(text).toContain('1 missing: keep the content files');
    expect(text + JSON.stringify(report)).not.toMatch(/A Path|A summary|Intro\.|Secret title|Unreleased|hidden answer|A hint/);
    expect(await snapshot(db)).toEqual(before);
  });

  it('reports no stored position for a Path whose address changed in the admin, at the address in the files', async () => {
    const db = database.current.db;
    const dir = await setup();
    const path = eq(contentItems.id, (await item('path', 'p')).id);
    await db.update(contentItems).set({ slug: 'renamed' }).where(path);
    await db.update(contentItems).set({ pathSlug: 'renamed' }).where(eq(contentItems.kind, 'lesson'));
    await db.insert(redirects).values({ from: '/paths/p', to: '/paths/renamed', kind: 'slug', createdAt: NOW, updatedAt: NOW });
    expect(missing(await check(dir))).toEqual([]);
    await db.update(contentItems).set({ position: null }).where(path);
    const report = await check(dir);
    expect(missing(report)).toEqual(['path /paths/p: no place in the Path order']);
    expect(exitCodeOf(report)).toBe(1);
  });

  it('does not miss the position of a Path the catalogue leaves out, or of a Retired one', async () => {
    const db = database.current.db;
    const unlisted = await setup({ ...everything, 'catalogue.yaml': 'CHH: []\n' });
    expect((await item('path', 'p')).position).toBeNull();
    const report = await check(unlisted);
    expect(missing(report)).toEqual([]);
    expect(different(report)).toEqual([]);
    expect(exitCodeOf(report)).toBe(0);

    // Retired in the admin, which can't edit the catalogue: the build leaves it out whatever its position.
    await db.update(contentItems).set({ state: 'retired' }).where(eq(contentItems.slug, 'p'));
    const retired = await check(tree(everything));
    expect(missing(retired)).toEqual([]);
    expect(different(retired)).toEqual(['/paths/p']);
    expect(exitCodeOf(retired)).toBe(0);
  });

  it('reports a changed redirect as different and leaves its destination untouched', async () => {
    const db = database.current.db;
    const dir = await setup();
    const source = eq(redirects.from, '/paths/old');
    await db.update(redirects).set({ to: '/paths/p/a' }).where(source);
    const report = await check(dir);
    expect(report.types.redirect.different).toEqual(['/paths/old']);
    expect(report.types.redirect.missing).toEqual([]);
    expect(exitCodeOf(report)).toBe(0);
    expect(await db.select({ to: redirects.to }).from(redirects).where(source)).toEqual([{ to: '/paths/p/a' }]);
  });

  it.each([
    ['agree', '/paths/p'],
    ['conflict', '/paths/p/a'],
  ])('rejects a repeated redirect source whose destinations %s, before any query and without naming them', async (_case, to) => {
    const db = database.current.db;
    expect(exitCodeOf(await check(await setup()))).toBe(0);
    const before = await snapshot(db);
    // The third entry checks that a source is named once, however often it's repeated.
    const dir = tree({ ...everything, 'redirects.yaml': everything['redirects.yaml'] + `- from: /paths/old\n  to: ${to}\n`.repeat(2) });
    let queried = false;
    const only: Pick<Db, 'transaction'> = {
      transaction: (run, config) => {
        queried = true;
        return db.transaction(run, config);
      },
    };
    const error = await retireCheck(only, dir, 'production', mediaDir).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(UnreadableFiles);
    // The whole message, so no destination is in it.
    expect((error as Error).message).toBe('redirects.yaml: repeated redirect source /paths/old');
    expect(queried).toBe(false);
    expect(await snapshot(db)).toEqual(before);
  });

  it('reports changed pricing as different, leaves it untouched and never prints its values', async () => {
    const db = database.current.db;
    const prices = (threeMonths: number) => ({ placeholder: false, checkoutOpen: false, plans: [{ id: '3m', months: 3 }], prices: { INR: { '3m': threeMonths }, USD: { '3m': 1900 } } });
    const dir = await setup({ ...everything, 'pricing.yaml': JSON.stringify(prices(149900)) }); // JSON is YAML too
    expect(different(await check(dir))).toEqual([]);
    const pricing = eq(contentRevisions.itemId, (await item('setting', 'pricing')).id);
    await db.update(contentRevisions).set({ fields: prices(199900) }).where(pricing);
    const before = await snapshot(db);
    const report = await check(dir);
    expect(report.types.setting).toEqual({ files: 1, missing: [], different: ['settings:pricing'], onlyInPostgres: 0 });
    expect(different(report)).toEqual(['settings:pricing']);
    expect(missing(report)).toEqual([]);
    expect(exitCodeOf(report)).toBe(0);
    const text = describeReport(report);
    expect(text).toContain('different: settings:pricing');
    expect(text).toContain('nothing is missing');
    expect(text + JSON.stringify(report)).not.toMatch(/149900|199900|1900|INR|USD|checkoutOpen/);
    expect(await db.select({ fields: contentRevisions.fields }).from(contentRevisions).where(pricing)).toEqual([{ fields: prices(199900) }]);
    expect(await snapshot(db)).toEqual(before);
  });

  it('reports a live item with no Published Revision, and a Draft with no Revision', async () => {
    const db = database.current.db;
    const dir = await setup();
    await db.update(contentItems).set({ publishedRevisionId: null }).where(eq(contentItems.slug, 'b'));
    await db.update(contentItems).set({ state: 'retired', publishedRevisionId: null }).where(eq(contentItems.slug, 'uart'));
    await db.update(contentItems).set({ workingRevisionId: null }).where(eq(contentItems.slug, 'secret'));
    expect(missing(await check(dir)).sort()).toEqual(['lesson /paths/p/b: no Published Revision', 'lesson /paths/p/secret: no Revision', 'term /glossary/uart: no Published Revision']);
  });

  it('reports changed Checkpoint text as different without revealing it or changing the Revision', async () => {
    const db = database.current.db;
    const dir = await setup({ ...everything, 'paths/p/lessons/a/checkpoint.yaml': 'questions:\n  - prompt: File question\n    answer: File answer\n' });
    expect(different(await check(dir))).toEqual([]);
    const lesson = eq(contentRevisions.itemId, (await item('lesson', 'a')).id);
    await db.update(contentRevisions).set({ checkpoint: 'questions:\n  - prompt: Stored question\n    answer: Stored answer\n' }).where(lesson);
    const before = await snapshot(db);
    const report = await check(dir);
    expect(report.types.lesson.different).toEqual(['/paths/p/a']);
    expect(different(report)).toEqual(['/paths/p/a']);
    expect(missing(report)).toEqual([]);
    expect(exitCodeOf(report)).toBe(0);
    const text = describeReport(report);
    expect(text).toContain('different: /paths/p/a');
    expect(text + JSON.stringify(report)).not.toMatch(/File question|File answer|Stored question|Stored answer/);
    expect(await snapshot(db)).toEqual(before);
  });

  it('reports changed Lab Step wording as different without revealing it or changing the Revision', async () => {
    const db = database.current.db;
    const dir = await setup();
    expect(different(await check(dir))).toEqual([]);
    const lab = eq(contentRevisions.itemId, (await item('lab', 'l')).id);
    await db.update(contentRevisions).set({
      fields: sql`jsonb_set(${contentRevisions.fields}, '{steps,0,body}', '"Stored instructions."', false)`,
    }).where(lab);
    const before = await snapshot(db);
    const report = await check(dir);
    expect(report.types.lab.different).toEqual(['/labs/l']);
    expect(different(report)).toEqual(['/labs/l']);
    expect(missing(report)).toEqual([]);
    expect(exitCodeOf(report)).toBe(0);
    const text = describeReport(report);
    expect(text).toContain('different: /labs/l');
    expect(text + JSON.stringify(report)).not.toMatch(/Do it\.|Stored instructions/);
    expect(await snapshot(db)).toEqual(before);
  });

  it('reports a lost Checkpoint, Lab Step and image', async () => {
    const db = database.current.db;
    const dir = await setup();
    await db.update(contentRevisions).set({ checkpoint: null }).where(eq(contentRevisions.itemId, (await item('lesson', 'a')).id));
    await db.update(contentRevisions).set({ fields: { title: 'A Lab', steps: [] } }).where(eq(contentRevisions.itemId, (await item('lab', 'l')).id));
    await db.delete(media);
    expect(missing(await check(dir))).toEqual([
      'lesson /paths/p/a: no Checkpoint in its current Revision',
      'lesson /paths/p/a: 1 image(s) not in the media library',
      'lab /labs/l: no text for Step first in its current Revision',
    ]);
  });

  it.each<['published' | 'working', string[]]>([
    ['published', []],
    ['working', ['/paths/p/a']], // the files are compared with the working Revision
  ])('reports a Checkpoint lost from only the %s Revision, without revealing it or changing either Revision', async (lostFrom, differs) => {
    const db = database.current.db;
    const dir = await setup();
    const lesson = await item('lesson', 'a');
    const [published] = await db.select().from(contentRevisions).where(eq(contentRevisions.id, lesson.publishedRevisionId!));
    const { itemId, fields, body, checkpoint, media: files } = published!;
    const [working] = await db.insert(contentRevisions).values({ itemId, status: 'working', fields, body, checkpoint, media: files, createdAt: NOW }).returning();
    await db.update(contentItems).set({ workingRevisionId: working!.id }).where(eq(contentItems.id, lesson.id));
    const clean = await check(dir);
    expect(missing(clean)).toEqual([]);
    expect(different(clean)).toEqual([]);
    expect(exitCodeOf(clean)).toBe(0);

    const ids = { published: published!.id, working: working!.id };
    await db.update(contentRevisions).set({ checkpoint: null }).where(eq(contentRevisions.id, ids[lostFrom]));
    const held = await db.select({ id: contentRevisions.id, checkpoint: contentRevisions.checkpoint }).from(contentRevisions).where(eq(contentRevisions.itemId, lesson.id)).orderBy(contentRevisions.id);
    expect(held).toEqual([
      { id: ids.published, checkpoint: lostFrom === 'published' ? null : everything['paths/p/lessons/a/checkpoint.yaml'] },
      { id: ids.working, checkpoint: lostFrom === 'working' ? null : everything['paths/p/lessons/a/checkpoint.yaml'] },
    ]);
    const before = await snapshot(db);
    const report = await check(dir);
    expect(missing(report)).toEqual(['lesson /paths/p/a: no Checkpoint in its current Revision']);
    expect(different(report)).toEqual(differs);
    expect(exitCodeOf(report)).toBe(1);
    const text = describeReport(report);
    expect(text).toContain('missing: /paths/p/a (no Checkpoint in its current Revision)');
    expect(text).toContain('1 missing: keep the content files');
    expect(text + JSON.stringify(report)).not.toContain('hidden answer');
    expect(await snapshot(db)).toEqual(before);
  });

  it('lists an item edited in the admin as different, which is not a failure, and never prints its words', async () => {
    const db = database.current.db;
    const dir = await setup();
    const secret = await item('lesson', 'secret');
    await db.update(contentRevisions).set({ body: 'Edited words.' }).where(eq(contentRevisions.itemId, secret.id));
    await db.update(redirects).set({ to: '/paths/p/a' });
    const report = await check(dir);
    expect(missing(report)).toEqual([]);
    expect(different(report)).toEqual(['/paths/p/secret', '/paths/old']);
    expect(exitCodeOf(report)).toBe(0);
    const text = describeReport(report);
    expect(text).toContain('different: /paths/p/secret');
    expect(text).not.toMatch(/Secret title|Unreleased|Edited words|hidden answer/);
  });

  it.each<[RetireType, string, string, keyof typeof everything, string]>([
    ['path', 'p', '/paths/p', 'paths/p/path.md', 'published'],
    ['lesson', 'a', '/paths/p/a', 'paths/p/lessons/a/index.md', 'published'],
    ['lab', 'l', '/labs/l', 'labs/l/lab.md', 'published'],
    ['article', 'art', '/articles/art', 'articles/art/index.md', 'published'],
    ['term', 'uart', '/glossary/uart', 'glossary/uart/index.md', 'published'],
    ['term', 'uart', '/glossary/uart', 'glossary/uart/index.md', 'retired'],
  ])('reports a %s (%s, at %s) imported as a Draft whose file %s then became %s', async (kind, slug, address, file, status) => {
    const db = database.current.db;
    const as = (state: string) => everything[file].replace('status: published', `status: ${state}`);
    const dir = await setup({ ...everything, [file]: as('draft') });
    const drafts = await check(dir);
    expect(missing(drafts)).toEqual([]);
    expect(different(drafts)).toEqual([]);
    expect(exitCodeOf(drafts)).toBe(0);

    writeFileSync(join(dir, file), as(status));
    expect((await importContent(db, dir, 'production', NOW)).differs).toEqual([address]);
    expect((await item(kind, slug)).state).toBe('draft');
    const before = await snapshot(db);
    const report = await check(dir);
    expect(missing(report)).toEqual([`${kind} ${address}: live in the files, only a Draft in Postgres`]);
    expect(different(report)).toEqual([address]);
    expect(exitCodeOf(report)).toBe(1);
    const text = describeReport(report);
    expect(text).toContain(`missing: ${address} (live in the files, only a Draft in Postgres)`);
    expect(text).toContain('1 missing: keep the content files');
    expect(text + JSON.stringify(report)).not.toMatch(/A Path|A summary|Intro\.|Lesson A|First\.|A Lab|Lab intro|Do it\.|A hint|An Article|UART|Words\.|Secret title|Unreleased|hidden answer/);
    expect(await snapshot(db)).toEqual(before);
  });

  it.each([
    ['a Draft in the files that is Published in Postgres', 'draft', 'published'],
    ['an item live in the files that is Retired in Postgres', 'published', 'retired'],
  ])('lists %s as different, not missing', async (_case, inFiles, inPostgres) => {
    const db = database.current.db;
    await setup();
    await db.update(contentItems).set({ state: inPostgres }).where(eq(contentItems.slug, 'uart'));
    const report = await check(tree({ ...everything, 'glossary/uart/index.md': page('UART', inFiles) }));
    expect(missing(report)).toEqual([]);
    expect(different(report)).toEqual(['/glossary/uart']);
    expect(exitCodeOf(report)).toBe(0);
  });

  it('gives only one reason for a Draft with no Revision that is live in the files', async () => {
    const draft = { ...everything, 'glossary/uart/index.md': page('UART', 'draft') };
    await setup(draft);
    await database.current.db.update(contentItems).set({ workingRevisionId: null }).where(eq(contentItems.slug, 'uart'));
    const report = await check(tree(everything));
    expect(missing(report)).toEqual(['term /glossary/uart: no Revision']);
    expect(exitCodeOf(report)).toBe(1);
  });

  it('reports a Draft live in the files at their address, though its address changed in the admin', async () => {
    const db = database.current.db;
    await setup({ ...everything, 'paths/p/lessons/b/index.md': lessonMd('Second.', { title: 'Lesson B', status: 'draft' }) });
    await db.update(contentItems).set({ slug: 'renamed' }).where(eq(contentItems.slug, 'b'));
    await db.insert(redirects).values({ from: '/paths/p/b', to: '/paths/p/renamed', kind: 'slug', createdAt: NOW, updatedAt: NOW });
    const report = await check(tree(everything));
    expect(missing(report)).toEqual(['lesson /paths/p/b: live in the files, only a Draft in Postgres']);
    expect(report.types.lesson.onlyInPostgres).toBe(0);
    expect(exitCodeOf(report)).toBe(1);
  });

  it('finds an item whose address changed in the admin by the redirect it left', async () => {
    const db = database.current.db;
    const dir = await setup();
    await db.update(contentItems).set({ slug: 'renamed' }).where(eq(contentItems.slug, 'b'));
    expect(missing(await check(dir))).toEqual(['lesson /paths/p/b: not in Postgres']);
    await db.insert(redirects).values({ from: '/paths/p/b', to: '/paths/p/renamed', kind: 'slug', createdAt: NOW, updatedAt: NOW });
    const report = await check(dir);
    expect(missing(report)).toEqual([]);
    expect(different(report)).toEqual(['/paths/p/b']);
    expect(report.types.lesson.onlyInPostgres).toBe(0);
  });

  it('counts what is only in Postgres', async () => {
    const dir = await setup();
    await setup({ 'catalogue.yaml': 'CHH: []\n', 'glossary/spi/index.md': page('SPI', 'draft'), 'redirects.yaml': '- from: /x\n  to: /paths/p\n', 'published-urls.txt': '/y\n' });
    const report = await check(dir);
    expect([report.types.term, report.types.redirect, report.types.url].map((t) => t.onlyInPostgres)).toEqual([1, 1, 1]);
    expect(exitCodeOf(report)).toBe(0);
  });

  it('is incomplete, never a pass, without the private Labs', async () => {
    const files = Object.fromEntries(Object.entries(everything).filter(([name]) => !name.startsWith('labs/') && !name.endsWith('checkpoint.yaml')));
    const dir = await setup(files);
    const report = await check(tree({ ...files, 'private-checkpoints.txt': 'p/b\n' }));
    // The public index still says Lesson "b" has a Checkpoint.
    expect(missing(report)).toEqual(['lesson /paths/p/b: no Checkpoint in its current Revision']);
    const alone = await check(dir);
    expect(missing(alone)).toEqual([]);
    expect(exitCodeOf(alone)).toBe(2);
    expect(describeReport(alone)).toContain('incomplete');
  });

  it('names an unreadable file without quoting it', async () => {
    const dir = tree({ ...everything, 'paths/p/lessons/secret/index.md': '---\ntitle: "Secret title\nstatus: draft\n---\nWords.\n' });
    await expect(check(dir)).rejects.toThrow(/^paths\/p\/lessons\/secret\/index\.md: invalid YAML$/);
  });
});

describe('the image files behind the Revisions', () => {
  const FIGURE = Buffer.from(everything['paths/p/lessons/a/figure.svg']);
  const FIGURE_HASH = sha256Of(FIGURE);
  const store = () => new MediaStore(database.current.db, fixedClock(NOW), mediaDir);
  const fileOf = (hash: string) => store().pathOf(hash);
  const oldTable = (bytes: Uint8Array, sha256 = FIGURE_HASH) => database.current.db.insert(contentMedia).values({ sha256, bytes: Buffer.from(bytes) });
  const good = { used: 1, missing: 0, damaged: 0, problems: [] };
  const lost = { used: 1, missing: 1, damaged: 0, problems: [{ address: '/paths/p/a', missing: 1, damaged: 0 }] };
  const damaged = { used: 1, missing: 0, damaged: 1, problems: [{ address: '/paths/p/a', missing: 0, damaged: 1 }] };

  it('passes when every image is there and matches its hash', async () => {
    const report = await check(await setup());
    expect(report.images).toEqual(good);
    expect(exitCodeOf(report)).toBe(0);
    expect(describeReport(report)).toContain('Images: 1 used; 0 missing, 0 damaged');
  });

  it('reports a missing image, though the media library still lists it', async () => {
    const dir = await setup();
    rmSync(fileOf(FIGURE_HASH));
    const report = await check(dir);
    expect(missing(report)).toEqual([]);
    expect(report.images).toEqual(lost);
    expect(exitCodeOf(report)).toBe(1);
    const text = describeReport(report);
    expect(text).toContain('missing: /paths/p/a (1 image file(s) not found)');
    expect(text).toContain('1 missing: keep the content files');
    expect(text).not.toContain(mediaDir);
  });

  it('reports an altered image as damaged, without printing its bytes', async () => {
    const dir = await setup();
    writeFileSync(fileOf(FIGURE_HASH), 'altered bytes');
    const report = await check(dir);
    expect(report.images).toEqual(damaged);
    expect(exitCodeOf(report)).toBe(1);
    const text = describeReport(report);
    expect(text).toContain('damaged: /paths/p/a (1 image file(s) with other bytes than recorded)');
    expect(text).toContain('\n1 damaged: keep the content files');
    expect(text + JSON.stringify(report)).not.toMatch(/altered bytes|retire check|hidden answer/);
    expect(text).not.toContain(mediaDir);
  });

  it('passes on bytes only the older table has, if they match, even with no media folder', async () => {
    const dir = await setup();
    rmSync(mediaDir, { recursive: true });
    await oldTable(FIGURE);
    const report = await check(dir);
    expect(report.images).toEqual(good);
    expect(exitCodeOf(report)).toBe(0);
    expect(existsSync(mediaDir)).toBe(false);

    await database.current.db.update(contentMedia).set({ bytes: Buffer.from('altered bytes') });
    expect((await check(dir)).images).toEqual(damaged);
  });

  it('reports a damaged file though the older table has good bytes, because the build reads the file', async () => {
    const dir = await setup();
    writeFileSync(fileOf(FIGURE_HASH), 'altered bytes');
    await oldTable(FIGURE);
    const report = await check(dir);
    expect(report.images).toEqual(damaged);
    expect(exitCodeOf(report)).toBe(1);
    expect(Buffer.from((await store().readMany([FIGURE_HASH])).get(FIGURE_HASH)!).toString()).toBe('altered bytes');
  });

  it('checks an image that only an older Revision uses', async () => {
    const db = database.current.db;
    const dir = await setup();
    const older = await store().put(Buffer.from('older image'), { filename: 'older.svg', type: 'svg' });
    const { id: itemId } = await item('lesson', 'b');
    await db.insert(contentRevisions).values({ itemId, status: 'published', fields: {}, body: '', media: { 'older.svg': older }, createdAt: NOW });
    expect((await check(dir)).images).toEqual({ ...good, used: 2 });
    rmSync(fileOf(older));
    const report = await check(dir);
    expect(report.images).toEqual({ used: 2, missing: 1, damaged: 0, problems: [{ address: '/paths/p/b', missing: 1, damaged: 0 }] });
    expect(exitCodeOf(report)).toBe(1);
  });

  it('counts an image two items use once, and lists it for both', async () => {
    const dir = await setup({ ...everything, 'paths/p/lessons/b/copy.svg': everything['paths/p/lessons/a/figure.svg'] });
    rmSync(fileOf(FIGURE_HASH));
    const report = await check(dir);
    expect(report.images).toMatchObject({ used: 1, missing: 1, problems: [{ address: '/paths/p/a' }, { address: '/paths/p/b' }] });
    expect(describeReport(report)).toContain('\n1 missing: keep the content files');
  });

  it('changes no files and no rows, whatever it finds', async () => {
    const db = database.current.db;
    const dir = await setup();
    const add = (name: string) => store().put(Buffer.from(name), { filename: `${name}.svg`, type: 'svg' });
    const [gone, altered, moved] = [await add('gone'), await add('altered'), await add('moved')];
    const { id: itemId } = await item('lesson', 'b');
    await db.insert(contentRevisions).values({ itemId, status: 'published', fields: {}, body: '', media: { gone, altered, moved }, createdAt: NOW });
    rmSync(fileOf(gone));
    writeFileSync(fileOf(altered), 'other');
    rmSync(fileOf(moved));
    await oldTable(Buffer.from('altered'), altered);
    await oldTable(Buffer.from('moved'), moved);
    const before = { rows: await snapshot(db), media: filesIn(mediaDir), content: filesIn(dir) };
    expect((await check(dir)).images).toEqual({ used: 4, missing: 1, damaged: 1, problems: [{ address: '/paths/p/b', missing: 1, damaged: 1 }] });
    expect({ rows: await snapshot(db), media: filesIn(mediaDir), content: filesIn(dir) }).toEqual(before);
  });

  it('gives no result when an image or its folder can’t be read, even if the older table has it', async () => {
    const dir = await setup();
    await oldTable(FIGURE);
    // Neither depends on permissions, which don't stop root: a folder where the file belongs, then a file where its folder does.
    rmSync(fileOf(FIGURE_HASH));
    mkdirSync(fileOf(FIGURE_HASH));
    await expect(check(dir)).rejects.toThrow(UnreadableMedia);
    rmSync(join(mediaDir, FIGURE_HASH.slice(0, 2)), { recursive: true });
    writeFileSync(join(mediaDir, FIGURE_HASH.slice(0, 2)), '');
    const error = await check(dir).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(UnreadableMedia);
    expect((error as Error).message).toBe('the image files could not be read');
  });
});

describe('the command', { timeout: 120_000 }, () => {
  const run = (args: string[], url: string) => spawnSync(process.execPath, [CLI, ...args], { env: { ...process.env, DATABASE_URL: url }, encoding: 'utf8' });

  const currentUrl = async () => withDatabase(((await database.current.db.execute(sql`select current_database() as name`)).rows[0] as { name: string }).name);

  it("exits 0 for today's content once imported, and 1 when an item is gone", async () => {
    const db = database.current.db;
    await importContent(db, REPO_CONTENT, 'production', NOW);
    const url = await currentUrl();
    const pass = run(['--set', 'production'], url);
    expect(pass.stdout).toContain('nothing is missing');
    expect(pass.status).toBe(0);
    await db.delete(publishedUrls);
    expect(run(['--set', 'staging'], url).status).toBe(1);
  });

  it('reads images from MEDIA_DIR: exits 1 for a damaged or missing one, and 2 when it can’t read them', async () => {
    const db = database.current.db;
    await importContent(db, REPO_CONTENT, 'production', NOW);
    const url = await currentUrl();
    const sha256 = await new MediaStore(db, fixedClock(NOW), mediaDir).put(Buffer.from('an image'), { filename: 'x.svg', type: 'svg' });
    const file = join(mediaDir, sha256.slice(0, 2), sha256);
    const [lesson] = await db.select({ id: contentItems.id }).from(contentItems).where(eq(contentItems.kind, 'lesson')).limit(1);
    await db.insert(contentRevisions).values({ itemId: lesson!.id, status: 'published', fields: {}, body: '', media: { 'x.svg': sha256 }, createdAt: NOW });
    expect(run(['--set', 'production'], url).status).toBe(0);
    writeFileSync(file, 'altered');
    const altered = run(['--set', 'production'], url);
    expect(altered.stdout).toContain('1 damaged: keep the content files');
    expect(altered.status).toBe(1);
    rmSync(file);
    const gone = run(['--set', 'production'], url);
    expect(gone.stdout).toContain('1 missing: keep the content files');
    expect(gone.status).toBe(1);
    mkdirSync(file);
    const unreadable = run(['--set', 'production'], url);
    expect(unreadable.status).toBe(2);
    expect(unreadable.stdout).toBe('');
    expect(unreadable.stderr).toContain('the image files could not be read');
    expect(unreadable.stderr).not.toContain(mediaDir);
  });

  it('exits 2 for wrong usage or no database, and never prints connection details', () => {
    const url = 'postgres://someone:hunter2@127.0.0.1:1/nowhere';
    for (const args of [[], ['--set', 'test'], ['--other']]) expect(run(args, url)).toMatchObject({ status: 2, stderr: expect.stringContaining('usage:') as string });
    expect(run(['--set', 'production'], '').status).toBe(2);
    const down = run(['--set', 'production'], url);
    expect(down.status).toBe(2);
    expect(down.stdout + down.stderr).not.toMatch(/someone|hunter2|127\.0\.0\.1|nowhere/);
  });
});
