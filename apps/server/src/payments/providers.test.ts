import { createHmac } from 'node:crypto';
import { fixedClock } from '@hwdojo/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { loadConfig } from '../config.ts';
import { PADDLE_SIGNATURE_HEADER } from './paddle-webhook.ts';
import { paymentProviders } from './providers.ts';

// Every key and answer here is synthetic, and fetch is a fake: nothing reaches Razorpay or Paddle.
const NOW = new Date('2026-12-01T10:00:00Z');
const RAZORPAY = { RAZORPAY_KEY_ID: 'rzp_test_synthetic', RAZORPAY_KEY_SECRET: 'synthetic-key-secret', RAZORPAY_WEBHOOK_SECRET: 'synthetic-razorpay-webhook' };
const PADDLE = { PADDLE_API_KEY: 'synthetic-api-key', PADDLE_WEBHOOK_SECRET: 'synthetic-paddle-webhook' };
const SECRETS = Object.values({ ...RAZORPAY, ...PADDLE });
const ROUTED = { PAYMENTS_INR: 'razorpay', PAYMENTS_USD: 'paddle' };
const DEPLOYED = {
  DATABASE_URL: 'postgres://unused',
  BASE_URL: 'https://staging.example.test',
  TURNSTILE_SECRET: 'synthetic-turnstile',
  AUTH_SECRET: 'synthetic-auth-secret',
  FLAG_KEY: 'synthetic-flag-key',
  RESEND_API_KEY: 'synthetic-resend-key',
};

const request = { purchaseId: 'pur_1', plan: '3m', months: 3, account: { id: 'acc_1', email: 'synthetic.buyer@example.test' } };
const INR = { ...request, currency: 'INR' as const, amountMinor: 149_900 };
const USD = { ...request, currency: 'USD' as const, amountMinor: 1_900 };

function connect(env: Record<string, string>, answer: object = {}) {
  const fetch = vi.fn<typeof globalThis.fetch>(async () => Response.json(answer));
  const providers = paymentProviders(loadConfig({ APP_ENV: 'staging', ...DEPLOYED, ...env }), fixedClock(NOW), fetch);
  return { fetch, ids: providers.map((p) => p.id), provider: (id: string) => providers.find((p) => p.id === id)! };
}

const without = (env: Record<string, string>, name: string) => Object.fromEntries(Object.entries(env).filter(([key]) => key !== name));

let logged: ReturnType<typeof vi.spyOn>[];
beforeEach(() => {
  logged = (['log', 'info', 'warn', 'error'] as const).map((level) => vi.spyOn(console, level).mockImplementation(() => {}));
});
afterEach(() => vi.restoreAllMocks());
const lines = () => logged.flatMap((spy) => spy.mock.calls.map((call: unknown[]) => call.map(String).join(' ')));

describe('payment providers on staging', () => {
  it('is the fake alone by default, even with every key set', () => {
    expect(connect({}).ids).toEqual(['fake']);
    expect(connect({ ...RAZORPAY, ...PADDLE }).ids).toEqual(['fake']);
    expect(lines()).toEqual([]);
  });

  it('adds each adapter a currency is routed to, once', () => {
    expect(connect({ ...RAZORPAY, ...PADDLE, ...ROUTED }).ids).toEqual(['fake', 'razorpay', 'paddle']);
    expect(connect({ ...RAZORPAY, ...PADDLE, PAYMENTS_INR: 'razorpay' }).ids).toEqual(['fake', 'razorpay']);
    expect(connect({ ...RAZORPAY, ...PADDLE, PAYMENTS_INR: 'paddle', PAYMENTS_USD: 'paddle' }).ids).toEqual(['fake', 'paddle']);
    expect(lines()).toEqual([]);
  });

  it.each([
    ...Object.keys(RAZORPAY).map((name) => ({ name, absent: 'razorpay', left: ['fake', 'paddle'] })),
    ...Object.keys(PADDLE).map((name) => ({ name, absent: 'paddle', left: ['fake', 'razorpay'] })),
  ])('leaves out $absent without $name, and logs that name but no value', ({ name, absent, left }) => {
    const all = { ...RAZORPAY, ...PADDLE, ...ROUTED };
    for (const env of [without(all, name), { ...all, [name]: '' }]) {
      logged.forEach((spy) => spy.mockClear());
      expect(connect(env).ids).toEqual(left);
      expect(lines()).toEqual([JSON.stringify({ msg: 'payment provider settings missing', provider: absent, missing: [name] })]);
      for (const secret of SECRETS) expect(lines().join()).not.toContain(secret);
    }
  });

  it('logs one line for a provider that both currencies need', () => {
    expect(connect({ PAYMENTS_INR: 'paddle', PAYMENTS_USD: 'paddle' }).ids).toEqual(['fake']);
    expect(lines()).toEqual([JSON.stringify({ msg: 'payment provider settings missing', provider: 'paddle', missing: Object.keys(PADDLE) })]);
  });

  it('starts a Razorpay checkout that returns to the Account page', async () => {
    const { fetch, provider } = connect({ ...RAZORPAY, ...ROUTED }, { id: 'plink_synthetic_1', short_url: 'https://checkout.example.test/synthetic' });
    expect(await provider('razorpay').createCheckout(INR)).toEqual({ redirectUrl: 'https://checkout.example.test/synthetic' });
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(JSON.parse(String(fetch.mock.calls[0]![1]!.body))).toMatchObject({ callback_url: 'https://staging.example.test/account?purchase=complete' });
  });

  it('refuses a live Razorpay key without sending anything', async () => {
    const { fetch, provider } = connect({ ...RAZORPAY, ...ROUTED, RAZORPAY_KEY_ID: 'rzp_live_synthetic' });
    await expect(provider('razorpay').createCheckout(INR)).rejects.toMatchObject({ code: 'INVALID_REQUEST', message: 'The Razorpay key ID is not a test mode key' });
    await expect(provider('razorpay').refund!({ ...INR, providerRef: 'pay_synthetic_1', reason: 'Bought by mistake' })).rejects.toMatchObject({ code: 'INVALID_REQUEST' });
    expect(fetch).not.toHaveBeenCalled();
  });

  it('sends Paddle requests to the sandbox', async () => {
    const { fetch, provider } = connect({ ...PADDLE, ...ROUTED }, { data: { id: 'txn_synthetic_1', checkout: { url: 'https://checkout.example.test/synthetic' } } });
    await provider('paddle').createCheckout(USD);
    expect(fetch.mock.calls.map(([url]) => url)).toEqual(['https://sandbox-api.paddle.com/transactions']);
  });

  it("judges Paddle webhooks by the server's clock and the webhook secret", async () => {
    const { provider } = connect({ ...PADDLE, ...ROUTED });
    const signed = (ts: number) => {
      const body = JSON.stringify({ event_id: 'evt_1', event_type: 'synthetic.ignored', data: {} });
      const h1 = createHmac('sha256', PADDLE.PADDLE_WEBHOOK_SECRET).update(`${ts}:${body}`).digest('hex');
      return new Request('https://staging.example.test/', { method: 'POST', headers: { [PADDLE_SIGNATURE_HEADER]: `ts=${ts};h1=${h1}` }, body });
    };
    expect(await provider('paddle').parseWebhook(signed(NOW.getTime() / 1000))).toEqual([]);
    expect(await provider('paddle').parseWebhook(signed(NOW.getTime() / 1000 + 3_600))).toBeNull();
  });
});

describe('payment providers in production', () => {
  it('are none, with nothing logged, whatever is set', () => {
    expect(connect({ APP_ENV: 'production', ...RAZORPAY, ...PADDLE, ...ROUTED }).ids).toEqual([]);
    expect(connect({ APP_ENV: 'production', ...ROUTED }).ids).toEqual([]);
    expect(connect({ APP_ENV: 'production' }).ids).toEqual([]);
    expect(lines()).toEqual([]);
  });
});
