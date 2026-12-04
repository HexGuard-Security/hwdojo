import { existsSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fixedClock } from '@hwdojo/shared';
import { eq, sql } from 'drizzle-orm';
import sharp from 'sharp';
import { beforeEach, describe, expect, it } from 'vitest';
import { ContentAdmin } from '../src/content/admin.ts';
import { ContentHistory } from '../src/content/history.ts';
import { MAX_WIDTH, MediaStore, processUpload, sanitizeSvg, sha256Of } from '../src/content/media.ts';
import { MAX_WAIT_MS, Releases } from '../src/content/releases.ts';
import { draftOnlyMedia, importContent } from '../src/content/store.ts';
import { contentItems, contentMedia, media, users } from '../src/schema.ts';
import { tree, validTree } from './content-tree.ts';
import { useTestDatabase } from './test-database.ts';

// The media library (spec #139, ticket #153).
const database = useTestDatabase();
const NOW = new Date('2026-12-04T09:00:00Z');
const DAY = 86_400_000;
const NO_LABS = { contentSet: 'test', urls: [], paths: [], redirects: [], termsVersion: null, lessons: [], labs: [], pricing: { placeholder: true, checkoutOpen: false, plans: [] }, checkpoints: {} } as never;
const ok = { build: async () => ({ ok: true as const, releaseDir: '/x' }), rollback: async () => ({ ok: true as const }) };

const png = (width: number, height: number, color = '#2a6') => sharp({ create: { width, height, channels: 3, background: color } }).png().toBuffer();
/** A JPEG as a phone would take it: camera details and where it was taken. */
const photoWithGps = () =>
  sharp({ create: { width: 3200, height: 1800, channels: 3, background: '#888' } })
    .withExif({ IFD0: { Make: 'PhoneCo', Model: 'Pocket 9' }, IFD3: { GPSLatitudeRef: 'N', GPSLatitude: '12/1 58/1 0/1', GPSLongitudeRef: 'E', GPSLongitude: '77/1 35/1 0/1' } })
    .jpeg()
    .toBuffer();

beforeEach(async () => {
  const db = database.current.db;
  await db.execute(sql`truncate content_items, content_revisions, content_media, media, releases, release_items, redirects, published_urls, content_moves restart identity cascade`);
  await db.execute(sql`delete from users where id = 'ed-1'`);
  await db.insert(users).values({ id: 'ed-1', name: 'Eve', email: 'eve@test.hwdojo.com', role: 'editor' });
});

async function setup() {
  const db = database.current.db;
  const dir = tree(validTree());
  await importContent(db, dir, 'test', NOW);
  const clock = fixedClock(NOW);
  const store = new MediaStore(db, clock, mkdtempSync(join(tmpdir(), 'hwdojo-media-test-')));
  const content = new ContentAdmin(db, clock, dir, NO_LABS, store);
  const releases = new Releases(db, clock);
  const idOf = async (slug: string) => (await db.select().from(contentItems).where(eq(contentItems.slug, slug)))[0]!.id;
  const goLive = async () => {
    clock.advance(MAX_WAIT_MS + 1);
    while ((await releases.runDue(ok)) !== 'idle');
  };
  return { db, clock, store, content, releases, idOf, goLive };
}

describe('uploads', { timeout: 60_000 }, () => {
  it('refuses what isn’t an image or is over 10 MB', async () => {
    expect(await processUpload(Buffer.from('%PDF-1.7 not an image'))).toBe('BAD_IMAGE');
    expect(await processUpload(Buffer.concat([await png(10, 10), Buffer.alloc(10 * 1024 * 1024)]))).toBe('TOO_LARGE');
    // Says it's a PNG, isn't one.
    expect(await processUpload(Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(100)]))).toBe('BAD_IMAGE');
  });

  it('scales to 2,400 px wide and strips a photo’s EXIF, its GPS position included', async () => {
    const photo = await photoWithGps();
    expect((await sharp(photo).metadata()).exif).toBeDefined();
    const done = await processUpload(photo);
    if (typeof done === 'string') throw new Error(done);
    expect(done).toMatchObject({ type: 'jpg', width: MAX_WIDTH, height: 1350 });
    const meta = await sharp(done.bytes).metadata();
    expect(meta.width).toBe(MAX_WIDTH);
    expect(meta.exif).toBeUndefined();
    expect(Buffer.from(done.bytes).includes(Buffer.from('PhoneCo'))).toBe(false);
    // Smaller images keep their size.
    const small = await processUpload(await png(640, 480));
    expect(small).toMatchObject({ type: 'png', width: 640, height: 480 });
  });

  it('takes WebP, AVIF and GIF too', async () => {
    const base = sharp({ create: { width: 30, height: 20, channels: 3, background: '#123' } });
    for (const [type, bytes] of [
      ['webp', await base.clone().webp().toBuffer()],
      ['avif', await base.clone().avif().toBuffer()],
      ['gif', await base.clone().gif().toBuffer()],
    ] as const) {
      expect(await processUpload(bytes), type).toMatchObject({ type, width: 30, height: 20 });
    }
  });

  it('cleans SVGs of scripts, event handlers, foreign HTML and links', async () => {
    const evil = `<?xml version="1.0"?>
<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="120" height="80" viewBox="0 0 120 80" onload="alert(1)">
  <script>alert(2)</script>
  <a href="javascript:alert(3)"><rect width="10" height="10"/></a>
  <foreignObject><iframe src="https://evil.example"></iframe></foreignObject>
  <use xlink:href="https://evil.example/x.svg#a"/>
  <circle cx="40" cy="40" r="20" fill="#2a6" onclick="alert(4)"/>
</svg>`;
    const done = await processUpload(Buffer.from(evil));
    if (typeof done === 'string') throw new Error(done);
    const out = Buffer.from(done.bytes).toString('utf8');
    expect(done).toMatchObject({ type: 'svg', width: 120, height: 80 });
    expect(out).toContain('<circle');
    expect(out).toContain('viewBox="0 0 120 80"');
    expect(out).not.toMatch(/script|onload|onclick|javascript:|foreignObject|iframe|evil\.example/i);
    expect(sanitizeSvg('<svg><script>alert(1)</script></svg>')).toBe('<svg></svg>\n');
  });
});

describe('the library', { timeout: 60_000 }, () => {
  it('lists and finds uploads; attaching one to an item suggests its default alt text; each figure keeps its own', async () => {
    const { store, content, idOf } = await setup();
    const up = await store.upload(await png(800, 600), 'Logic Analyzer.png', 'ed-1');
    if (typeof up === 'string') throw new Error(up);
    await store.upload(await png(100, 100, '#a00'), 'board-top.png', 'ed-1');
    expect(await store.setAlt(up.sha256, 'A logic analyzer clipped to the UART pins')).toBeNull();

    expect((await store.list('analyzer')).map((m) => [m.filename, m.width, m.uploadedBy, m.usedBy])).toEqual([['Logic Analyzer.png', 800, 'Eve', 0]]);
    expect((await store.list('uart pins')).map((m) => m.sha256)).toEqual([up.sha256]);
    expect(await store.list()).toHaveLength(2);

    const a = await idOf('a');
    expect(await content.attach(a, up.sha256, 'ed-1')).toEqual({ file: 'logic-analyzer.png', sha256: up.sha256, alt: 'A logic analyzer clipped to the UART pins' });
    // In another item it gets a name of its own there.
    expect(await content.attach(await idOf('b'), up.sha256, 'ed-1')).toMatchObject({ file: 'logic-analyzer.png' });
    expect(await content.attach(a, 'f'.repeat(64), 'ed-1')).toBe('NO_SUCH_IMAGE');
    expect((await store.list('analyzer'))[0]).toMatchObject({ usedBy: 2, published: false });
    // Alt text is per use: the figure's own, in the Markdown; the library's is only a suggestion.
    await content.save(a, { body: '![The analyzer on pins 2 and 3](./logic-analyzer.png)\n' }, 'ed-1');
    expect((await content.get(a))!.body).toContain('![The analyzer on pins 2 and 3]');
  });

  it('an image only a Draft uses has no public address: a production build containing it is refused', async () => {
    const { db, store, content, idOf, releases, goLive } = await setup();
    const a = await idOf('a');
    const up = await store.upload(await png(50, 50), 'secret-board.png', 'ed-1');
    if (typeof up === 'string') throw new Error(up);
    await content.attach(a, up.sha256, 'ed-1');

    const out = mkdtempSync(join(tmpdir(), 'hwdojo-media-out-'));
    writeFileSync(join(out, `${up.sha256.slice(0, 12)}-480.webp`), 'x');
    writeFileSync(join(out, 'aaaaaaaaaaaa-480.webp'), 'x');
    expect(await draftOnlyMedia(db, out)).toEqual([`the Draft-only image ${up.sha256} is in a production build (${up.sha256.slice(0, 12)}-480.webp)`]);

    // Once Published it's public, as the build will have it.
    await content.save(a, { body: '![Board](./secret-board.png)\n' }, 'ed-1');
    await releases.publishMany([a], 'ed-1', 'With a photo');
    await goLive();
    expect(await draftOnlyMedia(db, out)).toEqual([]);
    expect((await store.list('secret'))[0]).toMatchObject({ published: true });
  });

  it('deleting an image any Revision uses is refused, history included', async () => {
    const { store, content, idOf, releases, goLive } = await setup();
    const a = await idOf('a');
    const up = await store.upload(await png(50, 50), 'old.png', 'ed-1');
    if (typeof up === 'string') throw new Error(up);
    await content.attach(a, up.sha256, 'ed-1');
    await releases.publishMany([a], 'ed-1', 'v1');
    await goLive();
    expect(await store.remove(up.sha256)).toBe('IN_USE');

    const loose = await store.upload(await png(20, 20, '#00f'), 'loose.png', 'ed-1');
    if (typeof loose === 'string') throw new Error(loose);
    expect(await store.remove(loose.sha256)).toBeNull();
    expect(existsSync(store.pathOf(loose.sha256))).toBe(false);
    expect(await store.remove(loose.sha256)).toBe('NOT_FOUND');
  });
});

describe('cleanup', { timeout: 60_000 }, () => {
  it('marks images no Revision uses as Unused and deletes them 30 days later; one used again is kept', async () => {
    const { db, clock, store, content, idOf } = await setup();
    const used = await store.upload(await png(10, 10, '#010'), 'used.png', 'ed-1');
    const unused = await store.upload(await png(10, 10, '#020'), 'unused.png', 'ed-1');
    const comeback = await store.upload(await png(10, 10, '#030'), 'comeback.png', 'ed-1');
    if (typeof used === 'string' || typeof unused === 'string' || typeof comeback === 'string') throw new Error('upload failed');
    await content.attach(await idOf('a'), used.sha256, 'ed-1');
    const imported = (await db.select().from(media)).length - 3;

    expect(await store.sweep()).toEqual({ marked: 2, cleared: 0, deleted: 0 });
    expect((await store.list('unused'))[0]!.unusedSince).toBe(NOW.toISOString());

    clock.advance(10 * DAY);
    await content.attach(await idOf('b'), comeback.sha256, 'ed-1');
    expect(await store.sweep()).toEqual({ marked: 0, cleared: 1, deleted: 0 });

    clock.advance(21 * DAY);
    expect(await store.sweep()).toEqual({ marked: 0, cleared: 0, deleted: 1 });
    expect(await store.info(unused.sha256)).toBeNull();
    expect(existsSync(store.pathOf(unused.sha256))).toBe(false);
    expect(await store.info(comeback.sha256)).not.toBeNull();
    expect(await store.info(used.sha256)).not.toBeNull();
    expect(await db.select().from(media)).toHaveLength(imported + 2);
  });

  it('images only a discarded draft used are kept while that draft is (90 days), then go', async () => {
    const { db, clock, store, content, idOf } = await setup();
    const a = await idOf('a');
    const up = await store.upload(await png(12, 12), 'draft-only.png', 'ed-1');
    if (typeof up === 'string') throw new Error(up);
    await content.attach(a, up.sha256, 'ed-1');
    const history = new ContentHistory(db, clock);
    const live = (await history.list(a))!.find((v) => v.kind === 'live')!;
    expect(await history.restore(a, live.id, 'ed-1')).toMatchObject({ discarded: expect.any(Number) });
    // Discarded, not gone: still in use.
    expect(await store.sweep()).toMatchObject({ marked: 0 });
    clock.advance(91 * DAY);
    await history.deleteOldDiscarded();
    expect(await store.sweep()).toMatchObject({ marked: 1 });
  });
});

describe('moving originals out of Postgres', () => {
  it('writes each to disk by hash, records it, and empties the old table', async () => {
    const { db, store } = await setup();
    const bytes = await png(16, 9);
    const sha256 = sha256Of(bytes);
    await db.insert(contentMedia).values({ sha256, bytes });
    expect(await store.read(sha256)).toEqual(new Uint8Array(bytes));
    expect(await store.moveFromDatabase()).toBe(1);
    expect(existsSync(store.pathOf(sha256))).toBe(true);
    expect(await store.info(sha256)).toMatchObject({ type: 'png', width: 16, height: 9 });
    expect(await db.select().from(contentMedia)).toEqual([]);
    expect(await store.read(sha256)).toEqual(new Uint8Array(bytes));
    expect(await store.moveFromDatabase()).toBe(0);
  });
});
