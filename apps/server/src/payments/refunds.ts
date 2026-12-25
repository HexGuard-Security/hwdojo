import type { Clock } from '@hwdojo/shared';
import { and, desc, eq, sql } from 'drizzle-orm';
import type { Db } from '../db.ts';
import { adminActions, purchases } from '../schema.ts';
import type { PaymentProvider } from './provider.ts';

/**
 * Refunds and Receipts in the admin (spec #139, ticket #168). A paid Purchase offers Refund…:
 * full refunds only, a reason required, the 14-day window shown. It goes through the payment
 * provider interface; until a provider implements refunds, nothing changes and the admin says so.
 * Receipt actions show only once the provider has Receipts.
 *
 * A Purchase stays paid until the provider's webhook arrives, so every request is recorded before it
 * is sent, and an earlier one blocks the next until an Admin asks again on purpose.
 */
export const REFUND_WINDOW_DAYS = 14;
/**
 * - ALREADY_REQUESTED: there is an earlier request the Admin wasn't shown. Nothing was sent.
 * - NOT_CONFIRMED: recorded, but the provider call failed. The refund may still have happened.
 */
export type RefundResult = 'REQUESTED' | 'NOT_CONNECTED' | 'NOT_FOUND' | 'NOT_PAID' | 'NO_PROVIDER_REF' | 'ALREADY_REQUESTED' | 'NOT_CONFIRMED';

export class Refunds {
  private readonly db: Db;
  private readonly clock: Clock;
  private readonly providers: Map<string, PaymentProvider>;
  constructor(db: Db, clock: Clock, providers: PaymentProvider[]) {
    this.db = db;
    this.clock = clock;
    this.providers = new Map(providers.map((p) => [p.id, p]));
  }

  /** What the Refund… dialog shows: the amount, the 14-day window and whether a refund can be asked for. */
  async details(purchaseId: string) {
    const [p] = await this.db.select().from(purchases).where(eq(purchases.id, purchaseId));
    if (!p) return null;
    const provider = this.providers.get(p.provider);
    const windowEnds = p.paidAt ? new Date(p.paidAt.getTime() + REFUND_WINDOW_DAYS * 86_400_000) : null;
    const receipt = p.status !== 'pending' && p.providerRef && provider?.receipt ? await provider.receipt({ purchaseId: p.id, providerRef: p.providerRef }).catch(() => null) : null;
    const last = await this.lastRequest(this.db, p.id);
    return {
      id: p.id,
      status: p.status,
      currency: p.currency,
      amountMinor: p.amountMinor,
      months: p.months,
      paidAt: p.paidAt?.toISOString() ?? null,
      windowEnds: windowEnds?.toISOString() ?? null,
      withinWindow: windowEnds ? this.clock.now() < windowEnds : false,
      refundConnected: Boolean(provider?.refund),
      lastRequest: last ? { id: last.id, at: last.at.toISOString() } : null,
      receipt: receipt ? { viewUrl: receipt.viewUrl, canResend: receipt.canResend && Boolean(provider?.resendReceipt) } : null,
    };
  }

  /** The newest refund request for a Purchase. IDs are given out under the Purchase's lock, so the highest is the latest. */
  private async lastRequest(db: Pick<Db, 'select'>, purchaseId: string) {
    const [row] = await db
      .select({ id: adminActions.id, at: adminActions.createdAt })
      .from(adminActions)
      .where(and(eq(adminActions.action, 'refund-request'), eq(sql`${adminActions.details}->>'purchase'`, purchaseId)))
      .orderBy(desc(adminActions.id))
      .limit(1);
    return row;
  }

  /**
   * Asks the provider for a full refund. With no provider support, nothing changes. To ask again,
   * `previousRequest` must be the ID of the latest request, as `details` showed it.
   */
  async refund(purchaseId: string, actorId: string, reason: string, previousRequest?: number): Promise<RefundResult> {
    const [p] = await this.db.select().from(purchases).where(eq(purchases.id, purchaseId));
    if (!p) return 'NOT_FOUND';
    if (p.status !== 'paid') return 'NOT_PAID';
    const provider = this.providers.get(p.provider);
    if (!provider?.refund) return 'NOT_CONNECTED';
    if (!p.providerRef) return 'NO_PROVIDER_REF';
    const { providerRef } = p;
    // Two Admins asking at once queue here, and the second sees the first one's row.
    const refused = await this.db.transaction(async (tx) => {
      const [locked] = await tx.select().from(purchases).where(eq(purchases.id, purchaseId)).for('update');
      if (!locked) return 'NOT_FOUND' as const;
      if (locked.status !== 'paid') return 'NOT_PAID' as const;
      const last = await this.lastRequest(tx, purchaseId);
      if (last?.id !== previousRequest) return 'ALREADY_REQUESTED' as const;
      await tx.insert(adminActions).values({ actorId, targetId: locked.userId, action: 'refund-request', details: { purchase: p.id, amountMinor: p.amountMinor, currency: p.currency }, reason, createdAt: this.clock.now() });
      return null;
    });
    if (refused) return refused;
    // Only after the commit: a slow provider must not hold the lock, and the record must outlive a failed call.
    try {
      await provider.refund({ purchaseId: p.id, providerRef, amountMinor: p.amountMinor, currency: p.currency as 'INR' | 'USD', reason });
    } catch {
      // The error is dropped, not logged: it can quote what the provider answered.
      return 'NOT_CONFIRMED';
    }
    return 'REQUESTED';
  }

  async resendReceipt(purchaseId: string): Promise<'NOT_FOUND' | 'NOT_AVAILABLE' | null> {
    const [p] = await this.db.select().from(purchases).where(eq(purchases.id, purchaseId));
    if (!p) return 'NOT_FOUND';
    const provider = this.providers.get(p.provider);
    if (!p.providerRef || !provider?.resendReceipt) return 'NOT_AVAILABLE';
    await provider.resendReceipt({ purchaseId: p.id, providerRef: p.providerRef });
    return null;
  }
}
