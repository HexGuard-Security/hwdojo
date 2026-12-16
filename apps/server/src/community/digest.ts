import type { Clock } from '@hwdojo/shared';
import { categoryBySlug } from '@hwdojo/shared/forum-categories';
import { and, asc, desc, eq, gt, isNotNull, isNull } from 'drizzle-orm';
import { INVITE_ADDRESS, INVITE_FROM } from '../contact/service.ts';
import type { Db } from '../db.ts';
import type { Mailer } from '../email/mailer.ts';
import { forumDigestEmail } from '../email/templates.ts';
import { communityMembers, forumDigests, forumPosts, forumThreads, users } from '../schema.ts';
import type { EmailLinks } from './email-links.ts';
import { threadUrl } from './forum.ts';
import { notBanned, SEND_PAUSE_MS } from './notifications.ts';

const DAY_MS = 24 * 60 * 60 * 1000;
/** Threads in one digest. */
export const DIGEST_THREADS = 10;

/** The week a day is in, named by its Monday (UTC). */
export function weekOf(d: Date): string {
  const sinceMonday = (d.getUTCDay() + 6) % 7;
  return new Date(d.getTime() - sinceMonday * DAY_MS).toISOString().slice(0, 10);
}

/**
 * The weekly forum digest (plan 3b): the threads started in the last 7 days, for Members who turned it
 * on. Each Member's week is claimed before sending and given back if the send fails, so running it
 * again (by hand, or after a crash) never sends anyone two.
 */
export class Digest {
  private readonly db: Db;
  private readonly mailer: Mailer;
  private readonly clock: Clock;
  private readonly origin: string;
  private readonly links: EmailLinks;
  private readonly pauseMs: number;
  constructor(opts: { db: Db; mailer: Mailer; clock: Clock; origin: string; links: EmailLinks; pauseMs?: number }) {
    this.db = opts.db;
    this.mailer = opts.mailer;
    this.clock = opts.clock;
    this.origin = opts.origin;
    this.links = opts.links;
    this.pauseMs = opts.pauseMs ?? SEND_PAUSE_MS;
  }

  async run(): Promise<{ sent: number; skipped: number; failed: number }> {
    const result = { sent: 0, skipped: 0, failed: 0 };
    const now = this.clock.now();
    const week = weekOf(now);
    const rows = await this.db
      .select({ id: forumThreads.id, slug: forumThreads.slug, title: forumThreads.title, category: forumThreads.category, replies: forumThreads.replyCount })
      .from(forumThreads)
      .innerJoin(forumPosts, and(eq(forumPosts.threadId, forumThreads.id), eq(forumPosts.isOpener, true)))
      .where(and(gt(forumThreads.createdAt, new Date(now.getTime() - 7 * DAY_MS)), isNull(forumPosts.hiddenAt), isNull(forumPosts.deletedAt), isNotNull(forumPosts.authorId)))
      .orderBy(desc(forumThreads.replyCount), desc(forumThreads.id))
      .limit(DIGEST_THREADS);
    if (rows.length === 0) return result;
    const threads = rows.map((t) => ({ title: t.title, url: `${this.origin}${threadUrl(t)}`, category: categoryBySlug(t.category)?.name ?? t.category, replies: t.replies }));
    const people = await this.db
      .select({ id: users.id, email: users.email })
      .from(communityMembers)
      .innerJoin(users, eq(users.id, communityMembers.userId))
      .where(and(eq(communityMembers.digest, true), eq(users.emailUndeliverable, false), notBanned))
      .orderBy(asc(communityMembers.joinedAt), asc(users.id));
    for (const person of people) {
      const claimed = await this.db.insert(forumDigests).values({ userId: person.id, week, sentAt: now }).onConflictDoNothing().returning({ userId: forumDigests.userId });
      if (claimed.length === 0) {
        result.skipped += 1;
        continue;
      }
      try {
        const email = await forumDigestEmail({ threads, forumUrl: `${this.origin}/forum`, offUrl: this.links.page(person.id, 'digest'), settingsUrl: `${this.origin}/settings` });
        await this.mailer.send({ to: person.email, kind: 'forum-digest', from: INVITE_FROM, replyTo: INVITE_ADDRESS, headers: this.links.headers(person.id, 'digest'), idempotencyKey: `forum-digest-${week}-${person.id}`, ...email });
        result.sent += 1;
      } catch (error) {
        await this.db.delete(forumDigests).where(and(eq(forumDigests.userId, person.id), eq(forumDigests.week, week)));
        console.error(JSON.stringify({ msg: 'forum digest failed', error: String(error) }));
        result.failed += 1;
      }
      if (this.pauseMs) await new Promise((done) => setTimeout(done, this.pauseMs));
    }
    return result;
  }
}
