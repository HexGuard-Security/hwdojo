import { fixedClock } from '@hwdojo/shared';
import { and, eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/app.ts';
import { latestEmail, sinkMailer } from '../src/email/sink.ts';
import { Passes } from '../src/passes/service.ts';
import type { PaymentEvent, PaymentProvider } from '../src/payments/provider.ts';
import { paymentRoutes } from '../src/payments/routes.ts';
import { Payments } from '../src/payments/service.ts';
import { passEntries, purchases, users, webhookEvents } from '../src/schema.ts';
import { makeStaticDir } from './static-fixture.ts';
import { useTestDatabase } from './test-database.ts';

// Refunds that name only the provider's payment ID and arrive before that payment (issue 2).
const database = useTestDatabase();
const NOW = new Date('2026-12-01T10:00:00Z');
const PROVIDER = 'stub';
const price = { amountMinor: 149_900, currency: 'INR' as const };

/** Takes its events straight from the body: signatures are each adapter's own business. */
const stub: PaymentProvider = {
  id: PROVIDER,
  createCheckout: async () => ({ redirectUrl: '/' }),
  parseWebhook: async (request) => (request.headers.get('x-stub-signature') === 'good' ? ((await request.json()) as PaymentEvent[]) : null),
};

function setup() {
  const db = database.current.db;
  const clock = fixedClock(NOW);
  const passes = new Passes(db, clock);
  const payments = new Payments({
    db, passes, clock,
    mailer: sinkMailer(db),
    pricing: { placeholder: true, checkoutOpen: false, plans: [] },
    providers: [stub],
    routing: { INR: PROVIDER, USD: null },
  });
  const reportError = vi.fn();
  const app = createApp({
    database: database.current,
    staticDir: makeStaticDir(),
    reportError,
    payments: paymentRoutes({ payments, passes, origin: 'http://localhost', accountOf: async () => null }),
  });
  return { passes, payments, app, reportError };
}

const request = (events: PaymentEvent[], signature = 'good') =>
  new Request(`http://localhost/api/webhooks/${PROVIDER}`, { method: 'POST', headers: { 'x-stub-signature': signature }, body: JSON.stringify(events) });

let n = 0;
/** A Learner with one pending Purchase, and the events its provider will send. */
async function pending() {
  n += 1;
  const userId = `early-${n}`;
  const email = `${userId}@test.hwdojo.com`;
  await database.current.db.insert(users).values({ id: userId, name: 'Bo', email });
  const purchaseId = await addPurchase(userId, `pur_early_${n}`);
  const providerRef = `txn_${n}`;
  const paid: PaymentEvent = { eventId: `paid-${n}`, type: 'purchase-completed', purchaseId, providerRef, ...price };
  const refund: PaymentEvent = { eventId: `refund-${n}`, type: 'refund', providerRef };
  return { userId, email, purchaseId, providerRef, paid, refund };
}
async function addPurchase(userId: string, id: string) {
  await database.current.db.insert(purchases).values({ id, userId, plan: '3m', months: 3, ...price, provider: PROVIDER, status: 'pending', createdAt: NOW });
  return id;
}

const stored = async (id: string) => (await database.current.db.select().from(purchases).where(eq(purchases.id, id)))[0];
const entries = (userId: string) => database.current.db.select().from(passEntries).where(eq(passEntries.userId, userId)).orderBy(passEntries.id);
const eventRows = (event: PaymentEvent) =>
  database.current.db.select().from(webhookEvents).where(and(eq(webhookEvents.provider, PROVIDER), eq(webhookEvents.eventId, event.eventId)));

let logged: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  logged = vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => logged.mockRestore());

describe('a Refund that names only a payment no Purchase has yet', () => {
  it('is retried until the payment completes, then ends that Pass time once', async () => {
    const { passes, payments } = setup();
    const { userId, purchaseId, providerRef, paid, refund } = await pending();
    // Another Purchase by the same Learner, already paid: 3 months that must survive.
    const other = await addPurchase(userId, `pur_other_${n}`);
    expect(await payments.handleWebhook(PROVIDER, request([{ ...paid, eventId: `other-${n}`, purchaseId: other, providerRef: `txn_other_${n}` }]))).toBe('ok');
    const otherStored = await stored(other);
    const [otherEntry] = await entries(userId);
    const before = await stored(purchaseId);

    expect(await payments.handleWebhook(PROVIDER, request([refund]))).toBe('retry');
    expect(await eventRows(refund)).toEqual([]);
    expect(await stored(purchaseId)).toEqual(before);
    expect(await entries(userId)).toEqual([otherEntry]);
    // One line, with nothing that identifies the Learner.
    expect(logged.mock.calls.map(([line]: unknown[]) => JSON.parse(String(line)) as unknown)).toEqual([
      { msg: 'refund matches no payment yet', provider: PROVIDER, event: refund.eventId },
    ]);

    expect(await payments.handleWebhook(PROVIDER, request([paid]))).toBe('ok');
    expect(await stored(purchaseId)).toMatchObject({ status: 'paid', paidAt: NOW, providerRef });
    expect(await passes.endsAt(userId)).toEqual(new Date('2027-06-01T10:00:00Z'));

    expect(await payments.handleWebhook(PROVIDER, request([refund]))).toBe('ok');
    const refunded = await stored(purchaseId);
    expect(refunded).toMatchObject({ status: 'refunded', refundedAt: NOW });
    expect(await eventRows(refund)).toHaveLength(1);
    const after = await entries(userId);
    expect(after).toEqual([otherEntry, expect.objectContaining({ purchaseId, cancelledAt: NOW, cancelReason: 'refund' })]);
    expect(await passes.endsAt(userId)).toEqual(new Date('2027-03-01T10:00:00Z'));

    // Delivered once more: nothing changes, and the other Purchase was never touched.
    expect(await payments.handleWebhook(PROVIDER, request([refund]))).toBe('ok');
    expect(await stored(purchaseId)).toEqual(refunded);
    expect(await entries(userId)).toEqual(after);
    expect(await stored(other)).toEqual(otherStored);
    expect(logged).toHaveBeenCalledTimes(1);
  });

  it('keeps the other events in its request, on both sides of it, and applies them once', async () => {
    const { payments } = setup();
    const first = await pending();
    const early = await pending();
    const last = await pending();
    const delivery = [first.paid, early.refund, last.paid];
    expect(await payments.handleWebhook(PROVIDER, request(delivery))).toBe('retry');
    expect(await payments.handleWebhook(PROVIDER, request(delivery))).toBe('retry');
    for (const { userId, purchaseId, paid } of [first, last]) {
      expect(await stored(purchaseId)).toMatchObject({ status: 'paid' });
      expect(await entries(userId)).toHaveLength(1);
      expect(await eventRows(paid)).toHaveLength(1);
    }
    expect(await eventRows(early.refund)).toEqual([]);

    expect(await payments.handleWebhook(PROVIDER, request([early.paid]))).toBe('ok');
    expect(await payments.handleWebhook(PROVIDER, request(delivery))).toBe('ok');
    expect(await stored(early.purchaseId)).toMatchObject({ status: 'refunded' });
    for (const { userId } of [first, last]) expect(await entries(userId)).toEqual([expect.objectContaining({ cancelledAt: null })]);
  });

  it('answers 503 without reaching the error handler, and every other answer stays as it was', async () => {
    const { app, reportError } = setup();
    const { email, paid, refund } = await pending();
    const post = (events: PaymentEvent[], signature?: string) => app.request(request(events, signature));

    const early = await post([refund]);
    expect(early.status).toBe(503);
    expect(await early.json()).toEqual({ code: 'RETRY_LATER' });
    expect(reportError).not.toHaveBeenCalled();
    expect(logged).toHaveBeenCalledTimes(1);

    expect((await post([refund], 'wrong')).status).toBe(400);
    expect((await app.request('/api/webhooks/nope', { method: 'POST', body: '[]' })).status).toBe(404);
    expect((await post([{ ...paid, eventId: `wrong-amount-${n}`, amountMinor: 1 } as PaymentEvent])).status).toBe(200);
    expect((await post([{ ...paid, eventId: `wrong-currency-${n}`, currency: 'USD' } as PaymentEvent])).status).toBe(200);
    const unknown: PaymentEvent = { eventId: `unknown-${n}`, type: 'refund', purchaseId: 'pur_nobody' };
    expect((await post([unknown])).status).toBe(200);
    expect(await eventRows(unknown)).toHaveLength(1);
    expect((await post([{ ...paid, eventId: `unknown-paid-${n}`, purchaseId: 'pur_nobody' } as PaymentEvent])).status).toBe(200);

    expect(await latestEmail(database.current.db, email, 'purchase-confirmation')).toBeFalsy();
    expect((await post([paid])).status).toBe(200);
    expect((await post([paid])).status).toBe(200);
    expect((await post([refund])).status).toBe(200);
    expect((await post([refund])).status).toBe(200);
    expect(reportError).not.toHaveBeenCalled();
  });
});
