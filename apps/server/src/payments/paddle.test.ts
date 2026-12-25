import { createHmac } from 'node:crypto';
import { fixedClock } from '@hwdojo/shared';
import { describe, expect, it, vi } from 'vitest';
import { PADDLE_SIGNATURE_HEADER, PADDLE_TIMESTAMP_TOLERANCE_MS } from './paddle-webhook.ts';
import { paddleProvider } from './paddle.ts';

// Every key, ID, answer and webhook here is synthetic: written by hand, never recorded from Paddle.
// The details are tested with the client and the webhook reader; test/paddle.test.ts adds the database.
const NOW = new Date('2026-12-01T10:00:00Z');
const API_KEY = 'synthetic-api-key';
const WEBHOOK_SECRET = 'synthetic-webhook-secret';
const price = { amountMinor: 1_900, currency: 'USD' as const };

const connect = (answer: object, { webhookSecret = WEBHOOK_SECRET, now = NOW } = {}) => {
  const fetch = vi.fn<typeof globalThis.fetch>(async () => Response.json(answer));
  return { fetch, provider: paddleProvider({ apiKey: API_KEY, environment: 'sandbox', fetch, webhookSecret, clock: fixedClock(now) }) };
};

const syntheticWebhook = (event_type: string, data: object, secret = WEBHOOK_SECRET) => {
  const body = JSON.stringify({ event_id: 'evt_1', event_type, data });
  const ts = NOW.getTime() / 1000;
  const h1 = createHmac('sha256', secret).update(`${ts}:${body}`).digest('hex');
  return new Request('https://site.example.test/', { method: 'POST', headers: { [PADDLE_SIGNATURE_HEADER]: `ts=${ts};h1=${h1}` }, body });
};
const completed = (secret?: string) =>
  syntheticWebhook(
    'transaction.completed',
    { id: 'txn_synthetic_1', currency_code: 'USD', custom_data: { purchaseId: 'pur_1' }, details: { totals: { subtotal: '1900', discount: '0', tax: '380', total: '2280' } } },
    secret,
  );

describe('the Paddle adapter', () => {
  it('offers checkout, webhooks and refunds, but no Receipts', () => {
    const { provider } = connect({});
    expect(provider.id).toBe('paddle');
    expect(Object.keys(provider).sort()).toEqual(['createCheckout', 'id', 'parseWebhook', 'refund']);
  });

  it('starts a checkout with the settings it was given', async () => {
    const { fetch, provider } = connect({ data: { id: 'txn_synthetic_1', checkout: { url: 'https://checkout.example.test/synthetic' } } });
    const account = { id: 'acc_1', email: 'synthetic.buyer@example.test' };
    expect(await provider.createCheckout({ purchaseId: 'pur_1', plan: '3m', months: 3, ...price, account })).toEqual({ redirectUrl: 'https://checkout.example.test/synthetic' });
    expect(fetch).toHaveBeenCalledTimes(1);
    const [url, init] = fetch.mock.calls[0]!;
    expect(url).toBe('https://sandbox-api.paddle.com/transactions');
    expect(init!.headers).toMatchObject({ Authorization: `Bearer ${API_KEY}` });
    expect(JSON.parse(String(init!.body))).toMatchObject({ custom_data: { purchaseId: 'pur_1' } });
  });

  it('asks for a refund of the payment', async () => {
    const { fetch, provider } = connect({ data: { id: 'adj_synthetic_1', status: 'pending_approval' } });
    await provider.refund!({ purchaseId: 'pur_1', providerRef: 'txn_synthetic_1', ...price, reason: 'Bought by mistake' });
    expect(fetch).toHaveBeenCalledTimes(1);
    const [url, init] = fetch.mock.calls[0]!;
    expect(url).toBe('https://sandbox-api.paddle.com/adjustments');
    expect(JSON.parse(String(init!.body))).toMatchObject({ transaction_id: 'txn_synthetic_1' });
  });

  it('reads webhooks signed with the webhook secret, not the API key', async () => {
    const { provider } = connect({});
    expect(await provider.parseWebhook(completed())).toEqual([{ eventId: 'evt_1', type: 'purchase-completed', purchaseId: 'pur_1', providerRef: 'txn_synthetic_1', ...price }]);
    const adjustment = { transaction_id: 'txn_synthetic_1', action: 'refund', type: 'full', status: 'approved' };
    expect(await provider.parseWebhook(syntheticWebhook('adjustment.updated', adjustment))).toEqual([{ eventId: 'evt_1', type: 'refund', providerRef: 'txn_synthetic_1' }]);
    expect(await provider.parseWebhook(completed(API_KEY))).toBeNull();
  });

  it('judges the timestamp by the clock it was given', async () => {
    const { provider } = connect({}, { now: new Date(NOW.getTime() + PADDLE_TIMESTAMP_TOLERANCE_MS + 1_000) });
    expect(await provider.parseWebhook(completed())).toBeNull();
  });

  it('refuses every webhook while the webhook secret is empty', async () => {
    const { provider } = connect({}, { webhookSecret: '' });
    expect(await provider.parseWebhook(completed(''))).toBeNull();
  });
});
