import { createHmac } from 'node:crypto';
import { fixedClock } from '@hwdojo/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PADDLE_SIGNATURE_HEADER, PADDLE_TIMESTAMP_TOLERANCE_MS, parsePaddleWebhook } from './paddle-webhook.ts';

// Every payload here is synthetic: written by hand from the expected field names, never recorded from Paddle.
const SECRET = 'synthetic-secret';
const NOW = new Date('2026-12-01T10:00:00Z');
const NOW_S = NOW.getTime() / 1000;

const h1 = (body: string | Buffer, { secret = SECRET, ts = String(NOW_S) } = {}) => createHmac('sha256', secret).update(`${ts}:`).update(body).digest('hex');

const receive = (body: string | Buffer, header: string | null = `ts=${NOW_S};h1=${h1(body)}`, secret = SECRET) =>
  parsePaddleWebhook(
    secret,
    fixedClock(NOW),
    new Request('http://internal/', { method: 'POST', body: new Uint8Array(Buffer.from(body)), headers: header === null ? {} : { [PADDLE_SIGNATURE_HEADER]: header } }),
  );
const parse = (event: unknown) => receive(JSON.stringify(event));

const transaction = (change: object = {}, totals: object = {}) => ({
  event_id: 'evt_synthetic_1',
  event_type: 'transaction.completed',
  data: {
    id: 'txn_synthetic_1',
    currency_code: 'USD',
    custom_data: { purchaseId: 'pur_1' },
    details: { totals: { subtotal: '1900', discount: '0', tax: '380', total: '2280', ...totals } },
    ...change,
  },
});
const adjustment = (change: object = {}, event_type = 'adjustment.updated') => ({
  event_id: 'evt_synthetic_2',
  event_type,
  data: { id: 'adj_synthetic_1', transaction_id: 'txn_synthetic_1', action: 'refund', type: 'full', status: 'approved', ...change },
});

const completed = { eventId: 'evt_synthetic_1', type: 'purchase-completed', purchaseId: 'pur_1', providerRef: 'txn_synthetic_1', amountMinor: 1900, currency: 'USD' };
const refunded = { eventId: 'evt_synthetic_2', type: 'refund', providerRef: 'txn_synthetic_1' };

afterEach(() => {
  vi.restoreAllMocks();
});

describe('Paddle webhook signature', () => {
  const body = JSON.stringify(transaction());

  it('accepts a valid signature', async () => {
    expect(await receive(body)).toEqual([completed]);
  });

  it('refuses a changed body, even if only the spacing changed', async () => {
    const header = `ts=${NOW_S};h1=${h1(body)}`;
    expect(await receive(body.replace('pur_1', 'pur_2'), header)).toBeNull();
    expect(await receive(`${body}\n`, header)).toBeNull();
  });

  it('checks the bytes as sent, not the text they decode to', async () => {
    const raw = Buffer.from([0xff]);
    expect(await receive(raw)).toEqual([]);
    expect(await receive(raw, `ts=${NOW_S};h1=${h1('\ufffd')}`)).toBeNull();
  });

  it('refuses a wrong secret, and an empty one even when the signature matches it', async () => {
    expect(await receive(body, `ts=${NOW_S};h1=${h1(body, { secret: 'other' })}`)).toBeNull();
    expect(await receive(body, `ts=${NOW_S};h1=${h1(body, { secret: '' })}`, '')).toBeNull();
  });

  it('refuses a timestamp that was not the one signed', async () => {
    expect(await receive(body, `ts=${NOW_S + 1};h1=${h1(body)}`)).toBeNull();
  });

  it.each([
    ['a missing header', null],
    ['an empty header', ''],
    ['no timestamp', `h1=${h1(body)}`],
    ['no signature', `ts=${NOW_S}`],
    ['a timestamp that is not a number', `ts=soon;h1=${h1(body, { ts: 'soon' })}`],
    ['two timestamps', `ts=${NOW_S};ts=${NOW_S};h1=${h1(body)}`],
    ['a short signature', `ts=${NOW_S};h1=${h1(body).slice(2)}`],
    ['a signature that is not hex', `ts=${NOW_S};h1=${'z'.repeat(64)}`],
    ['the wrong separator', `ts=${NOW_S},h1=${h1(body)}`],
  ])('refuses %s', async (_, header) => {
    expect(await receive(body, header)).toBeNull();
  });

  it('allows a timestamp up to the tolerance away, before or after, and no further', async () => {
    const tolerance = PADDLE_TIMESTAMP_TOLERANCE_MS / 1000;
    expect(tolerance).toBe(300);
    const at = (seconds: number) => {
      const ts = String(NOW_S + seconds);
      return receive(body, `ts=${ts};h1=${h1(body, { ts })}`);
    };
    expect(await at(-tolerance)).toEqual([completed]);
    expect(await at(tolerance)).toEqual([completed]);
    expect(await at(-tolerance - 1)).toBeNull();
    expect(await at(tolerance + 1)).toBeNull();
  });

  it('accepts either of two signatures while the secret rotates, but not two wrong ones', async () => {
    const valid = h1(body);
    const other = h1(body, { secret: 'old-secret' });
    expect(await receive(body, `ts=${NOW_S};h1=${other};h1=${valid}`)).toEqual([completed]);
    expect(await receive(body, `ts=${NOW_S};h1=${valid};h1=${other}`)).toEqual([completed]);
    expect(await receive(body, `ts=${NOW_S};h1=${other};h1=${other}`)).toBeNull();
  });
});

describe('Paddle completed transactions', () => {
  it('leaves tax out and takes the discount off', async () => {
    expect(await parse(transaction({}, { subtotal: '1900', discount: '400', tax: '300', total: '1800' }))).toEqual([{ ...completed, amountMinor: 1500 }]);
  });

  it('accepts INR', async () => {
    expect(await parse(transaction({ currency_code: 'INR' }))).toEqual([{ ...completed, currency: 'INR' }]);
  });

  it.each([
    ['a number, not text', { subtotal: 1900 }],
    ['no subtotal', { subtotal: undefined }],
    ['no discount', { discount: undefined }],
    ['an empty subtotal', { subtotal: '' }],
    ['a decimal point', { subtotal: '19.00' }],
    ['a sign', { subtotal: '-1900' }],
    ['a negative discount', { discount: '-100' }],
    ['spaces', { subtotal: ' 1900 ' }],
    ['an exponent', { subtotal: '19e2' }],
    ['nothing left to pay', { discount: '1900' }],
    ['a discount above the price', { discount: '1901' }],
    ['a result too large to be exact', { subtotal: '9007199254740992' }],
  ])('ignores an amount with %s', async (_, totals) => {
    expect(await parse(transaction({}, totals))).toEqual([]);
  });

  it.each([
    ['an unsupported currency', { currency_code: 'EUR' }],
    ['no custom data', { custom_data: null }],
    ['no Purchase ID', { custom_data: {} }],
    ['an empty Purchase ID', { custom_data: { purchaseId: '' } }],
    ['no transaction ID', { id: undefined }],
  ])('ignores a transaction with %s', async (_, change) => {
    expect(await parse(transaction(change))).toEqual([]);
  });
});

describe('Paddle adjustments', () => {
  it.each(['adjustment.created', 'adjustment.updated'])('%s with a full approved refund is a Refund', async (type) => {
    expect(await parse(adjustment({}, type))).toEqual([refunded]);
  });

  it('a pending refund changes nothing until it is approved', async () => {
    expect(await parse(adjustment({ status: 'pending_approval' }, 'adjustment.created'))).toEqual([]);
    expect(await parse(adjustment())).toEqual([refunded]);
  });

  it.each([
    ['partial', 'partial'],
    ['unlabelled', undefined],
  ])('a %s refund changes nothing and logs only the event ID', async (_, type) => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(await parse(adjustment({ type }))).toEqual([]);
    expect(log.mock.calls).toEqual([[JSON.stringify({ msg: 'paddle refund is not marked full', event: 'evt_synthetic_2' })]]);
  });

  it('an approved chargeback is a Refund, whatever its type', async () => {
    expect(await parse(adjustment({ action: 'chargeback', type: undefined }))).toEqual([refunded]);
  });

  it.each(['adjustment.created', 'adjustment.updated'])('%s logs a rejected refund for follow-up', async (type) => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(await parse(adjustment({ status: 'rejected', reason: 'private' }, type))).toEqual([]);
    expect(log.mock.calls).toEqual([[JSON.stringify({ msg: 'paddle refund was rejected', event: refunded.eventId, providerRef: refunded.providerRef })]]);
  });

  it.each([
    ['a rejected chargeback', { action: 'chargeback', status: 'rejected' }],
    ['a pending chargeback', { action: 'chargeback', status: 'pending_approval' }],
    ['a credit', { action: 'credit' }],
    ['a chargeback warning', { action: 'chargeback_warning' }],
    ['a reversed chargeback', { action: 'chargeback_reverse' }],
    ['no transaction ID', { transaction_id: undefined }],
    ['an empty transaction ID', { transaction_id: '' }],
  ])('ignores %s without logging', async (_, change) => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(await parse(adjustment(change))).toEqual([]);
    expect(log).not.toHaveBeenCalled();
  });
});

describe('other signed Paddle bodies', () => {
  it.each([
    ['an unknown event', JSON.stringify({ ...transaction(), event_type: 'transaction.paid' })],
    ['no event ID', JSON.stringify({ ...transaction(), event_id: undefined })],
    ['no data', JSON.stringify({ ...transaction(), data: undefined })],
    ['malformed JSON', '{"event_id":'],
    ['an empty body', ''],
    ['JSON that is not an object', 'null'],
  ])('%s changes nothing', async (_, body) => {
    expect(await receive(body)).toEqual([]);
  });
});
