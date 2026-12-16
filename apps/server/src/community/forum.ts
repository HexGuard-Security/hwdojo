import type { Clock } from '@hwdojo/shared';
import { and, count, desc, eq, gte, isNull, lte, sql } from 'drizzle-orm';
import type { Db } from '../db.ts';

/** A database or a transaction on it. */
type Tx = Pick<Db, 'update' | 'delete'>;
type Reader = Pick<Db, 'select'>;

/** One Account's posts go in one at a time, so the gap and the daily limits can't be raced. */
const lockPoster = (tx: Pick<Db, 'execute'>, userId: string) => tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`forum-post:${userId}`}))`);
import { communityMembers, communitySuspensions, forumPosts, forumImages, forumReports, forumThreads } from '../schema.ts';
import { categoryBySlug } from '@hwdojo/shared/forum-categories';
import { IMAGES_PER_POST, setPostImages, usableImages } from './images.ts';
import { renderMarkdown } from './markdown.ts';

/** Gap between one Account's posts. */
export const POST_GAP_MS = 20_000;
/** The author may edit for this long after posting. */
export const EDIT_WINDOW_MS = 24 * 60 * 60 * 1000;
/** Edits within this long of posting aren't marked "edited". */
export const QUIET_EDIT_MS = 5 * 60 * 1000;
/** Posts per thread page. */
export const PAGE_SIZE = 50;
/** New-member limits (design): until 3 posts that weren't hidden and a day as a Member. */
export const NEW_MEMBER = { visiblePosts: 3, ageMs: 24 * 60 * 60 * 1000, threadsPerDay: 3, repliesPerDay: 10, linksPerPost: 2 };
export const REPORT_REASONS = ['spam', 'abuse', 'off-topic', 'unsafe', 'other'] as const;
export type ReportReason = (typeof REPORT_REASONS)[number];

const DAY_MS = 24 * 60 * 60 * 1000;

export type ForumError =
  | { code: 'NOT_MEMBER' | 'INVALID' | 'NO_CATEGORY' | 'TOO_MANY' | 'TOO_FAST' | 'TOO_MANY_LINKS' | 'LOCKED' | 'NOT_FOUND' | 'NOT_YOURS' | 'EDIT_WINDOW_CLOSED' | 'HIDDEN' | 'ALREADY_REPORTED' | 'OWN_POST' | 'TOO_MANY_IMAGES' | 'NEW_MEMBER' }
  | { code: 'SUSPENDED'; until: string | null };

/** A thread title's address part: lowercase words joined by "-", at most 60 characters. */
export function slugify(title: string): string {
  const slug = title
    .normalize('NFKD')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60)
    .replace(/-+$/, '');
  return slug || 'thread';
}

/** Thread titles: 8–140 characters on one line. */
export const titleOk = (title: string) => title.length >= 8 && title.length <= 140 && !/[\r\n]/.test(title);
/** Post bodies: 1–20,000 characters of Markdown. */
export const bodyOk = (body: string) => body.trim().length >= 1 && body.length <= 20_000;

export const threadUrl = (t: { id: number; slug: string }) => `/forum/t/${t.id}-${t.slug}`;

/**
 * The HW101 forum (plan 3a): Members start threads, reply, edit their own posts for a day, delete
 * them, and report others'. Suspended Members can't post or report. New Members have limits.
 */
export class Forum {
  private readonly db: Db;
  private readonly clock: Clock;
  constructor(db: Db, clock: Clock) {
    this.db = db;
    this.clock = clock;
  }

  /** Whether this Account may write on the forum now: a Member, not suspended. */
  private async writer(userId: string): Promise<{ joinedAt: Date } | ForumError> {
    const [member] = await this.db.select({ joinedAt: communityMembers.joinedAt }).from(communityMembers).where(eq(communityMembers.userId, userId));
    if (!member) return { code: 'NOT_MEMBER' };
    const [suspension] = await this.db.select().from(communitySuspensions).where(eq(communitySuspensions.userId, userId));
    if (suspension && (!suspension.until || suspension.until > this.clock.now())) return { code: 'SUSPENDED', until: suspension.until?.toISOString() ?? null };
    return member;
  }

  /** Whether this Account may upload images now: a Member past the new-member limits, not suspended. */
  async mayUpload(userId: string): Promise<ForumError | null> {
    const writer = await this.writer(userId);
    if ('code' in writer) return writer;
    return (await this.isNew(userId, writer.joinedAt)) ? { code: 'NEW_MEMBER' } : null;
  }

  /** A post as it will be stored, with the images its author may put in it (postId null: a new post). */
  private render(userId: string, postId: number | null, body: string) {
    return renderMarkdown(body, (ids) => usableImages(this.db, userId, postId, ids));
  }

  /** Still under the new-member limits? */
  private async isNew(userId: string, joinedAt: Date, q: Reader = this.db): Promise<boolean> {
    if (this.clock.now().getTime() - joinedAt.getTime() < NEW_MEMBER.ageMs) return true;
    const [row] = await q
      .select({ n: count() })
      .from(forumPosts)
      .where(and(eq(forumPosts.authorId, userId), isNull(forumPosts.hiddenAt), isNull(forumPosts.deletedAt)));
    return (row?.n ?? 0) < NEW_MEMBER.visiblePosts;
  }

  /** The checks every new post goes through: the gap, and a new Member's daily and link limits. */
  private async canPost(q: Reader, userId: string, joinedAt: Date, kind: 'thread' | 'reply', links: number): Promise<ForumError | null> {
    const now = this.clock.now();
    const [last] = await q.select({ at: forumPosts.createdAt }).from(forumPosts).where(eq(forumPosts.authorId, userId)).orderBy(desc(forumPosts.createdAt)).limit(1);
    if (last && now.getTime() - last.at.getTime() < POST_GAP_MS) return { code: 'TOO_FAST' };
    if (!(await this.isNew(userId, joinedAt, q))) return null;
    if (links > NEW_MEMBER.linksPerPost) return { code: 'TOO_MANY_LINKS' };
    const since = new Date(now.getTime() - DAY_MS);
    const [row] = await q
      .select({ n: count() })
      .from(forumPosts)
      .where(and(eq(forumPosts.authorId, userId), eq(forumPosts.isOpener, kind === 'thread'), gte(forumPosts.createdAt, since)));
    const max = kind === 'thread' ? NEW_MEMBER.threadsPerDay : NEW_MEMBER.repliesPerDay;
    return (row?.n ?? 0) >= max ? { code: 'TOO_MANY' } : null;
  }

  async startThread(userId: string, input: { category: string; title: string; body: string }): Promise<{ threadId: number; slug: string; postId: number; url: string } | ForumError> {
    const writer = await this.writer(userId);
    if ('code' in writer) return writer;
    const title = input.title.trim();
    if (!titleOk(title) || !bodyOk(input.body)) return { code: 'INVALID' };
    if (!categoryBySlug(input.category)) return { code: 'NO_CATEGORY' };
    const rendered = await this.render(userId, null, input.body);
    if (rendered.imageCount > IMAGES_PER_POST) return { code: 'TOO_MANY_IMAGES' };
    const now = this.clock.now();
    const slug = slugify(title);
    return this.db.transaction(async (tx) => {
      await lockPoster(tx, userId);
      const refused = await this.canPost(tx, userId, writer.joinedAt, 'thread', rendered.links);
      if (refused) return refused;
      const [t] = await tx.insert(forumThreads).values({ category: input.category, title, slug, authorId: userId, createdAt: now, lastPostAt: now }).returning({ id: forumThreads.id });
      const [p] = await tx
        .insert(forumPosts)
        .values({ threadId: t!.id, authorId: userId, isOpener: true, body: input.body, bodyHtml: rendered.html, linkCount: rendered.links, createdAt: now })
        .returning({ id: forumPosts.id });
      await setPostImages(tx, userId, p!.id, rendered.images);
      return { threadId: t!.id, slug, postId: p!.id, url: threadUrl({ id: t!.id, slug }) };
    });
  }

  async reply(userId: string, threadId: number, input: { body: string }): Promise<{ postId: number; url: string } | ForumError> {
    const writer = await this.writer(userId);
    if ('code' in writer) return writer;
    if (!bodyOk(input.body)) return { code: 'INVALID' };
    const [t] = await this.db.select().from(forumThreads).where(eq(forumThreads.id, threadId));
    if (!t) return { code: 'NOT_FOUND' };
    if (t.lockedAt) return { code: 'LOCKED' };
    const [opener] = await this.db.select({ hiddenAt: forumPosts.hiddenAt }).from(forumPosts).where(and(eq(forumPosts.threadId, threadId), eq(forumPosts.isOpener, true)));
    if (opener?.hiddenAt) return { code: 'HIDDEN' };
    const rendered = await this.render(userId, null, input.body);
    if (rendered.imageCount > IMAGES_PER_POST) return { code: 'TOO_MANY_IMAGES' };
    const now = this.clock.now();
    const postId = await this.db.transaction(async (tx) => {
      await lockPoster(tx, userId);
      const refused = await this.canPost(tx, userId, writer.joinedAt, 'reply', rendered.links);
      if (refused) return refused;
      const [p] = await tx
        .insert(forumPosts)
        .values({ threadId, authorId: userId, body: input.body, bodyHtml: rendered.html, linkCount: rendered.links, createdAt: now })
        .returning({ id: forumPosts.id });
      await setPostImages(tx, userId, p!.id, rendered.images);
      await tx.update(forumThreads).set({ replyCount: sql`${forumThreads.replyCount} + 1`, lastPostAt: now }).where(eq(forumThreads.id, threadId));
      return p!.id;
    });
    if (typeof postId !== 'number') return postId;
    return { postId, url: await this.postUrl(postId) };
  }

  /** Where a post is: its thread's page, and its anchor. */
  async postUrl(postId: number): Promise<string> {
    const [p] = await this.db.select({ threadId: forumPosts.threadId }).from(forumPosts).where(eq(forumPosts.id, postId));
    const [t] = await this.db.select({ id: forumThreads.id, slug: forumThreads.slug }).from(forumThreads).where(eq(forumThreads.id, p!.threadId));
    const [before] = await this.db.select({ n: count() }).from(forumPosts).where(and(eq(forumPosts.threadId, p!.threadId), lte(forumPosts.id, postId)));
    const page = Math.ceil((before?.n ?? 1) / PAGE_SIZE);
    return `${threadUrl(t!)}${page > 1 ? `?page=${page}` : ''}#post-${postId}`;
  }

  /** The author's own post: editable for a day; an edit after the first minutes is marked. An opener's title can change too. */
  async edit(userId: string, postId: number, input: { body: string; title?: string | undefined }): Promise<{ postId: number } | ForumError> {
    const [p] = await this.db.select().from(forumPosts).where(eq(forumPosts.id, postId));
    if (!p || p.deletedAt) return { code: 'NOT_FOUND' };
    if (p.authorId !== userId) return { code: 'NOT_YOURS' };
    const writer = await this.writer(userId);
    if ('code' in writer) return writer;
    if (p.hiddenAt) return { code: 'HIDDEN' };
    const now = this.clock.now();
    if (now.getTime() - p.createdAt.getTime() > EDIT_WINDOW_MS) return { code: 'EDIT_WINDOW_CLOSED' };
    if (!bodyOk(input.body)) return { code: 'INVALID' };
    const title = input.title?.trim();
    if (title !== undefined && (!p.isOpener || !titleOk(title))) return { code: 'INVALID' };
    const rendered = await this.render(userId, postId, input.body);
    if (rendered.imageCount > IMAGES_PER_POST) return { code: 'TOO_MANY_IMAGES' };
    if (rendered.links > NEW_MEMBER.linksPerPost && (await this.isNew(userId, writer.joinedAt))) return { code: 'TOO_MANY_LINKS' };
    const marked = now.getTime() - p.createdAt.getTime() > QUIET_EDIT_MS;
    return this.db.transaction(async (tx) => {
      // Only if it's still there: it may have been deleted or hidden, or its author may have left, since it
      // was read above. Otherwise an edit would bring back what they deleted.
      const kept = await tx
        .update(forumPosts)
        .set({ body: input.body, bodyHtml: rendered.html, linkCount: rendered.links, ...(marked ? { editedAt: now } : {}) })
        .where(and(eq(forumPosts.id, postId), eq(forumPosts.authorId, userId), isNull(forumPosts.deletedAt), isNull(forumPosts.hiddenAt)))
        .returning({ id: forumPosts.id });
      if (kept.length === 0) return { code: 'NOT_FOUND' as const };
      await setPostImages(tx, userId, postId, rendered.images);
      if (title !== undefined) await tx.update(forumThreads).set({ title, slug: slugify(title) }).where(eq(forumThreads.id, p.threadId));
      return { postId };
    });
  }

  /** The author deletes their own post: it stays in its place, empty, shown as "deleted". */
  async remove(userId: string, postId: number): Promise<{ postId: number } | ForumError> {
    const [p] = await this.db.select().from(forumPosts).where(eq(forumPosts.id, postId));
    if (!p || p.deletedAt) return { code: 'NOT_FOUND' };
    if (p.authorId !== userId) return { code: 'NOT_YOURS' };
    await this.db.transaction(async (tx) => {
      await tx.update(forumPosts).set({ body: '', bodyHtml: '', linkCount: 0, deletedAt: this.clock.now() }).where(eq(forumPosts.id, postId));
      await setPostImages(tx, userId, postId, []);
    });
    return { postId };
  }

  async report(userId: string, postId: number, input: { reason: ReportReason; note?: string | undefined }): Promise<{ reportId: number } | ForumError> {
    const writer = await this.writer(userId);
    if ('code' in writer) return writer;
    const [p] = await this.db.select().from(forumPosts).where(eq(forumPosts.id, postId));
    if (!p || p.deletedAt) return { code: 'NOT_FOUND' };
    if (p.authorId === userId) return { code: 'OWN_POST' };
    const [open] = await this.db
      .select({ id: forumReports.id })
      .from(forumReports)
      .where(and(eq(forumReports.postId, postId), eq(forumReports.reporterId, userId), isNull(forumReports.resolvedAt)));
    if (open) return { code: 'ALREADY_REPORTED' };
    const [r] = await this.db
      .insert(forumReports)
      .values({ postId, reporterId: userId, reason: input.reason, note: input.note?.trim() ?? '', createdAt: this.clock.now() })
      .returning({ id: forumReports.id });
    return { reportId: r!.id };
  }

  /**
   * The Member's own posts in a thread: whether each can still be edited, and (for the edit box,
   * since pages carry only HTML) its Markdown, plus the thread's title on the opening post.
   */
  async mine(userId: string, threadId: number): Promise<{ id: number; editable: boolean; isOpener: boolean; body: string; title?: string }[]> {
    const since = new Date(this.clock.now().getTime() - EDIT_WINDOW_MS);
    const rows = await this.db
      .select({ id: forumPosts.id, createdAt: forumPosts.createdAt, hiddenAt: forumPosts.hiddenAt, isOpener: forumPosts.isOpener, body: forumPosts.body, title: forumThreads.title })
      .from(forumPosts)
      .innerJoin(forumThreads, eq(forumThreads.id, forumPosts.threadId))
      .where(and(eq(forumPosts.threadId, threadId), eq(forumPosts.authorId, userId), isNull(forumPosts.deletedAt)))
      .orderBy(forumPosts.id);
    return rows.map((r) => ({ id: r.id, editable: !r.hiddenAt && r.createdAt > since, isOpener: r.isOpener, body: r.body, ...(r.isOpener ? { title: r.title } : {}) }));
  }
}


/**
 * A Member leaves HW101, or deletes their Account (plan 3a): every post they wrote keeps its place
 * in its thread with its text, images and author removed ("deleted member"), and their threads keep their
 * titles and others' replies. Run inside the leaving or deleting transaction.
 */
export async function removeWritings(tx: Tx, userId: string): Promise<void> {
  await tx.update(forumPosts).set({ body: '', bodyHtml: '', linkCount: 0, authorId: null }).where(eq(forumPosts.authorId, userId));
  await tx.delete(forumImages).where(eq(forumImages.uploaderId, userId));
  await tx.update(forumThreads).set({ authorId: null }).where(eq(forumThreads.authorId, userId));
}
