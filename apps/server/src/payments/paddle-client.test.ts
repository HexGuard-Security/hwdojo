import { inspect } from 'node:util';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createPaddleCheckout, PADDLE_TIMEOUT_MS, PaddleError, type PaddleSettings, requestPaddleRefund } from './paddle-client.ts';
import type { CheckoutRequest, RefundRequest } from './provider.ts';

// Every key, ID, address and answer here is synthetic: written by hand from the expected field names, never recorded from Paddle.
const KEY = 'synthetic-api-key';
const EMAIL = 'synthetic.buyer@example.test';
const BODY_MARK = 'synthetic-answer-text';
const CHECKOUT_URL = 'https://checkout.example.test/pay?_ptxn=txn_synthetic_1';

const checkoutRequest: CheckoutRequest = {
  purchaseId: 'pur_1',
  plan: '3m',
  months: 3,
  currency: 'USD',
  amountMinor: 1900,
  account: { id: 'acc_1', email: EMAIL },
};
const refundRequest: RefundRequest = { purchaseId: 'pur_1', providerRef: 'txn_synthetic_1', amountMinor: 1900, currency: 'USD', reason: `Asked by ${EMAIL}` };

const transaction = (checkout: unknown = { url: CHECKOUT_URL }) => ({ data: { id: 'txn_synthetic_1', status: 'ready', checkout }, meta: { note: BODY_MARK } });
const adjustment = (change: object = {}) => ({ data: { id: 'adj_synthetic_1', status: 'pending_approval', ...change }, meta: { note: BODY_MARK } });

/** A stand-in for Paddle: gives one answer, or fails, and remembers what it was sent. */
const paddle = (answer: () => Response | Promise<Response>, change: Partial<PaddleSettings> = {}) => {
  const fetch = vi.fn<typeof globalThis.fetch>(async () => answer());
  return { fetch, settings: { apiKey: KEY, environment: 'sandbox', fetch, ...change } satisfies PaddleSettings };
};
const created = (body: unknown) => () => Response.json(body, { status: 201 });

/** The two operations, for failures they share. */
const operations = [
  { name: 'checkout', path: '/transactions', success: transaction(), run: (settings: PaddleSettings) => createPaddleCheckout(settings, checkoutRequest) },
  { name: 'refund', path: '/adjustments', success: adjustment(), run: (settings: PaddleSettings) => requestPaddleRefund(settings, refundRequest) },
];

/** Waits for the failure, and checks that nothing private is anywhere in the error, its properties or its stack. */
async function failure(promise: Promise<unknown>) {
  const error = await promise.then(
    () => expect.unreachable('should have failed'),
    (thrown: unknown) => thrown,
  );
  expect(error).toBeInstanceOf(PaddleError);
  const everything = inspect(error, { showHidden: true, depth: null }) + JSON.stringify(error) + String(error);
  for (const secret of [KEY, EMAIL, BODY_MARK]) expect(everything).not.toContain(secret);
  expect(error).not.toHaveProperty('cause');
  return error as PaddleError;
}

const sentTo = (fetch: ReturnType<typeof paddle>['fetch']) => {
  expect(fetch).toHaveBeenCalledTimes(1);
  const [url, init] = fetch.mock.calls[0]!;
  return { url, init: init!, body: JSON.parse(String(init!.body)) as unknown };
};

afterEach(() => {
  vi.restoreAllMocks();
});

describe('Paddle checkout', () => {
  it('creates one transaction for one Pass, with tax on top, and returns its checkout URL', async () => {
    const { fetch, settings } = paddle(created(transaction()));
    expect(await createPaddleCheckout(settings, checkoutRequest)).toEqual({ redirectUrl: CHECKOUT_URL });
    const { url, init, body } = sentTo(fetch);
    expect(url).toBe('https://sandbox-api.paddle.com/transactions');
    expect(init).toEqual({
      method: 'POST',
      headers: { Authorization: `Bearer ${KEY}`, 'Content-Type': 'application/json', 'Paddle-Version': '1' },
      body: expect.any(String),
      redirect: 'error',
      signal: expect.any(AbortSignal),
    });
    // The whole body, so the account's email address is known not to be in it.
    expect(body).toEqual({
      items: [
        {
          quantity: 1,
          price: {
            name: '3-month Pass',
            description: '3-month Pass',
            unit_price: { amount: '1900', currency_code: 'USD' },
            tax_mode: 'external',
            quantity: { minimum: 1, maximum: 1 },
            product: { name: 'hwdojo 3-month Pass', tax_category: 'standard' },
          },
        },
      ],
      currency_code: 'USD',
      collection_mode: 'automatic',
      custom_data: { purchaseId: 'pur_1' },
    });
  });

  it.each([
    [1, '1'],
    [100_000, '100000'],
    [Number.MAX_SAFE_INTEGER, '9007199254740991'],
  ])('sends %d minor units as the digits the webhook reader accepts, in the currency asked for', async (amountMinor, amount) => {
    const { fetch, settings } = paddle(created(transaction()));
    await createPaddleCheckout(settings, { ...checkoutRequest, amountMinor, currency: 'INR' });
    expect(amount).toMatch(/^\d+$/);
    expect(sentTo(fetch).body).toMatchObject({ currency_code: 'INR', items: [{ price: { unit_price: { amount, currency_code: 'INR' } } }] });
  });

  it.each([
    ['no checkout', undefined],
    ['a null checkout', null],
    ['no URL', {}],
    ['a null URL', { url: null }],
    ['an empty URL', { url: '' }],
    ['an http URL', { url: `http://checkout.example.test/${BODY_MARK}` }],
    ['a script URL', { url: `javascript:alert('${BODY_MARK}')` }],
    ['a relative URL', { url: `/pay/${BODY_MARK}` }],
  ])('refuses an answer with %s', async (_, checkout) => {
    const { fetch, settings } = paddle(created({ data: { id: 'txn_synthetic_1', checkout }, meta: BODY_MARK }));
    expect((await failure(createPaddleCheckout(settings, checkoutRequest))).code).toBe('NO_CHECKOUT_URL');
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('sends nothing without a Purchase ID', async () => {
    const { fetch, settings } = paddle(created(transaction()));
    expect((await failure(createPaddleCheckout(settings, { ...checkoutRequest, purchaseId: '' }))).code).toBe('INVALID_REQUEST');
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe('Paddle refund', () => {
  it.each(['pending_approval', 'approved'])('asks once for a full refund, passes on the reason and accepts the status %s', async (status) => {
    const { fetch, settings } = paddle(created(adjustment({ status })));
    expect(await requestPaddleRefund(settings, refundRequest)).toBeUndefined();
    const { url, init, body } = sentTo(fetch);
    expect(url).toBe('https://sandbox-api.paddle.com/adjustments');
    expect(init).toMatchObject({ method: 'POST', headers: { Authorization: `Bearer ${KEY}`, 'Paddle-Version': '1' } });
    expect(body).toEqual({ action: 'refund', type: 'full', transaction_id: 'txn_synthetic_1', reason: refundRequest.reason });
  });

  it('fails when Paddle rejects the refund in its answer', async () => {
    const { settings } = paddle(created(adjustment({ status: 'rejected' })));
    expect((await failure(requestPaddleRefund(settings, refundRequest))).code).toBe('REFUSED');
  });

  it.each([
    ['transaction ID', { providerRef: '' }],
    ['reason', { reason: ' ' }],
  ])('sends nothing without a %s', async (_, change) => {
    const { fetch, settings } = paddle(created(adjustment()));
    expect((await failure(requestPaddleRefund(settings, { ...refundRequest, ...change }))).code).toBe('INVALID_REQUEST');
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe.each(operations)('every Paddle request: $name', ({ path, success, run }) => {
  it.each([
    ['sandbox', 'https://sandbox-api.paddle.com'],
    ['live', 'https://api.paddle.com'],
  ] as const)('uses the %s address', async (environment, origin) => {
    const { fetch, settings } = paddle(created(success), { environment });
    await run(settings);
    expect(sentTo(fetch).url).toBe(`${origin}${path}`);
  });

  it.each([undefined, '', 'production'])('sends nothing when the environment is %j', async (environment) => {
    const { fetch, settings } = paddle(created(success), { environment: environment as 'live' });
    expect((await failure(run(settings))).code).toBe('INVALID_REQUEST');
    expect(fetch).not.toHaveBeenCalled();
  });

  it.each([undefined, '', '  ', `${KEY}\n`])('sends nothing when the key is %j', async (apiKey) => {
    const { fetch, settings } = paddle(created(success), { apiKey: apiKey as string });
    expect((await failure(run(settings))).code).toBe('INVALID_REQUEST');
    expect(fetch).not.toHaveBeenCalled();
  });

  it.each([
    [400, 'REFUSED'],
    [403, 'REFUSED'],
    [429, 'REFUSED'],
    [499, 'REFUSED'],
    [500, 'NO_ANSWER'],
    [503, 'NO_ANSWER'],
  ])('turns HTTP %d into %s, without trying again', async (status, code) => {
    const { fetch, settings } = paddle(() => Response.json({ error: { detail: `${BODY_MARK} ${KEY} ${EMAIL}` } }, { status }));
    const error = await failure(run(settings));
    expect(error.code).toBe(code);
    expect(error.message).toContain(String(status));
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('turns a broken connection into an error, without trying again', async () => {
    const { fetch, settings } = paddle(() => Promise.reject(new TypeError(`${KEY} ${EMAIL} ${BODY_MARK}`)));
    expect((await failure(run(settings))).code).toBe('NO_ANSWER');
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['text that is not JSON', `<html>${BODY_MARK} ${KEY} ${EMAIL}`],
    ['an empty body', ''],
    ['null', 'null'],
    ['no data', JSON.stringify({ meta: BODY_MARK })],
    ['no ID', JSON.stringify({ data: { ...success.data, id: undefined }, meta: BODY_MARK })],
    ['an empty ID', JSON.stringify({ data: { ...success.data, id: '' }, meta: BODY_MARK })],
  ])('refuses an answer that is %s', async (_, body) => {
    const { fetch, settings } = paddle(() => new Response(body, { status: 201 }));
    expect((await failure(run(settings))).code).toBe('BAD_RESPONSE');
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('gives up after ten seconds without an answer, and does not try again', async () => {
    const timer = new AbortController();
    const timeout = vi.spyOn(AbortSignal, 'timeout').mockReturnValue(timer.signal);
    const { fetch, settings } = paddle(created(success));
    fetch.mockImplementation((_, init) => new Promise((_resolve, reject) => init!.signal!.addEventListener('abort', () => reject(init!.signal!.reason))));
    const result = failure(run(settings));
    timer.abort(new Error(`${KEY} ${EMAIL} ${BODY_MARK}`));
    expect((await result).code).toBe('TIMEOUT');
    expect(PADDLE_TIMEOUT_MS).toBe(10_000);
    expect(timeout.mock.calls).toEqual([[PADDLE_TIMEOUT_MS]]);
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('gives up when the answer starts but never finishes', async () => {
    const timer = new AbortController();
    vi.spyOn(AbortSignal, 'timeout').mockReturnValue(timer.signal);
    const { settings } = paddle(() => {
      const body = new ReadableStream({
        start: (stream) => {
          stream.enqueue(new TextEncoder().encode(`{"data":"${BODY_MARK}`));
          timer.signal.addEventListener('abort', () => stream.error(timer.signal.reason));
        },
      });
      setImmediate(() => timer.abort());
      return new Response(body, { status: 201 });
    });
    expect((await failure(run(settings))).code).toBe('TIMEOUT');
  });
});

describe.each([
  { name: 'checkout', run: (settings: PaddleSettings, amountMinor: number) => createPaddleCheckout(settings, { ...checkoutRequest, amountMinor }) },
  { name: 'refund', run: (settings: PaddleSettings, amountMinor: number) => requestPaddleRefund(settings, { ...refundRequest, amountMinor }) },
])('an invalid amount: $name', ({ run }) => {
  it.each([0, -1, 0.5, 19.99, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1, undefined, '1900'])('sends nothing for %j', async (amountMinor) => {
    const { fetch, settings } = paddle(created(transaction()));
    expect((await failure(run(settings, amountMinor as number))).code).toBe('INVALID_REQUEST');
    expect(fetch).not.toHaveBeenCalled();
  });
});
