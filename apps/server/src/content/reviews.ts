import type { Clock } from '@hwdojo/shared';
import { parseRoles } from '@hwdojo/shared/admin-access';
import { and, asc, eq, isNotNull, isNull, or } from 'drizzle-orm';
import type { Db } from '../db.ts';
import type { Mailer } from '../email/mailer.ts';
import { reviewAskedEmail } from '../email/templates.ts';
import { contentComments, contentItems, contentRevisions, users } from '../schema.ts';

/**
 * Ask for review and comments (spec #139, ticket #151). An Editor asks for a second opinion on an
 * item's unpublished changes; Reviewers and Admins are emailed and comment beside it in the editor.
 * Asking never blocks Publish: the request belongs to the working Revision, so it ends when that
 * Revision is Published (or replaced by a Restore). Comments stay with the item.
 */
export const MAX_COMMENT = 4000;
export type AskError = 'NOT_FOUND' | 'NOTHING_TO_REVIEW' | 'RETIRED' | 'ALREADY_ASKED' | 'TOO_LONG';
export type CommentError = 'NOT_FOUND' | 'EMPTY' | 'TOO_LONG';

export interface Comment {
  id: number;
  author: string;
  authorId: string | null;
  body: string;
  createdAt: string;
}

export class ContentReviews {
  private readonly db: Db;
  private readonly clock: Clock;
  private readonly mailer: Mailer;
  private readonly origin: string;
  constructor(db: Db, clock: Clock, mailer: Mailer, origin: string) {
    this.db = db;
    this.clock = clock;
    this.mailer = mailer;
    this.origin = origin;
  }

  /** Marks the unpublished changes "review asked", keeps the note as the first comment, and emails Reviewers and Admins. */
  async ask(itemId: number, actorId: string, message: string | null): Promise<{ notified: number } | AskError> {
    const note = message?.trim() || null;
    if (note && note.length > MAX_COMMENT) return 'TOO_LONG';
    const now = this.clock.now();
    const asked = await this.db.transaction(async (tx) => {
      const [item] = await tx.select().from(contentItems).where(eq(contentItems.id, itemId)).for('update');
      if (!item) return 'NOT_FOUND' as const;
      if (item.state === 'retired') return 'RETIRED' as const;
      if (!item.workingRevisionId) return 'NOTHING_TO_REVIEW' as const;
      const [rev] = await tx.select().from(contentRevisions).where(eq(contentRevisions.id, item.workingRevisionId));
      if (rev?.reviewAskedAt) return 'ALREADY_ASKED' as const;
      await tx.update(contentRevisions).set({ reviewAskedAt: now, reviewAskedBy: actorId }).where(eq(contentRevisions.id, item.workingRevisionId));
      if (note) await tx.insert(contentComments).values({ itemId, authorId: actorId, body: note, createdAt: now });
      return { title: String((rev?.fields as Record<string, unknown> | undefined)?.title ?? item.slug) };
    });
    if (typeof asked === 'string') return asked;

    const [by] = await this.db.select({ name: users.name }).from(users).where(eq(users.id, actorId));
    const staff = await this.db
      .select({ id: users.id, email: users.email, role: users.role })
      .from(users)
      .where(and(isNotNull(users.role), or(isNull(users.banned), eq(users.banned, false))));
    const to = staff.filter((u) => u.id !== actorId && parseRoles(u.role).some((r) => r === 'reviewer' || r === 'admin'));
    const email = await reviewAskedEmail({ title: asked.title, by: by?.name || 'An Editor', url: `${this.origin}/admin/content/edit?id=${itemId}`, message: note });
    let notified = 0;
    for (const u of to) {
      try {
        await this.mailer.send({ to: u.email, kind: 'review-asked', ...email });
        notified++;
      } catch (e) {
        // The request stands; the editor and Overview show it even when an email doesn't go.
        console.error(JSON.stringify({ event: 'review_email_failed', item: itemId, error: String(e) }));
      }
    }
    return { notified };
  }

  async comment(itemId: number, actorId: string, body: string): Promise<Comment | CommentError> {
    const text = body.trim();
    if (!text) return 'EMPTY';
    if (text.length > MAX_COMMENT) return 'TOO_LONG';
    const [item] = await this.db.select({ id: contentItems.id }).from(contentItems).where(eq(contentItems.id, itemId));
    if (!item) return 'NOT_FOUND';
    const [row] = await this.db.insert(contentComments).values({ itemId, authorId: actorId, body: text, createdAt: this.clock.now() }).returning();
    const [author] = await this.db.select({ name: users.name }).from(users).where(eq(users.id, actorId));
    return { id: row!.id, author: author?.name ?? '', authorId: actorId, body: row!.body, createdAt: row!.createdAt.toISOString() };
  }

  /** An item's comments, oldest first, and its open review request. */
  async thread(itemId: number): Promise<{ review: { askedAt: string; askedBy: string } | null; comments: Comment[] } | null> {
    const [item] = await this.db.select().from(contentItems).where(eq(contentItems.id, itemId));
    if (!item) return null;
    const [rev] = item.workingRevisionId
      ? await this.db
          .select({ at: contentRevisions.reviewAskedAt, by: users.name })
          .from(contentRevisions)
          .leftJoin(users, eq(users.id, contentRevisions.reviewAskedBy))
          .where(eq(contentRevisions.id, item.workingRevisionId))
      : [];
    const rows = await this.db
      .select({ id: contentComments.id, authorId: contentComments.authorId, author: users.name, body: contentComments.body, createdAt: contentComments.createdAt })
      .from(contentComments)
      .leftJoin(users, eq(users.id, contentComments.authorId))
      .where(eq(contentComments.itemId, itemId))
      .orderBy(asc(contentComments.createdAt), asc(contentComments.id));
    return {
      review: rev?.at ? { askedAt: rev.at.toISOString(), askedBy: rev.by ?? '' } : null,
      comments: rows.map((r) => ({ id: r.id, author: r.author ?? '', authorId: r.authorId, body: r.body, createdAt: r.createdAt.toISOString() })),
    };
  }
}
