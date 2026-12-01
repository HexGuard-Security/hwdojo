import type { Clock } from '@hwdojo/shared';
import { count, desc, eq, ilike, max, sql } from 'drizzle-orm';
import type { Db } from '../db.ts';
import { accounts, adminActions, itemProgress, sessions, users } from '../schema.ts';
import { parseRoles, type Role, storeRoles } from './roles.ts';

export type AdminError = 'NOT_FOUND' | 'SELF_DISABLE' | 'SELF_DEMOTE' | 'LAST_ADMIN' | 'NO_CHANGE';

/**
 * Admin actions on Accounts. Every change is written to the audit log in the same
 * transaction, with its reason. There is deliberately no impersonation, no editing
 * of Progress and no deletion: deletion stays with the Account's owner.
 */
export class Admin {
  private db: Db;
  private clock: Clock;

  constructor(db: Db, clock: Clock) {
    this.db = db;
    this.clock = clock;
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
      signInMethods: [...new Set(methods.map((m) => (m.provider === 'credential' ? 'email-code' : m.provider)))].sort(),
      roles: parseRoles(u.role),
      disabled: u.banned === true,
      emailUndeliverable: u.emailUndeliverable,
      progress: {
        lessonsComplete: tally('lesson', 'complete'),
        lessonsInProgress: tally('lesson', 'in_progress'),
        labsComplete: tally('lab', 'complete'),
      },
      audit: audit.map((a) => ({ action: a.action, details: a.details, reason: a.reason, at: a.at.toISOString(), actor: a.actor ?? 'system' })),
    };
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

