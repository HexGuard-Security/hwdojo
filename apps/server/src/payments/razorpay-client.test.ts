import { createHmac } from 'node:crypto';
import { inspect } from 'node:util';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { CheckoutRequest, RefundRequest } from './provider.ts';
import { createRazorpayCheckout, RAZORPAY_TIMEOUT_MS, RazorpayError, type RazorpaySettings, requestRazorpayRefund } from './razorpay-client.ts';
import { parseRazorpayWebhook, RAZORPAY_EVENT_ID_HEADER, RAZORPAY_SIGNATURE_HEADER } from './razorpay-webhook.ts';

// Every key, ID, address and answer here is synthetic: written by hand from the expected field names, never recorded from Razorpay.
const KEY_ID = 'rzp_test_synthetic';
const LIVE_KEY_ID = 'rzp_live_synthetic';
const KEY_SECRET = 'synthetic-key-secret';
const BASIC = btoa(`${KEY_ID}:${KEY_SECRET}`);
const EMAIL = 'synthetic.buyer@example.test';
const BODY_MARK = 'synthetic-answer-text';
const CHECKOUT_URL = 'https://checkout.example.test/synthetic';
const RETURN_URL = 'https://site.example.test/account';

const checkoutRequest: CheckoutRequest = {
  purchaseId: 'pur_1',
  plan: '3m',
  months: 3,
  currency: 'INR',
  amountMinor: 12_345,
  account: { id: 'acc_1', email: EMAIL },
};
const refundRequest: RefundRequest = { purchaseId: 'pur_1', providerRef: 'pay_synthetic_1', amountMinor: 12_345, currency: 'INR', reason: `Asked by ${EMAIL}` };

const paymentLink = { id: 'plink_synthetic_1', status: 'created', short_url: CHECKOUT_URL, description: BODY_MARK };
const refund = { id: 'rfnd_synthetic_1', status: 'pending', receipt: BODY_MARK };

/** A stand-in for Razorpay: gives one answer, or fails, and remembers what it was sent. */
const razorpay = (answer: () => Response | Promise<Response>, change: Partial<RazorpaySettings> = {}) => {
  const fetch = vi.fn<typeof globalThis.fetch>(async () => answer());
  return { fetch, settings: { keyId: KEY_ID, keySecret: KEY_SECRET, mode: 'test', returnUrl: RETURN_URL, fetch, ...change } satisfies RazorpaySettings };
};
const answers = (body: unknown) => () => Response.json(body);

/** The two operations, for failures they share. */
const operations = [
  {
    name: 'checkout',
    success: paymentLink,
    run: (settings: RazorpaySettings, change: object = {}) => createRazorpayCheckout(settings, { ...checkoutRequest, ...change }),
  },
  {
    name: 'refund',
    success: refund,
    run: (settings: RazorpaySettings, change: object = {}) => requestRazorpayRefund(settings, { ...refundRequest, ...change }),
  },
];

/** Waits for the failure, and checks that nothing private is anywhere in the error, its properties or its stack. */
async function failure(promise: Promise<unknown>) {
  const error = await promise.then(
    () => expect.unreachable('should have failed'),
    (thrown: unknown) => thrown,
  );
  expect(error).toBeInstanceOf(RazorpayError);
  const everything = inspect(error, { showHidden: true, depth: null }) + JSON.stringify(error) + String(error);
  for (const secret of [KEY_ID, LIVE_KEY_ID, KEY_SECRET, BASIC, EMAIL, BODY_MARK]) expect(everything).not.toContain(secret);
  expect(error).not.toHaveProperty('cause');
  return error as RazorpayError;
}

const sentTo = (fetch: ReturnType<typeof razorpay>['fetch']) => {
  expect(fetch).toHaveBeenCalledTimes(1);
  const [url, init] = fetch.mock.calls[0]!;
  return { url, init: init!, body: JSON.parse(String(init!.body)) as Record<string, unknown> };
};

/** Everything `fetch` is given except the body, which each operation checks for itself. */
const expectedInit = {
  method: 'POST',
  headers: { Authorization: `Basic ${BASIC}`, 'Content-Type': 'application/json' },
  body: expect.any(String),
  redirect: 'error',
  signal: expect.any(AbortSignal),
};

afterEach(() => {
  vi.restoreAllMocks();
});

describe('Razorpay checkout', () => {
  it('creates one Payment Link for one Pass and returns its address', async () => {
    const { fetch, settings } = razorpay(answers(paymentLink));
    expect(await createRazorpayCheckout(settings, checkoutRequest)).toEqual({ redirectUrl: CHECKOUT_URL });
    const { url, init, body } = sentTo(fetch);
    expect(url).toBe('https://api.razorpay.com/v1/payment_links');
    expect(init).toEqual(expectedInit);
    // The whole body, so the account's ID and email address are known not to be in it.
    expect(body).toEqual({
      amount: 12_345,
      currency: 'INR',
      accept_partial: false,
      description: '3-month Pass',
      notes: { purchaseId: 'pur_1' },
      notify: { sms: false, email: false },
      reminder_enable: false,
      callback_url: RETURN_URL,
      callback_method: 'get',
    });
  });

  // Only shows that our two files agree. Whether Razorpay copies the notes to the payment needs a test mode payment.
  it('names the Purchase where the webhook reader looks for it', async () => {
    const { fetch, settings } = razorpay(answers(paymentLink));
    await createRazorpayCheckout(settings, checkoutRequest);
    const { amount, currency, notes } = sentTo(fetch).body;
    const body = JSON.stringify({ event: 'payment.captured', payload: { payment: { entity: { id: 'pay_synthetic_1', amount, currency, notes } } } });
    const signature = createHmac('sha256', 'synthetic-webhook-secret').update(body).digest('hex');
    const headers = { [RAZORPAY_SIGNATURE_HEADER]: signature, [RAZORPAY_EVENT_ID_HEADER]: 'evt_1' };
    const webhook = new Request('https://site.example.test/', { method: 'POST', headers, body });
    expect(await parseRazorpayWebhook('synthetic-webhook-secret', webhook)).toEqual([
      { eventId: 'evt_1', type: 'purchase-completed', purchaseId: 'pur_1', providerRef: 'pay_synthetic_1', amountMinor: 12_345, currency: 'INR' },
    ]);
  });

  it.each([
    ['no address', undefined],
    ['a null address', null],
    ['an empty address', ''],
    ['an http address', `http://checkout.example.test/${BODY_MARK}`],
    ['a script address', `javascript:alert('${BODY_MARK}')`],
    ['a relative address', `/pay/${BODY_MARK}`],
  ])('refuses an answer with %s', async (_, short_url) => {
    const { fetch, settings } = razorpay(answers({ ...paymentLink, short_url }));
    expect((await failure(createRazorpayCheckout(settings, checkoutRequest))).code).toBe('NO_CHECKOUT_URL');
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it.each(['', ' ', undefined])('sends nothing when the Purchase ID is %j', async (purchaseId) => {
    const { fetch, settings } = razorpay(answers(paymentLink));
    expect((await failure(createRazorpayCheckout(settings, { ...checkoutRequest, purchaseId: purchaseId as string }))).code).toBe('INVALID_REQUEST');
    expect(fetch).not.toHaveBeenCalled();
  });

  it.each([undefined, '', '/account', 'http://site.example.test/account', 'javascript:alert(1)'])('sends nothing when the return URL is %j', async (returnUrl) => {
    const { fetch, settings } = razorpay(answers(paymentLink), { returnUrl: returnUrl as string });
    expect((await failure(createRazorpayCheckout(settings, checkoutRequest))).code).toBe('INVALID_REQUEST');
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe('Razorpay refund', () => {
  it.each(['pending', 'processed'])('asks once for the full amount, keeps the reason back and accepts the status %s', async (status) => {
    const { fetch, settings } = razorpay(answers({ ...refund, status }));
    expect(await requestRazorpayRefund(settings, refundRequest)).toBeUndefined();
    const { url, init, body } = sentTo(fetch);
    expect(url).toBe('https://api.razorpay.com/v1/payments/pay_synthetic_1/refund');
    expect(init).toEqual(expectedInit);
    expect(body).toEqual({ amount: 12_345 });
  });

  it.each([
    ['failed', 'REFUSED'],
    ['something-new', 'BAD_RESPONSE'],
    [undefined, 'BAD_RESPONSE'],
  ])('turns the status %s into %s', async (status, code) => {
    const { settings } = razorpay(answers({ ...refund, status }));
    expect((await failure(requestRazorpayRefund(settings, refundRequest))).code).toBe(code);
  });

  it.each([
    ['../orders', '..%2Forders'],
    ['pay_1/capture?x=1#y', 'pay_1%2Fcapture%3Fx%3D1%23y'],
    ['%2e%2e', '%252e%252e'],
  ])('keeps the payment ID %s inside its part of the path', async (providerRef, encoded) => {
    const { fetch, settings } = razorpay(answers(refund));
    await requestRazorpayRefund(settings, { ...refundRequest, providerRef });
    // Parsed as fetch would, so a path that climbs out would show.
    expect(new URL(String(sentTo(fetch).url)).href).toBe(`https://api.razorpay.com/v1/payments/${encoded}/refund`);
  });

  it.each(['', ' ', undefined, '.', '..', 'pay_\ud800'])('sends nothing when the payment ID is %j', async (providerRef) => {
    const { fetch, settings } = razorpay(answers(refund));
    expect((await failure(requestRazorpayRefund(settings, { ...refundRequest, providerRef: providerRef as string }))).code).toBe('INVALID_REQUEST');
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe.each(operations)('every Razorpay request: $name', ({ success, run }) => {
  it('signs in with a live key in live mode', async () => {
    const { fetch, settings } = razorpay(answers(success), { mode: 'live', keyId: LIVE_KEY_ID });
    await run(settings);
    expect(sentTo(fetch).init.headers).toMatchObject({ Authorization: `Basic ${btoa(`${LIVE_KEY_ID}:${KEY_SECRET}`)}` });
  });

  it.each([
    ['no mode', { mode: undefined }],
    ['an unknown mode', { mode: 'sandbox' }],
    ['a test key in live mode', { mode: 'live' }],
    ['a live key in test mode', { keyId: LIVE_KEY_ID }],
    ['no key ID', { keyId: undefined }],
    ['an empty key ID', { keyId: '' }],
    ['a key ID with no known prefix', { keyId: 'synthetic' }],
    ['a key ID that is only a prefix', { keyId: 'rzp_test_' }],
    ['a key ID with a colon', { keyId: `${KEY_ID}:x` }],
    ['a key ID with a line break', { keyId: `${KEY_ID}\n` }],
    ['no key secret', { keySecret: undefined }],
    ['a blank key secret', { keySecret: '  ' }],
    ['a key secret with a line break', { keySecret: `${KEY_SECRET}\n` }],
  ])('sends nothing with %s', async (_, change) => {
    const { fetch, settings } = razorpay(answers(success), change as Partial<RazorpaySettings>);
    expect((await failure(run(settings))).code).toBe('INVALID_REQUEST');
    expect(fetch).not.toHaveBeenCalled();
  });

  it.each(['USD', 'inr', '', undefined])('sends nothing when the currency is %j', async (currency) => {
    const { fetch, settings } = razorpay(answers(success));
    expect((await failure(run(settings, { currency }))).code).toBe('INVALID_REQUEST');
    expect(fetch).not.toHaveBeenCalled();
  });

  it.each([0, -1, 0.5, 123.45, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1, undefined, '12345'])('sends nothing when the amount is %j', async (amountMinor) => {
    const { fetch, settings } = razorpay(answers(success));
    expect((await failure(run(settings, { amountMinor }))).code).toBe('INVALID_REQUEST');
    expect(fetch).not.toHaveBeenCalled();
  });

  it.each([
    [400, 'REFUSED'],
    [401, 'REFUSED'],
    [429, 'REFUSED'],
    [499, 'REFUSED'],
    [500, 'NO_ANSWER'],
    [503, 'NO_ANSWER'],
  ])('turns HTTP %d into %s, without trying again', async (status, code) => {
    const { fetch, settings } = razorpay(() => Response.json({ error: { description: `${BODY_MARK} ${KEY_ID} ${KEY_SECRET} ${EMAIL}` } }, { status }));
    const error = await failure(run(settings));
    expect(error.code).toBe(code);
    expect(error.message).toContain(String(status));
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('turns a broken connection into an error, without trying again', async () => {
    const { fetch, settings } = razorpay(() => Promise.reject(new TypeError(`${KEY_ID} ${KEY_SECRET} ${BASIC} ${EMAIL} ${BODY_MARK}`)));
    expect((await failure(run(settings))).code).toBe('NO_ANSWER');
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['text that is not JSON', `<html>${BODY_MARK} ${KEY_SECRET} ${EMAIL}`],
    ['an empty body', ''],
    ['null', 'null'],
    ['no ID', JSON.stringify({ ...success, id: undefined })],
    ['an empty ID', JSON.stringify({ ...success, id: '' })],
  ])('refuses an answer that is %s', async (_, body) => {
    const { fetch, settings } = razorpay(() => new Response(body));
    expect((await failure(run(settings))).code).toBe('BAD_RESPONSE');
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('gives up after ten seconds without an answer, and does not try again', async () => {
    const timer = new AbortController();
    const timeout = vi.spyOn(AbortSignal, 'timeout').mockReturnValue(timer.signal);
    const { fetch, settings } = razorpay(answers(success));
    fetch.mockImplementation((_, init) => new Promise((_resolve, reject) => init!.signal!.addEventListener('abort', () => reject(init!.signal!.reason))));
    const result = failure(run(settings));
    timer.abort(new Error(`${KEY_SECRET} ${EMAIL} ${BODY_MARK}`));
    expect((await result).code).toBe('TIMEOUT');
    expect(RAZORPAY_TIMEOUT_MS).toBe(10_000);
    expect(timeout.mock.calls).toEqual([[RAZORPAY_TIMEOUT_MS]]);
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('gives up when the answer starts but never finishes', async () => {
    const timer = new AbortController();
    vi.spyOn(AbortSignal, 'timeout').mockReturnValue(timer.signal);
    const { fetch, settings } = razorpay(() => {
      const body = new ReadableStream({
        start: (stream) => {
          stream.enqueue(new TextEncoder().encode(`{"id":"${BODY_MARK}`));
          timer.signal.addEventListener('abort', () => stream.error(timer.signal.reason));
        },
      });
      setImmediate(() => timer.abort());
      return new Response(body);
    });
    expect((await failure(run(settings))).code).toBe('TIMEOUT');
    expect(fetch).toHaveBeenCalledTimes(1);
  });
});
