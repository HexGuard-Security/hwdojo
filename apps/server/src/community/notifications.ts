import type { Clock } from '@hwdojo/shared';
import { and, eq, isNull, lte, ne, or } from 'drizzle-orm';
import { INVITE_ADDRESS, INVITE_FROM } from '../contact/service.ts';
import type { Db } from '../db.ts';
import type { Mailer } from '../email/mailer.ts';
import { forumReplyEmail } from '../email/templates.ts';
import { communityMembers, forumNotices, forumPosts, forumThreads, users } from '../schema.ts';
import type { EmailLinks } from './email-links.ts';

/** At most one email about a thread per person in this time. */
export const NOTICE_GAP_MS = 60 * 60 * 1000;
/** Between two emails, so a busy thread never uses up the provider's rate limit that sign-in codes share. */
export const SEND_PAUSE_MS = 600;

export const notBanned = or(isNull(users.banned), eq(users.banned, false));

/**
 * Emails about replies on the HW101 forum (plan 3b): to the thread's author and everyone who replied,
 * unless they turned them off. One at a time, after the reply is saved: a failure here is logged and
 * never reaches the person replying.
 */
export class Notifications {
  private readonly db: Db;
  private readonly mailer: Mailer;
  private readonly clock: Clock;
  private readonly origin: string;
  private readonly links: EmailLinks;
  private readonly pauseMs: number;
  private queue: Promise<void> = Promise.resolve();
  constructor(opts: { db: Db; mailer: Mailer; clock: Clock; origin: string; links: EmailLinks; pauseMs?: number }) {
    this.db = opts.db;
    this.mailer = opts.mailer;
    this.clock = opts.clock;
    this.origin = opts.origin;
    this.links = opts.links;
    this.pauseMs = opts.pauseMs ?? SEND_PAUSE_MS;
  }

  /** A reply was posted, at this address on the site. Returns at once; the emails follow. */
  replied(postId: number, url: string): void {
    this.queue = this.queue
      .then(() => this.send(postId, url))
      .catch((error: unknown) => console.error(JSON.stringify({ msg: 'reply emails failed', post: postId, error: String(error) })));
  }

  /** When every email asked for so far has been dealt with. */
  idle(): Promise<void> {
    return this.queue;
  }

  private async send(postId: number, url: string): Promise<void> {
    const [reply] = await this.db
      .select({ threadId: forumPosts.threadId, title: forumThreads.title, authorId: forumPosts.authorId, handle: communityMembers.handle })
      .from(forumPosts)
      .innerJoin(forumThreads, eq(forumThreads.id, forumPosts.threadId))
      .innerJoin(communityMembers, eq(communityMembers.userId, forumPosts.authorId))
      .where(and(eq(forumPosts.id, postId), isNull(forumPosts.hiddenAt), isNull(forumPosts.deletedAt)));
    if (!reply?.authorId) return;
    // Everyone with a post still standing in the thread, its opening post included.
    const people = await this.db
      .selectDistinct({ id: users.id, email: users.email })
      .from(forumPosts)
      .innerJoin(communityMembers, eq(communityMembers.userId, forumPosts.authorId))
      .innerJoin(users, eq(users.id, forumPosts.authorId))
      .where(and(eq(forumPosts.threadId, reply.threadId), isNull(forumPosts.hiddenAt), isNull(forumPosts.deletedAt), ne(users.id, reply.authorId), eq(communityMembers.notifyReplies, true), notBanned));
    for (const person of people) {
      if (!(await this.claim(person.id, reply.threadId))) continue;
      try {
        const email = await forumReplyEmail({ handle: reply.handle, title: reply.title, url: `${this.origin}${url}`, offUrl: this.links.page(person.id, 'replies'), settingsUrl: `${this.origin}/settings` });
        await this.mailer.send({ to: person.email, kind: 'forum-reply', from: INVITE_FROM, replyTo: INVITE_ADDRESS, headers: this.links.headers(person.id, 'replies'), idempotencyKey: `forum-reply-${postId}-${person.id}`, ...email });
      } catch (error) {
        // The next reply tries again.
        await this.db.delete(forumNotices).where(and(eq(forumNotices.userId, person.id), eq(forumNotices.threadId, reply.threadId)));
        console.error(JSON.stringify({ msg: 'reply email failed', post: postId, error: String(error) }));
      }
      if (this.pauseMs) await new Promise((done) => setTimeout(done, this.pauseMs));
    }
  }

  /** Takes the hour's one email to this person about this thread, if it's still there to take. */
  private async claim(userId: string, threadId: number): Promise<boolean> {
    const now = this.clock.now();
    const rows = await this.db
      .insert(forumNotices)
      .values({ userId, threadId, sentAt: now })
      .onConflictDoUpdate({ target: [forumNotices.userId, forumNotices.threadId], set: { sentAt: now }, setWhere: lte(forumNotices.sentAt, new Date(now.getTime() - NOTICE_GAP_MS)) })
      .returning({ userId: forumNotices.userId });
    return rows.length > 0;
  }
}
