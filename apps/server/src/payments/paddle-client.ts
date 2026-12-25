import { z } from 'zod';
import type { CheckoutRequest, RefundRequest } from './provider.ts';

/*
 * Starts Paddle Billing checkouts and asks for full Refunds (ADR 0004). Only paddle.ts uses this: with
 * the sandbox, never in production.
 *
 * NOT CHECKED AGAINST PADDLE. Everything below comes from general knowledge of Paddle Billing, not from its
 * current documentation or a real response. Confirm each of these in the Paddle sandbox before production
 * uses this:
 *
 * - Endpoints: the two addresses in PADDLE_API, with POST /transactions and POST /adjustments.
 * - API version header: `Paddle-Version: 1`. The key goes in `Authorization: Bearer <key>`.
 * - Checkout field names: `items`, a one-off `price` with its own `product`, `collection_mode`, `custom_data`.
 *   Paddle must copy `custom_data.purchaseId` unchanged to the transaction.completed webhook.
 * - Tax setting: `tax_mode: 'external'` adds tax on top of the price, so the webhook's `subtotal` is the Pass price.
 * - Tax category: `standard` is a placeholder. The right category for a Pass is a tax question: settle it first.
 * - Price format: `amount` is text in minor units ('1900' is $19.00), the format the webhook reader expects.
 * - Checkout URL: `data.checkout.url`. It may be a page on our own site that has to load Paddle's script, with
 *   the domain approved by Paddle. This site has no such page, and its content security policy may block the script.
 * - Email: the account's address isn't sent, so the buyer should be asked for one at checkout.
 * - Refund field names: `action`, `type: 'full'` with no items, `transaction_id`, `reason`; the answer's `id`
 *   and `status`. Check that a full refund also returns the tax.
 * - Refund approval: Paddle may hold a refund as `pending_approval` and reject it later. The webhook reader
 *   ignores a rejection, so an Admin would have to see it in Paddle.
 * - Repeats: we assume Paddle can't recognise a repeated request, so nothing here retries.
 */

const PADDLE_API = { sandbox: 'https://sandbox-api.paddle.com', live: 'https://api.paddle.com' };

/** How long one request may take, including reading the answer. */
export const PADDLE_TIMEOUT_MS = 10_000;

export interface PaddleSettings {
  apiKey: string;
  /** Always chosen by the caller: a default could take real money, or hide that no money is moving. */
  environment: 'sandbox' | 'live';
  fetch: typeof fetch;
}

/**
 * - INVALID_REQUEST: nothing was sent.
 * - REFUSED: Paddle said no.
 * - TIMEOUT, NO_ANSWER, BAD_RESPONSE: Paddle may still have done it. Look in Paddle before asking again.
 * - NO_CHECKOUT_URL: the transaction was created, but the buyer can't be sent to it.
 */
export type PaddleErrorCode = 'INVALID_REQUEST' | 'REFUSED' | 'TIMEOUT' | 'NO_ANSWER' | 'BAD_RESPONSE' | 'NO_CHECKOUT_URL';

/** Safe to log: never carries the API key, an email address, what Paddle answered or the error underneath. */
export class PaddleError extends Error {
  readonly code: PaddleErrorCode;
  constructor(code: PaddleErrorCode, message: string) {
    super(message);
    this.name = 'PaddleError';
    this.code = code;
  }
}

const createdTransaction = z.object({
  data: z.object({ id: z.string().min(1), checkout: z.object({ url: z.string().nullish() }).nullish() }),
});

const createdAdjustment = z.object({ data: z.object({ id: z.string().min(1), status: z.string().min(1) }) });

/** Creates one transaction for one Pass, as `createCheckout` in PaymentProvider. */
export async function createPaddleCheckout(settings: PaddleSettings, request: CheckoutRequest): Promise<{ redirectUrl: string }> {
  const { purchaseId, months, currency, amountMinor } = request;
  // Without its Purchase ID a payment could never be matched, so it must not be taken.
  requireText(purchaseId, 'Purchase ID');
  requireAmount(amountMinor);
  const name = `${months}-month Pass`;
  const { data } = await post(settings, '/transactions', createdTransaction, {
    items: [
      {
        quantity: 1,
        price: {
          name,
          description: name,
          unit_price: { amount: String(amountMinor), currency_code: currency },
          tax_mode: 'external',
          quantity: { minimum: 1, maximum: 1 },
          product: { name: `hwdojo ${name}`, tax_category: 'standard' },
        },
      },
    ],
    currency_code: currency,
    collection_mode: 'automatic',
    custom_data: { purchaseId },
  });
  const url = URL.parse(data.checkout?.url ?? '');
  if (url?.protocol !== 'https:') throw new PaddleError('NO_CHECKOUT_URL', 'Paddle gave no https checkout URL');
  return { redirectUrl: url.href };
}

/**
 * Asks for a full Refund, as `refund` in PaymentProvider. Returning means Paddle took the request, not that
 * money moved: only the webhook marks a Purchase refunded.
 */
export async function requestPaddleRefund(settings: PaddleSettings, request: RefundRequest): Promise<void> {
  const { providerRef, amountMinor, reason } = request;
  requireText(providerRef, 'transaction ID');
  requireText(reason, 'refund reason');
  // Not sent, because Paddle works out a full refund itself. A bad amount still means a bad Purchase record.
  requireAmount(amountMinor);
  const { data } = await post(settings, '/adjustments', createdAdjustment, { action: 'refund', type: 'full', transaction_id: providerRef, reason });
  if (data.status === 'rejected') throw new PaddleError('REFUSED', 'Paddle rejected the refund');
}

function requireText(value: string, what: string): void {
  if (!value?.trim()) throw new PaddleError('INVALID_REQUEST', `Missing ${what}`);
}

function requireAmount(amountMinor: number): void {
  if (!Number.isSafeInteger(amountMinor) || amountMinor < 1) throw new PaddleError('INVALID_REQUEST', 'The amount must be a positive whole number of minor units');
}

/** Sends one request, once. Errors underneath are dropped, not attached as a cause: they can quote the key or the answer. */
async function post<T>(settings: PaddleSettings, path: string, answer: z.ZodType<T>, body: object): Promise<T> {
  const { apiKey, environment, fetch: doFetch } = settings;
  // Visible ASCII only: anything else can't go in a header.
  if (!/^[\x21-\x7e]+$/.test(apiKey ?? '')) throw new PaddleError('INVALID_REQUEST', 'The Paddle API key is empty or malformed');
  const origin = PADDLE_API[environment];
  if (!origin) throw new PaddleError('INVALID_REQUEST', 'The Paddle environment must be sandbox or live');

  const signal = AbortSignal.timeout(PADDLE_TIMEOUT_MS);
  const failed = (code: PaddleErrorCode, message: string) =>
    signal.aborted ? new PaddleError('TIMEOUT', 'Paddle took too long to answer') : new PaddleError(code, message);

  let response: Response;
  try {
    response = await doFetch(`${origin}${path}`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json', 'Paddle-Version': '1' },
      body: JSON.stringify(body),
      // Following a redirect would send the request a second time.
      redirect: 'error',
      signal,
    });
  } catch {
    throw failed('NO_ANSWER', 'Paddle could not be reached, or the connection broke');
  }
  // A server error doesn't say whether the request was carried out.
  if (response.status >= 500) throw new PaddleError('NO_ANSWER', `Paddle failed with HTTP ${response.status}`);
  if (!response.ok) throw new PaddleError('REFUSED', `Paddle refused the request with HTTP ${response.status}`);

  let json: unknown;
  try {
    json = await response.json();
  } catch {
    throw failed('BAD_RESPONSE', 'Paddle answered with something other than JSON');
  }
  const parsed = answer.safeParse(json);
  if (!parsed.success) throw new PaddleError('BAD_RESPONSE', 'Paddle answered without the expected fields');
  return parsed.data;
}
