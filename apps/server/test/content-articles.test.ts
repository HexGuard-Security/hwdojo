import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildContent } from '@hwdojo/content';
import { fixedClock } from '@hwdojo/shared';
import { eq, sql } from 'drizzle-orm';
import sharp from 'sharp';
import { beforeEach, describe, expect, it } from 'vitest';
import { Admin } from '../src/admin/service.ts';
import { ContentAdmin } from '../src/content/admin.ts';
import { ContentLocks } from '../src/content/locks.ts';
import { MediaStore, mediaDirFor } from '../src/content/media.ts';
import { RedirectsAdmin } from '../src/content/redirects.ts';
import { fingerprint, refreshArticles } from '../src/content/refresh-articles-cli.ts';
import { MAX_WAIT_MS, Releases } from '../src/content/releases.ts';
import { draftLeaks, importContent, postgresSource } from '../src/content/store.ts';
import { contentItems, contentRevisions, redirects, releases as releaseRows, users } from '../src/schema.ts';
import { lessonMd, tree, validTree } from './content-tree.ts';
import { useTestDatabase } from './test-database.ts';

// Articles (spec #139, ticket #155).
const database = useTestDatabase();
const NOW = new Date('2026-12-05T09:00:00Z');
const NO_LABS = { contentSet: 'test', urls: [], paths: [], redirects: [], termsVersion: null, lessons: [], labs: [], pricing: { placeholder: true, checkoutOpen: false, plans: [] }, checkpoints: {} } as never;
const ok = { build: async () => ({ ok: true as const, releaseDir: '/x' }), rollback: async () => ({ ok: true as const }) };

beforeEach(async () => {
  const db = database.current.db;
  await db.execute(sql`truncate content_items, content_revisions, content_media, media, releases, release_items, redirects, published_urls, content_moves restart identity cascade`);
  await db.execute(sql`delete from users where id = 'ed-1'`);
  await db.insert(users).values({ id: 'ed-1', name: 'Eve Example', email: 'eve@test.hwdojo.com', role: 'editor' });
});

async function setup(files: Record<string, string> = {}) {
  const db = database.current.db;
  const dir = tree(validTree(files));
  await importContent(db, dir, 'test', NOW);
  const clock = fixedClock(NOW);
  const releases = new Releases(db, clock);
  // The build reads originals from the default store, as in production.
  const store = new MediaStore(db, clock, mediaDirFor());
  const content = new ContentAdmin(db, clock, dir, NO_LABS, store);
  const goLive = async () => {
    clock.advance(MAX_WAIT_MS + 1);
    while ((await releases.runDue(ok)) !== 'idle');
  };
  const build = async (set: 'production' | 'staging' = 'production') => {
    const out = mkdtempSync(join(tmpdir(), 'hwdojo-articles-build-'));
    try {
      return await buildContent({ contentDir: dir, contentSet: set, media: { dir: out, urlPrefix: '/media' }, source: await postgresSource(db, dir, set) });
    } finally {
      rmSync(out, { recursive: true, force: true });
    }
  };
  return { db, dir, clock, releases, store, content, goLive, build };
}

describe('One-time article refresh', { timeout: 60_000 }, () => {
  async function batch() {
    const files: Record<string, string> = {};
    for (const slug of ['a', 'b']) {
      files[`articles/${slug}/index.md`] = `---\ntitle: Original ${slug}\nsummary: Original summary.\nstatus: published\nauthor: Original Author\ncover: ./cover.svg\ncoverAlt: A board\nrelated: [path:p]\n---\nOriginal body.\n`;
      files[`articles/${slug}/cover.svg`] = '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="20"><rect width="40" height="20"/></svg>';
    }
    const ctx = await setup(files);
    const { db, dir, clock } = ctx;
    const original = await db.select().from(contentItems).where(eq(contentItems.kind, 'article')).orderBy(contentItems.slug);
    const baseline: Record<string, string> = {};
    for (const item of original) {
      const [rev] = await db.select().from(contentRevisions).where(eq(contentRevisions.id, item.publishedRevisionId!));
      baseline[item.slug] = fingerprint(rev!.fields as object, rev!.body, rev!.media);
    }
    const write = (slug: string, body = 'Revised body.') => {
      const file = `articles/${slug}/index.md`;
      writeFileSync(join(dir, file), files[file]!.replace('status: published', 'status: draft').replace('title: Original', 'title: Revised').replace('Original summary.', 'Revised summary.').replace('Original body.', body));
    };
    write('a');
    write('b');
    clock.advance(86_400_000);
    return { ...ctx, original, write, refresh: (apply: boolean) => refreshArticles(db, clock, dir, NO_LABS, apply, baseline) };
  }

  it('preflights without writing and queues one reversible Agent release, retaining bylines, dates and media', async () => {
    const { db, refresh, original, build, goLive, releases } = await batch();
    const before = (await build()).content.articles;
    expect(await refresh(false)).toMatchObject({ changed: ['a', 'b'], releaseId: null });
    expect(await db.select().from(contentItems).where(eq(contentItems.kind, 'article')).orderBy(contentItems.slug)).toEqual(original);
    expect(await releases.list()).toHaveLength(0);
    const result = await refresh(true);
    expect(result.releaseId).toEqual(expect.any(Number));
    expect((await db.select().from(releaseRows))[0]).toMatchObject({ requestedBy: 'agent', status: 'pending' });
    expect((await releases.list())[0]!.items.map((i) => i.url).sort()).toEqual(['/articles/a', '/articles/b']);
    expect(await refresh(true)).toMatchObject({ changed: [], releaseId: null });
    await goLive();
    const after = (await build()).content.articles;
    for (const prev of before) {
      expect(after.find((a) => a.slug === prev.slug)).toMatchObject({
        title: `Revised ${prev.slug}`, summary: 'Revised summary.', html: expect.stringContaining('Revised body.'),
        publishedAt: prev.publishedAt, author: prev.author, coverHtml: prev.coverHtml, related: prev.related,
      });
    }
    expect(await refresh(true)).toMatchObject({ changed: [], releaseId: null });
    expect(await releases.list()).toHaveLength(1);
  });

  it('refuses unexpected folders, unpublished articles, editor locks and unpublished changes', async () => {
    const { db, clock, content, dir, original, refresh, releases, goLive } = await batch();
    const id = original[1]!.id;
    const locks = new ContentLocks(db, clock);
    await locks.acquire(id, 'ed-1');
    await expect(refresh(true)).rejects.toThrow('being edited');
    await locks.release(id, 'ed-1');
    await releases.request('ed-1');
    await expect(refresh(true)).rejects.toThrow('in progress');
    await goLive();
    await db.update(contentItems).set({ state: 'retired' }).where(eq(contentItems.id, id));
    await expect(refresh(true)).rejects.toThrow('published article');
    await db.update(contentItems).set({ state: 'published' }).where(eq(contentItems.id, id));
    await content.save(id, { body: 'Work in progress' }, 'ed-1');
    await expect(refresh(true)).rejects.toThrow('unpublished changes');
    expect((await content.get(id))!.body).toBe('Work in progress');
    mkdirSync(join(dir, 'articles', 'unexpected'));
    await expect(refresh(true)).rejects.toThrow('original article folders');
  });

  it('a failed worker build restores both published revisions and leaves new drafts for review', async () => {
    const { db, clock, original, refresh, releases } = await batch();
    await refresh(true);
    clock.advance(MAX_WAIT_MS + 1);
    expect(await releases.runDue({ ...ok, build: async () => ({ ok: false, error: 'Build failed' }) })).toBe('failed');
    for (const item of original) {
      const [restored] = await db.select().from(contentItems).where(eq(contentItems.id, item.id));
      expect(restored).toMatchObject({ publishedRevisionId: item.publishedRevisionId, workingRevisionId: expect.any(Number) });
    }
    await expect(refresh(true)).rejects.toThrow('unpublished changes');
  });

  it('rolls back all edits on a failed CMS check and refuses changed live text or metadata', async () => {
    const { db, original, write, refresh, releases } = await batch();
    write('b', '[Bad link](lesson:p/does-not-exist)');
    await expect(refresh(true)).rejects.toThrow('does-not-exist');
    expect(await db.select().from(contentItems).where(eq(contentItems.kind, 'article')).orderBy(contentItems.slug)).toEqual(original);
    expect(await releases.list()).toHaveLength(0);
    const id = original[1]!.publishedRevisionId!;
    await db.update(contentRevisions).set({ body: 'An editor changed this' }).where(eq(contentRevisions.id, id));
    await expect(refresh(true)).rejects.toThrow('differs from the original');
    await db.update(contentRevisions).set({ media: {} }).where(eq(contentRevisions.id, id));
    await expect(refresh(false)).rejects.toThrow('metadata or media differ');
  });
});

describe('Articles in the admin', { timeout: 60_000 }, () => {
  it('an Editor writes one with a cover and Related pages, Publishes it, and it’s signed with their author name', async () => {
    const { db, clock, releases, store, content, goLive, build } = await setup();
    await new Admin(db, clock, { passes: null as never, mailer: null as never, paidLabs: [] }).setAuthorName('ed-1', 'Eve K.');
    const created = await content.createDraft({ kind: 'article', title: 'Reading boot banners' }, 'ed-1');
    if (typeof created === 'string') throw new Error(created);
    expect(created.url).toBe('/articles/reading-boot-banners');

    const up = await store.upload(await sharp({ create: { width: 64, height: 32, channels: 3, background: '#123' } }).png().toBuffer(), 'banner.png', 'ed-1');
    if (typeof up === 'string') throw new Error(up);
    const placed = await content.attach(created.id, up.sha256, 'ed-1');
    if (typeof placed === 'string') throw new Error(placed);
    await content.save(created.id, { body: 'Read [Lesson A](lesson:p/a) first.\n', fields: { summary: 'What a board prints at power-on, and why it matters.', cover: `./${placed.file}`, coverAlt: 'A console', related: ['lesson:p/b', 'path:p'] } }, 'ed-1');
    expect((await content.get(created.id))!.fields).toMatchObject({ cover: './banner.png', coverAlt: 'A console', related: ['lesson:p/b', 'path:p'] });

    // A Draft: not in production, and no Draft words leak.
    expect((await build()).content.articles).toEqual([]);

    expect(await releases.publishMany([created.id], 'ed-1', 'First Article')).toMatchObject({ releaseId: expect.any(Number) });
    await goLive();
    const built = (await build()).content.articles;
    expect(built).toHaveLength(1);
    expect(built[0]).toMatchObject({ title: 'Reading boot banners', author: 'Eve K.', url: '/articles/reading-boot-banners', related: [{ kind: 'lesson', title: 'Lesson B', url: '/paths/p/b' }, { kind: 'path', title: 'A Path', url: '/paths/p' }] });
    // Dated by its first Publish.
    expect(built[0]!.publishedAt).toBe(NOW.toISOString());
    expect(JSON.stringify(built)).not.toContain('eve@test.hwdojo.com');

    // Removing the cover takes its alt text with it.
    await content.save(created.id, { fields: { cover: null, coverAlt: null } }, 'ed-1');
    expect((await content.get(created.id))!.fields).toMatchObject({ cover: null, coverAlt: null });
  });

  it('link search offers Articles as article: references', async () => {
    const { content } = await setup();
    await content.createDraft({ kind: 'article', title: 'Logic analyzers' }, 'ed-1');
    expect(await content.links('analyzers')).toEqual([expect.objectContaining({ ref: 'article:logic-analyzers', kind: 'article' })]);
  });

  it('a new slug redirects the old address and references follow, in bodies and Related lists', async () => {
    const { db, clock, releases, goLive } = await setup({
      'articles/banners/index.md': '---\ntitle: Banners\nsummary: About banners and what they say.\nstatus: published\n---\nBody.\n',
      'articles/other/index.md': '---\ntitle: Other\nsummary: Another Article, related to Banners.\nstatus: published\nrelated:\n  - article:banners\n---\nSee [banners](article:banners).\n',
      'paths/p/lessons/a/index.md': lessonMd('Also [banners](article:banners).', { title: 'Lesson A' }),
    });
    await releases.request('ed-1');
    await goLive();
    const admin = new RedirectsAdmin(db, clock, releases, ['/', '/paths', '/labs', '/articles']);
    const [banners] = await db.execute(sql`select id from content_items where kind = 'article' and slug = 'banners'`).then((r) => r.rows as { id: number }[]);
    expect(await admin.changeSlug(Number(banners!.id), 'boot-banners', 'ed-1')).toEqual({ url: '/articles/boot-banners', redirects: 1 });
    expect(await db.select({ from: redirects.from, to: redirects.to }).from(redirects)).toEqual([{ from: '/articles/banners', to: '/articles/boot-banners' }]);
    const revs = await db.select({ body: contentRevisions.body, fields: contentRevisions.fields }).from(contentRevisions);
    expect(revs.map((r) => r.body).join('\n')).not.toContain('article:banners');
    expect(revs.find((r) => (r.fields as { title?: string }).title === 'Other')!.fields).toMatchObject({ related: ['article:boot-banners'] });
  });

  it('a production build refuses a Draft Article’s address or title', async () => {
    const { db, content } = await setup();
    const created = await content.createDraft({ kind: 'article', title: 'Secret plans' }, 'ed-1');
    if (typeof created === 'string') throw new Error(created);
    expect(await draftLeaks(db, { content: { paths: [], lessons: [], articles: [{ title: 'Secret plans' }] }, manifest: { urls: ['/articles/secret-plans'] } })).toEqual([
      'Draft article /articles/secret-plans is in a production build',
      'the Draft article title "Secret plans" is in a production build',
    ]);
  });
});
