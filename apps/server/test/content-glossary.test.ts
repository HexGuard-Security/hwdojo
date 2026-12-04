import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildContent } from '@hwdojo/content';
import { fixedClock } from '@hwdojo/shared';
import { sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { ContentAdmin } from '../src/content/admin.ts';
import { RedirectsAdmin } from '../src/content/redirects.ts';
import { MAX_WAIT_MS, Releases } from '../src/content/releases.ts';
import { importContent, postgresSource } from '../src/content/store.ts';
import { contentRevisions, redirects, users } from '../src/schema.ts';
import { lessonMd, tree, validTree } from './content-tree.ts';
import { useTestDatabase } from './test-database.ts';

// Glossary terms (spec #139, ticket #156).
const database = useTestDatabase();
const NOW = new Date('2026-12-05T09:00:00Z');
const NO_LABS = { contentSet: 'test', urls: [], paths: [], redirects: [], termsVersion: null, lessons: [], labs: [], pricing: { placeholder: true, checkoutOpen: false, plans: [] }, checkpoints: {} } as never;
const ok = { build: async () => ({ ok: true as const, releaseDir: '/x' }), rollback: async () => ({ ok: true as const }) };

beforeEach(async () => {
  const db = database.current.db;
  await db.execute(sql`truncate content_items, content_revisions, content_media, media, releases, release_items, redirects, published_urls, content_moves restart identity cascade`);
  await db.execute(sql`delete from users where id = 'ed-1'`);
  await db.insert(users).values({ id: 'ed-1', name: 'Eve', email: 'eve@test.hwdojo.com', role: 'editor' });
});

async function setup(files: Record<string, string> = {}) {
  const db = database.current.db;
  const dir = tree(validTree(files));
  await importContent(db, dir, 'test', NOW);
  const clock = fixedClock(NOW);
  const releases = new Releases(db, clock);
  const content = new ContentAdmin(db, clock, dir, NO_LABS);
  const goLive = async () => {
    clock.advance(MAX_WAIT_MS + 1);
    while ((await releases.runDue(ok)) !== 'idle');
  };
  const build = async () => {
    const out = mkdtempSync(join(tmpdir(), 'hwdojo-glossary-build-'));
    try {
      return await buildContent({ contentDir: dir, contentSet: 'production', media: { dir: out, urlPrefix: '/media' }, source: await postgresSource(db, dir, 'production') });
    } finally {
      rmSync(out, { recursive: true, force: true });
    }
  };
  return { db, clock, releases, content, goLive, build };
}

describe('Glossary terms in the admin', { timeout: 60_000 }, () => {
  it('an Editor creates, edits and Publishes a term; Used in follows the Published Lessons that link to it', async () => {
    const { releases, content, goLive, build } = await setup({ 'paths/p/lessons/a/index.md': lessonMd('No term yet.', { title: 'Lesson A' }) });
    const created = await content.createDraft({ kind: 'term', title: 'UART' }, 'ed-1');
    if (typeof created === 'string') throw new Error(created);
    expect(created.url).toBe('/glossary/uart');
    await content.save(created.id, { body: 'Mostly 115200 baud.\n', fields: { definition: 'A two-wire serial link most boards use for their console.', aka: ['serial console'], related: ['lesson:p/b'], summary: 'ignored' } }, 'ed-1');
    expect((await content.get(created.id))!.fields).toEqual({ title: 'UART', aka: ['serial console'], definition: 'A two-wire serial link most boards use for their console.', related: ['lesson:p/b'], searchTitle: null, searchDescription: null, hideFromSearch: null });
    expect(await content.links('uart')).toEqual([expect.objectContaining({ ref: 'term:uart', kind: 'term' })]);

    await releases.publishMany([created.id], 'ed-1', 'New term');
    await goLive();
    let term = (await build()).content.terms[0]!;
    expect(term).toMatchObject({ title: 'UART', aka: ['serial console'], usedIn: [], related: [{ kind: 'lesson', title: 'Lesson B', url: '/paths/p/b' }] });

    // A Lesson starts linking to it: Used in follows once that's Published.
    const [a] = (await content.list('ed-1')).filter((i) => i.slug === 'a');
    await content.save(a!.id, { body: 'Over [UART](term:uart).\n' }, 'ed-1');
    expect((await build()).content.terms[0]!.usedIn).toEqual([]);
    await releases.publishMany([a!.id], 'ed-1', 'Link the term');
    await goLive();
    term = (await build()).content.terms[0]!;
    expect(term.usedIn).toEqual([{ kind: 'lesson', title: 'Lesson A', url: '/paths/p/a' }]);
  });

  it('a new slug redirects the old address and term: references follow', async () => {
    const { db, clock, releases, goLive } = await setup({
      'glossary/uart/index.md': '---\ntitle: UART\ndefinition: A serial link.\nstatus: published\n---\n',
      'paths/p/lessons/a/index.md': lessonMd('Over [UART](term:uart).', { title: 'Lesson A' }),
    });
    await releases.request('ed-1');
    await goLive();
    const [uart] = (await db.execute(sql`select id from content_items where kind = 'term'`)).rows as { id: number }[];
    const admin = new RedirectsAdmin(db, clock, releases, ['/', '/glossary']);
    expect(await admin.changeSlug(Number(uart!.id), 'serial-uart', 'ed-1')).toEqual({ url: '/glossary/serial-uart', redirects: 1 });
    expect(await db.select({ from: redirects.from, to: redirects.to }).from(redirects)).toEqual([{ from: '/glossary/uart', to: '/glossary/serial-uart' }]);
    expect((await db.select({ body: contentRevisions.body }).from(contentRevisions)).map((r) => r.body).join('\n')).toContain('(term:serial-uart)');
  });
});
