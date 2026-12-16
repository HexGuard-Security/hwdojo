import { randomBytes } from 'node:crypto';
import type { Clock } from '@hwdojo/shared';
import { and, count, eq, gt, inArray, isNotNull, isNull, lt, notInArray, sql } from 'drizzle-orm';
import sharp from 'sharp';
import type { Db } from '../db.ts';
import { forumImages, forumPosts } from '../schema.ts';

export const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
export const IMAGES_PER_POST = 4;
export const UPLOADS_PER_DAY = 20;
const DAY_MS = 24 * 60 * 60 * 1000;
const MAX_WIDTH = 1600;
/** A very long screenshot stays readable, and within what WebP can hold. */
const MAX_HEIGHT = 8000;
const MAX_PIXELS = 40_000_000;

export type ImageError = { code: 'BAD_IMAGE' | 'TOO_MANY_UPLOADS' };
export interface StoredImage {
  id: string;
  url: string;
  width: number;
  height: number;
}

export const imageUrl = (id: string) => `/forum/images/${id}.webp`;
/** The image's id, from its address on this site; null for any other address. */
export const imageIdOf = (url: string) => /^\/forum\/images\/([0-9a-f]{32})\.webp$/.exec(url)?.[1] ?? null;

/** PNG, JPEG or WebP, told by its first bytes: never by a name or a header someone sent. */
function isImage(b: Uint8Array): boolean {
  const at = (i: number, ...bytes: number[]) => bytes.every((v, j) => b[i + j] === v);
  return at(0, 0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a) || at(0, 0xff, 0xd8, 0xff) || (at(0, 0x52, 0x49, 0x46, 0x46) && at(8, 0x57, 0x45, 0x42, 0x50));
}

/** Two images are decoded at once in the whole process, so uploads can't crowd out everything else. */
let running = 0;
const waiting: (() => void)[] = [];
async function inTurn<T>(work: () => Promise<T>): Promise<T> {
  if (running >= 2) await new Promise<void>((go) => waiting.push(go));
  else running += 1;
  try {
    return await work();
  } finally {
    const next = waiting.shift();
    if (next) next();
    else running -= 1;
  }
}

/** The first frame as WebP, turned the right way up. sharp writes no metadata (a photo's place included) unless asked. */
async function reencode(bytes: Uint8Array): Promise<{ data: Buffer; width: number; height: number } | null> {
  if (!isImage(bytes)) return null;
  try {
    const { data, info } = await inTurn(() =>
      sharp(bytes, { limitInputPixels: MAX_PIXELS, pages: 1 })
        .rotate()
        .resize({ width: MAX_WIDTH, height: MAX_HEIGHT, fit: 'inside', withoutEnlargement: true })
        .webp({ quality: 82 })
        .timeout({ seconds: 15 })
        .toBuffer({ resolveWithObject: true }),
    );
    return { data, width: info.width, height: info.height };
  } catch {
    return null;
  }
}

/**
 * Images in forum posts (plan 3b). Kept in Postgres, so they're deleted with their post or Account and
 * leave the backups in 30 days. Public only while the post they're in is.
 */
export class ForumImages {
  private readonly db: Db;
  private readonly clock: Clock;
  constructor(db: Db, clock: Clock) {
    this.db = db;
    this.clock = clock;
  }

  private async tooMany(q: Pick<Db, 'select'>, userId: string): Promise<boolean> {
    const [row] = await q
      .select({ n: count() })
      .from(forumImages)
      .where(and(eq(forumImages.uploaderId, userId), gt(forumImages.createdAt, new Date(this.clock.now().getTime() - DAY_MS))));
    return (row?.n ?? 0) >= UPLOADS_PER_DAY;
  }

  /** Stores an image nobody else can see until its uploader posts it. Whether they may is the Forum's to say. */
  async upload(userId: string, bytes: Uint8Array): Promise<StoredImage | ImageError> {
    if (await this.tooMany(this.db, userId)) return { code: 'TOO_MANY_UPLOADS' };
    const image = await reencode(bytes);
    if (!image) return { code: 'BAD_IMAGE' };
    const id = randomBytes(16).toString('hex');
    return this.db.transaction(async (tx) => {
      // One at a time for each Account, so the day's limit can't be raced.
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`forum-image:${userId}`}))`);
      if (await this.tooMany(tx, userId)) return { code: 'TOO_MANY_UPLOADS' as const };
      await tx.insert(forumImages).values({ id, uploaderId: userId, bytes: image.data, width: image.width, height: image.height, createdAt: this.clock.now() });
      return { id, url: imageUrl(id), width: image.width, height: image.height };
    });
  }

  /** The image, if everyone may see it now: it is in a post that stands. */
  async shown(id: string): Promise<Buffer | null> {
    const [row] = await this.db
      .select({ bytes: forumImages.bytes })
      .from(forumImages)
      .innerJoin(forumPosts, eq(forumPosts.id, forumImages.postId))
      .where(and(eq(forumImages.id, id), isNull(forumPosts.hiddenAt), isNull(forumPosts.deletedAt), isNotNull(forumPosts.authorId)));
    return row?.bytes ?? null;
  }

  /** Images uploaded over a day ago and never posted. Returns how many were deleted. */
  async sweep(): Promise<number> {
    const gone = await this.db
      .delete(forumImages)
      .where(and(isNull(forumImages.postId), lt(forumImages.createdAt, new Date(this.clock.now().getTime() - DAY_MS))))
      .returning({ id: forumImages.id });
    return gone.length;
  }
}

/** Of these images, the ones this author may use in this post (null: a new one): their own unposted ones, and those already in it. */
export async function usableImages(q: Pick<Db, 'select'>, userId: string, postId: number | null, ids: string[]): Promise<Map<string, { width: number; height: number }>> {
  if (ids.length === 0) return new Map();
  const rows = await q
    .select({ id: forumImages.id, postId: forumImages.postId, width: forumImages.width, height: forumImages.height })
    .from(forumImages)
    .where(and(inArray(forumImages.id, ids), eq(forumImages.uploaderId, userId)));
  return new Map(rows.filter((r) => r.postId === null || r.postId === postId).map((r) => [r.id, { width: r.width, height: r.height }]));
}

/** Makes these the post's images: takes the new ones, and deletes those it no longer uses. Inside the post's transaction. */
export async function setPostImages(tx: Pick<Db, 'update' | 'delete'>, userId: string, postId: number, ids: string[]): Promise<void> {
  await tx.delete(forumImages).where(and(eq(forumImages.postId, postId), ids.length ? notInArray(forumImages.id, ids) : undefined));
  if (ids.length) await tx.update(forumImages).set({ postId }).where(and(inArray(forumImages.id, ids), eq(forumImages.uploaderId, userId), isNull(forumImages.postId)));
}
