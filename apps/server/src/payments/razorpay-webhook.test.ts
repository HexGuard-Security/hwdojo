import { createHmac } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { parseRazorpayWebhook, RAZORPAY_EVENT_ID_HEADER, RAZORPAY_SIGNATURE_HEADER } from './razorpay-webhook.ts';

// Every payload here is synthetic: written by hand from the expected field names, never taken from Razorpay.
const SECRET = 'synthetic-secret';
const EVENT_ID = 'evt_synthetic_1';

const sign = (body: string | Buffer, secret = SECRET) => createHmac('sha256', secret).update(body).digest('hex');

const receive = (body: string | Buffer, { signature = sign(body), secret = SECRET, eventId = EVENT_ID }: { signature?: string | null; secret?: string; eventId?: string | null } = {}) => {
  const headers = new Headers();
  if (signature !== null) headers.set(RAZORPAY_SIGNATURE_HEADER, signature);
  if (eventId !== null) headers.set(RAZORPAY_EVENT_ID_HEADER, eventId);
  return parseRazorpayWebhook(secret, new Request('http://internal/', { method: 'POST', body: new Uint8Array(Buffer.from(body)), headers }));
};
const parse = (event: unknown) => receive(JSON.stringify(event));

const payment = (change: object = {}) => ({
  entity: { id: 'pay_synthetic_1', amount: 149900, currency: 'INR', amount_refunded: 0, refund_status: null, notes: { purchaseId: 'pur_1' }, ...change },
});
const captured = (change: object = {}) => ({ event: 'payment.captured', payload: { payment: payment(change) } });
const refund = (change: object = {}) => ({
  event: 'refund.processed',
  payload: {
    refund: { entity: { id: 'rfnd_synthetic_1', payment_id: 'pay_synthetic_1', amount: 149900 } },
    payment: payment({ amount_refunded: 149900, refund_status: 'full', ...change }),
  },
});
const dispute = (event = 'payment.dispute.lost', change: object = {}) => ({
  event,
  payload: { payment: payment(change), dispute: { entity: { id: 'disp_synthetic_1', payment_id: 'pay_synthetic_1', amount: 149900 } } },
});

const completed = { eventId: EVENT_ID, type: 'purchase-completed', purchaseId: 'pur_1', providerRef: 'pay_synthetic_1', amountMinor: 149900, currency: 'INR' };
const refunded = { eventId: EVENT_ID, type: 'refund', providerRef: 'pay_synthetic_1', purchaseId: 'pur_1' };
const refundedWithoutPurchase = { eventId: EVENT_ID, type: 'refund', providerRef: 'pay_synthetic_1' };

let log: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  log = vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
  vi.restoreAllMocks();
});

describe('Razorpay webhook signature', () => {
  const body = JSON.stringify(captured());

  it('uses the expected header names', () => {
    expect([RAZORPAY_SIGNATURE_HEADER, RAZORPAY_EVENT_ID_HEADER]).toEqual(['x-razorpay-signature', 'x-razorpay-event-id']);
  });

  it('accepts a valid signature', async () => {
    expect(await receive(body)).toEqual([completed]);
    expect(log).not.toHaveBeenCalled();
  });

  it('refuses a changed body, even if only the spacing changed', async () => {
    const signature = sign(body);
    expect(await receive(body.replace('pur_1', 'pur_2'), { signature })).toBeNull();
    expect(await receive(`${body}\n`, { signature })).toBeNull();
    expect(await receive(JSON.stringify(captured(), null, 2), { signature })).toBeNull();
  });

  it('checks the bytes as sent, not the text they decode to', async () => {
    const raw = Buffer.from([0xff]);
    expect(await receive(raw)).toEqual([]);
    expect(await receive(raw, { signature: sign('\ufffd') })).toBeNull();
  });

  it('refuses a wrong secret, and an empty one even when the signature matches it', async () => {
    expect(await receive(body, { signature: sign(body, 'other') })).toBeNull();
    expect(await receive(body, { signature: sign(body, ''), secret: '' })).toBeNull();
  });

  it.each([
    ['a missing header', null],
    ['an empty header', ''],
    ['a short signature', sign(body).slice(2)],
    ['a long signature', `${sign(body)}00`],
    ['a signature that is not hex', 'z'.repeat(64)],
    ['a prefixed signature', `sha256=${sign(body)}`],
    ['two signatures', `${sign(body)}, ${sign(body)}`],
  ])('refuses %s', async (_, signature) => {
    expect(await receive(body, { signature })).toBeNull();
  });
});

describe('Razorpay event ID', () => {
  const body = JSON.stringify(captured());

  it.each([
    ['missing', null],
    ['empty', ''],
  ])('a signed webhook with a %s event ID changes nothing and logs one line without personal data', async (_, eventId) => {
    expect(await receive(body, { eventId })).toEqual([]);
    expect(log.mock.calls).toEqual([[JSON.stringify({ msg: 'razorpay webhook has no event ID' })]]);
  });

  it('is not looked at until the signature checks out', async () => {
    expect(await receive(body, { eventId: null, signature: sign(body, 'other') })).toBeNull();
    expect(log).not.toHaveBeenCalled();
  });

  it('is not signed, so a replay with a changed ID still verifies and the Purchase must make it harmless', async () => {
    expect(await receive(body, { eventId: 'evt_changed' })).toEqual([{ ...completed, eventId: 'evt_changed' }]);
  });
});

describe('Razorpay captured payments', () => {
  const unreadable = { msg: 'razorpay payment could not be read', event: EVENT_ID };
  const logged = () => log.mock.calls.map(([line]: unknown[]) => JSON.parse(String(line)) as unknown);

  it.each([1, Number.MAX_SAFE_INTEGER])('accepts %d paise', async (amount) => {
    expect(await parse(captured({ amount }))).toEqual([{ ...completed, amountMinor: amount }]);
    expect(log).not.toHaveBeenCalled();
  });

  it.each([
    ['zero', 0],
    ['negative', -149900],
    ['decimal', 1499.5],
    ['text', '149900'],
    ['too large to be exact', Number.MAX_SAFE_INTEGER + 1],
    ['missing', undefined],
    ['null', null],
  ])('gives nothing for an amount that is %s, and logs only the event and payment IDs', async (_, amount) => {
    expect(await parse(captured({ amount }))).toEqual([]);
    expect(logged()).toEqual([{ ...unreadable, providerRef: 'pay_synthetic_1' }]);
  });

  it.each([
    ['USD', { currency: 'USD' }],
    ['INR in lower case', { currency: 'inr' }],
    ['no currency', { currency: undefined }],
    ['no notes', { notes: undefined }],
    ['notes as an empty list', { notes: [] }],
    ['no Purchase ID', { notes: {} }],
    ['an empty Purchase ID', { notes: { purchaseId: '' } }],
  ])('gives nothing for a payment with %s, and logs only the event and payment IDs', async (_, change) => {
    expect(await parse(captured(change))).toEqual([]);
    expect(logged()).toEqual([{ ...unreadable, providerRef: 'pay_synthetic_1' }]);
  });

  it.each([
    ['no payment ID', { payment: payment({ id: undefined }) }],
    ['an empty payment ID', { payment: payment({ id: '' }) }],
    ['a payment ID that is not text', { payment: payment({ id: 42 }) }],
    ['no payment ID and no Purchase ID', { payment: payment({ id: undefined, notes: {} }) }],
    ['a payment of the wrong shape', { payment: [] }],
    ['a null payload', null],
  ])('gives nothing for %s, and logs just the event ID', async (_, payload) => {
    expect(await parse({ event: 'payment.captured', payload })).toEqual([]);
    expect(logged()).toEqual([unreadable]);
  });

  it.each([
    ['with', 'pay_synthetic_1', { ...unreadable, providerRef: 'pay_synthetic_1' }],
    ['without', undefined, unreadable],
  ])('keeps private values out of the log, %s a payment ID', async (_, id, line) => {
    const change = { id, amount: 'private-amount', currency: 'private-currency', email: 'private@example.test', notes: { purchaseId: 42, note: 'private-note' } };
    expect(await parse(captured(change))).toEqual([]);
    expect(logged()).toEqual([line]);
    expect(JSON.stringify(log.mock.calls)).not.toContain('private');
  });

  it('logs nothing for an unreadable payment with a bad signature, or for an event it ignores', async () => {
    const change = { currency: 'USD' };
    expect(await receive(JSON.stringify(captured(change)), { signature: sign('other') })).toBeNull();
    expect(await parse({ ...captured(change), event: 'payment.authorized' })).toEqual([]);
    expect(log).not.toHaveBeenCalled();
  });
});

describe('Razorpay refunds', () => {
  const notFull = { msg: 'razorpay payment is not shown as fully refunded', event: EVENT_ID };
  const { payload } = refund();
  // A different payment ID in the refund, to show which of the two is logged.
  const otherRefund = { entity: { ...payload.refund.entity, payment_id: 'pay_other' } };

  it('a full refund is a Refund', async () => {
    expect(await parse(refund())).toEqual([refunded]);
    expect(log).not.toHaveBeenCalled();
  });

  it.each([
    ['no notes', undefined],
    ['notes as an empty list', []],
    ['an empty Purchase ID', { purchaseId: '' }],
  ])('a full refund with %s is matched by its payment alone', async (_, notes) => {
    const events = await parse(refund({ notes }));
    expect(events).toStrictEqual([refundedWithoutPurchase]);
  });

  it.each([
    ['partial', refund({ refund_status: 'partial', amount_refunded: 50000 })],
    ['unlabelled', refund({ refund_status: undefined })],
    ['full by label but not by amount', refund({ amount_refunded: 50000 })],
    ['full by amount but not by label', refund({ refund_status: 'partial' })],
    ['full by label with no amount refunded', refund({ amount_refunded: undefined })],
    ['full by label with no amounts at all', refund({ amount: undefined, amount_refunded: undefined })],
    ['partial, with no notes', refund({ refund_status: 'partial', amount_refunded: 50000, notes: undefined })],
    ['unidentified', refund({ id: undefined })],
    ['payment-less', { event: 'refund.processed', payload: { refund: payload.refund } }],
  ])('a refund that is %s changes nothing and logs only the event and payment IDs', async (_, event) => {
    expect(await parse(event)).toEqual([]);
    expect(log.mock.calls).toEqual([[JSON.stringify({ ...notFull, providerRef: 'pay_synthetic_1' })]]);
  });

  it.each([
    ["the payment's own ID first", 'pay_synthetic_1', { payment: payment(), refund: otherRefund }],
    ["the payment's own ID when the refund is missing", 'pay_synthetic_1', { payment: payment() }],
    ["the refund's payment ID when the payment has no ID", 'pay_other', { payment: payment({ id: undefined }), refund: otherRefund }],
    ["the refund's payment ID when the payment's is empty", 'pay_other', { payment: payment({ id: '' }), refund: otherRefund }],
    ["the refund's payment ID when the payment's is not text", 'pay_other', { payment: payment({ id: 42 }), refund: otherRefund }],
    ["the refund's payment ID when there is no payment", 'pay_other', { refund: otherRefund }],
  ])('a refund not shown as full logs %s', async (_, providerRef, changed) => {
    expect(await parse({ event: 'refund.processed', payload: changed })).toEqual([]);
    expect(log.mock.calls).toEqual([[JSON.stringify({ ...notFull, providerRef })]]);
  });

  it.each([
    ['missing payment IDs', { payment: payment({ id: undefined }), refund: { entity: {} } }],
    ['empty payment IDs', { payment: payment({ id: '' }), refund: { entity: { payment_id: '' } } }],
    ['payment IDs that are not text', { payment: payment({ id: 42 }), refund: { entity: { payment_id: 42 } } }],
    ['no payment and no refund', {}],
    ['a null payload', null],
  ])('a refund with %s changes nothing and logs just the event ID', async (_, changed) => {
    expect(await parse({ event: 'refund.processed', payload: changed })).toEqual([]);
    expect(log.mock.calls).toEqual([[JSON.stringify(notFull)]]);
  });

  it.each([
    ['from the payment', 'pay_synthetic_1', 'pay_synthetic_1', { ...notFull, providerRef: 'pay_synthetic_1' }],
    ['from the refund', undefined, 'pay_synthetic_1', { ...notFull, providerRef: 'pay_synthetic_1' }],
    ['missing', undefined, undefined, notFull],
  ])('keeps private values out of the log, with the payment ID %s', async (_, id, payment_id, line) => {
    const changed = {
      payment: payment({ id, amount: 'private-amount', email: 'private@example.test', notes: { purchaseId: 'private-purchase', note: 'private-note' } }),
      refund: { entity: { id: 'private-refund', payment_id, amount: 'private-amount', notes: { reason: 'private-reason' } } },
    };
    expect(await parse({ event: 'refund.processed', payload: changed })).toEqual([]);
    expect(log.mock.calls).toEqual([[JSON.stringify(line)]]);
    expect(JSON.stringify(log.mock.calls)).not.toContain('private');
  });

  it('logs nothing for a refund not shown as full with a bad signature', async () => {
    expect(await receive(JSON.stringify(refund({ refund_status: 'partial', amount_refunded: 50000 })), { signature: sign('other') })).toBeNull();
    expect(log).not.toHaveBeenCalled();
  });
});

describe('Razorpay disputes', () => {
  const unreadable = { msg: 'razorpay lost dispute could not be read', event: EVENT_ID };
  const withRef = { ...unreadable, providerRef: 'pay_synthetic_1' };
  const { payload } = dispute();

  it('a lost dispute is a Refund, with or without a Purchase ID', async () => {
    expect(await parse(dispute())).toEqual([refunded]);
    expect(await parse(dispute('payment.dispute.lost', { notes: [] }))).toStrictEqual([refundedWithoutPurchase]);
    expect(log).not.toHaveBeenCalled();
  });

  it('a one-character payment ID is enough, whatever the dispute itself says', async () => {
    expect(await parse({ event: 'payment.dispute.lost', payload: { payment: payment({ id: 'p' }) } })).toEqual([{ ...refunded, providerRef: 'p' }]);
    expect(log).not.toHaveBeenCalled();
  });

  it.each([
    ['no payment ID', { ...payload, payment: payment({ id: undefined }) }],
    ['an empty payment ID', { ...payload, payment: payment({ id: '' }) }],
    ['a payment ID that is not text', { ...payload, payment: payment({ id: 42 }) }],
    ['no payment', { dispute: payload.dispute }],
  ])("a lost dispute with %s changes nothing and logs the dispute's own payment ID", async (_, changed) => {
    expect(await parse({ event: 'payment.dispute.lost', payload: changed })).toEqual([]);
    expect(log.mock.calls).toEqual([[JSON.stringify(withRef)]]);
  });

  it.each([
    ['no dispute', {}],
    ['no payment ID in the dispute', { dispute: { entity: {} } }],
    ['an empty payment ID in the dispute', { dispute: { entity: { payment_id: '' } } }],
    ['a payment ID in the dispute that is not text', { dispute: { entity: { payment_id: 42 } } }],
    ['a null payload', null],
    ['no payload', undefined],
  ])('a lost dispute with no payment and %s changes nothing and logs just the event ID', async (_, changed) => {
    expect(await parse({ event: 'payment.dispute.lost', payload: changed })).toEqual([]);
    expect(log.mock.calls).toEqual([[JSON.stringify(unreadable)]]);
  });

  it.each([
    ['with', 'pay_synthetic_1', withRef],
    ['without', undefined, unreadable],
  ])('keeps private values out of the log, %s a payment ID in the dispute', async (_, payment_id, line) => {
    const changed = {
      payment: payment({ id: undefined, amount: 'private-amount', email: 'private@example.test', notes: { purchaseId: 'private-purchase', note: 'private-note' } }),
      dispute: { entity: { id: 'private-dispute', payment_id, amount: 'private-amount', reason_code: 'private-reason' } },
    };
    expect(await parse({ event: 'payment.dispute.lost', payload: changed })).toEqual([]);
    expect(log.mock.calls).toEqual([[JSON.stringify(line)]]);
    expect(JSON.stringify(log.mock.calls)).not.toContain('private');
  });

  it('logs nothing for an unreadable lost dispute with a bad signature', async () => {
    expect(await receive(JSON.stringify(dispute('payment.dispute.lost', { id: undefined })), { signature: sign('other') })).toBeNull();
    expect(log).not.toHaveBeenCalled();
  });

  it.each(['created', 'under_review', 'action_required', 'won', 'closed'])('payment.dispute.%s changes nothing', async (state) => {
    expect(await parse(dispute(`payment.dispute.${state}`))).toEqual([]);
    expect(await parse(dispute(`payment.dispute.${state}`, { id: undefined }))).toEqual([]);
    expect(log).not.toHaveBeenCalled();
  });
});

describe('other signed Razorpay bodies', () => {
  it.each([
    ['an unknown event', JSON.stringify({ ...captured(), event: 'payment.authorized' })],
    ['a refund that is only created', JSON.stringify({ ...refund(), event: 'refund.created' })],
    ['no event name', JSON.stringify({ ...captured(), event: undefined })],
    ['no payload', JSON.stringify({ event: 'payment.captured' })],
    ['a payload of the wrong shape', JSON.stringify({ event: 'payment.captured', payload: { payment: [] } })],
    ['malformed JSON', '{"event":'],
    ['an empty body', ''],
    ['JSON that is not an object', 'null'],
  ])('%s changes nothing', async (_, body) => {
    expect(await receive(body)).toEqual([]);
  });
});

describe('Razorpay events with no payload', () => {
  it.each(['payment.captured', 'refund.processed', 'refund.failed', 'payment.dispute.won'])('%s changes nothing and logs nothing', async (event) => {
    expect(await parse({ event })).toEqual([]);
    expect(log).not.toHaveBeenCalled();
  });
});

describe('Razorpay refund.failed', () => {
  const failed = { event: 'refund.failed', payload: { refund: refund().payload.refund, payment: payment({ id: 'pay_other' }) } };
  const message = { msg: 'razorpay refund failed', event: EVENT_ID };

  it.each([
    ['refund', failed.payload],
    ['payment', { payment: payment() }],
  ])('logs only the event and payment IDs from the %s payload', async (_, payload) => {
    expect(await parse({ event: failed.event, payload })).toEqual([]);
    expect(log.mock.calls).toEqual([[JSON.stringify({ ...message, providerRef: 'pay_synthetic_1' })]]);
  });

  it('logs just the event ID without a readable payment ID', async () => {
    const payload = { refund: { entity: { payment_id: 42, reason: 'private' } }, payment: payment({ id: '' }) };
    expect(await parse({ event: failed.event, payload })).toEqual([]);
    expect(log.mock.calls).toEqual([[JSON.stringify(message)]]);
  });

  it('rejects a bad signature without logging', async () => {
    expect(await receive(JSON.stringify(failed), { secret: 'wrong' })).toBeNull();
    expect(log).not.toHaveBeenCalled();
  });
});
