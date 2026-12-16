import type { Clock } from '@hwdojo/shared';
import { and, asc, desc, eq, inArray, isNotNull, isNull } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import type { Db } from '../db.ts';
import { communityActions, communityBadges, communityMembers, communitySuspensions, contactMessages, forumImages, forumPosts, forumReports, forumThreads, users } from '../schema.ts';
import { parseRoles } from '@hwdojo/shared/admin-access';
import { categoryBySlug } from '@hwdojo/shared/forum-categories';
import { type BadgeKind, badgesOf, type Village } from './badges.ts';
import { threadUrl } from './forum.ts';

export type ModerationError = 'NOT_FOUND' | 'NO_CHANGE' | 'NO_CATEGORY' | 'SELF' | 'STAFF' | 'NO_VILLAGE';
export const SUSPENSION_DAYS = [1, 7, 30] as const;
const DAY_MS = 24 * 60 * 60 * 1000;

const reporter = alias(communityMembers, 'reporter');

/**
 * Moderating the HW101 forum (plan 3a): the report queue, hiding posts, locking and moving threads,
 * and suspending Members from the forum. Every action is recorded in community_actions with who,
 * when and why, in the same transaction as the change, and never edited.
 */
export class Moderation {
  private readonly db: Db;
  private readonly clock: Clock;
  /** hw101.me's origin: the admin lives on hwdojo.com, so links to posts are absolute. */
  private readonly forumOrigin: string;
  /** The villages badges can be for, from the hw101 build. */
  readonly villages: Village[];
  constructor(db: Db, clock: Clock, forumOrigin = '', villages: Village[] = []) {
    this.db = db;
    this.clock = clock;
    this.forumOrigin = forumOrigin;
    this.villages = villages;
  }

  /** Posts with open reports, oldest report first, each with its thread and its reports. */
  async queue() {
    const reports = await this.db
      .select({ id: forumReports.id, postId: forumReports.postId, reason: forumReports.reason, note: forumReports.note, createdAt: forumReports.createdAt, reporter: reporter.handle })
      .from(forumReports)
      .leftJoin(reporter, eq(reporter.userId, forumReports.reporterId))
      .where(isNull(forumReports.resolvedAt))
      .orderBy(asc(forumReports.createdAt), asc(forumReports.id));
    const postIds = [...new Set(reports.map((r) => r.postId))];
    if (postIds.length === 0) return { items: [] };
    const posts = await this.postDetails(postIds);
    const images = await this.db.select({ id: forumImages.id, postId: forumImages.postId }).from(forumImages).where(inArray(forumImages.postId, postIds)).orderBy(asc(forumImages.createdAt), asc(forumImages.id));
    return {
      items: postIds.flatMap((id) => {
        const p = posts.get(id);
        return p
          ? [{ ...p, images: images.filter((i) => i.postId === id).map((i) => i.id), reports: reports.filter((r) => r.postId === id).map((r) => ({ id: r.id, reason: r.reason, note: r.note, reporter: r.reporter, createdAt: r.createdAt.toISOString() })) }]
          : [];
      }),
    };
  }

  /** An image in a post, hidden or not, for a Moderator to judge. One nobody has posted is its uploader's alone. */
  async image(id: string): Promise<Buffer | null> {
    const [row] = await this.db.select({ bytes: forumImages.bytes }).from(forumImages).where(and(eq(forumImages.id, id), isNotNull(forumImages.postId)));
    return row?.bytes ?? null;
  }

  private async postDetails(ids: number[]) {
    const rows = await this.db
      .select({ post: forumPosts, thread: forumThreads, author: communityMembers.handle })
      .from(forumPosts)
      .innerJoin(forumThreads, eq(forumThreads.id, forumPosts.threadId))
      .leftJoin(communityMembers, eq(communityMembers.userId, forumPosts.authorId))
      .where(inArray(forumPosts.id, ids));
    return new Map(
      rows.map(({ post, thread, author }) => [
        post.id,
        {
          post: { id: post.id, bodyHtml: post.bodyHtml, author, isOpener: post.isOpener, hidden: Boolean(post.hiddenAt), deleted: Boolean(post.deletedAt), createdAt: post.createdAt.toISOString() },
          thread: { id: thread.id, title: thread.title, url: `${this.forumOrigin}${threadUrl(thread)}#post-${post.id}`, category: thread.category, locked: Boolean(thread.lockedAt) },
        },
      ]),
    );
  }

  private record(tx: Pick<Db, 'insert'>, a: { actorId: string; action: string; reason: string; targetUserId?: string | null; postId?: number; threadId?: number; details?: Record<string, unknown> }) {
    return tx.insert(communityActions).values({
      actorId: a.actorId,
      action: a.action,
      reason: a.reason,
      targetUserId: a.targetUserId ?? null,
      postId: a.postId ?? null,
      threadId: a.threadId ?? null,
      details: a.details ?? {},
      createdAt: this.clock.now(),
    });
  }

  private async resolveReports(tx: Pick<Db, 'update'>, postId: number, actorId: string, outcome: 'hidden' | 'dismissed') {
    return tx
      .update(forumReports)
      .set({ resolvedAt: this.clock.now(), resolvedBy: actorId, outcome })
      .where(and(eq(forumReports.postId, postId), isNull(forumReports.resolvedAt)))
      .returning({ id: forumReports.id });
  }

  async hide(actorId: string, postId: number, reason: string): Promise<ModerationError | null> {
    const [p] = await this.db.select().from(forumPosts).where(eq(forumPosts.id, postId));
    if (!p) return 'NOT_FOUND';
    if (p.hiddenAt) return 'NO_CHANGE';
    await this.db.transaction(async (tx) => {
      await tx.update(forumPosts).set({ hiddenAt: this.clock.now(), hiddenBy: actorId }).where(eq(forumPosts.id, postId));
      const resolved = await this.resolveReports(tx, postId, actorId, 'hidden');
      await this.record(tx, { actorId, action: 'hide', reason, targetUserId: p.authorId, postId, threadId: p.threadId, details: { reports: resolved.length } });
    });
    return null;
  }

  async unhide(actorId: string, postId: number, reason: string): Promise<ModerationError | null> {
    const [p] = await this.db.select().from(forumPosts).where(eq(forumPosts.id, postId));
    if (!p) return 'NOT_FOUND';
    if (!p.hiddenAt) return 'NO_CHANGE';
    await this.db.transaction(async (tx) => {
      await tx.update(forumPosts).set({ hiddenAt: null, hiddenBy: null }).where(eq(forumPosts.id, postId));
      await this.record(tx, { actorId, action: 'unhide', reason, targetUserId: p.authorId, postId, threadId: p.threadId });
    });
    return null;
  }

  /** Closes a post's open reports without hiding it. */
  async dismiss(actorId: string, postId: number, reason: string): Promise<ModerationError | null> {
    const [p] = await this.db.select().from(forumPosts).where(eq(forumPosts.id, postId));
    if (!p) return 'NOT_FOUND';
    return this.db.transaction(async (tx) => {
      const resolved = await this.resolveReports(tx, postId, actorId, 'dismissed');
      if (resolved.length === 0) return 'NO_CHANGE' as const;
      await this.record(tx, { actorId, action: 'dismiss-report', reason, targetUserId: p.authorId, postId, threadId: p.threadId, details: { reports: resolved.length } });
      return null;
    });
  }

  async lock(actorId: string, threadId: number, reason: string, locked: boolean): Promise<ModerationError | null> {
    const [t] = await this.db.select().from(forumThreads).where(eq(forumThreads.id, threadId));
    if (!t) return 'NOT_FOUND';
    if (Boolean(t.lockedAt) === locked) return 'NO_CHANGE';
    await this.db.transaction(async (tx) => {
      await tx
        .update(forumThreads)
        .set(locked ? { lockedAt: this.clock.now(), lockedBy: actorId } : { lockedAt: null, lockedBy: null })
        .where(eq(forumThreads.id, threadId));
      await this.record(tx, { actorId, action: locked ? 'lock' : 'unlock', reason, targetUserId: t.authorId, threadId });
    });
    return null;
  }

  async move(actorId: string, threadId: number, category: string, reason: string): Promise<ModerationError | null> {
    if (!categoryBySlug(category)) return 'NO_CATEGORY';
    const [t] = await this.db.select().from(forumThreads).where(eq(forumThreads.id, threadId));
    if (!t) return 'NOT_FOUND';
    if (t.category === category) return 'NO_CHANGE';
    await this.db.transaction(async (tx) => {
      await tx.update(forumThreads).set({ category }).where(eq(forumThreads.id, threadId));
      await this.record(tx, { actorId, action: 'move', reason, targetUserId: t.authorId, threadId, details: { from: t.category, to: category } });
    });
    return null;
  }

  private async memberId(handle: string): Promise<string | null> {
    const [m] = await this.db.select({ userId: communityMembers.userId }).from(communityMembers).where(eq(communityMembers.handle, handle.toLowerCase()));
    return m?.userId ?? null;
  }

  /** Admins and Moderators answer to Admins: a Moderator can't suspend them, or lift their suspension. */
  private async refusedForStaff(actorId: string, userId: string): Promise<boolean> {
    const rows = await this.db.select({ id: users.id, role: users.role }).from(users).where(inArray(users.id, [actorId, userId]));
    const rolesOf = (id: string) => parseRoles(rows.find((r) => r.id === id)?.role);
    return rolesOf(userId).some((r) => r === 'admin' || r === 'moderator') && !rolesOf(actorId).includes('admin');
  }

  /** Suspends a Member from the forum for 1, 7 or 30 days, or (null) until lifted. Replaces a running suspension. */
  async suspend(actorId: string, handle: string, days: (typeof SUSPENSION_DAYS)[number] | null, reason: string): Promise<ModerationError | null> {
    const userId = await this.memberId(handle);
    if (!userId) return 'NOT_FOUND';
    if (userId === actorId) return 'SELF';
    if (await this.refusedForStaff(actorId, userId)) return 'STAFF';
    const now = this.clock.now();
    const until = days === null ? null : new Date(now.getTime() + days * DAY_MS);
    await this.db.transaction(async (tx) => {
      await tx
        .insert(communitySuspensions)
        .values({ userId, until, reason, actorId, createdAt: now })
        .onConflictDoUpdate({ target: communitySuspensions.userId, set: { until, reason, actorId, createdAt: now } });
      await this.record(tx, { actorId, action: 'suspend', reason, targetUserId: userId, details: { days, until: until?.toISOString() ?? null } });
    });
    return null;
  }

  async unsuspend(actorId: string, handle: string, reason: string): Promise<ModerationError | null> {
    const userId = await this.memberId(handle);
    if (!userId) return 'NOT_FOUND';
    if (await this.refusedForStaff(actorId, userId)) return 'STAFF';
    return this.db.transaction(async (tx) => {
      const gone = await tx.delete(communitySuspensions).where(eq(communitySuspensions.userId, userId)).returning({ userId: communitySuspensions.userId });
      if (gone.length === 0) return 'NO_CHANGE' as const;
      await this.record(tx, { actorId, action: 'unsuspend', reason, targetUserId: userId });
      return null;
    });
  }

  /** Awards a village badge (plan 3b), shown on the Member's profile and by their posts. */
  async awardBadge(actorId: string, handle: string, village: string, kind: BadgeKind, reason: string): Promise<ModerationError | null> {
    if (!this.villages.some((v) => v.slug === village)) return 'NO_VILLAGE';
    const userId = await this.memberId(handle);
    if (!userId) return 'NOT_FOUND';
    return this.db.transaction(async (tx) => {
      const made = await tx.insert(communityBadges).values({ userId, village, kind, awardedBy: actorId, awardedAt: this.clock.now() }).onConflictDoNothing().returning({ kind: communityBadges.kind });
      if (made.length === 0) return 'NO_CHANGE' as const;
      await this.record(tx, { actorId, action: 'award-badge', reason, targetUserId: userId, details: { village, kind } });
      return null;
    });
  }

  async removeBadge(actorId: string, handle: string, village: string, kind: BadgeKind, reason: string): Promise<ModerationError | null> {
    const userId = await this.memberId(handle);
    if (!userId) return 'NOT_FOUND';
    return this.db.transaction(async (tx) => {
      const gone = await tx
        .delete(communityBadges)
        .where(and(eq(communityBadges.userId, userId), eq(communityBadges.village, village), eq(communityBadges.kind, kind)))
        .returning({ kind: communityBadges.kind });
      if (gone.length === 0) return 'NO_CHANGE' as const;
      await this.record(tx, { actorId, action: 'remove-badge', reason, targetUserId: userId, details: { village, kind } });
      return null;
    });
  }

  /** A Member as a Moderator sees them: profile, suspension, badges, and the actions taken on them. Never the email. */
  async member(handle: string) {
    const [m] = await this.db.select().from(communityMembers).where(eq(communityMembers.handle, handle.toLowerCase()));
    if (!m) return null;
    const [s] = await this.db.select().from(communitySuspensions).where(eq(communitySuspensions.userId, m.userId));
    const active = s && (!s.until || s.until > this.clock.now()) ? s : null;
    return {
      member: { handle: m.handle, displayName: m.displayName, joinedAt: m.joinedAt.toISOString() },
      suspension: active ? { until: active.until?.toISOString() ?? null, reason: active.reason } : null,
      badges: ((await badgesOf(this.db, this.villages, [m.userId])).get(m.userId) ?? []).map(({ village, name, kind }) => ({ village, name, kind })),
      actions: (await this.actions({ targetUserId: m.userId, limit: 50 })).actions,
    };
  }

  /** The record, newest first. Actors are named by their HW101 handle, else their Account name. */
  async actions({ targetUserId, limit = 100 }: { targetUserId?: string; limit?: number } = {}) {
    const target = alias(communityMembers, 'target');
    const actorMember = alias(communityMembers, 'actor_member');
    const rows = await this.db
      .select({ a: communityActions, actorName: users.name, actorHandle: actorMember.handle, target: target.handle })
      .from(communityActions)
      .leftJoin(users, eq(users.id, communityActions.actorId))
      .leftJoin(actorMember, eq(actorMember.userId, communityActions.actorId))
      .leftJoin(target, eq(target.userId, communityActions.targetUserId))
      .where(targetUserId ? eq(communityActions.targetUserId, targetUserId) : undefined)
      .orderBy(desc(communityActions.createdAt), desc(communityActions.id))
      .limit(limit);
    return {
      actions: rows.map(({ a, actorName, actorHandle, target: t }) => ({
        id: a.id,
        action: a.action,
        reason: a.reason,
        details: a.details,
        postId: a.postId,
        threadId: a.threadId,
        target: t,
        actor: actorHandle ? `@${actorHandle}` : (actorName ?? 'a former moderator'),
        at: a.createdAt.toISOString(),
      })),
    };
  }

  /** "Invite HW101 to your event" messages, newest first: for Admins only. */
  async invites() {
    const rows = await this.db.select().from(contactMessages).where(eq(contactMessages.site, 'hw101')).orderBy(desc(contactMessages.createdAt)).limit(100);
    return { invites: rows.map((r) => ({ id: r.id, email: r.email, message: r.message, state: r.state, createdAt: r.createdAt.toISOString() })) };
  }
}
