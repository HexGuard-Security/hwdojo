import { buildContent, ContentBuildError } from '@hwdojo/content';
import { fixedClock } from '@hwdojo/shared';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { and, eq, sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { ContentAdmin } from '../src/content/admin.ts';
import { RedirectsAdmin } from '../src/content/redirects.ts';
import { MAX_WAIT_MS, Releases } from '../src/content/releases.ts';
import { importContent, postgresSource } from '../src/content/store.ts';
import { checkpointAnswers, contentItems, contentRevisions, itemProgress, redirects, releases as releasesTable, users } from '../src/schema.ts';
import { lessonMd, oneModule, pathMd, tree, validTree } from './content-tree.ts';
import { useTestDatabase } from './test-database.ts';

// Redirects in Postgres (spec #139, ticket #158).
const database = useTestDatabase();
const NOW = new Date('2026-12-04T09:00:00Z');
const NO_LABS = { contentSet: 'test', urls: [], paths: [], redirects: [], termsVersion: null, lessons: [], labs: [], pricing: { placeholder: true, checkoutOpen: false, plans: [] }, checkpoints: {} } as never;
const SITE = ['/', '/paths', '/labs', '/pricing', '/contact'];
const ok = { build: async () => ({ ok: true as const, releaseDir: '/x' }), rollback: async () => ({ ok: true as const }) };

beforeEach(async () => {
  const db = database.current.db;
  await db.execute(sql`truncate content_items, content_revisions, content_media, media, releases, release_items, redirects, published_urls, content_moves restart identity cascade`);
  await db.execute(sql`delete from users where id in ('admin-1', 'learner-1')`);
  await db.insert(users).values([
    { id: 'admin-1', name: 'Asha', email: 'asha@test.hwdojo.com' },
    { id: 'learner-1', name: 'Lee', email: 'lee@test.hwdojo.com' },
  ]);
});

async function setup(extra: Record<string, string> = {}) {
  const dir = tree(validTree({ 'paths/p/lessons/b/index.md': lessonMd('See [the first](lesson:p/a) and [the Path](path:p).', { title: 'Lesson B' }), ...extra }));
  const db = database.current.db;
  await importContent(db, dir, 'test', NOW);
  const clock = fixedClock(NOW);
  const releases = new Releases(db, clock);
  const admin = new RedirectsAdmin(db, clock, releases, SITE);
  const content = new ContentAdmin(db, clock, dir, NO_LABS);
  const idOf = async (slug: string) => (await db.select().from(contentItems).where(eq(contentItems.slug, slug)))[0]!.id;
  /** Lets pending content Releases go live, as the worker does after a good build. */
  const goLive = async () => {
    clock.advance(MAX_WAIT_MS + 1);
    while ((await releases.runDue(ok)) !== 'idle');
  };
  const build = async () => {
    const media = mkdtempSync(join(tmpdir(), 'hwdojo-redirects-test-'));
    try {
      return await buildContent({ contentDir: dir, contentSet: 'production', media: { dir: media, urlPrefix: '/media' }, source: await postgresSource(db, dir, 'production') });
    } finally {
      rmSync(media, { recursive: true, force: true });
    }
  };
  // Everything imported counts as having been live.
  await releases.request('admin-1');
  await goLive();
  return { db, dir, clock, releases, admin, content, idOf, goLive, build };
}

describe('redirects', { timeout: 60_000 }, () => {
  it('are imported once from content/redirects.yaml and served as before', async () => {
    const { db, dir, build } = await setup({ 'redirects.yaml': '- from: /paths/old-a\n  to: /paths/p/a\n' });
    expect((await build()).manifest.redirects).toEqual([{ from: '/paths/old-a', to: '/paths/p/a' }]);
    await importContent(db, dir, 'test', NOW);
    expect(await db.select({ from: redirects.from, kind: redirects.kind }).from(redirects)).toEqual([{ from: '/paths/old-a', kind: 'imported' }]);
  });

  it('builds imported and admin-created redirects from Postgres after redirects.yaml is removed', async () => {
    const { dir, admin, build } = await setup({
      'redirects.yaml': '- from: /paths/old-a\n  to: /paths/p/a\n- from: /paths/old-b\n  to: /paths/p/b\n',
    });
    try {
      rmSync(join(dir, 'redirects.yaml'));
      await admin.add({ from: '/paths/older', to: '/paths/old-a', reason: 'Earlier address' }, 'admin-1');

      const { manifest } = await build();
      expect(Object.fromEntries(manifest.redirects.map(({ from, to }) => [from, to]))).toEqual({
        '/paths/old-a': '/paths/p/a',
        '/paths/old-b': '/paths/p/b',
        '/paths/older': '/paths/p/a',
      });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('by hand: collapse chains onto the final address, refuse loops, outside and dead targets, and live sources', async () => {
    const { db, admin } = await setup();
    expect(await admin.add({ from: '/paths/old-one', to: '/paths/p/a', reason: 'Renamed in v1' }, 'admin-1')).toEqual({ from: '/paths/old-one', to: '/paths/p/a' });
    // A redirect to an old address lands where that one does.
    expect(await admin.add({ from: '/paths/older/', to: '/paths/old-one', reason: 'Even older' }, 'admin-1')).toEqual({ from: '/paths/older', to: '/paths/p/a' });
    expect(await admin.add({ from: '/paths/p/a-loop', to: 'https://example.com/x', reason: 'Nope' }, 'admin-1')).toBe('EXTERNAL');
    expect(await admin.add({ from: '/paths/x', to: '//example.com', reason: 'Nope' }, 'admin-1')).toBe('EXTERNAL');
    expect(await admin.add({ from: '/paths/x', to: '/paths/nowhere', reason: 'Nope' }, 'admin-1')).toBe('TO_NOT_LIVE');
    expect(await admin.add({ from: '/paths/p/a', to: '/paths', reason: 'Nope' }, 'admin-1')).toBe('FROM_IS_LIVE');
    expect(await admin.add({ from: '/api/x', to: '/paths', reason: 'Nope' }, 'admin-1')).toBe('BAD_FROM');
    // Pointing the final address back at an old one would loop.
    expect(await admin.add({ from: '/paths/older', to: '/paths/older', reason: 'Loop' }, 'admin-1')).toBe('LOOP');
    const list = await admin.list();
    expect(list.map((r) => [r.from, r.to, r.kind, r.reason, r.by])).toEqual(
      expect.arrayContaining([
        ['/paths/old-one', '/paths/p/a', 'manual', 'Renamed in v1', 'Asha'],
        ['/paths/older', '/paths/p/a', 'manual', 'Even older', 'Asha'],
      ]),
    );
    const [pending] = await db.select().from(releasesTable).where(eq(releasesTable.status, 'pending'));
    expect(pending).toBeTruthy();
  });

  it('one whose old address has been live can’t be removed; others can', async () => {
    const { admin, idOf, goLive } = await setup();
    await admin.add({ from: '/paths/never-live', to: '/paths', reason: 'Typo in a flyer' }, 'admin-1');
    expect(await admin.remove('/paths/never-live', 'admin-1')).toBeNull();
    await admin.changeSlug(await idOf('a'), 'first-lesson', 'admin-1');
    await goLive();
    expect(await admin.remove('/paths/p/a', 'admin-1')).toBe('REQUIRED');
  });
});

describe('changing a slug', { timeout: 60_000 }, () => {
  it('redirects the old address, re-points earlier redirects, and references follow; Progress moves when it goes live', async () => {
    const { db, admin, idOf, goLive, build } = await setup();
    const a = await idOf('a');
    await admin.add({ from: '/paths/old-a', to: '/paths/p/a', reason: 'From v1' }, 'admin-1');
    await db.insert(itemProgress).values({ userId: 'learner-1', kind: 'lesson', path: 'p', item: 'a', state: 'complete', completedAt: NOW, updatedAt: NOW });
    await db.insert(checkpointAnswers).values({ userId: 'learner-1', path: 'p', lesson: 'a', questionId: 'q1', answer: { value: 'x' }, correct: true, answeredAt: NOW });

    expect(await admin.changeSlug(a, 'first-lesson', 'admin-1')).toEqual({ url: '/paths/p/first-lesson', redirects: 1 });
    const all = Object.fromEntries((await db.select().from(redirects)).map((r) => [r.from, r.to]));
    expect(all).toEqual({ '/paths/old-a': '/paths/p/first-lesson', '/paths/p/a': '/paths/p/first-lesson' });
    // Lesson B's link and the Path's Module list follow.
    const bRev = await db.select({ body: contentRevisions.body }).from(contentRevisions).innerJoin(contentItems, eq(contentItems.publishedRevisionId, contentRevisions.id)).where(eq(contentItems.slug, 'b'));
    expect(bRev[0]!.body).toContain('(lesson:p/first-lesson)');
    // Until the Release is live, Learners' Progress stays where the live site has it.
    expect((await db.select().from(itemProgress).where(eq(itemProgress.userId, 'learner-1')))[0]).toMatchObject({ item: 'a' });

    await goLive();
    expect(await db.select({ path: itemProgress.path, item: itemProgress.item, state: itemProgress.state }).from(itemProgress).where(eq(itemProgress.userId, 'learner-1'))).toEqual([{ path: 'p', item: 'first-lesson', state: 'complete' }]);
    expect(await db.select({ lesson: checkpointAnswers.lesson }).from(checkpointAnswers).where(eq(checkpointAnswers.userId, 'learner-1'))).toEqual([{ lesson: 'first-lesson' }]);

    // The production build from Postgres has the new address, both redirects, and nothing lost.
    const built = await build();
    expect(built.manifest.urls).toContain('/paths/p/first-lesson');
    expect(built.manifest.redirects).toEqual(expect.arrayContaining([{ from: '/paths/p/a', to: '/paths/p/first-lesson' }, { from: '/paths/old-a', to: '/paths/p/first-lesson' }]));
  });

  it('a Path’s new slug redirects it and each of its Lessons; moving back reuses the address', async () => {
    const { db, admin, idOf, goLive, build } = await setup();
    const p = await idOf('p');
    await db.insert(itemProgress).values({ userId: 'learner-1', kind: 'lesson', path: 'p', item: 'b', state: 'in_progress', updatedAt: NOW });
    expect(await admin.changeSlug(p, 'uart', 'admin-1')).toEqual({ url: '/paths/uart', redirects: 3 });
    expect(Object.fromEntries((await db.select().from(redirects)).map((r) => [r.from, r.to]))).toEqual({ '/paths/p': '/paths/uart', '/paths/p/a': '/paths/uart/a', '/paths/p/b': '/paths/uart/b' });
    await goLive();
    expect((await db.select().from(itemProgress).where(eq(itemProgress.userId, 'learner-1')))[0]).toMatchObject({ path: 'uart', item: 'b' });
    expect((await build()).manifest.urls).toEqual(expect.arrayContaining(['/paths/uart', '/paths/uart/a']));

    // Back again: the redirects that sat on the old addresses go, and the ones just left redirect.
    await admin.changeSlug(p, 'p', 'admin-1');
    expect(Object.fromEntries((await db.select().from(redirects)).map((r) => [r.from, r.to]))).toEqual({ '/paths/uart': '/paths/p', '/paths/uart/a': '/paths/p/a', '/paths/uart/b': '/paths/p/b' });
  });

  it('a Draft never Published just moves; taken slugs are refused', async () => {
    const { db, admin, content, idOf } = await setup({ 'paths/p/path.md': pathMd({ modules: oneModule('a', 'b') }) });
    const draft = (await content.createDraft({ kind: 'lesson', title: 'Brand new', pathSlug: 'p' }, 'admin-1')) as { id: number };
    expect(await admin.changeSlug(draft.id, 'renamed', 'admin-1')).toEqual({ url: '/paths/p/renamed', redirects: 0 });
    expect(await db.select().from(redirects)).toEqual([]);
    expect(await admin.changeSlug(await idOf('a'), 'b', 'admin-1')).toBe('SLUG_TAKEN');
    expect(await admin.changeSlug(await idOf('a'), 'Not OK', 'admin-1')).toBe('BAD_SLUG');
    expect(await admin.changeSlug(await idOf('a'), 'a', 'admin-1')).toBe('NO_CHANGE');
  });

  it('a production build refuses a live address that lost its redirect', async () => {
    const { db, admin, idOf, goLive, build } = await setup();
    await admin.changeSlug(await idOf('a'), 'first-lesson', 'admin-1');
    await goLive();
    await db.delete(redirects).where(and(eq(redirects.from, '/paths/p/a')));
    await expect(build()).rejects.toThrow(ContentBuildError);
  });
});
