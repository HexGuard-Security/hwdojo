import { type Clock, formatDate } from '@hwdojo/shared';
import { and, count, desc, eq, gte, ilike, inArray, isNull, lte, max, or, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import type { Db } from '../db.ts';
import type { Mailer } from '../email/mailer.ts';
import { passGrantedEmail, passRevokedEmail, twoStepResetEmail } from '../email/templates.ts';
import { passEnd } from '../passes/ledger.ts';
import type { Passes } from '../passes/service.ts';
import { TEST_EMAIL_DOMAIN } from '../email/mailer.ts';
import { accounts, adminActions, emailLog, flagAttempts, itemProgress, passEntries, purchases, sessions, sharingEvents, userMfa, users } from '../schema.ts';
import { parseRoles, type Role, storeRoles } from './roles.ts';

/** The Account table's filters and sorts (#281). */
export const DIRECTORY_FILTERS = ['all', 'pass', 'paid', 'grant', 'staff', 'disabled'] as const;
export type DirectoryFilter = (typeof DIRECTORY_FILTERS)[number];
export const DIRECTORY_SORTS = ['joined', 'seen', 'email'] as const;
export type DirectorySort = (typeof DIRECTORY_SORTS)[number];
/** The most rows the table returns at once (the total is always exact). */
export const DIRECTORY_LIMIT = 2000;

export type AdminError = 'NOT_FOUND' | 'SELF_DISABLE' | 'SELF_DEMOTE' | 'LAST_ADMIN' | 'NO_CHANGE' | 'NOT_REVOCABLE' | 'SELF_RESET';

/** Grants, Pass history and Paid-Lab lookups need these; the role and disable actions don't. */
export interface AdminPasses {
  passes: Passes;
  mailer: Mailer;
  /** Slugs of Paid Labs, for "Paid Labs completed during a refunded Purchase". */
  paidLabs: string[];
}

const endsOn = (d: Date | null) => (d ? formatDate(d, 'UTC') : null);

/**
 * Admin actions on Accounts. Every change is written to the audit log in the same
 * transaction, with its reason. There is deliberately no impersonation, no editing
 * of Progress and no deletion: deletion stays with the Account's owner.
 */
export class Admin {
  private db: Db;
  private clock: Clock;
  private extra: AdminPasses | undefined;

  constructor(db: Db, clock: Clock, extra?: AdminPasses) {
    this.db = db;
    this.clock = clock;
    this.extra = extra;
  }

  private get pass(): AdminPasses {
    if (!this.extra) throw new Error('Admin was created without Passes');
    return this.extra;
  }

  /** The viewer's public author name for Article bylines (#155), or null if not set yet. */
  async authorName(userId: string): Promise<string | null> {
    const [u] = await this.db.select({ authorName: users.authorName }).from(users).where(eq(users.id, userId));
    return u?.authorName ?? null;
  }

  async setAuthorName(userId: string, name: string): Promise<void> {
    await this.db.update(users).set({ authorName: name.trim() }).where(eq(users.id, userId));
  }

  async search(q: string) {
    const rows = await this.db
      .select({ id: users.id, email: users.email, name: users.name, role: users.role, banned: users.banned })
      .from(users)
      .where(ilike(users.email, `%${q.replace(/[%_\\]/g, (c) => `\\${c}`)}%`))
      .orderBy(users.email)
      .limit(20);
    return rows.map((r) => ({ id: r.id, email: r.email, name: r.name, roles: parseRoles(r.role), disabled: r.banned === true }));
  }

  /**
   * Every real Account (test-domain ones never count) with its Pass state, for the Accounts table
   * (#281), and the summary counts over all of them. Pass state uses the ledger arithmetic.
   */
  async directory(filter: DirectoryFilter = 'all', sort: DirectorySort = 'joined') {
    const now = this.clock.now();
    const people = await this.db
      .select({ id: users.id, email: users.email, name: users.name, role: users.role, banned: users.banned, verified: users.emailVerified, createdAt: users.createdAt })
      .from(users)
      .where(sql`${users.email} not like ${`%@${TEST_EMAIL_DOMAIN}`}`);
    const seen = new Map(
      (await this.db.select({ userId: sessions.userId, at: max(sessions.updatedAt) }).from(sessions).groupBy(sessions.userId)).map((r) => [r.userId, r.at]),
    );
    const entries = new Map<string, { acquiredAt: Date; months: number; days: number; cancelled: boolean }[]>();
    for (const e of await this.db.select({ userId: passEntries.userId, acquiredAt: passEntries.acquiredAt, months: passEntries.months, days: passEntries.days, cancelledAt: passEntries.cancelledAt }).from(passEntries)) {
      const list = entries.get(e.userId) ?? [];
      list.push({ acquiredAt: e.acquiredAt, months: e.months, days: e.days, cancelled: e.cancelledAt !== null });
      entries.set(e.userId, list);
    }
    const paying = new Set(
      (await this.db.selectDistinct({ userId: purchases.userId }).from(purchases).where(eq(purchases.status, 'paid'))).map((r) => r.userId).filter((id): id is string => id !== null),
    );
    const rows = people.map((u) => {
      const end = entries.has(u.id) ? passEnd(entries.get(u.id) ?? []) : null;
      const roles = parseRoles(u.role);
      return {
        id: u.id,
        email: u.email,
        name: u.name,
        roles,
        disabled: u.banned === true,
        verified: u.verified,
        createdAt: u.createdAt.toISOString(),
        lastSeenAt: seen.get(u.id)?.toISOString() ?? null,
        pass: (end === null ? 'none' : end > now ? 'active' : 'ended') as 'none' | 'active' | 'ended',
        passEndsAt: end?.toISOString() ?? null,
        paid: paying.has(u.id),
      };
    });
    const weekAgo = now.getTime() - 7 * 86_400_000;
    const summary = {
      accounts: rows.length,
      newThisWeek: rows.filter((r) => Date.parse(r.createdAt) >= weekAgo).length,
      verified: rows.filter((r) => r.verified).length,
      activePass: rows.filter((r) => r.pass === 'active').length,
      paying: rows.filter((r) => r.paid).length,
      disabled: rows.filter((r) => r.disabled).length,
    };
    const keep: Record<DirectoryFilter, (r: (typeof rows)[number]) => boolean> = {
      all: () => true,
      pass: (r) => r.pass === 'active',
      paid: (r) => r.paid,
      grant: (r) => r.pass === 'active' && !r.paid,
      staff: (r) => r.roles.length > 0,
      disabled: (r) => r.disabled,
    };
    const order: Record<DirectorySort, (a: (typeof rows)[number], b: (typeof rows)[number]) => number> = {
      joined: (a, b) => b.createdAt.localeCompare(a.createdAt) || a.email.localeCompare(b.email),
      seen: (a, b) => (b.lastSeenAt ?? '').localeCompare(a.lastSeenAt ?? '') || a.email.localeCompare(b.email),
      email: (a, b) => a.email.localeCompare(b.email),
    };
    const matching = rows.filter(keep[filter]).sort(order[sort]);
    return { summary, total: matching.length, accounts: matching.slice(0, DIRECTORY_LIMIT) };
  }

  async account(id: string) {
    const [u] = await this.db.select().from(users).where(eq(users.id, id));
    if (!u) return null;
    const methods = await this.db.select({ provider: accounts.providerId }).from(accounts).where(eq(accounts.userId, id));
    const [seen] = await this.db.select({ at: max(sessions.updatedAt) }).from(sessions).where(eq(sessions.userId, id));
    const progress = await this.db
      .select({ kind: itemProgress.kind, state: itemProgress.state, n: count() })
      .from(itemProgress)
      .where(eq(itemProgress.userId, id))
      .groupBy(itemProgress.kind, itemProgress.state);
    const tally = (kind: string, state: string) => progress.find((p) => p.kind === kind && p.state === state)?.n ?? 0;
    const audit = await this.db
      .select({ action: adminActions.action, details: adminActions.details, reason: adminActions.reason, at: adminActions.createdAt, actor: users.email })
      .from(adminActions)
      .leftJoin(users, eq(users.id, adminActions.actorId))
      .where(eq(adminActions.targetId, id))
      .orderBy(desc(adminActions.createdAt), desc(adminActions.id))
      .limit(50);
    return {
      id: u.id,
      email: u.email,
      name: u.name,
      createdAt: u.createdAt.toISOString(),
      lastSeenAt: seen?.at?.toISOString() ?? null,
      // A code to the Account's own address always works; Google and GitHub are linked sign-ins.
      signInMethods: [...new Set(['email-code', ...methods.map((m) => (m.provider === 'credential' ? 'email-code' : m.provider))])].sort(),
      roles: parseRoles(u.role),
      disabled: u.banned === true,
      emailUndeliverable: u.emailUndeliverable,
      // Whether two-step sign-in is on (never the secret or the codes).
      twoStep: await this.twoStepOf(id),
      progress: {
        lessonsComplete: tally('lesson', 'complete'),
        lessonsInProgress: tally('lesson', 'in_progress'),
        labsComplete: tally('lab', 'complete'),
      },
      audit: audit.map((a) => ({ action: a.action, details: a.details, reason: a.reason, at: a.at.toISOString(), actor: a.actor ?? 'system' })),
      // The email record (#166): what was sent and what happened to it, never the body.
      emails: (
        await this.db.select({ kind: emailLog.kind, subject: emailLog.subject, status: emailLog.status, sentAt: emailLog.sentAt }).from(emailLog).where(eq(emailLog.userId, id)).orderBy(desc(emailLog.sentAt), desc(emailLog.id)).limit(25)
      ).map((e) => ({ ...e, sentAt: e.sentAt.toISOString() })),
      ...(this.extra ? { pass: await this.passView(id), flags: await this.flagHistory(id), sharing: await this.sharingFor(id) } : {}),
    };
  }

  /**
   * Pass history with each entry's id (to revoke Grants) and, for each Refund, the
   * Paid Labs the Account completed between that Purchase and its Refund.
   */
  private async passView(userId: string) {
    const { passes, paidLabs } = this.pass;
    const entries = await this.db
      .select({ id: passEntries.id, source: passEntries.source, months: passEntries.months, days: passEntries.days, acquiredAt: passEntries.acquiredAt, cancelledAt: passEntries.cancelledAt, cancelReason: passEntries.cancelReason, purchaseId: passEntries.purchaseId })
      .from(passEntries)
      .where(eq(passEntries.userId, userId))
      .orderBy(desc(passEntries.acquiredAt), desc(passEntries.id));
    const { endsAt, active } = await passes.history(userId);
    const completed = async (from: Date, to: Date) =>
      paidLabs.length === 0
        ? []
        : (
            await this.db
              .select({ lab: itemProgress.item, at: itemProgress.completedAt })
              .from(itemProgress)
              .where(
                and(
                  eq(itemProgress.userId, userId),
                  eq(itemProgress.kind, 'lab'),
                  eq(itemProgress.state, 'complete'),
                  inArray(itemProgress.item, paidLabs),
                  gte(itemProgress.completedAt, from),
                  lte(itemProgress.completedAt, to),
                ),
              )
              .orderBy(itemProgress.completedAt)
          ).map((r) => ({ lab: r.lab, at: r.at?.toISOString() ?? null }));
    const bought = entries.some((e) => e.purchaseId)
      ? await this.db.select().from(purchases).where(eq(purchases.userId, userId))
      : [];
    return {
      endsAt,
      active,
      entries: await Promise.all(
        entries.map(async (e) => {
          const purchase = bought.find((p) => p.id === e.purchaseId);
          const refunded = e.cancelledAt !== null && e.cancelReason === 'refund';
          return {
            id: e.id,
            kind: e.source as 'purchase' | 'grant',
            months: e.months,
            days: e.days,
            at: e.acquiredAt.toISOString(),
            cancelledAt: e.cancelledAt?.toISOString() ?? null,
            cancelled: e.cancelledAt === null ? null : refunded ? ('refund' as const) : ('revoked' as const),
            ...(purchase ? { provider: purchase.provider, currency: purchase.currency, amountMinor: purchase.amountMinor, plan: purchase.plan } : {}),
            revocable: e.source === 'grant' && e.cancelledAt === null,
            ...(refunded && e.cancelledAt ? { paidLabsCompletedBeforeRefund: await completed(e.acquiredAt, e.cancelledAt) } : {}),
          };
        }),
      ),
    };
  }

  /** Flag submissions, newest first: when, which Lab, and the outcome (never the text submitted). */
  private async flagHistory(userId: string) {
    const rows = await this.db
      .select({ lab: flagAttempts.lab, at: flagAttempts.attemptedAt, outcome: flagAttempts.outcome })
      .from(flagAttempts)
      .where(eq(flagAttempts.userId, userId))
      .orderBy(desc(flagAttempts.attemptedAt), desc(flagAttempts.id))
      .limit(100);
    return rows.map((r) => ({ lab: r.lab, at: r.at.toISOString(), outcome: r.outcome ?? 'unknown' }));
  }

  private async sharingFor(userId: string) {
    return this.sharing(or(eq(sharingEvents.submitterId, userId), eq(sharingEvents.sourceId, userId)), 100);
  }

  /** Sharing events, newest first: a valid Flag submitted by an Account it doesn't belong to. */
  async sharing(where = sql`true`, limit = 50) {
    const submitter = alias(users, 'submitter');
    const source = alias(users, 'source');
    const rows = await this.db
      .select({ id: sharingEvents.id, lab: sharingEvents.lab, at: sharingEvents.createdAt, submitterId: sharingEvents.submitterId, submitter: submitter.email, sourceId: sharingEvents.sourceId, source: source.email })
      .from(sharingEvents)
      .innerJoin(submitter, eq(submitter.id, sharingEvents.submitterId))
      .leftJoin(source, eq(source.id, sharingEvents.sourceId))
      .where(where)
      .orderBy(desc(sharingEvents.createdAt), desc(sharingEvents.id))
      .limit(limit);
    return rows.map((r) => ({ ...r, at: r.at.toISOString(), source: r.source ?? '(deleted Account)' }));
  }

  /** Adds Pass time as a Grant, audited, then tells the Learner the new end date. */
  async grant(actorId: string, targetId: string, months: number, days: number, reason: string): Promise<AdminError | null> {
    const { mailer, passes } = this.pass;
    const result = await this.db.transaction(async (tx) => {
      const [u] = await tx.select({ email: users.email }).from(users).where(eq(users.id, targetId)).for('update');
      if (!u) return 'NOT_FOUND' as const;
      const now = this.clock.now();
      const [entry] = await tx.insert(passEntries).values({ userId: targetId, source: 'grant', months, days, acquiredAt: now }).returning({ id: passEntries.id });
      const end = await passes.endsAt(targetId, tx);
      await tx.insert(adminActions).values({ actorId, targetId, action: 'grant', details: { entryId: entry?.id, months, days, endsAt: end?.toISOString() }, reason, createdAt: now });
      return { email: u.email, end };
    });
    if (typeof result === 'string') return result;
    await mailer.send({ to: result.email, kind: 'pass-granted', ...(await passGrantedEmail({ months, days, endsOn: endsOn(result.end) ?? '' })) });
    return null;
  }

  /** Cancels a Grant (never a Purchase: those end only by Refund), audited, then tells the Learner. */
  async revoke(actorId: string, targetId: string, entryId: number, reason: string): Promise<AdminError | null> {
    const { mailer, passes } = this.pass;
    const result = await this.db.transaction(async (tx) => {
      const [e] = await tx
        .select()
        .from(passEntries)
        .where(and(eq(passEntries.id, entryId), eq(passEntries.userId, targetId)))
        .for('update');
      if (!e) return 'NOT_FOUND' as const;
      if (e.source !== 'grant') return 'NOT_REVOCABLE' as const;
      if (e.cancelledAt) return 'NO_CHANGE' as const;
      const now = this.clock.now();
      await tx.update(passEntries).set({ cancelledAt: now, cancelReason: 'revoked' }).where(and(eq(passEntries.id, entryId), isNull(passEntries.cancelledAt)));
      const end = await passes.endsAt(targetId, tx);
      await tx.insert(adminActions).values({ actorId, targetId, action: 'revoke', details: { entryId, months: e.months, days: e.days, endsAt: end?.toISOString() ?? null }, reason, createdAt: now });
      const [u] = await tx.select({ email: users.email }).from(users).where(eq(users.id, targetId));
      return { email: u?.email ?? '', end, months: e.months, days: e.days };
    });
    if (typeof result === 'string') return result;
    const active = result.end !== null && result.end > this.clock.now();
    await mailer.send({ to: result.email, kind: 'pass-revoked', ...(await passRevokedEmail({ months: result.months, days: result.days, endsOn: active ? endsOn(result.end) : null })) });
    return null;
  }

  /** Disabling blocks sign-in and ends every session. The Account's data and Pass are kept. */
  async setDisabled(actorId: string, targetId: string, disabled: boolean, reason: string): Promise<AdminError | null> {
    if (disabled && actorId === targetId) return 'SELF_DISABLE';
    return this.db.transaction(async (tx) => {
      const [u] = await tx.select({ banned: users.banned }).from(users).where(eq(users.id, targetId)).for('update');
      if (!u) return 'NOT_FOUND';
      if ((u.banned === true) === disabled) return 'NO_CHANGE';
      await tx.update(users).set({ banned: disabled, banReason: disabled ? reason : null }).where(eq(users.id, targetId));
      if (disabled) await tx.delete(sessions).where(eq(sessions.userId, targetId));
      await tx.insert(adminActions).values({ actorId, targetId, action: disabled ? 'disable' : 'enable', details: {}, reason, createdAt: this.clock.now() });
      return null;
    });
  }

  private async twoStepOf(userId: string) {
    const [m] = await this.db.select({ enabledAt: userMfa.enabledAt, codes: userMfa.backupCodes }).from(userMfa).where(eq(userMfa.userId, userId));
    return m?.enabledAt ? { on: true, since: m.enabledAt.toISOString(), backupCodesLeft: m.codes.length } : { on: false, since: null, backupCodesLeft: 0 };
  }

  /**
   * Gets a Learner back in who lost their authenticator and backup codes: turns two-step sign-in
   * off (the authenticator and codes are deleted), ends sessions still waiting for a code, and
   * emails the Learner. The Admin checks who's asking first; the reason says how.
   */
  async resetTwoStep(actorId: string, targetId: string, reason: string): Promise<AdminError | null> {
    if (actorId === targetId) return 'SELF_RESET';
    const result = await this.db.transaction(async (tx): Promise<AdminError | { email: string }> => {
      const [u] = await tx.select({ email: users.email }).from(users).where(eq(users.id, targetId)).for('update');
      if (!u) return 'NOT_FOUND';
      const [m] = await tx.select({ enabledAt: userMfa.enabledAt }).from(userMfa).where(eq(userMfa.userId, targetId));
      if (!m?.enabledAt) return 'NO_CHANGE';
      await tx.delete(userMfa).where(eq(userMfa.userId, targetId));
      await tx.delete(sessions).where(and(eq(sessions.userId, targetId), eq(sessions.mfaPending, true)));
      await tx.insert(adminActions).values({ actorId, targetId, action: 'reset-two-step', details: {}, reason, createdAt: this.clock.now() });
      return { email: u.email };
    });
    if (typeof result === 'string') return result;
    await this.pass.mailer.send({ to: result.email, kind: 'two-step-reset', ...(await twoStepResetEmail()) });
    return null;
  }

  /** Grants or removes a role. Nobody removes their own Admin role, and the last Admin stays. */
  async setRole(actorId: string, targetId: string, role: Role, grant: boolean, reason: string): Promise<AdminError | null> {
    if (role === 'admin' && !grant && actorId === targetId) return 'SELF_DEMOTE';
    return this.db.transaction(async (tx) => {
      // Serialise role changes so two Admins can't remove each other at once.
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext('hwdojo-admin-roles'))`);
      const [u] = await tx.select({ role: users.role }).from(users).where(eq(users.id, targetId)).for('update');
      if (!u) return 'NOT_FOUND';
      const roles = parseRoles(u.role);
      if (roles.includes(role) === grant) return 'NO_CHANGE';
      if (role === 'admin' && !grant) {
        const admins = await tx.select({ role: users.role }).from(users).where(ilike(users.role, '%admin%'));
        if (admins.filter((a) => parseRoles(a.role).includes('admin')).length <= 1) return 'LAST_ADMIN';
      }
      const next = grant ? [...roles, role] : roles.filter((r) => r !== role);
      await tx.update(users).set({ role: storeRoles(next) }).where(eq(users.id, targetId));
      await tx.insert(adminActions).values({ actorId, targetId, action: grant ? 'role-add' : 'role-remove', details: { role }, reason, createdAt: this.clock.now() });
      return null;
    });
  }

  async recentActions(limit = 50) {
    const actor = sql<string | null>`(select email from users where id = ${adminActions.actorId})`;
    const target = sql<string | null>`(select email from users where id = ${adminActions.targetId})`;
    const rows = await this.db
      .select({ action: adminActions.action, details: adminActions.details, reason: adminActions.reason, at: adminActions.createdAt, actor, target })
      .from(adminActions)
      .orderBy(desc(adminActions.createdAt), desc(adminActions.id))
      .limit(limit);
    return rows.map((r) => ({ ...r, at: r.at.toISOString(), actor: r.actor ?? 'system', target: r.target ?? '(deleted Account)' }));
  }

  /** The one-off bootstrap: make an existing Account an Admin, logged with no actor. */
  async bootstrapAdmin(email: string): Promise<'OK' | 'NOT_FOUND' | 'ALREADY'> {
    return this.db.transaction(async (tx) => {
      const [u] = await tx.select({ id: users.id, role: users.role }).from(users).where(eq(users.email, email.toLowerCase())).for('update');
      if (!u) return 'NOT_FOUND';
      const roles = parseRoles(u.role);
      if (roles.includes('admin')) return 'ALREADY';
      await tx.update(users).set({ role: storeRoles([...roles, 'admin']) }).where(eq(users.id, u.id));
      await tx.insert(adminActions).values({ actorId: null, targetId: u.id, action: 'role-add', details: { role: 'admin' }, reason: 'First Admin (server command)', createdAt: this.clock.now() });
      return 'OK';
    });
  }
}

