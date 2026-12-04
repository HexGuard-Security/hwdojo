import { fixedClock } from '@hwdojo/shared';
import { eq, sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { ContentAdmin, publishCheck } from '../src/content/admin.ts';
import { type Builder, QUIET_MS, Releases } from '../src/content/releases.ts';
import { MAX_AHEAD_MS, Schedules } from '../src/content/schedules.ts';
import { importContent } from '../src/content/store.ts';
import { contentItems, contentRevisions, releaseItems, releases as releasesTable, users } from '../src/schema.ts';
import { lessonMd, oneModule, pathMd, tree, validTree } from './content-tree.ts';
import { useTestDatabase } from './test-database.ts';

// Publish at… (spec #139, ticket #150).
const database = useTestDatabase();
const NOW = new Date('2026-12-04T09:00:00Z');
const HOUR = 60 * 60_000;
const NO_LABS = { contentSet: 'test', urls: [], paths: [], redirects: [], termsVersion: null, lessons: [], labs: [], pricing: { placeholder: true, checkoutOpen: false, plans: [] }, checkpoints: {} } as never;
const ok: Builder = { build: async () => ({ ok: true, releaseDir: '/x' }), rollback: async () => ({ ok: true }) };

beforeEach(async () => {
  const db = database.current.db;
  await db.execute(sql`truncate content_items, content_revisions, content_media, media, redirects, published_urls, content_moves, releases, release_items, content_locks restart identity cascade`);
  await db.execute(sql`delete from users where id in ('priya', 'sam')`);
  await db.insert(users).values([
    { id: 'priya', name: 'Priya', email: 'priya@test.hwdojo.com' },
    { id: 'sam', name: 'Sam', email: 'sam@test.hwdojo.com' },
  ]);
});

async function setup(extra: Record<string, string> = {}) {
  const dir = tree(validTree(extra));
  await importContent(database.current.db, dir, 'test', NOW);
  const clock = fixedClock(NOW);
  const db = database.current.db;
  const idOf = async (slug: string) => Number((await db.execute(sql`select id from content_items where slug = ${slug}`)).rows[0]!.id);
  const content = new ContentAdmin(db, clock, dir, NO_LABS);
  const releases = new Releases(db, clock);
  const schedules = new Schedules(db, clock);
  const id = await idOf('a');
  const run = () => schedules.runDue(releases, (ids) => publishCheck(db, dir, ids));
  const item = async (itemId = id) => (await db.select().from(contentItems).where(eq(contentItems.id, itemId)))[0]!;
  const listed = async (itemId = id) => (await content.list('priya')).find((i) => i.id === itemId)!;
  const fields = { title: 'Lesson A', summary: 'A lesson summary that is long enough to be useful.', minutes: 5 };
  return { db, id, idOf, clock, content, releases, schedules, run, item, listed, fields };
}

describe('Publish at…', { timeout: 60_000 }, () => {
  it('shows "Publishes <time>", waits until then, then Publishes once into the content Release as the scheduler, with the note', async () => {
    const { id, clock, content, releases, schedules, run, item, listed, fields, db } = await setup();
    await content.save(id, { fields, body: 'Launch day words.\n' }, 'sam');
    const at = new Date(NOW.getTime() + 2 * HOUR);
    expect(await schedules.schedule(id, at, 'priya', { note: 'Launch' })).toEqual({ publishAt: at.toISOString() });
    expect((await listed()).scheduledAt).toBe(at.toISOString());
    expect((await content.get(id))!.scheduledAt).toBe(at.toISOString());

    clock.advance(HOUR);
    expect(await run()).toEqual([]);
    expect((await item()).workingRevisionId).not.toBeNull();

    // Editing goes on while it's scheduled; the words at that time are what go live.
    await content.save(id, { body: 'Launch day words, final.\n' }, 'sam');
    clock.advance(HOUR);
    expect(await run()).toEqual([{ itemId: id, result: 'published' }]);
    const after = await item();
    expect(after.workingRevisionId).toBeNull();
    const [rev] = await db.select().from(contentRevisions).where(eq(contentRevisions.id, after.publishedRevisionId!));
    expect(rev).toMatchObject({ body: 'Launch day words, final.\n', note: 'Launch', authorId: 'priya', status: 'published', publishAt: null });
    expect((await listed()).scheduledAt).toBeNull();
    const [r] = await db.select().from(releasesTable);
    expect(r).toMatchObject({ kind: 'content', status: 'pending', requestedBy: 'priya' });

    // Once: a second run finds nothing, and the Release goes live as for any Publish.
    expect(await run()).toEqual([]);
    clock.advance(QUIET_MS + 1);
    expect(await releases.runDue(ok)).toBe('live');
  });

  it('cancelled before its time, nothing is Published and the changes stay unpublished', async () => {
    const { id, clock, content, schedules, run, item, listed, fields } = await setup();
    await content.save(id, { fields, body: 'Not today.\n' }, 'sam');
    await schedules.schedule(id, new Date(NOW.getTime() + HOUR), 'priya', {});
    expect(await schedules.cancel(id)).toBeNull();
    expect((await listed()).scheduledAt).toBeNull();
    clock.advance(2 * HOUR);
    expect(await run()).toEqual([]);
    expect(await item()).toMatchObject({ state: 'published', publishError: null });
    expect((await item()).workingRevisionId).not.toBeNull();
    expect(await schedules.cancel(id)).toBe('NOT_SCHEDULED');
  });

  it('a schedule that runs late (the server was down) still Publishes, once', async () => {
    const { id, clock, content, schedules, run, item, fields } = await setup();
    await content.save(id, { fields, body: 'Late but live.\n' }, 'sam');
    await schedules.schedule(id, new Date(NOW.getTime() + HOUR), 'priya', {});
    clock.advance(3 * 24 * HOUR);
    expect(await run()).toEqual([{ itemId: id, result: 'published' }]);
    expect(await run()).toEqual([]);
    expect((await item()).workingRevisionId).toBeNull();
  });

  it('when the checks fail at that time, it shows Publish failed with the reason, and the changes stay unpublished', async () => {
    const { id, clock, content, schedules, run, item, fields } = await setup();
    await content.save(id, { fields, body: 'Fine for now.\n' }, 'sam');
    await schedules.schedule(id, new Date(NOW.getTime() + HOUR), 'priya', {});
    // A later edit breaks the build.
    await content.save(id, { body: '![](./missing.svg)\n' }, 'sam');
    clock.advance(HOUR);
    expect(await run()).toEqual([{ itemId: id, result: 'failed' }]);
    const after = await item();
    expect(after.publishError).toMatch(/^Publish failed: .*needs alt text/);
    expect(after.workingRevisionId).not.toBeNull();
    // Not retried: the failure is reported once.
    expect(await run()).toEqual([]);
  });

  it('refuses a time in the past, more than a year ahead, or an item with nothing to Publish', async () => {
    const { id, content, schedules, fields } = await setup();
    expect(await schedules.schedule(id, new Date(NOW.getTime() + HOUR), 'priya', {})).toBe('NOTHING_TO_PUBLISH');
    await content.save(id, { fields, body: 'Words.\n' }, 'sam');
    expect(await schedules.schedule(id, new Date(NOW.getTime() - 1), 'priya', {})).toBe('NOT_IN_FUTURE');
    expect(await schedules.schedule(id, new Date(NOW.getTime() + MAX_AHEAD_MS + 1), 'priya', {})).toBe('TOO_FAR');
    expect(await schedules.schedule(999_999, new Date(NOW.getTime() + HOUR), 'priya', {})).toBe('NOT_FOUND');
  });

  it('Publish now ends the schedule; scheduling again replaces the time', async () => {
    const { id, clock, content, releases, schedules, run, listed, fields } = await setup();
    await content.save(id, { fields, body: 'Words.\n' }, 'sam');
    await schedules.schedule(id, new Date(NOW.getTime() + HOUR), 'priya', {});
    const later = new Date(NOW.getTime() + 5 * HOUR);
    await schedules.schedule(id, later, 'sam', {});
    expect((await listed()).scheduledAt).toBe(later.toISOString());
    await releases.publish(id, 'sam');
    expect((await listed()).scheduledAt).toBeNull();
    clock.advance(QUIET_MS + 1);
    await releases.runDue(ok);
    // New changes after the Publish aren't scheduled.
    await content.save(id, { body: 'Newer.\n' }, 'sam');
    clock.advance(6 * HOUR);
    expect(await run()).toEqual([]);
  });

  it('waits while the item is in a Release that is building, then Publishes on a later run', async () => {
    const { id, db, clock, content, releases, schedules, run, fields } = await setup();
    await content.save(id, { fields, body: 'First.\n' }, 'sam');
    await releases.publish(id, 'sam');
    await db.update(releasesTable).set({ status: 'building' });
    // Saves are refused while building, so make a working Revision made before the build (as after a Restore) with a schedule.
    const [published] = await db.select().from(contentItems).where(eq(contentItems.id, id));
    const [w] = await db
      .insert(contentRevisions)
      .values({ itemId: id, status: 'working', fields, body: 'Second.\n', media: {}, createdAt: NOW })
      .returning({ id: contentRevisions.id });
    await db.update(contentItems).set({ workingRevisionId: w!.id }).where(eq(contentItems.id, published!.id));
    await schedules.schedule(id, new Date(NOW.getTime() + HOUR), 'priya', {});
    clock.advance(HOUR);
    expect(await run()).toEqual([{ itemId: id, result: 'waiting' }]);
    await db.update(releasesTable).set({ status: 'live' });
    expect(await run()).toEqual([{ itemId: id, result: 'published' }]);
    const carried = await db.select().from(releaseItems).where(eq(releaseItems.toRevisionId, w!.id));
    expect(carried).toHaveLength(1);
  });

  it('a Path scheduled with its Draft Lessons Publishes them together', async () => {
    const { idOf, content, clock, schedules, run, item } = await setup({ 'paths/p/path.md': pathMd({ modules: oneModule('a', 'b', 'c') }), 'paths/p/lessons/c/index.md': lessonMd('Third.', { title: 'Lesson C', status: 'draft' }) });
    const p = await idOf('p');
    const c = await idOf('c');
    await content.save(p, { body: 'Intro, revised.\n' }, 'sam');
    await schedules.schedule(p, new Date(NOW.getTime() + HOUR), 'priya', { with: [c] });
    clock.advance(HOUR);
    expect(await run()).toEqual([{ itemId: p, result: 'published' }]);
    expect(await item(c)).toMatchObject({ state: 'published', workingRevisionId: null });
  });
});
