// @vitest-environment jsdom
import { t } from '@hwdojo/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { safeNext } from './next.ts';

// The real Pricing script and the real purchase message, on the parts of pricing.astro and account.astro
// they use. Only the network and the address bar are stand-ins; e2e/payments.spec.ts covers the whole pages.
const json = (id: string, data: unknown) => `<script type="application/json" id="${id}">${JSON.stringify(data)}</script>`;
const pricing = `
  <p data-lab-needs-pass hidden></p>
  <input type="radio" name="currency" value="INR" /><input type="radio" name="currency" value="USD" />
  <button data-buy="3m"></button><button data-buy="12m"></button>
  <p data-pricing-status></p>
  ${json('pricing-messages', { unavailable: t('pricing.unavailable'), failed: t('pricing.failed') })}
  ${json('pricing-labs', [{ slug: 'paid-lab' }, { slug: 'other-lab' }])}`;
const account = `
  <p role="status" data-purchased hidden>${t('pass.purchased')} <a data-purchased-lab hidden></a></p>
  ${json('pass-messages', { 'pass.backToLab': t('pass.backToLab', { lab: '{lab}' }) })}
  ${json('account-labs', [{ slug: 'paid-lab', title: 'Paid Lab', benchUrl: '/labs/paid-lab/bench' }])}`;

const FROM_LAB = '/pricing?lab=paid-lab';
const NOT_LABS = ['/pricing', '/pricing?lab=', '/pricing?lab=no-such-lab', '/pricing?lab=https%3A%2F%2Fevil.example%2F', '/pricing?lab=%2F%2Fevil.example', '/pricing?lab=javascript%3Aalert(1)'];
const PROVIDER = 'https://pay.example/session';

const ADA = { id: 'u', name: 'Ada', email: 'ada@example.com' };

let signedIn: boolean;
/** The session check's answer when it isn't simply signed in or out. */
let session: (() => Response | Promise<Response>) | null;
/** 0: the request itself fails. */
let checkoutStatus: number;
let checkouts: unknown[];
const assign = vi.fn();
const replace = vi.fn();

const el = <T extends HTMLElement>(selector: string) => document.querySelector<T>(selector) as T;
const remembered = () => Object.values({ ...sessionStorage });

function open(address: string, html: string) {
  vi.resetModules();
  assign.mockClear();
  replace.mockClear();
  document.body.innerHTML = html;
  const { pathname, search } = new URL(address, 'http://localhost');
  vi.stubGlobal('location', { pathname, search, assign, replace });
}

async function openPricing(address: string) {
  open(address, pricing);
  await import('./pricing.ts');
}

async function buyFrom(address: string) {
  await openPricing(address);
  el('[data-buy]').click();
  await vi.waitFor(() => expect(assign).toHaveBeenCalledOnce());
  return assign.mock.calls[0]?.[0] as string;
}

async function openAccount(active: boolean, address = '/account?purchase=complete') {
  open(address, account);
  (await import('./purchase-message.ts')).showPurchase(active);
}

function expectPlainThanks() {
  expect(el('[data-purchased]').hidden).toBe(false);
  expect(el('[data-purchased-lab]').hidden).toBe(true);
  expect(el('[data-purchased-lab]').hasAttribute('href')).toBe(false);
}

beforeEach(() => {
  vi.unstubAllGlobals();
  sessionStorage.clear();
  signedIn = true;
  session = null;
  checkoutStatus = 200;
  checkouts = [];
  vi.stubGlobal('fetch', async (path: string, init?: RequestInit) => {
    if (path === '/api/payments/region') return Response.json({ currency: 'USD' });
    if (path === '/api/auth/get-session') return session?.() ?? Response.json(signedIn ? { user: ADA } : null);
    if (path !== '/api/payments/checkout') throw new Error(`unexpected request: ${path}`);
    checkouts.push(JSON.parse(String(init?.body)));
    if (checkoutStatus === 0) throw new TypeError('Failed to fetch');
    return Response.json({ redirectUrl: PROVIDER }, { status: checkoutStatus });
  });
});

describe('signing in to buy', () => {
  beforeEach(() => {
    signedIn = false;
  });

  it('comes back to the same Lab, with the note', async () => {
    const signIn = new URL(await buyFrom(FROM_LAB), 'http://localhost');
    expect(signIn.pathname).toBe('/sign-in');
    const next = safeNext(signIn.searchParams.get('next'));
    expect(next).toBe(FROM_LAB);
    expect(checkouts).toEqual([]);
    expect(remembered()).toEqual([]);

    await openPricing(next);
    expect(el('[data-lab-needs-pass]').hidden).toBe(false);
  });

  it.each(NOT_LABS)('comes back to plain Pricing from %s', async (address) => {
    expect(await buyFrom(address)).toBe('/sign-in?next=%2Fpricing');
  });
});

describe('starting a checkout', () => {
  it('remembers the Lab, and tells the server nothing new', async () => {
    expect(await buyFrom(FROM_LAB)).toBe(PROVIDER);
    expect(remembered()).toEqual(['paid-lab']);
    expect(checkouts).toEqual([{ plan: '3m', currency: 'USD' }]);
  });

  it.each(NOT_LABS)('forgets an older Lab from %s', async (address) => {
    await buyFrom(FROM_LAB);
    expect(await buyFrom(address)).toBe(PROVIDER);
    expect(remembered()).toEqual([]);
  });

  it.each([
    [503, 'pricing.unavailable'],
    [500, 'pricing.failed'],
    [0, 'pricing.failed'],
  ] as const)('remembers nothing when it fails with %i, and says so', async (status, key) => {
    checkoutStatus = status;
    await openPricing(FROM_LAB);
    el('[data-buy]').click();
    await vi.waitFor(() => expect(el('[data-pricing-status]').textContent).toBe(t(key)));
    expect(assign).not.toHaveBeenCalled();
    expect(remembered()).toEqual([]);
    expect(el<HTMLButtonElement>('[data-buy]').disabled).toBe(false);
    // Nothing is sent again until the next click.
    expect(checkouts).toHaveLength(1);
    checkoutStatus = 200;
    el('[data-buy]').click();
    await vi.waitFor(() => expect(assign).toHaveBeenCalledExactlyOnceWith(PROVIDER));
    expect(checkouts).toHaveLength(2);
  });

  it('goes to sign-in when the session expired after the page loaded, and keeps the Lab', async () => {
    checkoutStatus = 401;
    expect(await buyFrom(FROM_LAB)).toBe(`/sign-in?next=${encodeURIComponent(FROM_LAB)}`);
    expect(el('[data-pricing-status]').textContent).toBe('');
    expect(checkouts).toHaveLength(1);
    expect(remembered()).toEqual([]);
  });

  it('starts one checkout for repeated clicks, on either Pass, until the page is left', async () => {
    await openPricing('/pricing');
    const [short, long] = document.querySelectorAll<HTMLButtonElement>('[data-buy]');
    short?.click();
    short?.click();
    long?.click();
    await vi.waitFor(() => expect(assign).toHaveBeenCalledOnce());
    short?.click();
    long?.click();
    await new Promise((r) => setTimeout(r));
    expect(checkouts).toEqual([{ plan: '3m', currency: 'USD' }]);

    // Back from the provider to the page as it was left.
    window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }));
    expect(short?.disabled).toBe(false);
    expect(long?.disabled).toBe(false);
  });
});

describe('when the session check fails', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    session = () => new Response(null, { status: 500 });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  /** A click, then the wait before sessionState() asks once more. */
  async function buyUnknown() {
    await openPricing(FROM_LAB);
    el('[data-buy]').click();
    await vi.advanceTimersByTimeAsync(3000);
    await vi.waitFor(() => expect(assign).toHaveBeenCalledOnce());
    expect(checkouts).toEqual([{ plan: '3m', currency: 'USD' }]);
    return assign.mock.calls[0]?.[0] as string;
  }

  it('starts the checkout when the server knows the Account', async () => {
    expect(await buyUnknown()).toBe(PROVIDER);
    expect(remembered()).toEqual(['paid-lab']);
  });

  it('goes to sign-in, keeping the Lab, when the server answers 401', async () => {
    checkoutStatus = 401;
    expect(await buyUnknown()).toBe(`/sign-in?next=${encodeURIComponent(FROM_LAB)}`);
    expect(remembered()).toEqual([]);
  });
});

describe('a click before the session check ends', () => {
  let answer: (user: object | null) => void;
  beforeEach(async () => {
    const pending = new Promise<Response>((resolve) => {
      answer = (user) => resolve(Response.json(user && { user }));
    });
    session = () => pending;
    await openPricing(FROM_LAB);
    el('[data-buy]').click();
    el('[data-buy]').click();
    await new Promise((r) => setTimeout(r));
    expect(checkouts).toEqual([]);
    expect(assign).not.toHaveBeenCalled();
  });

  it('starts one checkout once signed in is known', async () => {
    answer(ADA);
    await vi.waitFor(() => expect(assign).toHaveBeenCalledExactlyOnceWith(PROVIDER));
    expect(checkouts).toHaveLength(1);
  });

  it('goes to sign-in once signed out is known', async () => {
    answer(null);
    await vi.waitFor(() => expect(assign).toHaveBeenCalledExactlyOnceWith(`/sign-in?next=${encodeURIComponent(FROM_LAB)}`));
    expect(checkouts).toEqual([]);
  });

  it('leaves an Account that must accept the Terms to the Terms step', async () => {
    answer({ ...ADA, termsVersion: null });
    await vi.waitFor(() => expect(replace).toHaveBeenCalledExactlyOnceWith(`/sign-in?step=terms&next=${encodeURIComponent(FROM_LAB)}`));
    await new Promise((r) => setTimeout(r));
    expect(assign).not.toHaveBeenCalled();
    expect(checkouts).toEqual([]);
  });
});

it('a click before the region is known waits for the currency', async () => {
  const others = fetch;
  let answer: (region: Response) => void = () => {};
  vi.stubGlobal('fetch', (path: string, init?: RequestInit) =>
    path === '/api/payments/region' ? new Promise<Response>((resolve) => (answer = resolve)) : others(path, init),
  );
  open('/pricing', pricing);
  const loaded = import('./pricing.ts');
  // The handlers are attached before the script waits for the region.
  await vi.waitFor(() => {
    el('[data-buy]').click();
    expect(el<HTMLButtonElement>('[data-buy]').disabled).toBe(true);
  });
  expect(checkouts).toEqual([]);
  answer(Response.json({ currency: 'INR' }));
  await loaded;
  await vi.waitFor(() => expect(assign).toHaveBeenCalledExactlyOnceWith(PROVIDER));
  expect(checkouts).toEqual([{ plan: '3m', currency: 'INR' }]);
});

describe('back on Account after payment', () => {
  it('waits for the Pass, then links to the Lab once, inside the announced message', async () => {
    await buyFrom(FROM_LAB);
    await openAccount(false);
    expect(el('[data-purchased]').hidden).toBe(true);
    expect(el('[data-purchased-lab]').hidden).toBe(true);
    expect(remembered()).toEqual(['paid-lab']);

    await openAccount(true);
    const back = el<HTMLAnchorElement>('[role="status"]:not([hidden]) a:not([hidden])');
    expect(back.getAttribute('href')).toBe('/labs/paid-lab/bench');
    expect(back.textContent).toBe('Go back to Paid Lab');
    expect(assign).not.toHaveBeenCalled();
    expect(remembered()).toEqual([]);

    await openAccount(true);
    expectPlainThanks();
  });

  it('shows nothing, and keeps the Lab, on an ordinary visit', async () => {
    await buyFrom(FROM_LAB);
    await openAccount(true, '/account');
    expect(el('[data-purchased]').hidden).toBe(true);
    expect(remembered()).toEqual(['paid-lab']);
  });

  it('shows only the thanks when the page does not know the remembered Lab', async () => {
    await buyFrom('/pricing?lab=other-lab');
    expect(remembered()).toEqual(['other-lab']);
    await openAccount(true);
    expectPlainThanks();
  });
});

it('buying works, and Account shows its usual message, when storage is blocked', async () => {
  const blocked = () => {
    throw new DOMException('blocked', 'SecurityError');
  };
  vi.stubGlobal('sessionStorage', { getItem: blocked, setItem: blocked, removeItem: blocked });
  expect(await buyFrom(FROM_LAB)).toBe(PROVIDER);
  await openAccount(true);
  expectPlainThanks();
});
