import type { Clock } from '@hwdojo/shared';
import { and, eq, gte, lt, lte, sql } from 'drizzle-orm';
import type { Db } from '../db.ts';
import { adminActions, passEntries, purchases, users } from '../schema.ts';

/**
 * Payments (spec #139, ticket #167): Purchases and Grants in one list with filters, per-currency
 * totals (never summed across currencies), a CSV export (email addresses only when asked for; each
 * export an Admin action), and Purchases stuck pending for over an hour.
 */
export type Currency = 'INR' | 'USD';
export interface PaymentFilters {
  currency?: Currency | undefined;
  status?: string | undefined;
  source?: 'purchase' | 'grant' | undefined;
  /** Inclusive dates, YYYY-MM-DD (UTC). */
  from?: string | undefined;
  to?: string | undefined;
}
export interface PaymentRow {
  id: string;
  at: string;
  accountId: string | null;
  email: string | null;
  source: 'purchase' | 'grant';
  plan: string | null;
  months: number;
  days: number;
  currency: Currency | null;
  amountMinor: number | null;
  status: string;
  provider: string | null;
  providerRef: string | null;
}
export const STUCK_AFTER_MS = 60 * 60 * 1000;

const dayStart = (d: string) => new Date(`${d}T00:00:00.000Z`);
const dayEnd = (d: string) => new Date(dayStart(d).getTime() + 86_400_000);

export class PaymentsReport {
  private readonly db: Db;
  private readonly clock: Clock;
  constructor(db: Db, clock: Clock) {
    this.db = db;
    this.clock = clock;
  }

  async list(f: PaymentFilters = {}, limit = 500): Promise<PaymentRow[]> {
    const rows: PaymentRow[] = [];
    if (f.source !== 'grant') {
      const conds = [
        f.currency ? eq(purchases.currency, f.currency) : undefined,
        f.status ? eq(purchases.status, f.status) : undefined,
        f.from ? gte(purchases.createdAt, dayStart(f.from)) : undefined,
        f.to ? lt(purchases.createdAt, dayEnd(f.to)) : undefined,
      ].filter(Boolean);
      const ps = await this.db
        .select({ p: purchases, email: users.email })
        .from(purchases)
        .leftJoin(users, eq(users.id, purchases.userId))
        .where(conds.length ? and(...conds) : undefined)
        .orderBy(sql`${purchases.createdAt} desc`)
        .limit(limit);
      for (const { p, email } of ps)
        rows.push({ id: p.id, at: p.createdAt.toISOString(), accountId: p.userId, email, source: 'purchase', plan: p.plan, months: p.months, days: 0, currency: p.currency as Currency, amountMinor: p.amountMinor, status: p.status, provider: p.provider, providerRef: p.providerRef });
    }
    // Grants have no money: a currency filter leaves them out.
    if (f.source !== 'purchase' && !f.currency && (!f.status || f.status === 'active' || f.status === 'revoked')) {
      const conds = [
        eq(passEntries.source, 'grant'),
        f.status === 'active' ? sql`${passEntries.cancelledAt} is null` : f.status === 'revoked' ? sql`${passEntries.cancelledAt} is not null` : undefined,
        f.from ? gte(passEntries.acquiredAt, dayStart(f.from)) : undefined,
        f.to ? lt(passEntries.acquiredAt, dayEnd(f.to)) : undefined,
      ].filter(Boolean);
      const gs = await this.db
        .select({ g: passEntries, email: users.email })
        .from(passEntries)
        .leftJoin(users, eq(users.id, passEntries.userId))
        .where(and(...conds))
        .orderBy(sql`${passEntries.acquiredAt} desc`)
        .limit(limit);
      for (const { g, email } of gs)
        rows.push({ id: `grant_${g.id}`, at: g.acquiredAt.toISOString(), accountId: g.userId, email, source: 'grant', plan: null, months: g.months, days: g.days, currency: null, amountMinor: null, status: g.cancelledAt ? 'revoked' : 'active', provider: null, providerRef: null });
    }
    return rows.sort((a, b) => b.at.localeCompare(a.at)).slice(0, limit);
  }

  /** Per currency: paid (everything ever paid, refunded included), refunded, and net. Never summed across currencies. */
  async totals(f: Pick<PaymentFilters, 'from' | 'to'> = {}) {
    const conds = [f.from ? gte(purchases.createdAt, dayStart(f.from)) : undefined, f.to ? lt(purchases.createdAt, dayEnd(f.to)) : undefined].filter(Boolean);
    const rows = await this.db
      .select({
        currency: purchases.currency,
        paid: sql<number>`coalesce(sum(${purchases.amountMinor}) filter (where ${purchases.status} in ('paid', 'refunded')), 0)::bigint`,
        refunded: sql<number>`coalesce(sum(${purchases.amountMinor}) filter (where ${purchases.status} = 'refunded'), 0)::bigint`,
      })
      .from(purchases)
      .where(conds.length ? and(...conds) : undefined)
      .groupBy(purchases.currency);
    const out: Record<Currency, { paidMinor: number; refundedMinor: number; netMinor: number }> = { INR: { paidMinor: 0, refundedMinor: 0, netMinor: 0 }, USD: { paidMinor: 0, refundedMinor: 0, netMinor: 0 } };
    for (const r of rows) {
      const paid = Number(r.paid);
      const refunded = Number(r.refunded);
      out[r.currency as Currency] = { paidMinor: paid, refundedMinor: refunded, netMinor: paid - refunded };
    }
    return out;
  }

  /** Purchases pending for over an hour: a payment may have gone wrong. */
  async stuck() {
    const cutoff = new Date(this.clock.now().getTime() - STUCK_AFTER_MS);
    const rows = await this.db
      .select({ id: purchases.id, createdAt: purchases.createdAt, currency: purchases.currency, amountMinor: purchases.amountMinor, email: users.email })
      .from(purchases)
      .leftJoin(users, eq(users.id, purchases.userId))
      .where(and(eq(purchases.status, 'pending'), lte(purchases.createdAt, cutoff)))
      .orderBy(purchases.createdAt)
      .limit(50);
    return rows.map((r) => ({ ...r, createdAt: r.createdAt.toISOString() }));
  }

  /** The CSV for a date range; email addresses only when asked for. Recorded as an Admin action. */
  async exportCsv(opts: { from: string; to: string; emails: boolean; actorId: string; reason: string }): Promise<string> {
    const rows = await this.list({ from: opts.from, to: opts.to }, 100_000);
    const cols = ['when', 'account', ...(opts.emails ? ['email'] : []), 'source', 'plan', 'months', 'days', 'currency', 'amount', 'status', 'provider', 'provider_ref', 'id'];
    const cell = (v: unknown) => {
      const s = v === null || v === undefined ? '' : String(v);
      // Quote when needed; a leading =, +, - or @ is prefixed so spreadsheets don't run it as a formula.
      const safe = /^[=+\-@]/.test(s) ? `'${s}` : s;
      return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
    };
    const money = (r: PaymentRow) => (r.amountMinor === null ? '' : (r.amountMinor / 100).toFixed(2));
    const lines = rows.map((r) => [r.at, r.accountId, ...(opts.emails ? [r.email] : []), r.source, r.plan, r.months, r.days, r.currency, money(r), r.status, r.provider, r.providerRef, r.id].map(cell).join(','));
    await this.db.insert(adminActions).values({ actorId: opts.actorId, targetId: null, action: 'payments-export', details: { from: opts.from, to: opts.to, emails: opts.emails, rows: rows.length }, reason: opts.reason, createdAt: this.clock.now() });
    return `${cols.join(',')}\n${lines.join('\n')}${lines.length ? '\n' : ''}`;
  }
}
