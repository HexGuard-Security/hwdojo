import { createHash, randomInt, timingSafeEqual } from 'node:crypto';
import type { Clock } from '@hwdojo/shared';
import { removeWritings } from '../community/forum.ts';
import { imageUrl } from '../community/images.ts';
import { and, asc, count, eq, gte, ilike, inArray, like, ne, or, sql } from 'drizzle-orm';
import { parseRoles } from '../admin/roles.ts';
import { EMAIL_LIMITS } from '../auth/guard.ts';
import type { Db } from '../db.ts';
import type { Mailer } from '../email/mailer.ts';
import { accountDeletedEmail, emailChangeCodeEmail, emailChangedEmail } from '../email/templates.ts';
import { consentHistory,
  accounts,
  adminActions,
  benchOpens,
  checkpointAnswers,
  contactMessages,
  supportReplies,
  emailCodeRequests,
  flagAttempts,
  itemProgress,
  passEntries,
  purchases,
  sharingEvents,
  stepProgress,
  users,
  verifications,
  communityBadges,
  communityMembers,
  forumImages,
  forumPosts,
  forumThreads,
} from '../schema.ts';

export const CHANGE_CODE_MINUTES = 10;
export const CHANGE_CODE_ATTEMPTS = 5;
export type AccountError = 'NOT_FOUND' | 'SAME_EMAIL' | 'EMAIL_TAKEN' | 'TOO_MANY' | 'NO_CHANGE_PENDING' | 'EXPIRED' | 'WRONG_CODE' | 'LAST_ADMIN';

const hash = (code: string) => createHash('sha256').update(code).digest();
const changeId = (userId: string) => `email-change:${userId}`;

/**
 * A Learner's own Account: settings, changing the email address (the new one is
 * verified first; the old one is told afterwards), a full export, and deletion.
 */
export class AccountService {
  private readonly db: Db;
  private readonly mailer: Mailer;
  private readonly clock: Clock;
  constructor(db: Db, mailer: Mailer, clock: Clock) {
    this.db = db;
    this.mailer = mailer;
    this.clock = clock;
  }

  async settings(userId: string) {
    const [u] = await this.db.select({ name: users.name, fullName: users.fullName, email: users.email, passReminders: users.passReminders }).from(users).where(eq(users.id, userId));
    return u ?? null;
  }

  async updateSettings(userId: string, changes: { name?: string | undefined; fullName?: string | null | undefined; passReminders?: boolean | undefined }) {
    if (changes.name === undefined && changes.fullName === undefined && changes.passReminders === undefined) return;
    await this.db
      .update(users)
      .set({
        ...(changes.name !== undefined ? { name: changes.name } : {}),
        // An empty full name clears it.
        ...(changes.fullName !== undefined ? { fullName: changes.fullName?.trim() || null } : {}),
        ...(changes.passReminders !== undefined ? { passReminders: changes.passReminders } : {}),
        updatedAt: this.clock.now(),
      })
      .where(eq(users.id, userId));
  }

  /** Sends a code to the new address. Nothing changes until it comes back. */
  async startEmailChange(userId: string, newEmail: string): Promise<AccountError | null> {
    const email = newEmail.trim().toLowerCase();
    const [me] = await this.db.select({ email: users.email }).from(users).where(eq(users.id, userId));
    if (!me) return 'NOT_FOUND';
    if (me.email === email) return 'SAME_EMAIL';
    const [taken] = await this.db.select({ id: users.id }).from(users).where(and(eq(users.email, email), ne(users.id, userId)));
    if (taken) return 'EMAIL_TAKEN';

    // The same per-address limits as sign-in codes: nobody uses this to flood an inbox.
    const now = this.clock.now();
    for (const { windowMs, max } of EMAIL_LIMITS) {
      const [row] = await this.db
        .select({ n: count() })
        .from(emailCodeRequests)
        .where(and(eq(emailCodeRequests.email, email), gte(emailCodeRequests.requestedAt, new Date(now.getTime() - windowMs))));
      if ((row?.n ?? 0) >= max) return 'TOO_MANY';
    }
    await this.db.insert(emailCodeRequests).values({ email, requestedAt: now });

    const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
    await this.db.transaction(async (tx) => {
      await tx.delete(verifications).where(eq(verifications.identifier, changeId(userId)));
      await tx.insert(verifications).values({
        id: crypto.randomUUID(),
        identifier: changeId(userId),
        value: JSON.stringify({ email, hash: hash(code).toString('base64'), attempts: 0 }),
        expiresAt: new Date(now.getTime() + CHANGE_CODE_MINUTES * 60_000),
        createdAt: now,
        updatedAt: now,
      });
    });
    await this.mailer.send({ to: email, kind: 'email-change-code', ...(await emailChangeCodeEmail({ code, minutes: CHANGE_CODE_MINUTES, email })) });
    return null;
  }

  /** The code from the new address: switch to it, then tell the old address. */
  async confirmEmailChange(userId: string, code: string): Promise<AccountError | { email: string }> {
    const now = this.clock.now();
    const result = await this.db.transaction(async (tx): Promise<AccountError | { oldEmail: string; email: string }> => {
      const [v] = await tx.select().from(verifications).where(eq(verifications.identifier, changeId(userId))).for('update');
      if (!v) return 'NO_CHANGE_PENDING';
      const pending = JSON.parse(v.value) as { email: string; hash: string; attempts: number };
      if (v.expiresAt <= now) {
        await tx.delete(verifications).where(eq(verifications.id, v.id));
        return 'EXPIRED';
      }
      if (pending.attempts >= CHANGE_CODE_ATTEMPTS) return 'TOO_MANY';
      const given = hash(code.trim());
      if (!timingSafeEqual(given, Buffer.from(pending.hash, 'base64'))) {
        await tx.update(verifications).set({ value: JSON.stringify({ ...pending, attempts: pending.attempts + 1 }), updatedAt: now }).where(eq(verifications.id, v.id));
        return 'WRONG_CODE';
      }
      const [taken] = await tx.select({ id: users.id }).from(users).where(and(eq(users.email, pending.email), ne(users.id, userId)));
      if (taken) return 'EMAIL_TAKEN';
      const [me] = await tx.select({ email: users.email }).from(users).where(eq(users.id, userId)).for('update');
      if (!me) return 'NOT_FOUND';
      await tx.update(users).set({ email: pending.email, emailVerified: true, emailUndeliverable: false, updatedAt: now }).where(eq(users.id, userId));
      await tx.delete(verifications).where(eq(verifications.id, v.id));
      return { oldEmail: me.email, email: pending.email };
    });
    if (typeof result === 'string') return result;
    await this.mailer.send({ to: result.oldEmail, kind: 'email-changed', ...(await emailChangedEmail({ newEmail: result.email })) });
    return { email: result.email };
  }

  /** Everything the platform holds about this Account, as plain JSON. */
  async export(userId: string) {
    const [u] = await this.db.select().from(users).where(eq(users.id, userId));
    if (!u) return null;
    const iso = (d: Date | null | undefined) => d?.toISOString() ?? null;
    const methods = await this.db.select({ provider: accounts.providerId, createdAt: accounts.createdAt }).from(accounts).where(eq(accounts.userId, userId));
    const progress = await this.db.select().from(itemProgress).where(eq(itemProgress.userId, userId)).orderBy(asc(itemProgress.updatedAt));
    const answers = await this.db.select().from(checkpointAnswers).where(eq(checkpointAnswers.userId, userId)).orderBy(asc(checkpointAnswers.answeredAt));
    const steps = await this.db.select().from(stepProgress).where(eq(stepProgress.userId, userId)).orderBy(asc(stepProgress.metAt));
    const opens = await this.db.select().from(benchOpens).where(eq(benchOpens.userId, userId));
    const flags = await this.db.select().from(flagAttempts).where(eq(flagAttempts.userId, userId)).orderBy(asc(flagAttempts.attemptedAt));
    const sharing = await this.db.select().from(sharingEvents).where(eq(sharingEvents.submitterId, userId)).orderBy(asc(sharingEvents.createdAt));
    const entries = await this.db.select().from(passEntries).where(eq(passEntries.userId, userId)).orderBy(asc(passEntries.acquiredAt));
    const bought = await this.db.select().from(purchases).where(eq(purchases.userId, userId)).orderBy(asc(purchases.createdAt));
    const messages = await this.db.select().from(contactMessages).where(eq(contactMessages.userId, userId)).orderBy(asc(contactMessages.createdAt));
    const supportAnswers = messages.length ? await this.db.select().from(supportReplies).where(and(inArray(supportReplies.messageId, messages.map((m) => m.id)), eq(supportReplies.inbound, true))).orderBy(asc(supportReplies.id)) : [];
    const admin = await this.db.select().from(adminActions).where(eq(adminActions.targetId, userId)).orderBy(asc(adminActions.createdAt));
    const consent = await this.db.select().from(consentHistory).where(eq(consentHistory.userId, userId)).orderBy(asc(consentHistory.createdAt), asc(consentHistory.id));
    const [member] = await this.db.select().from(communityMembers).where(eq(communityMembers.userId, userId));
    const badges = await this.db.select().from(communityBadges).where(eq(communityBadges.userId, userId)).orderBy(asc(communityBadges.awardedAt));
    const posts = await this.db
      .select({ post: forumPosts, title: forumThreads.title })
      .from(forumPosts)
      .innerJoin(forumThreads, eq(forumThreads.id, forumPosts.threadId))
      .where(eq(forumPosts.authorId, userId))
      .orderBy(asc(forumPosts.createdAt), asc(forumPosts.id));
    const images = await this.db
      .select({ id: forumImages.id, postId: forumImages.postId, width: forumImages.width, height: forumImages.height, createdAt: forumImages.createdAt })
      .from(forumImages)
      .where(eq(forumImages.uploaderId, userId))
      .orderBy(asc(forumImages.createdAt), asc(forumImages.id));
    return {
      format: 'hwdojo-account-export',
      version: 1,
      exportedAt: this.clock.now().toISOString(),
      account: {
        id: u.id,
        email: u.email,
        name: u.name,
        fullName: u.fullName,
        createdAt: iso(u.createdAt),
        roles: parseRoles(u.role),
        disabled: u.banned === true,
        emailUndeliverable: u.emailUndeliverable,
        passReminders: u.passReminders,
        termsVersion: u.termsVersion,
        termsAcceptedAt: iso(u.termsAcceptedAt),
        // A code to the Account's own address always works; Google and GitHub are linked sign-ins.
        signInMethods: [
          { method: 'email-code', linkedAt: iso(u.createdAt) },
          ...methods.filter((m) => m.provider !== 'credential').map((m) => ({ method: m.provider, linkedAt: iso(m.createdAt) })),
        ],
      },
      progress: progress.map((p) => ({ kind: p.kind, path: p.path || null, item: p.item, state: p.state, completedAt: iso(p.completedAt), updatedAt: iso(p.updatedAt) })),
      checkpointAnswers: answers.map((a) => ({ path: a.path, lesson: a.lesson, question: a.questionId, answer: a.answer.value, correct: a.correct, answeredAt: iso(a.answeredAt) })),
      labSteps: steps.map((s) => ({ lab: s.lab, step: s.step, metAt: iso(s.metAt) })),
      benchOpens: opens.map((o) => ({ lab: o.lab, firstOpenedAt: iso(o.firstOpenedAt) })),
      flagSubmissions: flags.map((f) => ({ lab: f.lab, at: iso(f.attemptedAt), outcome: f.outcome ?? 'not recorded' })),
      // Who the shared Flag belonged to is another person's data, so it is left out.
      sharingEvents: sharing.map((e) => ({ lab: e.lab, at: iso(e.createdAt) })),
      passes: entries.map((e) => ({ source: e.source, months: e.months, days: e.days, acquiredAt: iso(e.acquiredAt), cancelledAt: iso(e.cancelledAt), cancelReason: e.cancelReason })),
      purchases: bought.map((p) => ({ id: p.id, plan: p.plan, months: p.months, currency: p.currency, amountMinor: p.amountMinor, provider: p.provider, status: p.status, createdAt: iso(p.createdAt), paidAt: iso(p.paidAt), refundedAt: iso(p.refundedAt) })),
      contactMessages: messages.map((m) => ({ topic: m.topic, message: m.message, sentAt: iso(m.createdAt), answers: supportAnswers.filter((a) => a.messageId === m.id).map((a) => ({ message: a.body, sentAt: iso(a.sentAt) })) })),
      // Marketing consent (#169): the setting and every change to it.
      marketing: { subscribed: u.marketingConsent, history: consent.map((h) => ({ granted: h.granted, method: h.method, wording: h.wording, at: iso(h.createdAt) })) },
      // HW101 on hw101.me (plan 2): the Member's profile and what they accepted on joining.
      community: member
        ? {
            handle: member.handle,
            displayName: member.displayName,
            bio: member.bio,
            links: member.links,
            joinedAt: iso(member.joinedAt),
            cocVersion: member.cocVersion,
            cocAcceptedAt: iso(member.cocAcceptedAt),
            adultConfirmedAt: iso(member.adultConfirmedAt),
            emailAboutReplies: member.notifyReplies,
            weeklyDigest: member.digest,
            badges: badges.map((b) => ({ village: b.village, kind: b.kind, awardedAt: iso(b.awardedAt) })),
          }
        : null,
      // What the Member wrote on the HW101 forum (plan 3a), deleted and hidden posts included.
      forumPosts: posts.map(({ post, title }) => ({
        thread: title,
        threadId: post.threadId,
        startedThread: post.isOpener,
        body: post.body,
        postedAt: iso(post.createdAt),
        editedAt: iso(post.editedAt),
        deletedAt: iso(post.deletedAt),
        hiddenAt: iso(post.hiddenAt),
      })),
      // Images they put in posts (plan 3b): where each is on hw101.me while its post is visible.
      forumImages: images.map((i) => ({ address: imageUrl(i.id), postId: i.postId, width: i.width, height: i.height, uploadedAt: iso(i.createdAt) })),
      // Admin actions on this Account, without naming the Admin.
      adminActions: admin.map((a) => ({ action: a.action, details: a.details, reason: a.reason, at: iso(a.createdAt) })),
    };
  }

  /**
   * Deletes the Account now. Learning data goes with it (foreign keys cascade);
   * Purchases, Sharing events naming it as the source, Admin audit entries and
   * contact messages keep their rows with the Account cleared.
   */
  async delete(userId: string): Promise<AccountError | null> {
    const result = await this.db.transaction(async (tx) => {
      // Serialised with Admin role changes, so the last Admin can't vanish.
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext('hwdojo-admin-roles'))`);
      const [u] = await tx.select({ email: users.email, role: users.role }).from(users).where(eq(users.id, userId)).for('update');
      if (!u) return 'NOT_FOUND' as const;
      if (parseRoles(u.role).includes('admin')) {
        const admins = await tx.select({ role: users.role }).from(users).where(ilike(users.role, '%admin%'));
        if (admins.filter((a) => parseRoles(a.role).includes('admin')).length <= 1) return 'LAST_ADMIN' as const;
      }
      // The HW101 forum: their posts lose their text and author, and threads stay readable (plan 3a).
      await removeWritings(tx, userId);
      await tx.delete(users).where(eq(users.id, userId));
      await tx.delete(emailCodeRequests).where(eq(emailCodeRequests.email, u.email));
      await tx.delete(verifications).where(or(like(verifications.identifier, `%${u.email.replace(/[%_\\]/g, (c) => `\\${c}`)}`), eq(verifications.identifier, changeId(userId))));
      return { email: u.email };
    });
    if (typeof result === 'string') return result;
    console.log(JSON.stringify({ msg: 'account deleted by its owner' }));
    await this.mailer.send({ to: result.email, kind: 'account-deleted', ...(await accountDeletedEmail()) });
    return null;
  }
}
