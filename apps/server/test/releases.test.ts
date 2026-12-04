import { fixedClock } from '@hwdojo/shared';
import { eq, sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { Admin } from '../src/admin/service.ts';
import { type Builder, MAX_WAIT_MS, QUIET_MS, type Release, Releases } from '../src/content/releases.ts';
import { importContent } from '../src/content/store.ts';
import { adminActions, contentItems, contentRevisions, releases, users } from '../src/schema.ts';
import { Browser, NOW, authApp } from './auth-harness.ts';
import { tree, validTree } from './content-tree.ts';
import { useTestDatabase } from './test-database.ts';

// Content Releases (spec #139, ticket #143), with a stand-in builder for the server's scripts.
const database = useTestDatabase();

beforeEach(async () => {
  await database.current.db.execute(sql`truncate content_items, content_revisions, content_media, media, redirects, published_urls, content_moves, releases, release_items restart identity cascade`);
});

/** Records what it was asked to do and answers as told. */
function standIn(answer: { build?: string | null; rollback?: string | null } = {}) {
  const calls: string[] = [];
  const builder: Builder = {
    async build(r: Release) {
      calls.push(`build ${r.id}`);
      return answer.build ? { ok: false, error: answer.build } : { ok: true, releaseDir: `/srv/hwdojo/test/releases/content-${r.id}` };
    },
    async rollback(r: Release) {
      calls.push(`rollback ${r.id}`);
      return answer.rollback ? { ok: false, error: answer.rollback } : { ok: true };
    },
  };
  return { builder, calls };
}

/** Imports a small tree (or `dir`), then gives Lessons a and b new working Revisions. */
async function withEdits(dir = tree(validTree())) {
  const db = database.current.db;
  await importContent(db, dir, 'test', NOW);
  const ids: Record<string, number> = {};
  for (const slug of ['a', 'b']) {
    const [item] = await db.select().from(contentItems).where(eq(contentItems.slug, slug));
    const [rev] = await db.insert(contentRevisions).values({ itemId: item!.id, status: 'working', fields: { title: `Lesson ${slug.toUpperCase()}, revised`, summary: 'S', minutes: 5 }, body: 'New words.\n' }).returning();
    await db.update(contentItems).set({ workingRevisionId: rev!.id }).where(eq(contentItems.id, item!.id));
    ids[slug] = item!.id;
  }
  return ids as { a: number; b: number };
}

const itemOf = async (id: number) => (await database.current.db.select().from(contentItems).where(eq(contentItems.id, id)))[0]!;
const revisionOf = async (id: number | null) => (id === null ? null : (await database.current.db.select().from(contentRevisions).where(eq(contentRevisions.id, id)))[0]!);

describe('Publish and coalescing', () => {
  it('Publishes close together share one rebuild, which runs only once Publishes have been quiet', async () => {
    const clock = fixedClock(NOW);
    const service = new Releases(database.current.db, clock);
    const { a, b } = await withEdits();
    const { builder, calls } = standIn();

    const first = await service.publish(a, null, 'Fixed a typo');
    clock.advance(20_000);
    const second = await service.publish(b, null);
    expect(first).toEqual(second); // the same pending Release

    // The live page and the database agree on what's Published right away; the build follows.
    expect((await revisionOf((await itemOf(a)).publishedRevisionId))?.body).toBe('New words.\n');
    clock.advance(QUIET_MS - 1_000);
    expect(await service.runDue(builder)).toBe('idle');
    clock.advance(2_000);
    expect(await service.runDue(builder)).toBe('live');
    expect(calls).toEqual([`build ${(first as { releaseId: number }).releaseId}`]);
    expect(await service.runDue(builder)).toBe('idle');

    const [listed] = await service.list();
    expect(listed).toMatchObject({ kind: 'content', status: 'live' });
    expect(listed!.items.map((i) => i.title).sort()).toEqual(['Lesson A, revised', 'Lesson B, revised']);
  });

  it('a steady stream of Publishes still builds within the longest wait', async () => {
    const clock = fixedClock(NOW);
    const service = new Releases(database.current.db, clock);
    const { a, b } = await withEdits();
    const { builder } = standIn();
    await service.publish(a, null);
    for (let t = 0; t < MAX_WAIT_MS; t += QUIET_MS / 2) {
      clock.advance(QUIET_MS / 2);
      // Re-publishing keeps the Release busy, but it must run by MAX_WAIT_MS.
      const [rev] = await database.current.db.insert(contentRevisions).values({ itemId: b, status: 'working', fields: { title: 'B', summary: 'S', minutes: 5 }, body: `v${t}\n` }).returning();
      await database.current.db.update(contentItems).set({ workingRevisionId: rev!.id }).where(eq(contentItems.id, b));
      await service.publish(b, null);
      if ((await service.runDue(builder)) === 'live') return;
    }
    throw new Error('the Release never ran');
  });

  it('refuses to publish an item with nothing new, and an item whose Release is building', async () => {
    const service = new Releases(database.current.db, fixedClock(NOW));
    const { a } = await withEdits();
    expect(await service.publish(a, null)).toMatchObject({ releaseId: expect.any(Number) });
    expect(await service.publish(a, null)).toBe('NOTHING_TO_PUBLISH');
    expect(await service.publish(999_999, null)).toBe('NOT_FOUND');
  });
});

describe('a failing Release', () => {
  it('puts every item back as it was, keeps the new words as a draft, and says why', async () => {
    const clock = fixedClock(NOW);
    const service = new Releases(database.current.db, clock);
    const { a } = await withEdits();
    const before = await itemOf(a);
    await service.publish(a, null);
    clock.advance(QUIET_MS + 1);
    expect(await service.runDue(standIn({ build: 'production smoke failed: /paths/p returned 500' }).builder)).toBe('failed');

    const after = await itemOf(a);
    expect(after.publishedRevisionId).toBe(before.publishedRevisionId);
    expect(after.workingRevisionId).toBe(before.workingRevisionId);
    expect(after.publishError).toBe('Publish failed: production smoke failed: /paths/p returned 500');
    expect((await revisionOf(after.workingRevisionId))?.status).toBe('working');
    const [rel] = await service.list();
    expect(rel).toMatchObject({ status: 'failed', error: 'production smoke failed: /paths/p returned 500' });

    // Publishing again clears the message.
    await service.publish(a, null);
    expect((await itemOf(a)).publishError).toBeNull();
  });

  it('a first Publish that fails leaves the item a Draft', async () => {
    const clock = fixedClock(NOW);
    const db = database.current.db;
    const service = new Releases(db, clock);
    await importContent(db, tree(validTree({ 'paths/p/lessons/c/index.md': '---\ntitle: New\nsummary: S\nminutes: 5\nstatus: draft\n---\nDraft.\n' })), 'test', NOW);
    const [c] = await db.select().from(contentItems).where(eq(contentItems.slug, 'c'));
    await service.publish(c!.id, null);
    expect((await itemOf(c!.id)).state).toBe('published');
    clock.advance(QUIET_MS + 1);
    await service.runDue(standIn({ build: 'checks failed' }).builder);
    expect(await itemOf(c!.id)).toMatchObject({ state: 'draft', publishedRevisionId: null, publishError: 'Publish failed: checks failed' });
  });
});

describe('Releases list and rollback', () => {
  async function twoLive(clock: ReturnType<typeof fixedClock>) {
    const service = new Releases(database.current.db, clock);
    const codeId = await service.recordCode('abc123def456', '/srv/hwdojo/test/releases/code');
    const { a } = await withEdits();
    await service.publish(a, null);
    clock.advance(QUIET_MS + 1);
    await service.runDue(standIn().builder);
    return { service, codeId, a };
  }

  it('lists code and content Releases, newest first, and only the latest live one can be rolled back', async () => {
    const clock = fixedClock(NOW);
    const { service, codeId } = await twoLive(clock);
    const list = await service.list();
    expect(list.map((r) => [r.kind, r.status, r.canRollBack])).toEqual([
      ['content', 'live', true],
      ['code', 'replaced', false],
    ]);
    expect(await service.requestRollback(codeId, 'nobody', 'test')).toBe('NOT_LATEST');
  });

  it('rolling back a content Release puts the code Release back live and its items back as they were', async () => {
    const clock = fixedClock(NOW);
    const { service, a } = await twoLive(clock);
    const admin = await database.current.db.insert(users).values({ id: 'admin-1', name: 'A', email: 'a@test.hwdojo.com' }).returning();
    const [content] = await service.list();
    expect(await service.requestRollback(content!.id, admin[0]!.id, 'Wrong numbers in the table')).toBeNull();
    const { builder, calls } = standIn();
    expect(await service.runDue(builder)).toBe('rolled-back');
    expect(calls).toEqual([`rollback ${content!.id}`]);
    expect((await service.list()).map((r) => [r.kind, r.status])).toEqual([
      ['content', 'rolled-back'],
      ['code', 'live'],
    ]);
    const item = await itemOf(a);
    expect((await revisionOf(item.publishedRevisionId))?.body).toBe('First.\n');
    expect((await revisionOf(item.workingRevisionId))?.body).toBe('New words.\n');
    expect(item.publishError).toBeNull();
    const [action] = await database.current.db.select().from(adminActions).where(eq(adminActions.action, 'release-rollback'));
    expect(action).toMatchObject({ actorId: 'admin-1', reason: 'Wrong numbers in the table', details: { release: content!.id, kind: 'content' } });
  });

  it('a failed rollback leaves the Release live and says so', async () => {
    const clock = fixedClock(NOW);
    const { service } = await twoLive(clock);
    await database.current.db.insert(users).values({ id: 'admin-2', name: 'A', email: 'b@test.hwdojo.com' });
    const [content] = await service.list();
    await service.requestRollback(content!.id, 'admin-2', 'Testing');
    expect(await service.runDue(standIn({ rollback: 'no previous release' }).builder)).toBe('rollback-failed');
    expect((await service.list())[0]).toMatchObject({ status: 'live', error: 'Rollback failed: no previous release' });
  });
});

describe('the admin API', { timeout: 60_000 }, () => {
  it('Editors and Admins publish, Reviewers can’t; only Admins roll back; Editors see the Releases list', async () => {
    const dir = tree(validTree());
    const { app } = await authApp(database.current, { env: { CONTENT_DIR: dir } });
    const db = database.current.db;
    const people: Record<string, Browser> = {};
    for (const [n, role] of [
      [1, 'admin'],
      [2, 'editor'],
      [3, 'reviewer'],
    ] as const) {
      const email = `releases-${role}-${Date.now()}@test.hwdojo.com`;
      const b = new Browser(app, `203.0.113.${n + 120}`);
      await b.signInWithCode(database.current, email);
      if (role === 'admin') await new Admin(db, fixedClock(NOW)).bootstrapAdmin(email);
      else await db.update(users).set({ role }).where(eq(users.email, email));
      await b.signInWithCode(database.current, email);
      people[role] = b;
    }
    const { a, b } = await withEdits(dir);
    const post = (who: Browser, path: string, json: unknown) => who.fetch(path, { method: 'POST', json });

    expect((await post(people.reviewer!, `/api/admin/content/items/${a}/publish`, {})).status).toBe(403);
    expect((await post(people.editor!, `/api/admin/content/items/${a}/publish`, { note: 'Typo' })).status).toBe(202);
    expect((await post(people.admin!, `/api/admin/content/items/${b}/publish`, {})).status).toBe(202);
    expect((await post(people.admin!, `/api/admin/content/items/${b}/publish`, {})).status).toBe(409);

    const items = (await (await people.editor!.fetch('/api/admin/content/items')).json()) as { items: { id: number; publishing: string | null }[] };
    expect(items.items.find((i) => i.id === a)?.publishing).toBe('pending');

    expect((await people.editor!.fetch('/api/admin/releases')).status).toBe(200);
    expect((await people.reviewer!.fetch('/api/admin/releases')).status).toBe(403);
    const [pending] = ((await (await people.admin!.fetch('/api/admin/releases')).json()) as { releases: { id: number }[] }).releases;
    expect((await post(people.editor!, `/api/admin/releases/${pending!.id}/rollback`, { reason: 'nope' })).status).toBe(403);
    expect((await post(people.admin!, `/api/admin/releases/${pending!.id}/rollback`, { reason: 'Not live yet' })).status).toBe(409);
    expect((await db.select().from(releases)).length).toBe(1);
  });
});
