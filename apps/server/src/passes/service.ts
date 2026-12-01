import type { Clock } from '@hwdojo/shared';
import { and, asc, eq, isNull } from 'drizzle-orm';
import type { Db } from '../db.ts';
import { passEntries, purchases } from '../schema.ts';
import { passEnd } from './ledger.ts';

type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];

/** Passes: the ledger of Pass time per Account, and the single entitlement question. */
export class Passes {
  private db: Db;
  private clock: Clock;

  constructor(db: Db, clock: Clock) {
    this.db = db;
    this.clock = clock;
  }

  async endsAt(userId: string, db: Db | Tx = this.db): Promise<Date | null> {
    const rows = await db
      .select({ acquiredAt: passEntries.acquiredAt, months: passEntries.months, days: passEntries.days, cancelledAt: passEntries.cancelledAt })
      .from(passEntries)
      .where(eq(passEntries.userId, userId));
    return passEnd(rows.map((r) => ({ acquiredAt: r.acquiredAt, months: r.months, days: r.days, cancelled: r.cancelledAt !== null })));
  }

  /** Entitlement: is the Account's Pass end date in the future? Nothing else is consulted (ADR 0004). */
  async hasPass(userId: string): Promise<boolean> {
    const end = await this.endsAt(userId);
    return end !== null && end > this.clock.now();
  }

  async addFromPurchase(tx: Tx, userId: string, purchaseId: string, months: number): Promise<void> {
    await tx.insert(passEntries).values({ userId, source: 'purchase', purchaseId, months, acquiredAt: this.clock.now() });
  }

  async cancelForPurchase(tx: Tx, purchaseId: string, reason: string): Promise<void> {
    await tx
      .update(passEntries)
      .set({ cancelledAt: this.clock.now(), cancelReason: reason })
      .where(and(eq(passEntries.purchaseId, purchaseId), isNull(passEntries.cancelledAt)));
  }

  /** The Account page's view: end date and every Purchase, Grant and Refund. */
  async history(userId: string) {
    const entries = await this.db
      .select({
        source: passEntries.source,
        months: passEntries.months,
        days: passEntries.days,
        acquiredAt: passEntries.acquiredAt,
        cancelledAt: passEntries.cancelledAt,
        cancelReason: passEntries.cancelReason,
        plan: purchases.plan,
        currency: purchases.currency,
        amountMinor: purchases.amountMinor,
        provider: purchases.provider,
      })
      .from(passEntries)
      .leftJoin(purchases, eq(purchases.id, passEntries.purchaseId))
      .where(eq(passEntries.userId, userId))
      .orderBy(asc(passEntries.acquiredAt), asc(passEntries.id));
    const end = await this.endsAt(userId);
    return {
      endsAt: end?.toISOString() ?? null,
      active: end !== null && end > this.clock.now(),
      history: entries.flatMap((e) => {
        const base = {
          kind: e.source as 'purchase' | 'grant',
          at: e.acquiredAt.toISOString(),
          months: e.months,
          days: e.days,
          ...(e.plan ? { plan: e.plan, currency: e.currency, amountMinor: e.amountMinor, provider: e.provider } : {}),
        };
        return e.cancelledAt
          ? [base, { kind: e.cancelReason === 'refund' ? ('refund' as const) : ('revoked' as const), at: e.cancelledAt.toISOString(), months: e.months, days: e.days }]
          : [base];
      }),
    };
  }
}
