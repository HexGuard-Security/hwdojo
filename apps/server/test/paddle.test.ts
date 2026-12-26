import { createHmac } from 'node:crypto';
import { fixedClock } from '@hwdojo/shared';
import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { latestEmail, sinkMailer } from '../src/email/sink.ts';
import { Passes } from '../src/passes/service.ts';
import { PADDLE_SIGNATURE_HEADER, PADDLE_TIMESTAMP_TOLERANCE_MS } from '../src/payments/paddle-webhook.ts';
import { paddleProvider } from '../src/payments/paddle.ts';
import { Refunds } from '../src/payments/refunds.ts';
import { Payments } from '../src/payments/service.ts';
import { adminActions, emailOutbox, passEntries, purchases, users, webhookEvents } from '../src/schema.ts';
import { useTestDatabase } from './test-database.ts';

// The real Paddle adapter through Payments and Refunds, with a fake fetch, so nothing leaves this machine.
// Every key, ID, answer and webhook here is synthetic: written by hand from the expected field names, never
// recorded from Paddle. This shows that our own parts fit together, not that Paddle behaves this way.
const database = useTestDatabase();
const NOW = new Date('2026-12-01T10:00:00Z');
const NOW_S = NOW.getTime() / 1000;
const TOO_FAR_S = PADDLE_TIMESTAMP_TOLERANCE_MS / 1000 + 1;
const PASS_END = new Date('2027-03-01T10:00:00Z');
const TWO_PASSES_END = new Date('2027-06-01T10:00:00Z');
const AMOUNT = 1_900;
const WEBHOOK_SECRET = 'synthetic-webhook-secret';
const CHECKOUT_URL = 'https://checkout.example.test/synthetic';
const API = 'https://sandbox-api.paddle.com';

let n = 0;
/** A Learner and an Admin, with the adapter behind Payments and Refunds. `sent` lists what reached the fake Paddle. */
async function setup() {
  n += 1;
  const db = database.current.db;
  const userId = `paddle-${n}`;
  const adminId = `paddle-admin-${n}`;
  const account = { id: userId, email: `${userId}@test.hwdojo.com` };
  await db.insert(users).values([
    { id: userId, name: 'Bo', email: account.email },
    { id: adminId, name: 'Asha', email: `${adminId}@test.hwdojo.com`, role: 'admin' },
  ]);
  const sent: { url: string; body: Record<string, unknown> }[] = [];
  const clock = fixedClock(NOW);
  const provider = paddleProvider({
    apiKey: 'synthetic-api-key',
    environment: 'sandbox',
    webhookSecret: WEBHOOK_SECRET,
    clock,
    fetch: async (input, init) => {
      const url = String(input);
      sent.push({ url, body: JSON.parse(String(init?.body)) as Record<string, unknown> });
      if (url === `${API}/transactions`) return Response.json({ data: { id: 'txn_synthetic', checkout: { url: CHECKOUT_URL } } });
      if (url === `${API}/adjustments`) return Response.json({ data: { id: 'adj_synthetic', status: 'pending_approval' } });
      throw new Error(`Unexpected request to ${url}`);
    },
  });
  const passes = new Passes(db, clock);
  const payments = new Payments({
    db, passes, clock,
    mailer: sinkMailer(db),
    pricing: { placeholder: true, checkoutOpen: true, plans: [{ id: '3m', months: 3, prices: { INR: 149_900, USD: AMOUNT } }] },
    providers: [provider],
    routing: { INR: null, USD: provider.id },
  });
  const refunds = new Refunds(db, clock, [provider]);

  /** Starts a checkout and returns the payment Paddle would take for it, not yet completed. */
  const checkout = async (name = 'only'): Promise<Payment> => {
    expect(await payments.checkout(account, '3m', 'USD')).toEqual({ redirectUrl: CHECKOUT_URL });
    const { purchaseId } = sent.at(-1)!.body.custom_data as { purchaseId: string };
    return { id: `txn_synthetic_${n}_${name}`, purchaseId };
  };
  const deliver = (webhook: Request) => payments.handleWebhook(provider.id, webhook);
  /** A Purchase paid through a signed webhook. */
  const buy = async (name?: string) => {
    const payment = await checkout(name);
    expect(await deliver(completed(payment))).toBe('ok');
    expect(await stored(payment.purchaseId)).toMatchObject({ status: 'paid', providerRef: payment.id });
    return payment;
  };
  /** Everything a webhook could change for this Learner, and every stored event. */
  const snapshot = async () => ({
    purchases: await db.select().from(purchases).where(eq(purchases.userId, userId)).orderBy(purchases.id),
    entries: await entries(userId),
    events: await db.select().from(webhookEvents).orderBy(webhookEvents.provider, webhookEvents.eventId),
  });
  return { account, adminId, sent, clock, provider, passes, refunds, checkout, deliver, buy, snapshot };
}

interface Payment {
  id: string;
  purchaseId: string;
}
interface Signing {
  secret?: string;
  /** Unix seconds, signed with the body. */
  ts?: number;
}

/** A synthetic webhook, signed over its timestamp and exact body as we expect Paddle to. */
function syntheticWebhook(event: { event_id: string; event_type: string; data: object }, { secret = WEBHOOK_SECRET, ts = NOW_S }: Signing = {}) {
  const body = JSON.stringify(event);
  const h1 = createHmac('sha256', secret).update(`${ts}:${body}`).digest('hex');
  return new Request('https://site.example.test/api/webhooks/paddle', { method: 'POST', headers: { [PADDLE_SIGNATURE_HEADER]: `ts=${ts};h1=${h1}` }, body });
}
/** By default, tax goes on top: the buyer is charged 2280, and the Pass price stays 1900. */
const completed = ({ id, purchaseId }: Payment, { eventId = `evt_paid_${id}`, subtotal = AMOUNT, discount = 0, currency = 'USD', ...signing }: Signing & { eventId?: string; subtotal?: number; discount?: number; currency?: string } = {}) => {
  const net = subtotal - discount;
  const tax = Math.round(net * 0.2);
  const totals = { subtotal: String(subtotal), discount: String(discount), tax: String(tax), total: String(net + tax) };
  return syntheticWebhook(
    {
      event_id: eventId,
      event_type: 'transaction.completed',
      data: { id, currency_code: currency, custom_data: { purchaseId }, details: { totals } },
    },
    signing,
  );
};
const adjusted = ({ id }: Payment, change: { action?: string; status?: string; type?: string } = {}, signing?: Signing) => {
  const data = { id: `adj_${id}`, transaction_id: id, action: 'refund', type: 'full', status: 'approved', ...change };
  return syntheticWebhook({ event_id: `evt_${data.action}_${data.status}_${id}`, event_type: 'adjustment.updated', data }, signing);
};

const stored = async (id: string) => (await database.current.db.select().from(purchases).where(eq(purchases.id, id)))[0];
const entries = (userId: string) => database.current.db.select().from(passEntries).where(eq(passEntries.userId, userId)).orderBy(passEntries.id);

let logged: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  logged = vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => logged.mockRestore());

describe('buying a Pass through the Paddle adapter', () => {
  it('stores a pending Purchase and names it in the custom_data sent to Paddle', async () => {
    const { account, sent, checkout } = await setup();
    const { purchaseId } = await checkout();
    const rows = await database.current.db.select().from(purchases).where(eq(purchases.userId, account.id));
    expect(rows).toEqual([expect.objectContaining({ id: purchaseId, provider: 'paddle', status: 'pending', currency: 'USD', amountMinor: AMOUNT, providerRef: null, paidAt: null })]);
    expect(sent).toEqual([{ url: `${API}/transactions`, body: expect.objectContaining({ currency_code: 'USD', custom_data: { purchaseId } }) }]);
    expect(await entries(account.id)).toEqual([]);
  });

  it.each([
    ['tax on top', AMOUNT, 0],
    ['a discount and tax on top', AMOUNT + 400, 400],
  ])('a signed payment with %s gives Pass time once, even when delivered twice', async (_, subtotal, discount) => {
    const { account, passes, checkout, deliver } = await setup();
    const payment = await checkout();
    expect(await deliver(completed(payment, { subtotal, discount }))).toBe('ok');
    const paid = await stored(payment.purchaseId);
    expect(paid).toMatchObject({ status: 'paid', paidAt: NOW, amountMinor: AMOUNT, providerRef: payment.id });
    const given = await entries(account.id);
    expect(given).toEqual([expect.objectContaining({ purchaseId: payment.purchaseId, months: 3, cancelledAt: null })]);
    expect(await passes.endsAt(account.id)).toEqual(PASS_END);
    const emails = () => database.current.db.select().from(emailOutbox).where(eq(emailOutbox.to, account.email));
    const confirmations = await emails();
    expect(confirmations).toEqual([expect.objectContaining({ kind: 'purchase-confirmation' })]);
    const mail = await latestEmail(database.current.db, account.email, 'purchase-confirmation');
    for (const part of [mail?.text, mail?.html]) expect(part).toContain('Paddle handled this payment and sends your invoice in a separate email.');

    expect(await deliver(completed(payment, { subtotal, discount }))).toBe('ok');
    // The same payment under another event ID gives nothing more either.
    expect(await deliver(completed(payment, { subtotal, discount, eventId: `evt_again_${payment.id}` }))).toBe('ok');
    expect(await stored(payment.purchaseId)).toEqual(paid);
    expect(await entries(account.id)).toEqual(given);
    expect(await emails()).toEqual(confirmations);
    expect(logged).not.toHaveBeenCalled();
  });

  it('a discount that leaves the payment one cent short gives no Pass time or confirmation on either delivery', async () => {
    const { account, passes, checkout, deliver } = await setup();
    const payment = await checkout();
    for (let delivery = 0; delivery < 2; delivery++) {
      expect(await deliver(completed(payment, { subtotal: AMOUNT + 400, discount: 401 }))).toBe('ok');
      expect(logged).toHaveBeenCalledWith(expect.stringContaining('payment does not match purchase'));
      expect(await stored(payment.purchaseId)).toMatchObject({ status: 'pending', paidAt: null, providerRef: null });
      expect(await entries(account.id)).toEqual([]);
      expect(await passes.endsAt(account.id)).toBeNull();
      expect(await latestEmail(database.current.db, account.email, 'purchase-confirmation')).toBeUndefined();
    }
  });

  it.each([
    ['an underpayment', AMOUNT - 1, 'USD'],
    ['an overpayment', AMOUNT + 1, 'USD'],
    ['the wrong currency', AMOUNT, 'INR'],
  ])('a signed payment with %s gives no Pass time or confirmation', async (_, subtotal, currency) => {
    const { account, passes, checkout, deliver } = await setup();
    const payment = await checkout();
    expect(await deliver(completed(payment, { subtotal, currency }))).toBe('ok');
    expect(logged).toHaveBeenCalledWith(expect.stringContaining('payment does not match purchase'));
    expect(await stored(payment.purchaseId)).toMatchObject({ status: 'pending', paidAt: null, providerRef: null });
    expect(await entries(account.id)).toEqual([]);
    expect(await passes.endsAt(account.id)).toBeNull();
    expect(await latestEmail(database.current.db, account.email, 'purchase-confirmation')).toBeUndefined();
  });

  it('a signed payment naming a Purchase that does not exist is stored and reported once, and changes nothing else', async () => {
    const { account, clock, passes, checkout, deliver, snapshot } = await setup();
    const pending = await checkout('pending');
    const payment = { id: `txn_synthetic_${n}_unmatched`, purchaseId: `pur_${'0'.repeat(32)}` };
    expect(await stored(payment.purchaseId)).toBeUndefined();
    // Every row, not only this Learner's: an unmatched payment has no Learner to look under.
    const everyone = async () => ({
      purchases: await database.current.db.select().from(purchases).orderBy(purchases.id),
      entries: await database.current.db.select().from(passEntries).orderBy(passEntries.id),
      emails: await database.current.db.select().from(emailOutbox).orderBy(emailOutbox.id),
    });
    const before = await everyone();
    const { events } = await snapshot();
    const eventId = `evt_paid_${payment.id}`;

    for (let delivery = 0; delivery < 2; delivery++) {
      expect(await deliver(completed(payment))).toBe('ok');
      const after = (await snapshot()).events;
      expect(after).toHaveLength(events.length + 1);
      expect(after).toEqual(expect.arrayContaining([...events, { provider: 'paddle', eventId, receivedAt: NOW }]));
      expect(logged.mock.calls.map(([line]: unknown[]) => JSON.parse(String(line)) as unknown)).toEqual([
        { msg: 'payment matches no purchase', provider: 'paddle', event: eventId, purchase: payment.purchaseId, providerRef: payment.id },
      ]);
      expect(await everyone()).toEqual(before);
      expect(await stored(pending.purchaseId)).toMatchObject({ status: 'pending', paidAt: null, providerRef: null });
      expect(await passes.endsAt(account.id)).toBeNull();
      // Time moves on, so storing the event again would show in its date.
      clock.advance(60_000);
    }
  });

  it.each([
    ['a bad signature', { secret: 'another-secret' }],
    ['a timestamp too old', { ts: NOW_S - TOO_FAR_S }],
    ['a timestamp too far ahead', { ts: NOW_S + TOO_FAR_S }],
  ])('%s changes nothing, for a payment or a refund', async (_, signing) => {
    const { checkout, deliver, buy, snapshot } = await setup();
    const paid = await buy('paid');
    const pending = await checkout('pending');
    const before = await snapshot();
    expect(before.purchases.map((p) => p.status).sort()).toEqual(['paid', 'pending']);
    expect(await deliver(completed(pending, signing))).toBe('bad-signature');
    expect(await deliver(adjusted(paid, {}, signing))).toBe('bad-signature');
    expect(await snapshot()).toEqual(before);
  });

  it('a bad signature cannot block a signed redelivery of the same payment or full refund', async () => {
    const { account, passes, checkout, deliver, snapshot } = await setup();
    const payment = await checkout();
    const state = async () => ({
      ...(await snapshot()),
      endsAt: await passes.endsAt(account.id),
      emails: await database.current.db.select().from(emailOutbox).where(eq(emailOutbox.to, account.email)).orderBy(emailOutbox.id),
    });

    const redeliver = async (webhook: (signing?: Signing) => Request, ...eventIds: string[]) => {
      const before = await state();
      expect(await deliver(webhook({ secret: 'another-secret' }))).toBe('bad-signature');
      expect(await state()).toEqual(before);

      expect(await deliver(webhook())).toBe('ok');
      const applied = await state();
      const added = eventIds.map((eventId) => ({ provider: 'paddle', eventId, receivedAt: NOW }));
      expect(applied.events).toHaveLength(before.events.length + added.length);
      expect(applied.events).toEqual(expect.arrayContaining([...before.events, ...added]));
      expect(await deliver(webhook())).toBe('ok');
      expect(await state()).toEqual(applied);
      return applied;
    };

    // Payments also records the confirmation email in webhookEvents.
    const paid = await redeliver(
      (signing) => completed(payment, signing),
      `evt_paid_${payment.id}`,
      `purchase-confirmation-sent:${payment.purchaseId}`,
    );
    expect(paid.purchases).toMatchObject([{ status: 'paid', paidAt: NOW, providerRef: payment.id }]);
    expect(paid.entries).toMatchObject([{ purchaseId: payment.purchaseId, months: 3, cancelledAt: null }]);
    expect(paid.endsAt).toEqual(PASS_END);
    expect(paid.emails).toMatchObject([{ kind: 'purchase-confirmation' }]);

    const refunded = await redeliver((signing) => adjusted(payment, {}, signing), `evt_refund_approved_${payment.id}`);
    expect(refunded.purchases).toMatchObject([{ status: 'refunded', refundedAt: NOW }]);
    expect(refunded.entries).toEqual([{ ...paid.entries[0], cancelledAt: NOW, cancelReason: 'refund' }]);
    expect(refunded.endsAt).toBeNull();
    expect(refunded.emails).toEqual(paid.emails);
  });
});

describe('returning money through the Paddle adapter', () => {
  it('a rejected refund leaves the Purchase paid and the Pass and email unchanged on both deliveries', async () => {
    const { account, adminId, passes, refunds, deliver, buy } = await setup();
    const payment = await buy();
    const emails = () => database.current.db.select().from(emailOutbox).where(eq(emailOutbox.to, account.email)).orderBy(emailOutbox.id);
    const confirmations = await emails();
    expect(await passes.endsAt(account.id)).toEqual(PASS_END);
    expect(await refunds.refund(payment.purchaseId, adminId, 'Bought by mistake')).toBe('REQUESTED');

    for (let delivery = 0; delivery < 2; delivery++) {
      expect(await deliver(adjusted(payment, { status: 'rejected' }))).toBe('ok');
      expect(await stored(payment.purchaseId)).toMatchObject({ status: 'paid', refundedAt: null });
      expect(await passes.endsAt(account.id)).toEqual(PASS_END);
      expect(await emails()).toEqual(confirmations);
    }

    expect(await deliver(adjusted(payment))).toBe('ok');
    expect(await stored(payment.purchaseId)).toMatchObject({ status: 'refunded', refundedAt: NOW });
    expect(await passes.endsAt(account.id)).toBeNull();
  });

  it('offers Refunds but no Receipts', async () => {
    const { provider, refunds, buy } = await setup();
    const { purchaseId } = await buy();
    expect(provider).not.toHaveProperty('receipt');
    expect(provider).not.toHaveProperty('resendReceipt');
    expect(await refunds.details(purchaseId)).toMatchObject({ refundConnected: true, receipt: null });
    expect(await refunds.resendReceipt(purchaseId)).toBe('NOT_AVAILABLE');
  });

  it("an Admin's request reaches the adjustments endpoint and leaves the Purchase paid", async () => {
    const { account, adminId, sent, passes, refunds, buy, snapshot } = await setup();
    const payment = await buy();
    const before = await snapshot();
    sent.length = 0;
    expect(await refunds.refund(payment.purchaseId, adminId, 'Bought by mistake')).toBe('REQUESTED');
    expect(sent).toEqual([{ url: `${API}/adjustments`, body: { action: 'refund', type: 'full', transaction_id: payment.id, reason: 'Bought by mistake' } }]);
    expect(await database.current.db.select().from(adminActions).where(eq(adminActions.actorId, adminId))).toEqual([
      expect.objectContaining({ action: 'refund-request', targetId: account.id, reason: 'Bought by mistake' }),
    ]);
    expect(await snapshot()).toEqual(before);
    expect(await stored(payment.purchaseId)).toMatchObject({ status: 'paid', refundedAt: null });
    expect(await passes.endsAt(account.id)).toEqual(PASS_END);
  });

  it.each([
    ['a full refund', 'refund'],
    ['a chargeback', 'chargeback'],
  ])("%s, once approved, ends that Purchase's Pass time and leaves another Purchase's alone", async (_, action) => {
    const { account, passes, deliver, buy } = await setup();
    const returned = await buy('returned');
    const kept = await buy('kept');
    const keptBefore = await stored(kept.purchaseId);
    const [, keptEntry] = await entries(account.id);
    expect(keptEntry).toMatchObject({ purchaseId: kept.purchaseId, cancelledAt: null });
    expect(await passes.endsAt(account.id)).toEqual(TWO_PASSES_END);

    expect(await deliver(adjusted(returned, { action }))).toBe('ok');
    expect(await stored(returned.purchaseId)).toMatchObject({ status: 'refunded', refundedAt: NOW });
    expect(await entries(account.id)).toEqual([expect.objectContaining({ purchaseId: returned.purchaseId, cancelledAt: NOW, cancelReason: 'refund' }), keptEntry]);
    expect(await stored(kept.purchaseId)).toEqual(keptBefore);
    expect(await passes.endsAt(account.id)).toEqual(PASS_END);
  });

  it('a payment replay after a full refund restores no Pass time and resends neither confirmation', async () => {
    const { account, clock, passes, deliver, buy, snapshot } = await setup();
    const emails = () => database.current.db.select().from(emailOutbox).where(eq(emailOutbox.to, account.email)).orderBy(emailOutbox.id);
    const returned = await buy('returned');
    const kept = await buy('kept');
    const keptBefore = await stored(kept.purchaseId);
    const [returnedEntry, keptEntry] = await entries(account.id);
    expect(returnedEntry).toMatchObject({ purchaseId: returned.purchaseId, cancelledAt: null });
    expect(keptEntry).toMatchObject({ purchaseId: kept.purchaseId, cancelledAt: null });
    expect(await passes.endsAt(account.id)).toEqual(TWO_PASSES_END);
    const confirmations = await emails();
    expect(confirmations.map(({ kind }) => kind)).toEqual(['purchase-confirmation', 'purchase-confirmation']);

    expect(await deliver(adjusted(returned))).toBe('ok');
    const refunded = await snapshot();
    expect(await stored(returned.purchaseId)).toMatchObject({ status: 'refunded', refundedAt: NOW });
    expect(await stored(kept.purchaseId)).toEqual(keptBefore);
    expect(refunded.entries).toEqual([{ ...returnedEntry, cancelledAt: NOW, cancelReason: 'refund' }, keptEntry]);
    expect(await passes.endsAt(account.id)).toEqual(PASS_END);
    expect(await emails()).toEqual(confirmations);

    const freshId = `evt_again_${returned.id}`;
    for (const replay of [completed(returned), completed(returned, { eventId: freshId })]) {
      clock.advance(60_000);
      expect(await deliver(replay)).toBe('ok');
      const after = await snapshot();
      expect(after.purchases).toEqual(refunded.purchases);
      expect(after.entries).toEqual(refunded.entries);
      expect(await passes.endsAt(account.id)).toEqual(PASS_END);
      expect(await emails()).toEqual(confirmations);
    }
    expect((await snapshot()).events).toContainEqual(expect.objectContaining({ eventId: freshId }));
  });

  it('an approved partial refund leaves the Pass intact and sends no email, even when delivered twice', async () => {
    const { account, passes, deliver, buy, snapshot } = await setup();
    const payment = await buy();
    const before = await snapshot();
    const emails = () => database.current.db.select().from(emailOutbox).where(eq(emailOutbox.to, account.email)).orderBy(emailOutbox.id);
    const confirmations = await emails();
    expect(confirmations).toEqual([expect.objectContaining({ kind: 'purchase-confirmation' })]);
    expect(await passes.endsAt(account.id)).toEqual(PASS_END);

    for (let delivery = 0; delivery < 2; delivery++) {
      expect(await deliver(adjusted(payment, { type: 'partial' }))).toBe('ok');
      expect(await stored(payment.purchaseId)).toMatchObject({ status: 'paid', refundedAt: null });
      expect(await snapshot()).toEqual(before);
      expect(await passes.endsAt(account.id)).toEqual(PASS_END);
      expect(await emails()).toEqual(confirmations);
    }
  });

  it("a refund that arrives before its payment returns 'retry', then applies when delivered again", async () => {
    const { account, passes, checkout, deliver, snapshot } = await setup();
    const payment = await checkout();
    const before = await snapshot();
    expect(await deliver(adjusted(payment))).toBe('retry');
    expect(await snapshot()).toEqual(before);

    expect(await deliver(completed(payment))).toBe('ok');
    expect(await passes.endsAt(account.id)).toEqual(PASS_END);

    expect(await deliver(adjusted(payment))).toBe('ok');
    expect(await stored(payment.purchaseId)).toMatchObject({ status: 'refunded', refundedAt: NOW });
    expect(await entries(account.id)).toEqual([expect.objectContaining({ purchaseId: payment.purchaseId, cancelledAt: NOW, cancelReason: 'refund' })]);
    expect(await passes.endsAt(account.id)).toBeNull();
  });

  it("a chargeback that arrives before its payment returns 'retry', then ends only that Purchase's Pass time, once", async () => {
    const { account, clock, passes, checkout, deliver, buy, snapshot } = await setup();
    const emails = () => database.current.db.select().from(emailOutbox).orderBy(emailOutbox.id);
    const kept = await buy('kept');
    const keptBefore = await stored(kept.purchaseId);
    const [keptEntry] = await entries(account.id);
    expect(keptEntry).toMatchObject({ purchaseId: kept.purchaseId, cancelledAt: null });
    const payment = await checkout('early');
    const chargeback = () => adjusted(payment, { action: 'chargeback' });

    const before = await snapshot();
    const emailsBefore = await emails();
    expect(await deliver(chargeback())).toBe('retry');
    expect(await snapshot()).toEqual(before);
    expect(await emails()).toEqual(emailsBefore);

    expect(await deliver(completed(payment))).toBe('ok');
    expect(await stored(payment.purchaseId)).toMatchObject({ status: 'paid', providerRef: payment.id });
    expect(await passes.endsAt(account.id)).toEqual(TWO_PASSES_END);
    const confirmations = await emails();
    expect(confirmations).toEqual([...emailsBefore, expect.objectContaining({ to: account.email, kind: 'purchase-confirmation' })]);

    expect(await deliver(chargeback())).toBe('ok');
    expect(await stored(payment.purchaseId)).toMatchObject({ status: 'refunded', refundedAt: NOW });
    expect(await entries(account.id)).toEqual([keptEntry, expect.objectContaining({ purchaseId: payment.purchaseId, cancelledAt: NOW, cancelReason: 'refund' })]);
    expect(await stored(kept.purchaseId)).toEqual(keptBefore);
    expect(await passes.endsAt(account.id)).toEqual(PASS_END);
    expect(await emails()).toEqual(confirmations);

    const after = await snapshot();
    for (let replay = 0; replay < 2; replay++) {
      // Time moves on, so a second cancellation would show in its dates.
      clock.advance(60_000);
      expect(await deliver(chargeback())).toBe('ok');
      expect(await snapshot()).toEqual(after);
      expect(await passes.endsAt(account.id)).toEqual(PASS_END);
      expect(await emails()).toEqual(confirmations);
    }
  });

  it.each([
    ['a full refund', 'a chargeback', 'refund', 'chargeback'],
    ['a chargeback', 'a full refund', 'chargeback', 'refund'],
  ])('%s, then %s, for the same payment cancels its Pass time once', async (_first, _second, firstAction, secondAction) => {
    const { account, clock, passes, deliver, buy } = await setup();
    const returned = await buy('returned');
    const kept = await buy('kept');
    const first = adjusted(returned, { action: firstAction });
    const second = adjusted(returned, { action: secondAction });
    const eventIds = await Promise.all([first, second].map(async (webhook) => ((await webhook.clone().json()) as { event_id: string }).event_id));
    expect(new Set(eventIds).size).toBe(2);

    const state = async () => ({
      returned: await stored(returned.purchaseId),
      kept: await stored(kept.purchaseId),
      entries: await entries(account.id),
      history: await passes.history(account.id),
      emails: await database.current.db.select().from(emailOutbox).orderBy(emailOutbox.id),
    });
    const allEvents = () => database.current.db.select().from(webhookEvents).orderBy(webhookEvents.provider, webhookEvents.eventId);
    const before = await state();
    const [returnedEntry, keptEntry] = before.entries;
    expect(before.history.endsAt).toBe(TWO_PASSES_END.toISOString());

    // The clock moves before every delivery, so a second cancellation would show as a later time. All four
    // deliveries stay within the timestamp tolerance.
    clock.advance(60_000);
    const firstAt = clock.now();
    expect(await deliver(first.clone())).toBe('ok');
    const cancelled = await state();
    expect(cancelled.returned).toEqual({ ...before.returned, status: 'refunded', refundedAt: firstAt });
    expect(cancelled.kept).toEqual(before.kept);
    expect(cancelled.entries).toEqual([{ ...returnedEntry, cancelledAt: firstAt, cancelReason: 'refund' }, keptEntry]);
    expect(cancelled.history.endsAt).toBe(PASS_END.toISOString());
    // The Account page is where the Learner is told, once. A Refund sends no email.
    expect(cancelled.history.history.filter(({ kind }) => kind === 'refund')).toEqual([expect.objectContaining({ at: firstAt.toISOString(), months: 3 })]);
    expect(cancelled.emails).toEqual(before.emails);

    clock.advance(60_000);
    const secondAt = clock.now();
    expect(await deliver(second.clone())).toBe('ok');
    expect(await state()).toEqual(cancelled);
    // The second event was new, not a replay: both are stored, each at its own time.
    const applied = await allEvents();
    expect(eventIds.map((id) => applied.find(({ eventId }) => eventId === id)?.receivedAt)).toEqual([firstAt, secondAt]);

    for (const replay of [first, second]) {
      clock.advance(60_000);
      expect(await deliver(replay)).toBe('ok');
      expect(await state()).toEqual(cancelled);
      expect(await allEvents()).toEqual(applied);
    }
  });

  it.each([
    ['pending refund', { status: 'pending_approval' }],
    ['rejected refund', { status: 'rejected' }],
    ['pending chargeback', { action: 'chargeback', status: 'pending_approval' }],
    ['rejected chargeback', { action: 'chargeback', status: 'rejected' }],
  ])('a %s changes nothing', async (_, change) => {
    const { deliver, buy, snapshot } = await setup();
    const payment = await buy();
    const before = await snapshot();
    expect(await deliver(adjusted(payment, change))).toBe('ok');
    expect(await snapshot()).toEqual(before);
  });
});
