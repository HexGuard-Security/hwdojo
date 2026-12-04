import type { Clock } from '@hwdojo/shared';
import { eq } from 'drizzle-orm';
import type { Db } from '../db.ts';
import { adminActions, purchases } from '../schema.ts';
import type { PaymentProvider } from './provider.ts';

/**
 * Refunds and Receipts in the admin (spec #139, ticket #168). A paid Purchase offers Refund…:
 * full refunds only, a reason required, the 14-day window shown. It goes through the payment
 * provider interface; until a provider implements refunds, nothing changes and the admin says so.
 * Receipt actions show only once the provider has Receipts.
 */
export const REFUND_WINDOW_DAYS = 14;
export type RefundResult = 'REQUESTED' | 'NOT_CONNECTED' | 'NOT_FOUND' | 'NOT_PAID' | 'NO_PROVIDER_REF';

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
      receipt: receipt ? { viewUrl: receipt.viewUrl, canResend: receipt.canResend && Boolean(provider?.resendReceipt) } : null,
    };
  }

  /** Asks the provider for a full refund. With no provider support, nothing changes. */
  async refund(purchaseId: string, actorId: string, reason: string): Promise<RefundResult> {
    const [p] = await this.db.select().from(purchases).where(eq(purchases.id, purchaseId));
    if (!p) return 'NOT_FOUND';
    if (p.status !== 'paid') return 'NOT_PAID';
    const provider = this.providers.get(p.provider);
    if (!provider?.refund) return 'NOT_CONNECTED';
    if (!p.providerRef) return 'NO_PROVIDER_REF';
    await provider.refund({ purchaseId: p.id, providerRef: p.providerRef, amountMinor: p.amountMinor, currency: p.currency as 'INR' | 'USD', reason });
    await this.db.insert(adminActions).values({ actorId, targetId: p.userId, action: 'refund-request', details: { purchase: p.id, amountMinor: p.amountMinor, currency: p.currency }, reason, createdAt: this.clock.now() });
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
