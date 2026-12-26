import { randomUUID } from 'node:crypto';
import type { Currency, Pricing } from '@hwdojo/content';
import { type Clock, formatDate } from '@hwdojo/shared';
import { and, eq } from 'drizzle-orm';
import type { Db } from '../db.ts';
import type { Mailer } from '../email/mailer.ts';
import { purchaseConfirmationEmail } from '../email/templates.ts';
import type { Passes } from '../passes/service.ts';
import { purchases, users, webhookEvents } from '../schema.ts';
import type { PaymentEvent, PaymentProvider } from './provider.ts';

export type CheckoutResult = { redirectUrl: string } | { error: 'UNKNOWN_PLAN' | 'UNAVAILABLE' };

/** Thrown inside an event's transaction to roll it back, so its event ID isn't stored and it can be delivered again. */
class RefundBeforePayment extends Error {}

/** The webhook_events row that says a Purchase's confirmation email was sent. No provider's event ID starts like this. */
const confirmationSentId = (purchaseId: string) => `purchase-confirmation-sent:${purchaseId}`;

/**
 * Payments: checkouts and provider webhooks. Money only ever moves through here,
 * and Pass time only ever changes through the Passes ledger.
 */
export class Payments {
  private db: Db;
  private passes: Passes;
  private mailer: Mailer;
  private clock: Clock;
  private pricing: Pricing;
  private providers: Map<string, PaymentProvider>;
  /** Which provider takes each currency (the currency paid picks the provider). */
  private routing: Record<Currency, string | null>;

  constructor(opts: {
    db: Db;
    passes: Passes;
    mailer: Mailer;
    clock: Clock;
    pricing: Pricing;
    providers: PaymentProvider[];
    routing: Record<Currency, string | null>;
  }) {
    this.db = opts.db;
    this.passes = opts.passes;
    this.mailer = opts.mailer;
    this.clock = opts.clock;
    this.pricing = opts.pricing;
    this.providers = new Map(opts.providers.map((p) => [p.id, p]));
    this.routing = opts.routing;
  }

  async checkout(account: { id: string; email: string }, planId: string, currency: Currency): Promise<CheckoutResult> {
    const plan = this.pricing.plans.find((p) => p.id === planId);
    const amountMinor = plan?.prices[currency];
    if (!plan || !amountMinor) return { error: 'UNKNOWN_PLAN' };
    // Checkout closed in Settings (#164): nothing can be bought, whatever the page shows.
    if (!this.pricing.checkoutOpen) return { error: 'UNAVAILABLE' };
    const provider = this.providers.get(this.routing[currency] ?? '');
    if (!provider) return { error: 'UNAVAILABLE' };
    const purchaseId = `pur_${randomUUID().replaceAll('-', '')}`;
    await this.db.insert(purchases).values({
      id: purchaseId,
      userId: account.id,
      plan: plan.id,
      months: plan.months,
      currency,
      amountMinor,
      provider: provider.id,
      status: 'pending',
      createdAt: this.clock.now(),
    });
    return provider.createCheckout({ purchaseId, plan: plan.id, months: plan.months, currency, amountMinor, account });
  }

  /** Who a Purchase belongs to and the price stored at checkout, for the fake checkout. */
  async purchaseToPay(purchaseId: string): Promise<{ userId: string | null; amountMinor: number; currency: string } | null> {
    const [row] = await this.db
      .select({ userId: purchases.userId, amountMinor: purchases.amountMinor, currency: purchases.currency })
      .from(purchases)
      .where(eq(purchases.id, purchaseId));
    return row ?? null;
  }

  /**
   * Verifies and applies a provider webhook. Each event applies at most once. 'retry' means a Refund named
   * a payment no Purchase has yet, or a confirmation email failed: the provider must deliver the webhook
   * again. Whatever was applied stays applied.
   */
  async handleWebhook(providerId: string, request: Request): Promise<'ok' | 'retry' | 'bad-signature' | 'unknown-provider'> {
    const provider = this.providers.get(providerId);
    if (!provider) return 'unknown-provider';
    const events = await provider.parseWebhook(request);
    if (!events) return 'bad-signature';
    let result: 'ok' | 'retry' = 'ok';
    for (const event of events) {
      try {
        await this.apply(provider.id, event);
      } catch (error) {
        if (!(error instanceof RefundBeforePayment)) throw error;
        console.error(JSON.stringify({ msg: 'refund matches no payment yet', provider: provider.id, event: event.eventId }));
        result = 'retry';
      }
      if (event.type !== 'purchase-completed') continue;
      try {
        await this.sendConfirmation(provider.id, event);
      } catch {
        // The error itself stays out of the log: it can quote the address.
        console.error(JSON.stringify({ msg: 'purchase confirmation not sent', provider: provider.id, event: event.eventId, purchase: event.purchaseId }));
        result = 'retry';
      }
    }
    return result;
  }

  // Only event IDs are durable. Remember recent alerts for deliveries with different IDs on this instance.
  private readonly reportedPayments = new Set<string>();

  private reportPayment(provider: string, event: Extract<PaymentEvent, { type: 'purchase-completed' }>, msg: string) {
    const key = JSON.stringify([provider, event.providerRef]);
    if (this.reportedPayments.has(key)) return;
    console.error(JSON.stringify({ msg, provider, event: event.eventId, purchase: event.purchaseId, providerRef: event.providerRef }));
    this.reportedPayments.add(key);
    if (this.reportedPayments.size > 1000) {
      const oldest = this.reportedPayments.values().next().value;
      if (oldest !== undefined) this.reportedPayments.delete(oldest);
    }
  }

  private async apply(provider: string, event: PaymentEvent): Promise<void> {
    await this.db.transaction(async (tx) => {
      const fresh = await tx
        .insert(webhookEvents)
        .values({ provider, eventId: event.eventId, receivedAt: this.clock.now() })
        .onConflictDoNothing()
        .returning({ id: webhookEvents.eventId });
      if (fresh.length === 0) return; // already applied

      const where = event.purchaseId
        ? and(eq(purchases.id, event.purchaseId), eq(purchases.provider, provider))
        : and(eq(purchases.provider, provider), eq(purchases.providerRef, event.providerRef ?? ''));
      const [purchase] = await tx.select().from(purchases).where(where).for('update');
      if (!purchase) {
        if (event.type === 'purchase-completed') this.reportPayment(provider, event, 'payment matches no purchase');
        // A Purchase learns its providerRef when its payment completes, so this Refund may only be early.
        if (event.type === 'refund' && !event.purchaseId) throw new RefundBeforePayment();
        return;
      }

      // Not the price stored at checkout: change nothing. A pending Purchase stays pending, where the admin lists it after an hour.
      if (event.type === 'purchase-completed' && (event.amountMinor !== purchase.amountMinor || event.currency !== purchase.currency)) {
        console.error(
          JSON.stringify({
            msg: 'payment does not match purchase',
            provider,
            event: event.eventId,
            purchase: purchase.id,
            expected: { amountMinor: purchase.amountMinor, currency: purchase.currency },
            received: { amountMinor: event.amountMinor, currency: event.currency },
          }),
        );
        return;
      }

      if (event.type === 'purchase-completed' && purchase.status === 'pending' && purchase.userId) {
        await tx
          .update(purchases)
          .set({ status: 'paid', paidAt: this.clock.now(), providerRef: event.providerRef })
          .where(eq(purchases.id, purchase.id));
        await this.passes.addFromPurchase(tx, purchase.userId, purchase.id, purchase.months);
        return;
      }
      if (event.type === 'purchase-completed') {
        if (purchase.status === 'pending' && purchase.userId === null) {
          this.reportPayment(provider, event, 'payment for deleted account');
        } else if (purchase.providerRef !== null && purchase.providerRef !== event.providerRef) {
          this.reportPayment(provider, event, 'second payment for purchase');
        }
      }
      // The Refund arrived first: record the payment for the reports, but the money is back, so no Pass time and no email.
      if (event.type === 'purchase-completed' && purchase.status === 'refunded' && !purchase.paidAt) {
        await tx.update(purchases).set({ paidAt: this.clock.now(), providerRef: event.providerRef }).where(eq(purchases.id, purchase.id));
      }
      // Webhooks can arrive out of order, so a Refund also closes a pending Purchase (which has no Pass time to cancel).
      if (event.type === 'refund' && (purchase.status === 'paid' || purchase.status === 'pending')) {
        await tx.update(purchases).set({ status: 'refunded', refundedAt: this.clock.now() }).where(eq(purchases.id, purchase.id));
        if (purchase.status === 'paid') await this.passes.cancelForPurchase(tx, purchase.id, 'refund');
      }
    });
  }

  /**
   * Emails the buyer once per Purchase. Runs on every delivery of a payment, applied just now or before, so a
   * delivery after a failed send tries again. The send is recorded only once it worked; the idempotency key
   * covers a crash in between. A Purchase refunded meanwhile gets nothing.
   */
  private async sendConfirmation(provider: string, event: Extract<PaymentEvent, { type: 'purchase-completed' }>): Promise<void> {
    const [paid] = await this.db
      .select({ id: purchases.id, months: purchases.months, userId: users.id, email: users.email })
      .from(purchases)
      .innerJoin(users, eq(users.id, purchases.userId))
      .where(
        and(
          eq(purchases.id, event.purchaseId),
          eq(purchases.provider, provider),
          eq(purchases.status, 'paid'),
          eq(purchases.providerRef, event.providerRef),
          eq(purchases.amountMinor, event.amountMinor),
          eq(purchases.currency, event.currency),
        ),
      );
    if (!paid) return;
    const sent = { provider, eventId: confirmationSentId(paid.id) };
    const [already] = await this.db
      .select({ id: webhookEvents.eventId })
      .from(webhookEvents)
      .where(and(eq(webhookEvents.provider, sent.provider), eq(webhookEvents.eventId, sent.eventId)));
    if (already) return;
    const end = await this.passes.endsAt(paid.userId);
    if (!end) return;
    const email = await purchaseConfirmationEmail({
      months: paid.months,
      currency: event.currency,
      amountMinor: event.amountMinor,
      endsOn: formatDate(end),
      // By provider, not currency: the provider is who sold it.
      soldByPaddle: provider === 'paddle',
    });
    await this.mailer.send({ to: paid.email, kind: 'purchase-confirmation', idempotencyKey: `purchase-confirmation-${paid.id}`, ...email });
    await this.db.insert(webhookEvents).values({ ...sent, receivedAt: this.clock.now() }).onConflictDoNothing();
  }
}
