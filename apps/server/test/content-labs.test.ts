import { cpSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { buildContent, splitFrontmatter } from '@hwdojo/content';
import { fixedClock } from '@hwdojo/shared';
import { and, eq, sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { stringify } from 'yaml';
import { LAB_TEXT } from '../src/content/labs.ts';
import { ContentAdmin, publishCheck } from '../src/content/admin.ts';
import { RedirectsAdmin } from '../src/content/redirects.ts';
import { MAX_WAIT_MS, Releases } from '../src/content/releases.ts';
import { importContent, postgresSource } from '../src/content/store.ts';
import { adminActions, contentItems, contentRevisions, itemProgress, users } from '../src/schema.ts';
import { useTestDatabase } from './test-database.ts';

// Labs in the admin (spec #139, ticket #152): Lab text in Postgres, the Lab package in git.
const database = useTestDatabase();
const REPO_CONTENT = resolve(import.meta.dirname, '../../../content');
const NOW = new Date('2026-12-05T09:00:00Z');
const NO_LABS = { contentSet: 'test', urls: [], paths: [], redirects: [], termsVersion: null, lessons: [], labs: [], pricing: { placeholder: true, checkoutOpen: false, plans: [] }, checkpoints: {} } as never;
const ok = { build: async () => ({ ok: true as const, releaseDir: '/x' }), rollback: async () => ({ ok: true as const }) };

beforeEach(async () => {
  const db = database.current.db;
  await db.execute(sql`truncate content_items, content_revisions, content_media, media, releases, release_items, redirects, published_urls, content_moves restart identity cascade`);
  await db.execute(sql`delete from users where id in ('ed-1', 'admin-1', 'learner-1', 'learner-2')`);
  await db.insert(users).values([
    { id: 'ed-1', name: 'Eve', email: 'eve@test.hwdojo.com', role: 'editor' },
    { id: 'admin-1', name: 'Asha', email: 'asha@test.hwdojo.com', role: 'admin' },
    { id: 'learner-1', name: 'Lee', email: 'lee@test.hwdojo.com' },
    { id: 'learner-2', name: 'Lin', email: 'lin@test.hwdojo.com' },
  ]);
});

async function setup() {
  const db = database.current.db;
  await importContent(db, REPO_CONTENT, 'production', NOW);
  const clock = fixedClock(NOW);
  const releases = new Releases(db, clock);
  const content = new ContentAdmin(db, clock, REPO_CONTENT, NO_LABS);
  const idOf = async (slug: string) => (await db.select().from(contentItems).where(and(eq(contentItems.kind, 'lab'), eq(contentItems.slug, slug))))[0]!.id;
  const goLive = async () => {
    clock.advance(MAX_WAIT_MS + 1);
    while ((await releases.runDue(ok)) !== 'idle');
  };
  const build = async () => {
    const out = mkdtempSync(join(tmpdir(), 'hwdojo-labs-build-'));
    try {
      return await buildContent({ contentDir: REPO_CONTENT, contentSet: 'production', media: { dir: out, urlPrefix: '/media' }, source: await postgresSource(db, REPO_CONTENT, 'production') });
    } finally {
      rmSync(out, { recursive: true, force: true });
    }
  };
  return { db, clock, releases, content, idOf, goLive, build };
}

describe('Labs in the admin', { timeout: 120_000 }, () => {
  it('builds published instructions and hints from Postgres in package order without the files’ text', async () => {
    const db = database.current.db;
    const root = mkdtempSync(join(tmpdir(), 'hwdojo-labs-'));
    try {
      const contentDir = join(root, 'content');
      cpSync(REPO_CONTENT, contentDir, { recursive: true });
      const slug = 'uart-console';
      const lab = join(contentDir, 'labs', slug, 'lab.md');
      const steps = join(contentDir, 'labs', slug, 'steps');
      const names = readdirSync(steps).filter((name) => name.endsWith('.md')).sort();
      const settings = splitFrontmatter(readFileSync(lab, 'utf8'))!.data as Record<string, unknown>;
      expect(settings.status).toBe('published');
      writeFileSync(lab, `---\n${stringify(settings)}---\nExplore the test board.\n`);
      for (const name of names) {
        const id = name.slice(3, -3);
        writeFileSync(join(steps, name), `---\ntitle: Inspect ${id}\nhints: [Look near ${id}.]\n---\nCheck ${id} now.\n`);
      }
      await importContent(db, contentDir, 'production', NOW);

      // Only package settings and numbered filenames remain. Reverse the order
      // so following the imported Revision's array would fail.
      for (const key of [...LAB_TEXT, 'access', 'status']) delete settings[key];
      rmSync(lab);
      writeFileSync(lab, `---\n${stringify(settings)}---\n`);
      for (const name of names) rmSync(join(steps, name));
      const order = names.map((name) => name.slice(3, -3)).reverse();
      order.forEach((id, i) => writeFileSync(join(steps, `${names[i]!.slice(0, 3)}${id}.md`), ''));

      const source = await postgresSource(db, contentDir, 'production');
      const built = await buildContent({ contentDir, contentSet: 'production', media: { dir: join(root, 'media'), urlPrefix: '/media' }, source });
      const page = built.content.labs.find((l) => l.slug === slug)!;
      expect(page.status).toBe('published');
      expect(page.introHtml).toContain('Explore the test board.');
      expect(page.steps.map((s) => s.slug)).toEqual(order);
      expect(built.manifest.labs.find((l) => l.slug === slug)!.steps).toEqual(order.map((id) => ({
        slug: id, title: `Inspect ${id}`, hints: [`Look near ${id}.`], html: expect.stringContaining(`Check ${id} now.`),
      })));
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('today’s Lab text is imported once and listed as editable; the package’s Steps come in package order', async () => {
    const { db, content, idOf } = await setup();
    const labs = (await content.list('ed-1')).filter((i) => i.kind === 'lab');
    expect(labs.map((l) => l.slug).sort()).toEqual(['assess-a-keypad', 'blink-serial', 'config-log', 'decode-the-can-bus', 'decode-the-nvs', 'dump-to-login', 'find-the-fix', 'find-the-hidden-partition', 'flip-a-flag-in-ram', 'i2c-eeprom', 'measure-before-you-connect', 'patch-the-check', 'reverse-the-pin', 'skip-the-signature', 'sniff-the-wiegand', 'spi-flash-dump', 'swd-dump', 'swd-patch', 'uart-console', 'verify-the-firmware']);
    expect(labs.every((l) => !l.readOnly && l.url.startsWith('/labs/'))).toBe(true);
    expect((await importContent(db, REPO_CONTENT, 'production', NOW)).imported).toBe(0);

    const lab = (await content.get(await idOf('uart-console')))!;
    expect(lab.fields).toMatchObject({ title: 'Find and talk to a UART console', minutes: 30, learn: expect.arrayContaining([expect.stringContaining('multimeter')]) });
    expect(lab).toMatchObject({ access: 'free', labPackage: { present: true, board: 'hwdojo-cam', tools: ['uart-adapter', 'multimeter', 'logic-analyzer'] } });
    expect(lab.steps!.map((s) => s.slug)).toEqual(['find-ground', 'find-tx', 'measure-the-baud', 'read-the-console', 'log-in', 'find-the-hidden-command']);
    expect(lab.steps![0]).toMatchObject({ title: 'Find ground and power', hints: expect.arrayContaining(['Only one pad is ground.']) });
  });

  it('an Editor changes the text and a Step’s hint; Steps can’t be added, removed or reordered; Publish puts it live', async () => {
    const { content, releases, idOf, goLive, build } = await setup();
    const id = await idOf('uart-console');
    const steps = (await content.get(id))!.steps!;
    const edited = steps.map((s, i) => (i === 0 ? { ...s, hints: [...s.hints, 'Try the pad nearest the corner.'] } : s));
    // Reversed, with a made-up Step and one left out: only the package's Steps, in its order.
    await content.save(id, { body: 'A new introduction.\n', fields: { title: 'Talk to a UART console', steps: [{ slug: 'made-up', title: 'Nope', hints: [], body: 'x' }, ...edited.slice(0, 5).reverse()] } }, 'ed-1');
    const saved = (await content.get(id))!;
    expect(saved.steps!.map((s) => s.slug)).toEqual(steps.map((s) => s.slug));
    expect(saved.steps![0]!.hints).toContain('Try the pad nearest the corner.');

    expect(await releases.publishMany([id], 'ed-1', 'Clearer hints')).toMatchObject({ releaseId: expect.any(Number) });
    await goLive();
    const built = await build();
    const page = built.content.labs.find((l) => l.slug === 'uart-console')!;
    expect(page.title).toBe('Talk to a UART console');
    expect(page.introHtml).toContain('A new introduction.');
    expect(page.steps.map((s) => s.slug)).toEqual(steps.map((s) => s.slug));
    expect(built.manifest.labs.find((l) => l.slug === 'uart-console')!.steps[0]!.hints).toContain('Try the pad nearest the corner.');
    // The package is untouched: same Board, firmware and Flag.
    expect(built.manifest.labs.find((l) => l.slug === 'uart-console')).toMatchObject({ board: 'hwdojo-cam', flag: { word: 'uart', length: 29 } });
  });

  it('free or paid is an Admin action with a reason, through a content Release', async () => {
    const { db, releases, idOf, goLive, build } = await setup();
    const id = await idOf('blink-serial');
    expect(await releases.changeAccess(id, 'free', 'admin-1', 'No change')).toBe('NO_CHANGE');
    expect(await releases.changeAccess(id, 'paid', 'admin-1', 'Moving it behind the Pass')).toMatchObject({ releaseId: expect.any(Number) });
    await goLive();
    expect((await build()).manifest.labs.find((l) => l.slug === 'blink-serial')!.access).toBe('paid');
    const [action] = await db.select().from(adminActions).where(eq(adminActions.action, 'content-access'));
    expect(action).toMatchObject({ actorId: 'admin-1', reason: 'Moving it behind the Pass', details: { url: '/labs/blink-serial', from: 'free', to: 'paid' } });
  });

  it('Publish shows how many Learners are partway through, and is refused without the Lab package', async () => {
    const { db, content, idOf } = await setup();
    const id = await idOf('swd-dump');
    await content.save(id, { fields: { summary: 'Halt the chip over SWD and dump its flash and RAM to find the key.' } }, 'ed-1');
    await db.insert(itemProgress).values([
      { userId: 'learner-1', kind: 'lab', path: 'debug-ports', item: 'swd-dump', state: 'in_progress', updatedAt: NOW },
      { userId: 'learner-2', kind: 'lab', path: 'debug-ports', item: 'swd-dump', state: 'complete', completedAt: NOW, updatedAt: NOW },
    ]);
    const check = await publishCheck(db, REPO_CONTENT, [id]);
    expect(check.errors).toEqual([]);
    expect(check.partway).toEqual([{ title: expect.any(String), learners: 1 }]);

    // A Lab whose package isn't in the running code (it ships with a later code Release).
    const [ghost] = await db.insert(contentItems).values({ kind: 'lab', slug: 'not-shipped', state: 'draft', createdAt: NOW, updatedAt: NOW }).returning();
    const [rev] = await db.insert(contentRevisions).values({ itemId: ghost!.id, status: 'working', fields: { title: 'Soon' }, body: '' }).returning();
    await db.update(contentItems).set({ workingRevisionId: rev!.id }).where(eq(contentItems.id, ghost!.id));
    expect((await publishCheck(db, REPO_CONTENT, [ghost!.id])).errors).toContainEqual(expect.stringContaining('has no Lab package in the running code yet'));
  });

  it('a Lab’s address and existence come from its package: no slug changes, no deleting', async () => {
    const { db, clock, releases, content, idOf } = await setup();
    const id = await idOf('swd-patch');
    expect(await new RedirectsAdmin(db, clock, releases, ['/']).changeSlug(id, 'patching', 'admin-1')).toBe('LAB_PACKAGE');
    await db.update(contentItems).set({ state: 'draft', publishedRevisionId: null }).where(eq(contentItems.id, id));
    expect(await content.deleteDraft(id, { id: 'admin-1', admin: true })).toBe('LAB_PACKAGE');
  });
});
