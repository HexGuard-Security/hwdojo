import type { ServerManifest } from '@hwdojo/content';
import { eq } from 'drizzle-orm';
import { describe, expect, it, vi } from 'vitest';
import { latestEmail } from '../src/email/sink.ts';
import { FAKE_SIGNATURE_HEADER, signFake } from '../src/payments/fake.ts';
import { passEntries, purchases, users } from '../src/schema.ts';
import { Browser, NOW, authApp } from './auth-harness.ts';
import { useTestDatabase } from './test-database.ts';

const database = useTestDatabase();
const SECRET = 'development-only-fake-payments-secret';

const paidLab = {
  slug: 'fixture-paid-lab',
  status: 'published' as const,
  access: 'paid' as const,
  board: 'hwdojo-cam',
  firmware: 'fixtures/labs/fixture-paid-lab/firmware/image.hex',
  flag: { word: 'paid', length: 29, encoding: 'xor8:0x5A', version: 1 },
  steps: [{ slug: 'unlock', title: 'Unlock', html: '<p>x</p>', hints: [] }],
  checksJs: "export default { unlock: (b) => b.flagAccepted };",
};
const manifest: ServerManifest = {
  contentSet: 'test',
  urls: [], paths: [], redirects: [], termsVersion: null,
  lessons: [],
  checkpoints: {},
  labs: [paidLab, { ...paidLab, slug: 'free-lab', access: 'free' }],
  pricing: {
    placeholder: true,
    checkoutOpen: true,
    plans: [
      { id: '3m', months: 3, prices: { INR: 149_900, USD: 1_900 } },
      { id: '12m', months: 12, prices: { INR: 399_900, USD: 4_900 } },
    ],
  },
};

let n = 0;
async function learner(env?: Record<string, string>) {
  n += 1;
  const { app } = await authApp(database.current, { manifest, ...(env ? { env } : {}) });
  const browser = new Browser(app, `192.0.2.${100 + n}`);
  const email = `pay-${n}-${Date.now()}@test.hwdojo.com`;
  await browser.signInWithCode(database.current, email);
  const [row] = await database.current.db.select({ id: users.id }).from(users).where(eq(users.email, email));
  return { app, browser, email, id: row?.id ?? '' };
}

const checkout = (b: Browser, plan: string, currency: string) => b.fetch('/api/payments/checkout', { method: 'POST', json: { plan, currency } });
async function buy(b: Browser, plan = '3m', currency = 'INR') {
  const res = await checkout(b, plan, currency);
  const { redirectUrl } = (await res.json()) as { redirectUrl: string };
  const purchaseId = redirectUrl.split('/').at(-1) ?? '';
  const paid = await b.fetch('/api/payments/fake/pay', {
    method: 'POST',
    body: new URLSearchParams({ purchase: purchaseId }),
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
  });
  expect(paid.status).toBe(303);
  return purchaseId;
}
const pass = async (b: Browser) => (await (await b.fetch('/api/account/pass')).json()) as { endsAt: string | null; active: boolean; history: { kind: string }[] };
function webhook(b: Browser, event: object, secret = SECRET) {
  const body = JSON.stringify(event);
  return b.fetch('/api/webhooks/fake', { method: 'POST', body, headers: { [FAKE_SIGNATURE_HEADER]: signFake(secret, body), 'content-type': 'application/json' } });
}

describe('buying a Pass', () => {
  it('a completed Purchase adds 3 months, emails the new end date, and shows in the Account', async () => {
    const { browser, email } = await learner();
    expect((await pass(browser)).endsAt).toBeNull();
    await buy(browser);
    const p = await pass(browser);
    expect(p).toMatchObject({ endsAt: '2027-03-01T10:00:00.000Z', active: true });
    expect(p.history).toEqual([expect.objectContaining({ kind: 'purchase', months: 3, plan: '3m', currency: 'INR', amountMinor: 149_900, provider: 'fake' })]);
    const mail = await latestEmail(database.current.db, email, 'purchase-confirmation');
    expect(mail?.text).toContain('Your Pass now runs until 1 Mar 2027.');
    expect(mail?.text).toContain('₹1,499');
  });

  it("a USD Purchase through the fake provider doesn't mention Paddle's invoice: the provider decides, not the currency", async () => {
    const { browser, email } = await learner();
    await buy(browser, '12m', 'USD');
    const mail = await latestEmail(database.current.db, email, 'purchase-confirmation');
    expect(mail?.text).toContain('Your Pass now runs until');
    for (const part of [mail?.text, mail?.html]) expect(part).not.toMatch(/paddle|invoice/i);
  });

  it('buying again while the Pass is current extends it from its end', async () => {
    const { browser } = await learner();
    await buy(browser, '3m');
    await buy(browser, '12m', 'USD');
    expect((await pass(browser)).endsAt).toBe('2028-03-01T10:00:00.000Z');
  });

  it('needs a known plan, and a provider for the currency', async () => {
    const { browser } = await learner();
    expect((await checkout(browser, '5y', 'INR')).status).toBe(400);
    const off = await learner({ PAYMENTS_INR: 'off' });
    const res = await checkout(off.browser, '3m', 'INR');
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ code: 'UNAVAILABLE' });
  });

  it('with checkout closed in Settings (#164), nothing can be bought even with a provider', async () => {
    n += 1;
    const { app } = await authApp(database.current, { manifest: { ...manifest, pricing: { ...manifest.pricing, checkoutOpen: false } } });
    const browser = new Browser(app, `192.0.2.${100 + n}`);
    await browser.signInWithCode(database.current, `pay-closed-${n}-${Date.now()}@test.hwdojo.com`);
    const res = await checkout(browser, '3m', 'INR');
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ code: 'UNAVAILABLE' });
  });

  it('needs a signed-in Account and our own origin', async () => {
    const { app } = await authApp(database.current, { manifest });
    expect((await checkout(new Browser(app), '3m', 'INR')).status).toBe(401);
    const { browser } = await learner();
    const res = await browser.fetch('/api/payments/checkout', { method: 'POST', json: { plan: '3m', currency: 'INR' }, headers: { origin: 'https://evil.example' } });
    expect(res.status).toBe(403);
  });

  it("can't pay someone else's Purchase through the fake checkout", async () => {
    const a = await learner();
    const res = await checkout(a.browser, '3m', 'INR');
    const purchaseId = ((await res.json()) as { redirectUrl: string }).redirectUrl.split('/').at(-1) ?? '';
    const b = await learner();
    const paid = await b.browser.fetch('/api/payments/fake/pay', {
      method: 'POST',
      body: new URLSearchParams({ purchase: purchaseId }),
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
    });
    expect(paid.status).toBe(404);
    expect((await pass(a.browser)).endsAt).toBeNull();
  });
});

describe('webhooks', () => {
  it('apply each event once (idempotent by event id)', async () => {
    const { browser, id } = await learner();
    const res = await checkout(browser, '3m', 'INR');
    const purchaseId = ((await res.json()) as { redirectUrl: string }).redirectUrl.split('/').at(-1) ?? '';
    const event = { eventId: `evt-${Date.now()}`, type: 'purchase-completed', purchaseId, providerRef: 'ref-1', amountMinor: 149_900, currency: 'INR' };
    expect((await webhook(browser, event)).status).toBe(200);
    expect((await webhook(browser, event)).status).toBe(200);
    expect(await database.current.db.select().from(passEntries).where(eq(passEntries.userId, id))).toHaveLength(1);
  });

  it('reject a bad signature and change nothing', async () => {
    const { browser, id } = await learner();
    const res = await checkout(browser, '3m', 'INR');
    const purchaseId = ((await res.json()) as { redirectUrl: string }).redirectUrl.split('/').at(-1) ?? '';
    const forged = await webhook(browser, { eventId: 'evt-x', type: 'purchase-completed', purchaseId, providerRef: 'r', amountMinor: 149_900, currency: 'INR' }, 'wrong-secret');
    expect(forged.status).toBe(400);
    expect(await database.current.db.select().from(passEntries).where(eq(passEntries.userId, id))).toEqual([]);
    expect((await webhook(browser, {})).status).toBe(200); // a signed but empty event changes nothing either
    expect((await browser.fetch('/api/webhooks/nope', { method: 'POST', body: '{}' })).status).toBe(404);
  });

  it.each([
    { wrong: 'amount', price: { amountMinor: 149_900, currency: 'INR' }, received: { amountMinor: 149_899, currency: 'INR' } },
    { wrong: 'currency', price: { amountMinor: 1_900, currency: 'USD' }, received: { amountMinor: 1_900, currency: 'INR' } },
  ])('a payment with the wrong $wrong changes nothing and is logged; a correct one then gives the time once', async ({ price, received }) => {
    const { browser, email, id } = await learner();
    const res = await checkout(browser, '3m', price.currency);
    const purchaseId = ((await res.json()) as { redirectUrl: string }).redirectUrl.split('/').at(-1) ?? '';
    const stored = async () => (await database.current.db.select().from(purchases).where(eq(purchases.id, purchaseId)))[0];
    const entries = () => database.current.db.select().from(passEntries).where(eq(passEntries.userId, id));
    const before = await stored();
    expect(before).toMatchObject({ status: 'pending', ...price });

    const wrong = { eventId: `wrong-${purchaseId}`, type: 'purchase-completed', purchaseId, providerRef: 'ref-wrong', ...received };
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      expect((await webhook(browser, wrong)).status).toBe(200); // so the provider stops retrying
      expect((await webhook(browser, wrong)).status).toBe(200);
      // One line for both deliveries, with nothing that identifies the Learner.
      expect(logged.mock.calls.map(([line]) => JSON.parse(String(line)) as unknown)).toEqual([
        { msg: 'payment does not match purchase', provider: 'fake', event: wrong.eventId, purchase: purchaseId, expected: price, received },
      ]);
    } finally {
      logged.mockRestore();
    }
    expect(await stored()).toEqual(before);
    expect(await entries()).toEqual([]);
    expect(await latestEmail(database.current.db, email, 'purchase-confirmation')).toBeFalsy();

    const right = { ...wrong, ...price, eventId: `right-${purchaseId}`, providerRef: 'ref-right' };
    expect((await webhook(browser, right)).status).toBe(200);
    expect((await webhook(browser, right)).status).toBe(200);
    // The same payment under another event id gives nothing more.
    expect((await webhook(browser, { ...right, eventId: `right-again-${purchaseId}` })).status).toBe(200);
    expect(await stored()).toMatchObject({ status: 'paid', paidAt: NOW, providerRef: 'ref-right', ...price });
    expect(await entries()).toEqual([expect.objectContaining({ purchaseId, months: 3 })]);
    expect(await pass(browser)).toMatchObject({ endsAt: '2027-03-01T10:00:00.000Z', active: true });
    expect((await latestEmail(database.current.db, email, 'purchase-confirmation'))?.text).toContain('Your Pass now runs until 1 Mar 2027.');
  });

  it('a Refund ends the time that Purchase gave, and later time moves up', async () => {
    const { browser } = await learner();
    const first = await buy(browser, '3m');
    await buy(browser, '3m');
    expect((await pass(browser)).endsAt).toBe('2027-06-01T10:00:00.000Z');
    await webhook(browser, { eventId: `refund-${Date.now()}`, type: 'refund', purchaseId: first });
    const p = await pass(browser);
    expect(p.endsAt).toBe('2027-03-01T10:00:00.000Z');
    expect(p.history.map((h) => h.kind)).toEqual(['purchase', 'refund', 'purchase']);
    const [row] = await database.current.db.select({ status: purchases.status }).from(purchases).where(eq(purchases.id, first));
    expect(row?.status).toBe('refunded');
  });

  it('a Refund that arrives before its payment confirmation leaves no Pass time and sends no confirmation', async () => {
    const { browser, email, id } = await learner();
    const res = await checkout(browser, '3m', 'INR');
    const purchaseId = ((await res.json()) as { redirectUrl: string }).redirectUrl.split('/').at(-1) ?? '';
    const refund = { eventId: `early-refund-${purchaseId}`, type: 'refund', purchaseId };
    const completed = { eventId: `late-completed-${purchaseId}`, type: 'purchase-completed', purchaseId, providerRef: 'ref-late', amountMinor: 149_900, currency: 'INR' };
    const stored = async () => (await database.current.db.select().from(purchases).where(eq(purchases.id, purchaseId)))[0];
    const expectNoPass = async () => {
      expect(await database.current.db.select().from(passEntries).where(eq(passEntries.userId, id))).toEqual([]);
      expect(await pass(browser)).toMatchObject({ endsAt: null, active: false });
      expect(await latestEmail(database.current.db, email, 'purchase-confirmation')).toBeFalsy();
    };

    expect((await webhook(browser, refund)).status).toBe(200);
    expect(await stored()).toMatchObject({ status: 'refunded', refundedAt: NOW, paidAt: null, providerRef: null });
    await expectNoPass();

    // A late payment that doesn't match the Purchase isn't recorded either.
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      expect((await webhook(browser, { ...completed, eventId: `late-wrong-${purchaseId}`, amountMinor: 100 })).status).toBe(200);
      expect(logged).toHaveBeenCalledTimes(1);
    } finally {
      logged.mockRestore();
    }
    expect(await stored()).toMatchObject({ status: 'refunded', refundedAt: NOW, paidAt: null, providerRef: null });
    await expectNoPass();

    expect((await webhook(browser, completed)).status).toBe(200);
    const settled = await stored();
    expect(settled).toMatchObject({ status: 'refunded', refundedAt: NOW, paidAt: NOW, providerRef: 'ref-late' });
    await expectNoPass();

    // The provider delivers both again: nothing changes.
    expect((await webhook(browser, refund)).status).toBe(200);
    expect((await webhook(browser, completed)).status).toBe(200);
    expect(await stored()).toEqual(settled);
    await expectNoPass();

    // A separate Purchase still gives its full time.
    const second = await buy(browser, '3m');
    expect(await pass(browser)).toMatchObject({ endsAt: '2027-03-01T10:00:00.000Z', active: true });
    const entries = await database.current.db.select().from(passEntries).where(eq(passEntries.userId, id));
    expect(entries).toEqual([expect.objectContaining({ purchaseId: second, months: 3, cancelledAt: null })]);
    expect((await latestEmail(database.current.db, email, 'purchase-confirmation'))?.text).toContain('Your Pass now runs until 1 Mar 2027.');
  });
});

describe('Paid Labs', () => {
  it('without a current Pass, the Bench, Steps and Checks of a Paid Lab are refused and no firmware is sent', async () => {
    const { browser } = await learner();
    for (const path of ['bench', 'steps', 'checks.js']) {
      const res = await browser.fetch(`/api/labs/fixture-paid-lab/${path}`);
      expect(res.status, path).toBe(403);
      expect(await res.json()).toEqual({ code: 'PASS_REQUIRED' });
    }
    expect((await browser.fetch('/api/labs/free-lab/bench')).status).toBe(200);
  });

  it('with a Pass, the Paid Lab opens', async () => {
    const { browser } = await learner();
    await buy(browser);
    const res = await browser.fetch('/api/labs/fixture-paid-lab/bench');
    expect(res.status).toBe(200);
    expect(((await res.json()) as { firmware: { format: string } }).firmware.format).toBe('bin');
  });

  it('a disabled Account keeps its Pass (disabling never pauses it)', async () => {
    const { browser, id } = await learner();
    await buy(browser);
    await database.current.db.update(users).set({ banned: true }).where(eq(users.id, id));
    expect((await pass(browser)).active).toBe(true);
  });
});

describe('payment records outlive the Account', () => {
  it('deleting an Account anonymises its Purchases and removes its Pass time', async () => {
    const { browser, id } = await learner();
    const purchaseId = await buy(browser);
    await database.current.db.delete(users).where(eq(users.id, id));
    const [row] = await database.current.db.select().from(purchases).where(eq(purchases.id, purchaseId));
    expect(row).toMatchObject({ userId: null, status: 'paid', amountMinor: 149_900 });
    expect(await database.current.db.select().from(passEntries).where(eq(passEntries.userId, id))).toEqual([]);
  });
});

describe('scoping', () => {
  it("the payments routes don't swallow other /api routes", async () => {
    const { app } = await authApp(database.current, { manifest, env: { TEST_SINK_TOKEN: 'sink-token' } });
    const res = await new Browser(app).fetch('/api/test/emails/latest?to=nobody@test.hwdojo.com&kind=x', { headers: { 'x-test-sink-token': 'sink-token' } });
    expect(res.status).toBe(404); // the sink answered (no such email), not a sign-in wall
  });
});

describe('region', () => {
  it('defaults the currency from the Cloudflare country', async () => {
    const { app } = await authApp(database.current, { manifest });
    const b = new Browser(app);
    expect(await (await b.fetch('/api/payments/region', { headers: { 'cf-ipcountry': 'IN' } })).json()).toEqual({ currency: 'INR' });
    expect(await (await b.fetch('/api/payments/region', { headers: { 'cf-ipcountry': 'DE' } })).json()).toEqual({ currency: 'USD' });
  });
});
