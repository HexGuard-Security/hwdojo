import { createHmac } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { RAZORPAY_EVENT_ID_HEADER, RAZORPAY_SIGNATURE_HEADER } from './razorpay-webhook.ts';
import { razorpayProvider } from './razorpay.ts';

// Every key, ID, answer and webhook here is synthetic: written by hand, never recorded from Razorpay.
// The details are tested with the client and the webhook reader; test/razorpay.test.ts adds the database.
const WEBHOOK_SECRET = 'synthetic-webhook-secret';
const price = { amountMinor: 149_900, currency: 'INR' as const };

const connect = (answer: object, webhookSecret = WEBHOOK_SECRET) => {
  const fetch = vi.fn<typeof globalThis.fetch>(async () => Response.json(answer));
  const provider = razorpayProvider({ keyId: 'rzp_test_synthetic', keySecret: 'synthetic-key-secret', mode: 'test', returnUrl: 'https://site.example.test/account', webhookSecret, fetch });
  return { fetch, provider };
};

const syntheticWebhook = (event: string, change: object, secret = WEBHOOK_SECRET) => {
  const body = JSON.stringify({ event, payload: { payment: { entity: { id: 'pay_synthetic_1', amount: 149_900, currency: 'INR', notes: { purchaseId: 'pur_1' }, ...change } } } });
  const signature = createHmac('sha256', secret).update(body).digest('hex');
  return new Request('https://site.example.test/', { method: 'POST', headers: { [RAZORPAY_SIGNATURE_HEADER]: signature, [RAZORPAY_EVENT_ID_HEADER]: 'evt_1' }, body });
};

describe('the Razorpay adapter', () => {
  it('offers checkout, webhooks and refunds, but no Receipts yet', () => {
    const { provider } = connect({});
    expect(provider.id).toBe('razorpay');
    expect(Object.keys(provider).sort()).toEqual(['createCheckout', 'id', 'parseWebhook', 'refund']);
  });

  it('starts a checkout with the settings it was given', async () => {
    const { fetch, provider } = connect({ id: 'plink_synthetic_1', short_url: 'https://checkout.example.test/synthetic' });
    const account = { id: 'acc_1', email: 'synthetic.buyer@example.test' };
    expect(await provider.createCheckout({ purchaseId: 'pur_1', plan: '3m', months: 3, ...price, account })).toEqual({ redirectUrl: 'https://checkout.example.test/synthetic' });
    expect(fetch).toHaveBeenCalledTimes(1);
    const [url, init] = fetch.mock.calls[0]!;
    expect(url).toBe('https://api.razorpay.com/v1/payment_links');
    expect(JSON.parse(String(init!.body))).toMatchObject({ notes: { purchaseId: 'pur_1' }, callback_url: 'https://site.example.test/account' });
  });

  it('asks for a refund of the payment', async () => {
    const { fetch, provider } = connect({ id: 'rfnd_synthetic_1', status: 'pending' });
    await provider.refund!({ purchaseId: 'pur_1', providerRef: 'pay_synthetic_1', ...price, reason: 'Bought by mistake' });
    expect(fetch.mock.calls.map(([url]) => url)).toEqual(['https://api.razorpay.com/v1/payments/pay_synthetic_1/refund']);
  });

  it('reads webhooks signed with the webhook secret, not the key secret', async () => {
    const { provider } = connect({});
    const refund = { eventId: 'evt_1', type: 'refund', purchaseId: 'pur_1', providerRef: 'pay_synthetic_1' };
    expect(await provider.parseWebhook(syntheticWebhook('payment.captured', {}))).toEqual([{ ...refund, type: 'purchase-completed', ...price }]);
    expect(await provider.parseWebhook(syntheticWebhook('refund.processed', { refund_status: 'full', amount_refunded: 149_900 }))).toEqual([refund]);
    expect(await provider.parseWebhook(syntheticWebhook('payment.dispute.lost', {}))).toEqual([refund]);
    expect(await provider.parseWebhook(syntheticWebhook('payment.captured', {}, 'synthetic-key-secret'))).toBeNull();
  });

  it('refuses every webhook while the webhook secret is empty', async () => {
    const { provider } = connect({}, '');
    expect(await provider.parseWebhook(syntheticWebhook('payment.captured', {}, ''))).toBeNull();
  });
});
