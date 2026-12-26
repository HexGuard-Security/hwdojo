import { createHash, randomBytes } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import type { Clock } from '@hwdojo/shared';
import createDOMPurify from 'dompurify';
import { and, eq, inArray, isNotNull, isNull, lt, sql } from 'drizzle-orm';
import { JSDOM } from 'jsdom';
import sharp from 'sharp';
import type { Db } from '../db.ts';
import { contentMedia, media, users } from '../schema.ts';

/**
 * The media library (spec #139, ticket #153). Uploads are checked, scaled to at most 2,400 px wide,
 * stripped of EXIF (photos' GPS included) and, for SVG, cleaned of scripts. Originals sit on the
 * server's disk named by content hash (backed up nightly to R2); their details are in Postgres.
 * Revisions refer to them by hash, so an image no Revision uses is marked Unused and deleted 30
 * days later. Images reach the public site only through a build of Published Revisions; until
 * then they are served from an admin-only address.
 */
/**
 * Where originals live: MEDIA_DIR, else the environment's folder when deployed
 * (/srv/hwdojo/<env>/media, created by provision), else `.media` in the repo for development and tests.
 */
export function mediaDirFor(env: NodeJS.ProcessEnv = process.env): string {
  if (env.MEDIA_DIR) return resolve(env.MEDIA_DIR);
  if (env.APP_ENV === 'production') return '/srv/hwdojo/prod/media';
  if (env.APP_ENV === 'staging') return '/srv/hwdojo/staging/media';
  return resolve(import.meta.dirname, '../../../../.media');
}

export const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;
export const MAX_WIDTH = 2400;
export const UNUSED_DAYS = 30;
export const MEDIA_TYPES = ['png', 'jpg', 'webp', 'avif', 'gif', 'svg'] as const;
export type MediaType = (typeof MEDIA_TYPES)[number];
export const MIME: Record<MediaType, string> = { png: 'image/png', jpg: 'image/jpeg', webp: 'image/webp', avif: 'image/avif', gif: 'image/gif', svg: 'image/svg+xml' };
export type UploadError = 'TOO_LARGE' | 'BAD_IMAGE';

const startsWith = (b: Uint8Array, sig: number[], at = 0) => sig.every((x, i) => b[at + i] === x);

/** The type from the bytes themselves, never the name. */
export function sniff(bytes: Uint8Array): MediaType | null {
  if (startsWith(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return 'png';
  if (startsWith(bytes, [0xff, 0xd8, 0xff])) return 'jpg';
  if (startsWith(bytes, [0x52, 0x49, 0x46, 0x46]) && startsWith(bytes, [0x57, 0x45, 0x42, 0x50], 8)) return 'webp';
  if (startsWith(bytes, [0x47, 0x49, 0x46, 0x38])) return 'gif';
  // ISO-BMFF: "ftyp" then an AVIF brand.
  if (startsWith(bytes, [0x66, 0x74, 0x79, 0x70], 4)) {
    const brand = Buffer.from(bytes.subarray(8, 12)).toString('latin1');
    if (brand === 'avif' || brand === 'avis') return 'avif';
  }
  const head = Buffer.from(bytes.subarray(0, 1024)).toString('utf8').replace(/^\uFEFF/, '').trimStart();
  if (/^(<\?xml[^>]*>\s*)?(<!--[\s\S]*?-->\s*)*(<!DOCTYPE svg[^>]*>\s*)?<svg[\s>]/i.test(head)) return 'svg';
  return null;
}

let purify: ReturnType<typeof createDOMPurify> | undefined;
/** An SVG without scripts, event handlers, foreign HTML or links out; null if nothing drawable is left. */
export function sanitizeSvg(text: string): string | null {
  purify ??= createDOMPurify(new JSDOM('').window as unknown as Window & typeof globalThis);
  const clean = purify.sanitize(text, {
    USE_PROFILES: { svg: true, svgFilters: true },
    FORBID_TAGS: ['foreignObject', 'script', 'style', 'a'],
    FORBID_ATTR: ['href', 'xlink:href'],
  });
  const svg = /<svg[\s>][\s\S]*<\/svg>/i.exec(clean)?.[0];
  return svg ? `${svg}\n` : null;
}

/** Checks, scales and cleans an upload. The result is what is stored and published. */
export async function processUpload(input: Uint8Array): Promise<{ bytes: Uint8Array; type: MediaType; width: number | null; height: number | null } | UploadError> {
  if (input.length > MAX_UPLOAD_BYTES) return 'TOO_LARGE';
  const type = sniff(input);
  if (!type) return 'BAD_IMAGE';
  if (type === 'svg') {
    const svg = sanitizeSvg(Buffer.from(input).toString('utf8'));
    if (!svg) return 'BAD_IMAGE';
    const root = /<svg\b[^>]*>/i.exec(svg)?.[0] ?? '';
    const num = (name: string) => {
      const v = new RegExp(`\\s${name}="([\\d.]+)(px)?"`).exec(root)?.[1];
      return v ? Math.round(Number(v)) : null;
    };
    return { bytes: Buffer.from(svg, 'utf8'), type, width: num('width'), height: num('height') };
  }
  try {
    const animated = type === 'gif' || type === 'webp';
    // rotate() applies the EXIF orientation; sharp writes no metadata unless asked, so EXIF (GPS too) is dropped.
    const pipeline = sharp(input, { animated, limitInputPixels: 100_000_000 }).rotate().resize({ width: MAX_WIDTH, withoutEnlargement: true });
    const out =
      type === 'png'
        ? pipeline.png({ compressionLevel: 9 })
        : type === 'jpg'
          ? pipeline.jpeg({ quality: 88, mozjpeg: true })
          : type === 'webp'
            ? pipeline.webp({ quality: 88 })
            : type === 'avif'
              ? pipeline.avif({ quality: 70 })
              : pipeline.gif();
    const { data, info } = await out.toBuffer({ resolveWithObject: true });
    return { bytes: new Uint8Array(data), type, width: info.width, height: info.pageHeight ?? info.height };
  } catch {
    return 'BAD_IMAGE';
  }
}

/** The disk store can't say whether it holds an original, or won't give its bytes. Names no file, folder or cause. */
export class UnreadableMedia extends Error {}

export const sha256Of = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');

/** Hashes used by any Revision (every state, history included), with how many items use each. */
const USES = sql`
  select m.value as sha256, count(distinct r.item_id)::int as items,
         bool_or(exists (select 1 from content_items i where i.published_revision_id = r.id)) as published
  from content_revisions r, jsonb_each_text(r.media) m
  group by m.value`;

export interface MediaRow {
  sha256: string;
  filename: string;
  type: MediaType;
  size: number;
  width: number | null;
  height: number | null;
  alt: string;
  uploadedBy: string | null;
  uploadedAt: string;
  /** Items any Revision of which uses it. */
  usedBy: number;
  /** Used by a Published Revision: it has a public address after the next build. */
  published: boolean;
  /** When it was found unused; it is deleted 30 days after. */
  unusedSince: string | null;
}

export class MediaStore {
  private readonly db: Db;
  private readonly clock: Clock;
  readonly dir: string;
  constructor(db: Db, clock: Clock, dir: string) {
    this.db = db;
    this.clock = clock;
    this.dir = dir;
  }

  /** Originals by hash, two levels deep so no folder grows huge. */
  pathOf(sha256: string) {
    return join(this.dir, sha256.slice(0, 2), sha256);
  }

  private write(sha256: string, bytes: Uint8Array) {
    const file = this.pathOf(sha256);
    if (existsSync(file)) return;
    if (!existsSync(dirname(file))) {
      mkdirSync(dirname(file), { recursive: true });
      // The server and the deploy user (who share the environment's group) both add files here.
      try {
        chmodSync(dirname(file), 0o2770);
      } catch {
        // Not ours to change (another process made it first): its mode is already right.
      }
    }
    const tmp = `${file}.${randomBytes(6).toString('hex')}.tmp`;
    writeFileSync(tmp, bytes, { mode: 0o640 });
    renameSync(tmp, file);
  }

  /** Stores already-processed bytes (uploads go through processUpload first; imports are trusted files from git). */
  async put(bytes: Uint8Array, meta: { filename: string; type: MediaType; width?: number | null; height?: number | null; uploadedBy?: string | null; alt?: string }): Promise<string> {
    const sha256 = sha256Of(bytes);
    this.write(sha256, bytes);
    await this.db
      .insert(media)
      .values({ sha256, filename: meta.filename.slice(0, 200), type: meta.type, size: bytes.length, width: meta.width ?? null, height: meta.height ?? null, alt: meta.alt ?? '', uploadedBy: meta.uploadedBy ?? null, createdAt: this.clock.now() })
      .onConflictDoUpdate({ target: media.sha256, set: { unusedSince: null } });
    return sha256;
  }

  /** Processes and stores an upload. */
  async upload(input: Uint8Array, filename: string, uploadedBy: string): Promise<{ sha256: string; type: MediaType; alt: string } | UploadError> {
    const done = await processUpload(input);
    if (typeof done === 'string') return done;
    const sha256 = await this.put(done.bytes, { filename, type: done.type, width: done.width, height: done.height, uploadedBy });
    const [row] = await this.db.select({ alt: media.alt }).from(media).where(eq(media.sha256, sha256));
    return { sha256, type: done.type, alt: row?.alt ?? '' };
  }

  /** The original's bytes: from disk, or (until moved) from the old table. */
  async read(sha256: string): Promise<Uint8Array | null> {
    if (!/^[0-9a-f]{64}$/.test(sha256)) return null;
    const file = this.pathOf(sha256);
    if (existsSync(file)) return new Uint8Array(readFileSync(file));
    return this.readOldTable(sha256);
  }

  /**
   * Whether the bytes `read` would return are there and match their hash. Changes nothing. `read`
   * takes a file it isn't allowed to look for as absent; here that is an UnreadableMedia.
   */
  async verify(sha256: string): Promise<'good' | 'missing' | 'damaged'> {
    if (!/^[0-9a-f]{64}$/.test(sha256)) return 'missing';
    let bytes: Uint8Array | null = null;
    try {
      bytes = readFileSync(this.pathOf(sha256));
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw new UnreadableMedia('the image files could not be read');
    }
    bytes ??= await this.readOldTable(sha256);
    if (!bytes) return 'missing';
    return sha256Of(bytes) === sha256 ? 'good' : 'damaged';
  }

  private async readOldTable(sha256: string): Promise<Uint8Array | null> {
    const [row] = await this.db.select({ bytes: contentMedia.bytes }).from(contentMedia).where(eq(contentMedia.sha256, sha256));
    return row ? new Uint8Array(row.bytes) : null;
  }

  async readMany(hashes: string[]): Promise<Map<string, Uint8Array>> {
    const out = new Map<string, Uint8Array>();
    for (const h of new Set(hashes)) {
      const bytes = await this.read(h);
      if (bytes) out.set(h, bytes);
    }
    return out;
  }

  async info(sha256: string) {
    const [row] = await this.db.select().from(media).where(eq(media.sha256, sha256));
    return row ?? null;
  }

  /** The library, newest first; `q` matches the file name or default alt text. */
  async list(q = '', limit = 200): Promise<MediaRow[]> {
    const term = q.trim().toLowerCase();
    const uses = new Map(((await this.db.execute(USES)).rows as { sha256: string; items: number; published: boolean }[]).map((u) => [u.sha256, u]));
    const rows = await this.db
      .select({ m: media, by: users.name })
      .from(media)
      .leftJoin(users, eq(users.id, media.uploadedBy))
      .where(term ? sql`(lower(${media.filename}) like ${`%${term}%`} or lower(${media.alt}) like ${`%${term}%`})` : undefined)
      .orderBy(sql`${media.createdAt} desc`, media.sha256)
      .limit(limit);
    return rows.map(({ m, by }) => ({
      sha256: m.sha256,
      filename: m.filename,
      type: m.type as MediaType,
      size: m.size,
      width: m.width,
      height: m.height,
      alt: m.alt,
      uploadedBy: m.uploadedBy ? (by ?? '') : null,
      uploadedAt: m.createdAt.toISOString(),
      usedBy: uses.get(m.sha256)?.items ?? 0,
      published: uses.get(m.sha256)?.published ?? false,
      unusedSince: m.unusedSince?.toISOString() ?? null,
    }));
  }

  /** The default alt text, suggested whenever the image is put in a figure. */
  async setAlt(sha256: string, alt: string): Promise<'NOT_FOUND' | null> {
    const done = await this.db.update(media).set({ alt: alt.trim().slice(0, 300) }).where(eq(media.sha256, sha256)).returning({ sha256: media.sha256 });
    return done.length ? null : 'NOT_FOUND';
  }

  private async inUse(sha256: string) {
    const rows = await this.db.execute(sql`select 1 from content_revisions r, jsonb_each_text(r.media) m where m.value = ${sha256} limit 1`);
    return rows.rows.length > 0;
  }

  /** Deletes an image no Revision uses. One that any Revision uses (history included) is refused. */
  async remove(sha256: string): Promise<'NOT_FOUND' | 'IN_USE' | null> {
    if (!(await this.info(sha256))) return 'NOT_FOUND';
    if (await this.inUse(sha256)) return 'IN_USE';
    await this.db.delete(media).where(eq(media.sha256, sha256));
    await this.db.delete(contentMedia).where(eq(contentMedia.sha256, sha256));
    rmSync(this.pathOf(sha256), { force: true });
    return null;
  }

  /**
   * Daily (the retention job): images no Revision uses are marked Unused; ones used again are
   * unmarked; ones Unused for 30 days are deleted.
   */
  async sweep(): Promise<{ marked: number; cleared: number; deleted: number }> {
    const now = this.clock.now();
    const used = new Set(((await this.db.execute(USES)).rows as { sha256: string }[]).map((u) => u.sha256));
    const all = await this.db.select({ sha256: media.sha256, unusedSince: media.unusedSince }).from(media);
    const mark = all.filter((m) => !m.unusedSince && !used.has(m.sha256)).map((m) => m.sha256);
    const clear = all.filter((m) => m.unusedSince && used.has(m.sha256)).map((m) => m.sha256);
    if (mark.length) await this.db.update(media).set({ unusedSince: now }).where(and(inArray(media.sha256, mark), isNull(media.unusedSince)));
    if (clear.length) await this.db.update(media).set({ unusedSince: null }).where(inArray(media.sha256, clear));
    const cutoff = new Date(now.getTime() - UNUSED_DAYS * 86_400_000);
    const due = await this.db.select({ sha256: media.sha256 }).from(media).where(and(isNotNull(media.unusedSince), lt(media.unusedSince, cutoff)));
    let deleted = 0;
    for (const d of due) if ((await this.remove(d.sha256)) === null) deleted++;
    return { marked: mark.length, cleared: clear.length, deleted };
  }

  /** Moves originals still in Postgres (before #153) to the disk store. Safe to rerun. */
  async moveFromDatabase(): Promise<number> {
    const hashes = await this.db.select({ sha256: contentMedia.sha256 }).from(contentMedia);
    for (const { sha256 } of hashes) {
      const [row] = await this.db.select().from(contentMedia).where(eq(contentMedia.sha256, sha256));
      if (!row) continue;
      const bytes = new Uint8Array(row.bytes);
      if (sha256Of(bytes) !== sha256) throw new Error(`content media ${sha256} doesn't match its hash`);
      const type = sniff(bytes);
      this.write(sha256, bytes);
      const name = await this.db.execute(sql`select m.key as file from content_revisions r, jsonb_each_text(r.media) m where m.value = ${sha256} order by r.id limit 1`);
      const filename = (name.rows[0] as { file?: string } | undefined)?.file ?? `${sha256.slice(0, 12)}.${type ?? 'bin'}`;
      let width: number | null = null;
      let height: number | null = null;
      if (type && type !== 'svg') {
        const meta = await sharp(bytes).metadata().catch(() => null);
        width = meta?.width ?? null;
        height = meta?.pageHeight ?? meta?.height ?? null;
      }
      await this.db
        .insert(media)
        .values({ sha256, filename, type: type ?? 'png', size: bytes.length, width, height, alt: '', uploadedBy: null, createdAt: row.createdAt })
        .onConflictDoNothing();
      await this.db.delete(contentMedia).where(eq(contentMedia.sha256, sha256));
    }
    return hashes.length;
  }
}
