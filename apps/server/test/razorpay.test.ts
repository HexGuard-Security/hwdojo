import { createHmac, randomUUID } from 'node:crypto';
import { fixedClock } from '@hwdojo/shared';
import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { latestEmail, sinkMailer } from '../src/email/sink.ts';
import { Passes } from '../src/passes/service.ts';
import { RAZORPAY_EVENT_ID_HEADER, RAZORPAY_SIGNATURE_HEADER } from '../src/payments/razorpay-webhook.ts';
import { razorpayProvider } from '../src/payments/razorpay.ts';
import { Refunds } from '../src/payments/refunds.ts';
import { Payments } from '../src/payments/service.ts';
import { adminActions, emailOutbox, passEntries, purchases, users, webhookEvents } from '../src/schema.ts';
import { useTestDatabase } from './test-database.ts';

// The real Razorpay adapter through Payments and Refunds, with a fake fetch, so nothing leaves this machine.
// Every key, ID, answer and webhook here is synthetic: written by hand from the expected field names, never
// recorded from Razorpay. This shows that our own parts fit together, not that Razorpay behaves this way.
const database = useTestDatabase();
const NOW = new Date('2026-12-01T10:00:00Z');
const PASS_END = new Date('2027-03-01T10:00:00Z');
const AMOUNT = 149_900;
const WEBHOOK_SECRET = 'synthetic-webhook-secret';
const CHECKOUT_URL = 'https://checkout.example.test/synthetic';
const API = 'https://api.razorpay.com/v1';

let n = 0;
/** A Learner and an Admin, with the adapter behind Payments and Refunds. `sent` lists what reached the fake Razorpay. */
async function setup() {
  n += 1;
  const db = database.current.db;
  const userId = `razorpay-${n}`;
  const adminId = `razorpay-admin-${n}`;
  const account = { id: userId, email: `${userId}@test.hwdojo.com` };
  await db.insert(users).values([
    { id: userId, name: 'Bo', email: account.email },
    { id: adminId, name: 'Asha', email: `${adminId}@test.hwdojo.com`, role: 'admin' },
  ]);
  const sent: { url: string; body: Record<string, unknown> }[] = [];
  const provider = razorpayProvider({
    keyId: 'rzp_test_synthetic',
    keySecret: 'synthetic-key-secret',
    mode: 'test',
    returnUrl: 'https://site.example.test/account',
    webhookSecret: WEBHOOK_SECRET,
    fetch: async (input, init) => {
      const url = String(input);
      sent.push({ url, body: JSON.parse(String(init?.body)) as Record<string, unknown> });
      if (url === `${API}/payment_links`) return Response.json({ id: 'plink_synthetic', short_url: CHECKOUT_URL });
      if (url.endsWith('/refund')) return Response.json({ id: 'rfnd_synthetic', status: 'pending' });
      throw new Error(`Unexpected request to ${url}`);
    },
  });
  const clock = fixedClock(NOW);
  const passes = new Passes(db, clock);
  const payments = new Payments({
    db, passes, clock,
    mailer: sinkMailer(db),
    pricing: { placeholder: true, checkoutOpen: true, plans: [{ id: '3m', months: 3, prices: { INR: AMOUNT, USD: 1_900 } }] },
    providers: [provider],
    routing: { INR: provider.id, USD: null },
  });
  const refunds = new Refunds(db, clock, [provider]);

  /** Starts a checkout and returns the Purchase ID that Razorpay was given. */
  const checkout = async () => {
    expect(await payments.checkout(account, '3m', 'INR')).toEqual({ redirectUrl: CHECKOUT_URL });
    return (sent.at(-1)!.body.notes as { purchaseId: string }).purchaseId;
  };
  const deliver = (webhook: Request) => payments.handleWebhook(provider.id, webhook);
  /** A Purchase paid through a signed webhook. */
  const buy = async (name: string) => {
    const purchaseId = await checkout();
    const payment = { id: `pay_synthetic_${n}_${name}`, purchaseId };
    expect(await deliver(captured(payment))).toBe('ok');
    expect(await stored(purchaseId)).toMatchObject({ status: 'paid', providerRef: payment.id });
    return payment;
  };
  return { account, adminId, sent, provider, clock, passes, refunds, checkout, deliver, buy };
}

interface Payment {
  id: string;
  purchaseId: string;
}

/** A synthetic webhook, signed over its exact body as we expect Razorpay to. */
function syntheticWebhook(event: string, payload: object, { eventId, secret = WEBHOOK_SECRET }: { eventId: string; secret?: string }) {
  const body = JSON.stringify({ event, payload });
  const signature = createHmac('sha256', secret).update(body).digest('hex');
  return new Request('https://site.example.test/api/webhooks/razorpay', {
    method: 'POST',
    headers: { [RAZORPAY_SIGNATURE_HEADER]: signature, [RAZORPAY_EVENT_ID_HEADER]: eventId },
    body,
  });
}
const entity = ({ id, purchaseId }: Payment, change: object = {}) => ({ entity: { id, amount: AMOUNT, currency: 'INR', notes: { purchaseId }, ...change } });
const captured = (payment: Payment, { change, eventId = `paid-${payment.id}`, secret }: { change?: object; eventId?: string; secret?: string } = {}) =>
  syntheticWebhook('payment.captured', { payment: entity(payment, change) }, { eventId, ...(secret && { secret }) });
const refunded = (payment: Payment, secret?: string) =>
  syntheticWebhook('refund.processed', { payment: entity(payment, { refund_status: 'full', amount_refunded: AMOUNT }) }, { eventId: `refund-${payment.id}`, ...(secret && { secret }) });
const disputeLost = (payment: Payment) => syntheticWebhook('payment.dispute.lost', { payment: entity(payment) }, { eventId: `dispute-${payment.id}` });

const stored = async (id: string) => (await database.current.db.select().from(purchases).where(eq(purchases.id, id)))[0];
const entries = (userId: string) => database.current.db.select().from(passEntries).where(eq(passEntries.userId, userId)).orderBy(passEntries.id);
const allEvents = () => database.current.db.select().from(webhookEvents).orderBy(webhookEvents.provider, webhookEvents.eventId);

let logged: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  logged = vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => logged.mockRestore());

describe('buying a Pass through the Razorpay adapter', () => {
  it('stores a pending Purchase and names it in the notes sent to Razorpay', async () => {
    const { account, sent, checkout } = await setup();
    const purchaseId = await checkout();
    const rows = await database.current.db.select().from(purchases).where(eq(purchases.userId, account.id));
    expect(rows).toEqual([expect.objectContaining({ id: purchaseId, provider: 'razorpay', status: 'pending', currency: 'INR', amountMinor: AMOUNT, providerRef: null, paidAt: null })]);
    expect(sent).toEqual([{ url: `${API}/payment_links`, body: expect.objectContaining({ amount: AMOUNT, currency: 'INR', notes: { purchaseId } }) }]);
    expect(await entries(account.id)).toEqual([]);
  });

  it('a signed payment gives Pass time once, even when delivered twice', async () => {
    const { account, passes, checkout, deliver } = await setup();
    const purchaseId = await checkout();
    const payment = { id: `pay_synthetic_${n}`, purchaseId };
    expect(await deliver(captured(payment))).toBe('ok');
    const paid = await stored(purchaseId);
    expect(paid).toMatchObject({ status: 'paid', paidAt: NOW, providerRef: payment.id });
    const given = await entries(account.id);
    expect(given).toEqual([expect.objectContaining({ purchaseId, months: 3, cancelledAt: null })]);
    expect(await passes.endsAt(account.id)).toEqual(PASS_END);
    const mail = await latestEmail(database.current.db, account.email, 'purchase-confirmation');
    expect(mail).toBeTruthy();
    for (const part of [mail?.text, mail?.html]) expect(part).not.toMatch(/paddle|invoice|receipt/i);

    expect(await deliver(captured(payment))).toBe('ok');
    // The event ID isn't signed, so a replay can carry a new one.
    expect(await deliver(captured(payment, { eventId: `replayed-${payment.id}` }))).toBe('ok');
    expect(await stored(purchaseId)).toEqual(paid);
    expect(await entries(account.id)).toEqual(given);
  });

  it('a second capture event for the same payment is stored but gives no more Pass time or email, even when both are replayed', async () => {
    const { account, clock, passes, checkout, deliver } = await setup();
    const purchaseId = await checkout();
    const payment = { id: `pay_synthetic_${n}`, purchaseId };
    const first = captured(payment);
    const second = captured(payment, { eventId: `again-${payment.id}` });
    const eventIds = [first, second].map((webhook) => webhook.headers.get(RAZORPAY_EVENT_ID_HEADER));
    expect(new Set(eventIds).size).toBe(2);
    const snapshot = async () => ({
      purchase: await stored(purchaseId),
      entries: await entries(account.id),
      endsAt: await passes.endsAt(account.id),
      emails: await database.current.db.select().from(emailOutbox).where(eq(emailOutbox.to, account.email)).orderBy(emailOutbox.id),
    });

    expect(await deliver(first.clone())).toBe('ok');
    const paid = await snapshot();
    expect(paid).toEqual({
      purchase: expect.objectContaining({ status: 'paid', paidAt: NOW, providerRef: payment.id }),
      entries: [expect.objectContaining({ purchaseId, months: 3, acquiredAt: NOW, cancelledAt: null })],
      endsAt: PASS_END,
      emails: [expect.objectContaining({ kind: 'purchase-confirmation' })],
    });

    // The clock moves before every later delivery, so a second grant or payment would show in the dates.
    clock.advance(60_000);
    const secondAt = clock.now();
    expect(await deliver(second.clone())).toBe('ok');
    expect(await snapshot()).toEqual(paid);
    // The second event was new, not a replay: both are stored, each at its own time.
    const applied = await allEvents();
    expect(eventIds.map((id) => applied.find(({ eventId }) => eventId === id)?.receivedAt)).toEqual([NOW, secondAt]);

    for (const replay of [first, second]) {
      clock.advance(60_000);
      expect(await deliver(replay)).toBe('ok');
      expect(await snapshot()).toEqual(paid);
      expect(await allEvents()).toEqual(applied);
    }
    expect(logged).not.toHaveBeenCalled();
  });

  it('a bad signature changes nothing, for a payment or a refund', async () => {
    const { account, checkout, deliver, buy } = await setup();
    const paid = await buy('paid');
    const pendingId = await checkout();
    const snapshot = async () => ({ paid: await stored(paid.purchaseId), pending: await stored(pendingId), entries: await entries(account.id), events: await allEvents() });
    const before = await snapshot();
    expect(before.pending).toMatchObject({ status: 'pending' });
    expect(await deliver(captured({ id: `pay_synthetic_${n}_forged`, purchaseId: pendingId }, { secret: 'another-secret' }))).toBe('bad-signature');
    expect(await deliver(refunded(paid, 'another-secret'))).toBe('bad-signature');
    expect(await snapshot()).toEqual(before);
  });

  it.each([AMOUNT - 1, AMOUNT + 1])('after an incorrect payment of %d paise a correctly priced capture grants Pass time once', async (amount) => {
    const { account, clock, passes, checkout, deliver } = await setup();
    const purchaseId = await checkout();
    const before = await stored(purchaseId);
    const incorrect = captured({ id: `pay_synthetic_${n}`, purchaseId }, { change: { amount } });
    const payment = { id: `pay_synthetic_${n}_correct`, purchaseId };
    const correct = captured(payment);
    const emails = () => database.current.db.select().from(emailOutbox).where(eq(emailOutbox.to, account.email));

    expect(await deliver(incorrect.clone())).toBe('ok');
    expect(await emails()).toEqual([]);
    expect(await stored(purchaseId)).toEqual(before);
    expect(await entries(account.id)).toEqual([]);
    expect(await passes.endsAt(account.id)).toBeNull();
    expect(logged).toHaveBeenCalledTimes(1);
    expect(JSON.parse(String(logged.mock.calls[0]![0]))).toMatchObject({ msg: 'payment does not match purchase', purchase: purchaseId });

    expect(await deliver(correct.clone())).toBe('ok');
    const paid = await stored(purchaseId);
    expect(paid).toMatchObject({ status: 'paid', paidAt: NOW, providerRef: payment.id });
    const given = await entries(account.id);
    expect(given).toEqual([expect.objectContaining({ purchaseId, months: 3, acquiredAt: NOW, cancelledAt: null })]);
    expect(await passes.endsAt(account.id)).toEqual(PASS_END);
    const confirmation = await emails();
    expect(confirmation).toEqual([expect.objectContaining({ kind: 'purchase-confirmation' })]);

    for (const replay of [incorrect, correct]) {
      clock.advance(60_000);
      expect(await deliver(replay)).toBe('ok');
      expect(await stored(purchaseId)).toEqual(paid);
      expect(await entries(account.id)).toEqual(given);
      expect(await passes.endsAt(account.id)).toEqual(PASS_END);
      expect(await emails()).toEqual(confirmation);
    }
  });

  it.each(['USD', undefined])('a capture with currency %s is logged and gives no Pass time, and a later INR capture grants it once', async (currency) => {
    const { account, passes, checkout, deliver } = await setup();
    const purchaseId = await checkout();
    const payment = { id: `pay_synthetic_${n}`, purchaseId };
    // JSON.stringify omits the currency field when its value is undefined.
    expect(await deliver(captured(payment, { change: { currency } }))).toBe('ok');
    expect(await stored(purchaseId)).toMatchObject({ status: 'pending', paidAt: null, providerRef: null });
    expect(await entries(account.id)).toEqual([]);
    expect(await passes.endsAt(account.id)).toBeNull();
    const lines = () => logged.mock.calls.map(([line]: unknown[]) => JSON.parse(String(line)) as unknown);
    const unreadable = { msg: 'razorpay payment could not be read', event: `paid-${payment.id}`, providerRef: payment.id };
    expect(lines()).toEqual([unreadable]);

    // The same event ID as the unreadable capture, which was not stored.
    expect(await deliver(captured(payment))).toBe('ok');
    const paid = await stored(purchaseId);
    expect(paid).toMatchObject({ status: 'paid', paidAt: NOW, providerRef: payment.id });
    const given = await entries(account.id);
    expect(given).toEqual([expect.objectContaining({ purchaseId, months: 3, cancelledAt: null })]);
    expect(await passes.endsAt(account.id)).toEqual(PASS_END);

    expect(await deliver(captured(payment, { eventId: `replayed-${payment.id}` }))).toBe('ok');
    expect(await stored(purchaseId)).toEqual(paid);
    expect(await entries(account.id)).toEqual(given);
    // The payments that could be read added no line.
    expect(lines()).toEqual([unreadable]);
  });

  it('a capture naming a Purchase that does not exist is stored and reported once and changes nothing else, even when replayed', async () => {
    const { clock, checkout, deliver } = await setup();
    const pendingId = await checkout();
    // The same form as a real Purchase ID, but never stored.
    const purchaseId = `pur_${randomUUID().replaceAll('-', '')}`;
    expect(pendingId).toMatch(/^pur_[0-9a-f]{32}$/);
    expect(await stored(purchaseId)).toBeUndefined();
    const payment = { id: `pay_synthetic_${n}`, purchaseId };
    const eventId = `unmatched-${payment.id}`;
    const webhook = captured(payment, { eventId });
    // Whole tables, not one Learner's rows: nobody may get Pass time or a confirmation.
    const snapshot = async () => ({
      purchases: await database.current.db.select().from(purchases).orderBy(purchases.id),
      entries: await database.current.db.select().from(passEntries).orderBy(passEntries.id),
      emails: await database.current.db.select().from(emailOutbox).orderBy(emailOutbox.id),
    });
    const before = await snapshot();
    const events = await allEvents();
    expect(await stored(pendingId)).toMatchObject({ status: 'pending', paidAt: null, providerRef: null });

    for (let delivery = 0; delivery < 2; delivery++) {
      expect(await deliver(webhook.clone())).toBe('ok');
      expect(await snapshot()).toEqual(before);
      // The only new row is this event, at its first delivery. A confirmation would add a second row.
      const added = (await allEvents()).filter((row) => !events.some((old) => old.eventId === row.eventId));
      expect(added).toEqual([{ provider: 'razorpay', eventId, receivedAt: NOW }]);
      expect(logged).toHaveBeenCalledTimes(1);
      clock.advance(60_000);
    }
    expect(JSON.parse(String(logged.mock.calls[0]![0]))).toEqual({ msg: 'payment matches no purchase', provider: 'razorpay', event: eventId, purchase: purchaseId, providerRef: payment.id });
  });
});

describe('returning money through the Razorpay adapter', () => {
  it.each([
    ['refund.processed', { refund_status: 'full', amount_refunded: AMOUNT }],
    ['payment.dispute.lost', {}],
  ] as const)('%s without Purchase notes retries until capture and cancels only that payment once', async (event, change) => {
    const { account, passes, deliver, buy, checkout } = await setup();
    const kept = await buy('kept');
    const keptBefore = await stored(kept.purchaseId);
    const before = await entries(account.id);
    const purchaseId = await checkout();
    const payment = { id: `pay_synthetic_${n}_returned`, purchaseId };
    const returned = () => syntheticWebhook(event, { payment: entity(payment, { ...change, notes: undefined }) }, { eventId: `return-${payment.id}` });
    const emails = () => database.current.db.select().from(emailOutbox).where(eq(emailOutbox.to, account.email)).orderBy(emailOutbox.id);
    const pending = await stored(purchaseId);
    const events = await allEvents();
    const initialMail = await emails();

    expect(await deliver(returned())).toBe('retry');
    expect(await allEvents()).toEqual(events);
    expect(await stored(purchaseId)).toEqual(pending);
    expect(await entries(account.id)).toEqual(before);
    expect(await emails()).toEqual(initialMail);

    expect(await deliver(captured(payment))).toBe('ok');
    expect(await deliver(captured(payment))).toBe('ok');
    expect(await stored(purchaseId)).toMatchObject({ status: 'paid', paidAt: NOW, providerRef: payment.id });
    const given = await entries(account.id);
    expect(given).toEqual([...before, expect.objectContaining({ purchaseId, months: 3, cancelledAt: null })]);
    expect(await passes.endsAt(account.id)).toEqual(new Date('2027-06-01T10:00:00Z'));
    const confirmations = await emails();

    expect(await deliver(returned())).toBe('ok');
    const cancelled = await entries(account.id);
    expect(cancelled).toEqual([...before, { ...given.at(-1), cancelledAt: NOW, cancelReason: 'refund' }]);
    const refundedPurchase = await stored(purchaseId);
    expect(refundedPurchase).toMatchObject({ status: 'refunded', refundedAt: NOW });
    expect(await passes.endsAt(account.id)).toEqual(PASS_END);
    const applied = await allEvents();

    expect(await deliver(returned())).toBe('ok');
    expect(await allEvents()).toEqual(applied);
    expect(await entries(account.id)).toEqual(cancelled);
    expect(await stored(purchaseId)).toEqual(refundedPurchase);
    expect(await stored(kept.purchaseId)).toEqual(keptBefore);
    expect(await emails()).toEqual(confirmations);
  });

  it('a failed refund leaves the Purchase paid and the Pass and email unchanged on both deliveries', async () => {
    const { account, adminId, passes, refunds, deliver, buy } = await setup();
    const payment = await buy('only');
    const emails = () => database.current.db.select().from(emailOutbox).where(eq(emailOutbox.to, account.email)).orderBy(emailOutbox.id);
    const confirmations = await emails();
    expect(await passes.endsAt(account.id)).toEqual(PASS_END);
    expect(await refunds.refund(payment.purchaseId, adminId, 'Bought by mistake')).toBe('REQUESTED');

    for (let delivery = 0; delivery < 2; delivery++) {
      expect(await deliver(syntheticWebhook('refund.failed', { refund: { entity: { payment_id: payment.id } } }, { eventId: `failed-${payment.id}` }))).toBe('ok');
      expect(await stored(payment.purchaseId)).toMatchObject({ status: 'paid', refundedAt: null });
      expect(await passes.endsAt(account.id)).toEqual(PASS_END);
      expect(await emails()).toEqual(confirmations);
    }
  });

  it('offers Refunds but no Receipts', async () => {
    const { provider, refunds, buy } = await setup();
    const { purchaseId } = await buy('only');
    expect(provider).not.toHaveProperty('receipt');
    expect(provider).not.toHaveProperty('resendReceipt');
    expect(await refunds.details(purchaseId)).toMatchObject({ refundConnected: true, receipt: null });
    expect(await refunds.resendReceipt(purchaseId)).toBe('NOT_AVAILABLE');
  });

  it("an Admin's request reaches the refund endpoint, and the Purchase stays paid until the webhook arrives", async () => {
    const { account, adminId, sent, passes, refunds, deliver, buy } = await setup();
    const payment = await buy('only');
    const before = await stored(payment.purchaseId);
    sent.length = 0;
    expect(await refunds.refund(payment.purchaseId, adminId, 'Bought by mistake')).toBe('REQUESTED');
    expect(sent).toEqual([{ url: `${API}/payments/${payment.id}/refund`, body: { amount: AMOUNT } }]);
    expect(await database.current.db.select().from(adminActions).where(eq(adminActions.actorId, adminId))).toEqual([
      expect.objectContaining({ action: 'refund-request', targetId: account.id, reason: 'Bought by mistake' }),
    ]);
    expect(await stored(payment.purchaseId)).toEqual(before);
    expect(await passes.endsAt(account.id)).toEqual(PASS_END);

    expect(await deliver(refunded(payment))).toBe('ok');
    expect(await stored(payment.purchaseId)).toMatchObject({ status: 'refunded', refundedAt: NOW });
    expect(await passes.endsAt(account.id)).toBeNull();
  });

  it.each([
    ['a full refund', refunded],
    ['a lost dispute', disputeLost],
  ])("%s ends only that Purchase's Pass time, even after capture replays", async (_, webhook) => {
    const { account, clock, passes, deliver, buy } = await setup();
    const returned = await buy('returned');
    const kept = await buy('kept');
    const keptBefore = await stored(kept.purchaseId);
    const [, keptEntry] = await entries(account.id);
    expect(keptEntry).toMatchObject({ purchaseId: kept.purchaseId, cancelledAt: null });
    expect(await passes.endsAt(account.id)).toEqual(new Date('2027-06-01T10:00:00Z'));

    const emails = () => database.current.db.select().from(emailOutbox).where(eq(emailOutbox.to, account.email)).orderBy(emailOutbox.id);
    const confirmations = await emails();
    const reversal = webhook(returned);
    expect(await deliver(reversal.clone())).toBe('ok');
    const refundedPurchase = await stored(returned.purchaseId);
    const cancelled = await entries(account.id);
    const applied = await allEvents();
    const remaining = await passes.endsAt(account.id);
    expect(refundedPurchase).toMatchObject({ status: 'refunded', refundedAt: NOW });
    expect(cancelled).toEqual([expect.objectContaining({ purchaseId: returned.purchaseId, cancelledAt: NOW, cancelReason: 'refund' }), keptEntry]);
    expect(await stored(kept.purchaseId)).toEqual(keptBefore);
    expect(remaining).toEqual(PASS_END);
    expect(await emails()).toEqual(confirmations);

    expect(await deliver(reversal)).toBe('ok');
    expect(await stored(returned.purchaseId)).toEqual(refundedPurchase);
    expect(await stored(kept.purchaseId)).toEqual(keptBefore);
    expect(await entries(account.id)).toEqual(cancelled);
    expect(await allEvents()).toEqual(applied);
    expect(await passes.endsAt(account.id)).toEqual(remaining);
    expect(await emails()).toEqual(confirmations);

    // Retry the original capture, then deliver the same payment under a new event ID.
    for (const replay of [captured(returned), captured(returned, { eventId: `again-${returned.id}` })]) {
      clock.advance(60_000);
      expect(await deliver(replay)).toBe('ok');
      expect(await stored(returned.purchaseId)).toEqual(refundedPurchase);
      expect(await stored(kept.purchaseId)).toEqual(keptBefore);
      expect(await entries(account.id)).toEqual(cancelled);
      expect(await passes.endsAt(account.id)).toEqual(remaining);
      expect(await emails()).toEqual(confirmations);
    }
  });

  it.each([
    ['a full refund', 'a lost dispute', refunded, disputeLost],
    ['a lost dispute', 'a full refund', disputeLost, refunded],
  ])('%s, then %s, for the same payment cancels its Pass time once', async (_first, _second, firstWebhook, secondWebhook) => {
    const { account, clock, passes, deliver, buy } = await setup();
    const returned = await buy('returned');
    const kept = await buy('kept');
    const first = firstWebhook(returned);
    const second = secondWebhook(returned);
    const eventIds = [first, second].map((webhook) => webhook.headers.get(RAZORPAY_EVENT_ID_HEADER));
    expect(new Set(eventIds).size).toBe(2);

    const snapshot = async () => ({
      returned: await stored(returned.purchaseId),
      kept: await stored(kept.purchaseId),
      entries: await entries(account.id),
      history: await passes.history(account.id),
      emails: await database.current.db.select().from(emailOutbox).where(eq(emailOutbox.to, account.email)).orderBy(emailOutbox.id),
    });
    const before = await snapshot();
    const [returnedEntry, keptEntry] = before.entries;
    expect(before.history.endsAt).toBe('2027-06-01T10:00:00.000Z');

    // The clock moves before every delivery, so a second cancellation would show as a later time.
    clock.advance(60_000);
    const firstAt = clock.now();
    expect(await deliver(first.clone())).toBe('ok');
    const cancelled = await snapshot();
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
    expect(await snapshot()).toEqual(cancelled);
    // The second event was new, not a replay: both are stored, each at its own time.
    const applied = await allEvents();
    expect(eventIds.map((id) => applied.find(({ eventId }) => eventId === id)?.receivedAt)).toEqual([firstAt, secondAt]);

    for (const replay of [first, second]) {
      clock.advance(60_000);
      expect(await deliver(replay)).toBe('ok');
      expect(await snapshot()).toEqual(cancelled);
      expect(await allEvents()).toEqual(applied);
    }
  });
});
