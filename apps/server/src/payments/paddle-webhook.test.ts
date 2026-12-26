import { createHmac } from 'node:crypto';
import { fixedClock } from '@hwdojo/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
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

let log: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  log = vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
  vi.restoreAllMocks();
});

describe('Paddle webhook signature', () => {
  const body = JSON.stringify(transaction());

  it('accepts a valid signature', async () => {
    expect(await receive(body)).toEqual([completed]);
    expect(log).not.toHaveBeenCalled();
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
  const unreadable = { msg: 'paddle payment could not be read', event: 'evt_synthetic_1' };
  const logged = () => log.mock.calls.map(([line]: unknown[]) => JSON.parse(String(line)) as unknown);

  it('leaves tax out and takes the discount off', async () => {
    expect(await parse(transaction({}, { subtotal: '1900', discount: '400', tax: '300', total: '1800' }))).toEqual([{ ...completed, amountMinor: 1500 }]);
    expect(log).not.toHaveBeenCalled();
  });

  it('accepts INR', async () => {
    expect(await parse(transaction({ currency_code: 'INR' }))).toEqual([{ ...completed, currency: 'INR' }]);
    expect(log).not.toHaveBeenCalled();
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
  ])('gives nothing for an amount with %s, and logs only the event and transaction IDs', async (_, totals) => {
    expect(await parse(transaction({}, totals))).toEqual([]);
    expect(logged()).toEqual([{ ...unreadable, providerRef: 'txn_synthetic_1' }]);
  });

  it.each([
    ['an unsupported currency', { currency_code: 'EUR' }],
    ['null custom data', { custom_data: null }],
    ['no custom data', { custom_data: undefined }],
    ['no Purchase ID', { custom_data: {} }],
    ['an empty Purchase ID', { custom_data: { purchaseId: '' } }],
  ])('gives nothing for a transaction with %s, and logs only the event and transaction IDs', async (_, change) => {
    expect(await parse(transaction(change))).toEqual([]);
    expect(logged()).toEqual([{ ...unreadable, providerRef: 'txn_synthetic_1' }]);
  });

  it.each([
    ['no transaction ID', transaction({ id: undefined })],
    ['an empty transaction ID', transaction({ id: '' })],
    ['a transaction ID that is not text', transaction({ id: 42 })],
    ['no transaction ID and no Purchase ID', transaction({ id: undefined, custom_data: {} })],
    ['null data', { ...transaction(), data: null }],
  ])('gives nothing for %s, and logs just the event ID', async (_, event) => {
    expect(await parse(event)).toEqual([]);
    expect(logged()).toEqual([unreadable]);
  });

  it.each([
    ['with', 'txn_synthetic_1', { ...unreadable, providerRef: 'txn_synthetic_1' }],
    ['without', undefined, unreadable],
  ])('keeps private values out of the log, %s a transaction ID', async (_, id, line) => {
    const change = { id, currency_code: 'private-currency', custom_data: { purchaseId: 42, note: 'private-note' }, customer: { email: 'private@example.test' } };
    expect(await parse(transaction(change, { subtotal: 'private-amount' }))).toEqual([]);
    expect(logged()).toEqual([line]);
    expect(JSON.stringify(log.mock.calls)).not.toContain('private');
  });

  it('logs nothing for an unreadable payment with a bad signature, or for an event it ignores', async () => {
    const event = transaction({ currency_code: 'EUR' });
    expect(await receive(JSON.stringify(event), `ts=${NOW_S};h1=${h1('other')}`)).toBeNull();
    expect(await parse({ ...event, event_type: 'transaction.paid' })).toEqual([]);
    expect(log).not.toHaveBeenCalled();
  });
});

describe('Paddle adjustments', () => {
  const unreadable = { msg: 'paddle adjustment could not be read', event: 'evt_synthetic_2' };
  const withRef = { ...unreadable, providerRef: 'txn_synthetic_1' };

  it.each(['adjustment.created', 'adjustment.updated'])('%s with a full approved refund is a Refund', async (type) => {
    expect(await parse(adjustment({}, type))).toEqual([refunded]);
    expect(log).not.toHaveBeenCalled();
  });

  it('a pending refund changes nothing until it is approved', async () => {
    expect(await parse(adjustment({ status: 'pending_approval' }, 'adjustment.created'))).toEqual([]);
    expect(await parse(adjustment())).toEqual([refunded]);
    expect(log).not.toHaveBeenCalled();
  });

  it.each([
    ['partial', 'partial'],
    ['unlabelled', undefined],
  ])('a %s refund changes nothing and logs only the event and transaction IDs', async (_, type) => {
    expect(await parse(adjustment({ type }))).toEqual([]);
    expect(log.mock.calls).toEqual([[JSON.stringify({ msg: 'paddle refund is not marked full', event: refunded.eventId, providerRef: refunded.providerRef })]]);
  });

  it('an approved chargeback is a Refund, whatever its type', async () => {
    expect(await parse(adjustment({ action: 'chargeback', type: undefined }))).toEqual([refunded]);
    expect(log).not.toHaveBeenCalled();
  });

  it.each(['adjustment.created', 'adjustment.updated'])('%s logs a rejected refund for follow-up', async (type) => {
    expect(await parse(adjustment({ status: 'rejected', reason: 'private' }, type))).toEqual([]);
    expect(log.mock.calls).toEqual([[JSON.stringify({ msg: 'paddle refund was rejected', event: refunded.eventId, providerRef: refunded.providerRef })]]);
  });

  it.each(['adjustment.created', 'adjustment.updated'])('%s logs an approved chargeback reversal for follow-up, whatever its type', async (type) => {
    expect(await parse(adjustment({ action: 'chargeback_reverse' }, type))).toEqual([]);
    expect(await parse(adjustment({ action: 'chargeback_reverse', type: undefined }, type))).toEqual([]);
    const line = JSON.stringify({ msg: 'paddle chargeback was reversed', event: refunded.eventId, providerRef: refunded.providerRef });
    expect(log.mock.calls).toEqual([[line], [line]]);
  });

  it.each([
    ['a rejected chargeback', { action: 'chargeback', status: 'rejected' }],
    ['a pending chargeback', { action: 'chargeback', status: 'pending_approval' }],
    ['a credit', { action: 'credit' }],
    ['a chargeback warning', { action: 'chargeback_warning' }],
    ['a pending chargeback reversal', { action: 'chargeback_reverse', status: 'pending_approval' }],
    ['a rejected chargeback reversal', { action: 'chargeback_reverse', status: 'rejected' }],
    ['a pending refund', { status: 'pending_approval' }],
  ])('ignores %s without logging', async (_, change) => {
    expect(await parse(adjustment(change))).toEqual([]);
    expect(await parse(adjustment({ ...change, transaction_id: undefined }))).toEqual([]);
    expect(log).not.toHaveBeenCalled();
  });

  describe.each([
    ['an approved refund', {}],
    ['an approved partial refund', { type: 'partial' }],
    ['an approved chargeback', { action: 'chargeback' }],
    ['an approved chargeback reversal', { action: 'chargeback_reverse' }],
    ['a rejected refund', { status: 'rejected' }],
  ])('%s', (_, change) => {
    it.each([
      ['no transaction ID', undefined],
      ['an empty transaction ID', ''],
      ['a transaction ID that is not text', 42],
    ])('with %s changes nothing and logs just the event ID', async (_, transaction_id) => {
      expect(await parse(adjustment({ ...change, transaction_id }))).toEqual([]);
      expect(log.mock.calls).toEqual([[JSON.stringify(unreadable)]]);
    });
  });

  it('a one-character transaction ID is enough', async () => {
    expect(await parse(adjustment({ transaction_id: 't' }))).toEqual([{ ...refunded, providerRef: 't' }]);
    expect(log).not.toHaveBeenCalled();
  });

  it.each([
    ['no status', { status: undefined }],
    ['an empty status', { status: '' }],
    ['a status that is not text', { status: 42 }],
    ['no action', { action: undefined }],
    ['an empty action', { action: '' }],
    ['an action that is not text', { action: ['refund'] }],
    ['no status on a credit', { action: 'credit', status: undefined }],
    ['no action while pending', { action: undefined, status: 'pending_approval' }],
  ])('an adjustment with %s changes nothing and logs the event ID and any transaction ID', async (_, change) => {
    expect(await parse(adjustment(change))).toEqual([]);
    expect(await parse(adjustment({ ...change, transaction_id: '' }))).toEqual([]);
    expect(log.mock.calls).toEqual([[JSON.stringify(withRef)], [JSON.stringify(unreadable)]]);
  });

  it.each([
    ['null', null],
    ['missing', undefined],
    ['a list', []],
  ])('an adjustment whose data is %s changes nothing and logs just the event ID', async (_, data) => {
    expect(await parse({ ...adjustment(), data })).toEqual([]);
    expect(log.mock.calls).toEqual([[JSON.stringify(unreadable)]]);
  });

  it.each([
    ['no transaction ID', { transaction_id: undefined }, unreadable],
    ['a transaction ID that is not text', { transaction_id: { note: 'private-id' } }, unreadable],
    ['an unreadable status and action', { status: ['private-status'], action: { note: 'private-action' } }, withRef],
    ['a refund not marked full', {}, { ...withRef, msg: 'paddle refund is not marked full' }],
    ['a chargeback reversal', { action: 'chargeback_reverse' }, { ...withRef, msg: 'paddle chargeback was reversed' }],
    ['a chargeback reversal and no transaction ID', { action: 'chargeback_reverse', transaction_id: undefined }, unreadable],
  ])('keeps private values out of the log with %s', async (_, change, line) => {
    const personal = { id: 'private-adjustment', type: 'private-type', reason: 'private-reason', note: 'private-note', email: 'private@example.test', totals: { total: 'private-amount' } };
    expect(await parse(adjustment({ ...personal, ...change }))).toEqual([]);
    expect(log.mock.calls).toEqual([[JSON.stringify(line)]]);
    expect(JSON.stringify(log.mock.calls)).not.toContain('private');
  });

  it.each([
    ['no transaction ID', { transaction_id: undefined }],
    ['no status', { status: undefined }],
    ['a partial type', { type: 'partial' }],
    ['a reversed chargeback', { action: 'chargeback_reverse' }],
  ])('logs nothing for an adjustment with %s and a bad signature', async (_, change) => {
    expect(await receive(JSON.stringify(adjustment(change)), `ts=${NOW_S};h1=${h1('other')}`)).toBeNull();
    expect(log).not.toHaveBeenCalled();
  });
});

describe('other signed Paddle bodies', () => {
  it.each([
    ['an unknown event', JSON.stringify({ ...transaction(), event_type: 'transaction.paid' })],
    ['no event ID', JSON.stringify({ ...transaction(), event_id: undefined })],
    ['a transaction with no data', JSON.stringify({ ...transaction(), data: undefined })],
    ['malformed JSON', '{"event_id":'],
    ['an empty body', ''],
    ['JSON that is not an object', 'null'],
  ])('%s changes nothing and logs nothing', async (_, body) => {
    expect(await receive(body)).toEqual([]);
    expect(log).not.toHaveBeenCalled();
  });
});
