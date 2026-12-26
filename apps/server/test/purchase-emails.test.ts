import type { Clock } from '@hwdojo/shared';
import { and, eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/app.ts';
import type { Email, Mailer } from '../src/email/mailer.ts';
import { Passes } from '../src/passes/service.ts';
import type { PaymentEvent, PaymentProvider } from '../src/payments/provider.ts';
import { paymentRoutes } from '../src/payments/routes.ts';
import { Payments } from '../src/payments/service.ts';
import { passEntries, purchases, users, webhookEvents } from '../src/schema.ts';
import { makeStaticDir } from './static-fixture.ts';
import { useTestDatabase } from './test-database.ts';

// The purchase confirmation email when a send fails: the provider's next delivery sends it, once (issues 1 and 2).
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

/** The app with a mailer that refuses its first `failures` emails, quoting the address as a real one can. */
function setup(failures: number) {
  const db = database.current.db;
  let now = NOW;
  const clock: Clock = { now: () => now };
  const attempts: Email[] = [];
  const sent: Email[] = [];
  const mailer: Mailer = {
    async send(email) {
      attempts.push(email);
      if (attempts.length <= failures) throw new Error(`refused ${email.to}`);
      sent.push(email);
    },
  };
  const passes = new Passes(db, clock);
  const payments = new Payments({
    db, passes, clock, mailer,
    pricing: { placeholder: true, checkoutOpen: false, plans: [] },
    providers: [stub],
    routing: { INR: PROVIDER, USD: null },
  });
  const app = createApp({
    database: database.current,
    staticDir: makeStaticDir(),
    payments: paymentRoutes({ payments, passes, origin: 'http://localhost', accountOf: async () => null }),
  });
  /** Delivers one webhook and gives the status the provider sees. */
  const deliver = async (events: PaymentEvent[], signature = 'good') =>
    (await app.request(`/api/webhooks/${PROVIDER}`, { method: 'POST', headers: { 'x-stub-signature': signature }, body: JSON.stringify(events) })).status;
  return { deliver, attempts, sent, setNow: (d: Date) => (now = d) };
}

let n = 0;
async function learner() {
  n += 1;
  const id = `mail-${n}`;
  const email = `${id}@test.hwdojo.com`;
  await database.current.db.insert(users).values({ id, name: 'Bo', email });
  return { id, email };
}
/** A pending Purchase and the event that completes it. */
async function pending(userId: string) {
  n += 1;
  const purchaseId = `pur_mail_${n}`;
  await database.current.db.insert(purchases).values({ id: purchaseId, userId, plan: '3m', months: 3, ...price, provider: PROVIDER, status: 'pending', createdAt: NOW });
  const paid = { eventId: `paid-${n}`, type: 'purchase-completed' as const, purchaseId, providerRef: `txn_${n}`, ...price };
  return { purchaseId, paid };
}

const stored = async (id: string) => (await database.current.db.select().from(purchases).where(eq(purchases.id, id)))[0];
const entries = (purchaseId: string) => database.current.db.select().from(passEntries).where(eq(passEntries.purchaseId, purchaseId));
const eventRows = (eventId: string) =>
  database.current.db.select().from(webhookEvents).where(and(eq(webhookEvents.provider, PROVIDER), eq(webhookEvents.eventId, eventId)));

let logged: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  logged = vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => logged.mockRestore());

describe('completed payments that give no Pass time', () => {
  it.each([
    ['missing Purchase', 'payment matches no purchase'],
    ['deleted Account', 'payment for deleted account'],
    ['second payment', 'second payment for purchase'],
  ])('reports a %s once and leaves the Purchase alone', async (reason, msg) => {
    const { deliver, attempts } = setup(0);
    const { id } = await learner();
    const { purchaseId, paid } = await pending(id);
    const db = database.current.db;
    if (reason === 'missing Purchase') await db.delete(purchases).where(eq(purchases.id, purchaseId));
    if (reason === 'deleted Account') await db.delete(users).where(eq(users.id, id));
    if (reason === 'second payment') {
      expect(await deliver([paid])).toBe(200);
      expect(await deliver([{ ...paid, eventId: paid.eventId + '-copy' }])).toBe(200);
      expect(attempts).toHaveLength(1);
      expect(logged).not.toHaveBeenCalled();
    }

    const before = await stored(purchaseId);
    const given = await entries(purchaseId);
    const count = attempts.length;
    const payment = { ...paid, eventId: paid.eventId + '-new', providerRef: paid.providerRef + '-new' };
    for (const event of [payment, payment, { ...payment, eventId: payment.eventId + '-copy' }]) {
      expect(await deliver([event])).toBe(200);
      expect(await eventRows(event.eventId)).toHaveLength(1);
      expect(logged.mock.calls).toEqual([
        [JSON.stringify({ msg, provider: PROVIDER, event: payment.eventId, purchase: purchaseId, providerRef: payment.providerRef })],
      ]);
      expect(await stored(purchaseId)).toEqual(before);
      expect(await entries(purchaseId)).toEqual(given);
      expect(attempts).toHaveLength(count);
    }
  });
});

describe('a purchase confirmation that fails to send', () => {
  it('is sent by the next delivery, once, and never undoes or repeats the payment', async () => {
    const { deliver, attempts, sent, setNow } = setup(1);
    const { id, email } = await learner();
    const { purchaseId, paid } = await pending(id);

    const first = await deliver([paid]);
    expect(first).toBeGreaterThanOrEqual(500); // not a 2xx, so the provider delivers it again
    const settled = await stored(purchaseId);
    expect(settled).toMatchObject({ status: 'paid', paidAt: NOW, providerRef: paid.providerRef });
    const given = await entries(purchaseId);
    expect(given).toEqual([expect.objectContaining({ userId: id, months: 3, acquiredAt: NOW, cancelledAt: null })]);
    expect(sent).toEqual([]);

    // Two days later: the date is still the Pass's end, not counted from the retry.
    setNow(new Date('2026-12-03T10:00:00Z'));
    expect(await deliver([paid])).toBe(200);
    expect(sent).toEqual([expect.objectContaining({ to: email, kind: 'purchase-confirmation' })]);
    expect(sent[0]?.text).toContain('Your Pass now runs until 1 Mar 2027.');
    // Both tries carry the same key, so the email provider can drop a repeat.
    expect(attempts.map((a) => a.idempotencyKey)).toEqual([`purchase-confirmation-${purchaseId}`, `purchase-confirmation-${purchaseId}`]);

    expect(await deliver([paid])).toBe(200);
    expect(await deliver([{ ...paid, eventId: `${paid.eventId}-again` }])).toBe(200);
    expect(attempts).toHaveLength(2);
    expect(await stored(purchaseId)).toEqual(settled);
    expect(await entries(purchaseId)).toEqual(given);

    expect(first).toBe(503);
    // One line, with nothing that identifies the Learner.
    expect(logged.mock.calls.map(([line]: unknown[]) => JSON.parse(String(line)) as unknown)).toEqual([
      { msg: 'purchase confirmation not sent', provider: PROVIDER, event: paid.eventId, purchase: purchaseId },
    ]);
  });

  it('is sent by the same payment under another event ID', async () => {
    const { deliver, sent } = setup(1);
    const { purchaseId, paid } = await pending((await learner()).id);
    expect(await deliver([paid])).toBe(503);
    expect(await deliver([{ ...paid, eventId: `${paid.eventId}-again` }])).toBe(200);
    expect(await deliver([paid])).toBe(200);
    expect(sent).toHaveLength(1);
    expect(await entries(purchaseId)).toHaveLength(1);
  });

  it('is retried only by a verified delivery that matches the payment', async () => {
    const { deliver, attempts, sent } = setup(1);
    const { purchaseId, paid } = await pending((await learner()).id);
    expect(await deliver([paid])).toBe(503);
    expect(await deliver([paid], 'wrong')).toBe(400);
    expect(await deliver([{ ...paid, eventId: `${paid.eventId}-ref`, providerRef: 'txn_other' }])).toBe(200);
    expect(await deliver([{ ...paid, eventId: `${paid.eventId}-amount`, amountMinor: 1 }])).toBe(200);
    expect(await deliver([{ ...paid, eventId: `${paid.eventId}-currency`, currency: 'USD' }])).toBe(200);
    expect(attempts).toHaveLength(1);
    expect(await deliver([paid])).toBe(200);
    expect(sent).toHaveLength(1);
    expect(await entries(purchaseId)).toHaveLength(1);
  });

  it('is never sent once the Purchase is refunded', async () => {
    const { deliver, attempts } = setup(1);
    const { purchaseId, paid } = await pending((await learner()).id);
    expect(await deliver([paid])).toBe(503);
    expect(await deliver([{ eventId: `refund-${purchaseId}`, type: 'refund', purchaseId }])).toBe(200);
    expect(await deliver([paid])).toBe(200);
    expect(await deliver([{ ...paid, eventId: `${paid.eventId}-again` }])).toBe(200);
    expect(attempts).toHaveLength(1);
    expect(await stored(purchaseId)).toMatchObject({ status: 'refunded' });
    expect(await entries(purchaseId)).toEqual([expect.objectContaining({ cancelledAt: NOW, cancelReason: 'refund' })]);
  });

  it('leaves the other events in its webhook applied, and only its own email to send', async () => {
    const { deliver, sent } = setup(1);
    const [a, b, c] = [await learner(), await learner(), await learner()];
    const refunded = await pending(c.id);
    expect(await deliver([{ eventId: `early-${refunded.purchaseId}`, type: 'refund', purchaseId: refunded.purchaseId }])).toBe(200);
    const [failed, other] = [await pending(a.id), await pending(b.id)];
    const delivery: PaymentEvent[] = [failed.paid, refunded.paid, other.paid];

    expect(await deliver(delivery)).toBe(503);
    expect(sent.map((e) => e.to)).toEqual([b.email]);
    for (const { paid } of [failed, refunded, other]) expect(await eventRows(paid.eventId)).toHaveLength(1);
    expect(await stored(refunded.purchaseId)).toMatchObject({ status: 'refunded', paidAt: NOW });

    expect(await deliver(delivery)).toBe(200);
    expect(sent.map((e) => e.to)).toEqual([b.email, a.email]);
    for (const { purchaseId } of [failed, other]) expect(await entries(purchaseId)).toHaveLength(1);
    expect(await entries(refunded.purchaseId)).toEqual([]);
  });

  it("isn't hidden by another Purchase of the same Account, and gives the Pass's end date as it is by then", async () => {
    const { deliver, sent } = setup(1);
    const { id } = await learner();
    const first = await pending(id);
    const second = await pending(id);
    expect(await deliver([first.paid])).toBe(503);
    expect(await deliver([second.paid])).toBe(200);
    expect(sent.map((e) => e.idempotencyKey)).toEqual([`purchase-confirmation-${second.purchaseId}`]);

    expect(await deliver([first.paid])).toBe(200);
    expect(sent.map((e) => e.idempotencyKey)).toEqual([`purchase-confirmation-${second.purchaseId}`, `purchase-confirmation-${first.purchaseId}`]);
    expect(sent[1]?.text).toContain('Your Pass now runs until 1 Jun 2027.');

    expect(await deliver([first.paid, second.paid])).toBe(200);
    expect(sent).toHaveLength(2);
    for (const { purchaseId } of [first, second]) expect(await entries(purchaseId)).toHaveLength(1);
  });
});
