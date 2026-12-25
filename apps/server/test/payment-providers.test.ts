import type { ServerManifest } from '@hwdojo/content';
import { fixedClock } from '@hwdojo/shared';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { Admin } from '../src/admin/service.ts';
import { Browser, NOW, authApp } from './auth-harness.ts';
import { useTestDatabase } from './test-database.ts';

// Razorpay and Paddle as the server connects them from its settings. Every key is synthetic, and the global
// fetch is replaced, so nothing reaches either provider.
const database = useTestDatabase();
const KEYS = {
  RAZORPAY_KEY_ID: 'rzp_live_synthetic',
  RAZORPAY_KEY_SECRET: 'synthetic-key-secret',
  RAZORPAY_WEBHOOK_SECRET: 'synthetic-razorpay-webhook',
  PADDLE_API_KEY: 'synthetic-api-key',
  PADDLE_WEBHOOK_SECRET: 'synthetic-paddle-webhook',
};
const ROUTED = { PAYMENTS_INR: 'razorpay', PAYMENTS_USD: 'paddle' };
const manifest: ServerManifest = {
  contentSet: 'test', urls: [], paths: [], redirects: [], termsVersion: null, lessons: [], labs: [], checkpoints: {},
  pricing: { placeholder: true, checkoutOpen: true, plans: [{ id: '3m', months: 3, prices: { INR: 149_900, USD: 1_900 } }] },
};

let sent: ReturnType<typeof vi.fn<typeof fetch>>;
let logged: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  sent = vi.fn<typeof fetch>(async () => Response.json({ data: { id: 'txn_synthetic_1', checkout: { url: 'https://checkout.example.test/synthetic' } } }));
  vi.stubGlobal('fetch', sent);
  logged = vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

let n = 0;
async function signedIn(env: Record<string, string>) {
  n += 1;
  const { app } = await authApp(database.current, { manifest, env });
  const browser = new Browser(app, `198.51.100.${n}`);
  const email = `providers-${n}-${Date.now()}@test.hwdojo.com`;
  await browser.signInWithCode(database.current, email);
  return { browser, email };
}
const checkout = (b: Browser, currency: string) => b.fetch('/api/payments/checkout', { method: 'POST', json: { plan: '3m', currency } });

it('answers UNAVAILABLE for a currency whose provider has missing settings', async () => {
  const { browser } = await signedIn(ROUTED);
  for (const currency of ['INR', 'USD']) {
    const res = await checkout(browser, currency);
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ code: 'UNAVAILABLE' });
  }
  expect(sent).not.toHaveBeenCalled();
});

it('takes USD to the Paddle sandbox, and refuses a live Razorpay key before sending anything', async () => {
  const { browser } = await signedIn({ ...KEYS, ...ROUTED });
  expect((await checkout(browser, 'INR')).status).toBe(500);
  expect(sent).not.toHaveBeenCalled();
  expect(await (await checkout(browser, 'USD')).json()).toEqual({ redirectUrl: 'https://checkout.example.test/synthetic' });
  expect(sent.mock.calls.map(([url]) => url)).toEqual(['https://sandbox-api.paddle.com/transactions']);
  for (const secret of Object.values(KEYS)) expect(JSON.stringify(logged.mock.calls)).not.toContain(secret);
});

it("shows no key in the admin's server settings", async () => {
  const { browser, email } = await signedIn({ ...KEYS, ...ROUTED });
  await new Admin(database.current.db, fixedClock(NOW)).bootstrapAdmin(email);
  // Roles are read from the session, so sign in again after becoming an Admin.
  await browser.signInWithCode(database.current, email);
  const res = await browser.fetch('/api/admin/settings');
  expect(res.status).toBe(200);
  const body = await res.text();
  expect(JSON.parse(body)).toMatchObject({ server: expect.arrayContaining([{ name: 'paymentsINR', value: 'razorpay', source: 'env' }]) });
  for (const secret of Object.values(KEYS)) expect(body).not.toContain(secret);
});
