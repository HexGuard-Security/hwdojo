import { z } from 'zod';
import type { CheckoutRequest, RefundRequest } from './provider.ts';

/*
 * Starts Razorpay checkouts and asks for full Refunds (ADR 0004). Only razorpay.ts uses this: in test
 * mode, never in production.
 *
 * NOT CHECKED AGAINST RAZORPAY. Everything below comes from general knowledge of Razorpay, not from its
 * current documentation or a real response.
 *
 * CONFIRM THIS FIRST, in test mode: the `notes` on a Payment Link must reach the payment entity of the
 * payment.captured webhook unchanged. razorpay-webhook.ts reads `notes.purchaseId` there. Without it, a buyer
 * could pay and the payment could not be matched to its Purchase, so no Pass would start.
 *
 * Confirm each of these in test mode too, before production uses this:
 *
 * - Endpoints: RAZORPAY_API for both modes, with POST /payment_links and POST /payments/{id}/refund.
 * - Sign-in: HTTP basic authentication, with the key ID as the username and the key secret as the password.
 * - Key prefixes: `rzp_test_` and `rzp_live_`. The key alone decides whether real money moves.
 * - Checkout field names: `amount` as a whole number of paise, `currency`, `accept_partial`, `description`,
 *   `notes`, `notify.sms`, `notify.email`, `reminder_enable`, `callback_url`, `callback_method: 'get'`.
 * - Amount: the buyer is charged exactly `amount`, with no fee or tax added, and it's above Razorpay's minimum.
 * - Checkout answer: `id` and `short_url`, an https page that can be paid only once.
 * - Contact details: none are sent, so the buyer should be asked for them on Razorpay's page. Check that
 *   `notify` and `reminder_enable` stop every message Razorpay would send for the link.
 * - Expiry: none is set. Check how long an unused link can still be paid.
 * - Return address: Razorpay adds its own query parameters. Coming back proves nothing: only the webhook does.
 * - Refund field names: `amount`; the answer's `id` and `status`, one of `pending`, `processed` or `failed`.
 * - Later failures: the reader logs them for follow-up. Confirm `refund.failed` and its fields in test mode:
 *   `payload.refund.entity.payment_id` or `payload.payment.entity.id` and the `x-razorpay-event-id` header.
 * - Statuses: any 2xx is success, 4xx means nothing was done, 5xx leaves it unknown. Asking again for a
 *   Refund that already went through should give a 4xx.
 * - Repeats: we assume Razorpay can't recognise a repeated request, so nothing here retries.
 */

const RAZORPAY_API = 'https://api.razorpay.com/v1';

/** How long one request may take, including reading the answer. */
export const RAZORPAY_TIMEOUT_MS = 10_000;

export interface RazorpaySettings {
  keyId: string;
  keySecret: string;
  /** Always chosen by the caller, and must match the key: a default could take real money, or hide that no money is moving. */
  mode: 'test' | 'live';
  /** The https page the buyer comes back to after paying. */
  returnUrl: string;
  fetch: typeof fetch;
}

/**
 * - INVALID_REQUEST: nothing was sent.
 * - REFUSED: Razorpay said no.
 * - TIMEOUT, NO_ANSWER, BAD_RESPONSE: Razorpay may still have done it. Look in Razorpay before asking again.
 * - NO_CHECKOUT_URL: the Payment Link was created, but the buyer can't be sent to it.
 */
export type RazorpayErrorCode = 'INVALID_REQUEST' | 'REFUSED' | 'TIMEOUT' | 'NO_ANSWER' | 'BAD_RESPONSE' | 'NO_CHECKOUT_URL';

/** Safe to log: never carries the keys, an email address, what Razorpay answered or the error underneath. */
export class RazorpayError extends Error {
  readonly code: RazorpayErrorCode;
  constructor(code: RazorpayErrorCode, message: string) {
    super(message);
    this.name = 'RazorpayError';
    this.code = code;
  }
}

const createdPaymentLink = z.object({ id: z.string().min(1), short_url: z.string().nullish() });

const createdRefund = z.object({ id: z.string().min(1), status: z.enum(['pending', 'processed', 'failed']) });

/** Creates one Payment Link for one Pass, as `createCheckout` in PaymentProvider. */
export async function createRazorpayCheckout(settings: RazorpaySettings, request: CheckoutRequest): Promise<{ redirectUrl: string }> {
  const { purchaseId, months, currency, amountMinor } = request;
  // Without its Purchase ID a payment could never be matched, so it must not be taken.
  requireText(purchaseId, 'Purchase ID');
  requireRupees(currency);
  requireAmount(amountMinor);
  const returnUrl = httpsUrl(settings.returnUrl);
  if (!returnUrl) throw new RazorpayError('INVALID_REQUEST', 'The return URL must be an https address');
  const link = await post(settings, '/payment_links', createdPaymentLink, {
    amount: amountMinor,
    currency,
    accept_partial: false,
    description: `${months}-month Pass`,
    notes: { purchaseId },
    notify: { sms: false, email: false },
    reminder_enable: false,
    callback_url: returnUrl,
    callback_method: 'get',
  });
  const redirectUrl = httpsUrl(link.short_url);
  if (!redirectUrl) throw new RazorpayError('NO_CHECKOUT_URL', 'Razorpay gave no https checkout URL');
  return { redirectUrl };
}

/**
 * Asks for a full Refund, as `refund` in PaymentProvider. Returning means Razorpay took the request, not that
 * money moved: only the webhook marks a Purchase refunded. The Admin's reason is free text that could name
 * someone, so it stays with us.
 */
export async function requestRazorpayRefund(settings: RazorpaySettings, request: RefundRequest): Promise<void> {
  const { providerRef, currency, amountMinor } = request;
  requireText(providerRef, 'payment ID');
  // Encoding leaves dots alone, so these would climb to a different endpoint. It can't encode half a character at all.
  if (providerRef === '.' || providerRef === '..' || !providerRef.isWellFormed()) throw new RazorpayError('INVALID_REQUEST', 'The payment ID is malformed');
  requireRupees(currency);
  requireAmount(amountMinor);
  const { status } = await post(settings, `/payments/${encodeURIComponent(providerRef)}/refund`, createdRefund, { amount: amountMinor });
  if (status === 'failed') throw new RazorpayError('REFUSED', 'Razorpay answered that the refund failed');
}

function requireText(value: string, what: string): void {
  if (!value?.trim()) throw new RazorpayError('INVALID_REQUEST', `Missing ${what}`);
}

function requireRupees(currency: string): void {
  if (currency !== 'INR') throw new RazorpayError('INVALID_REQUEST', 'Razorpay is used for INR only');
}

function requireAmount(amountMinor: number): void {
  if (!Number.isSafeInteger(amountMinor) || amountMinor < 1) throw new RazorpayError('INVALID_REQUEST', 'The amount must be a positive whole number of paise');
}

function httpsUrl(value: string | null | undefined): string | null {
  const url = URL.parse(value ?? '');
  return url?.protocol === 'https:' ? url.href : null;
}

/** The basic authentication header, once the keys are known to be usable and to belong to the mode asked for. */
function authorization({ keyId, keySecret, mode }: RazorpaySettings): string {
  if (mode !== 'test' && mode !== 'live') throw new RazorpayError('INVALID_REQUEST', 'The Razorpay mode must be test or live');
  const prefix = `rzp_${mode}_`;
  if (!keyId?.startsWith(prefix) || keyId === prefix) throw new RazorpayError('INVALID_REQUEST', `The Razorpay key ID is not a ${mode} mode key`);
  // Visible ASCII only. A colon would end the key ID early, because it separates the two.
  if (!/^[\x21-\x7e]+$/.test(keyId) || keyId.includes(':')) throw new RazorpayError('INVALID_REQUEST', 'The Razorpay key ID is malformed');
  if (!/^[\x21-\x7e]+$/.test(keySecret ?? '')) throw new RazorpayError('INVALID_REQUEST', 'The Razorpay key secret is empty or malformed');
  return `Basic ${Buffer.from(`${keyId}:${keySecret}`).toString('base64')}`;
}

/** Sends one request, once. Errors underneath are dropped, not attached as a cause: they can quote the keys or the answer. */
async function post<T>(settings: RazorpaySettings, path: string, answer: z.ZodType<T>, body: object): Promise<T> {
  const headers = { Authorization: authorization(settings), 'Content-Type': 'application/json' };
  const { fetch: doFetch } = settings;

  const signal = AbortSignal.timeout(RAZORPAY_TIMEOUT_MS);
  const failed = (code: RazorpayErrorCode, message: string) =>
    signal.aborted ? new RazorpayError('TIMEOUT', 'Razorpay took too long to answer') : new RazorpayError(code, message);

  let response: Response;
  try {
    response = await doFetch(`${RAZORPAY_API}${path}`, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
      // Following a redirect would send the request a second time.
      redirect: 'error',
      signal,
    });
  } catch {
    throw failed('NO_ANSWER', 'Razorpay could not be reached, or the connection broke');
  }
  // A server error doesn't say whether the request was carried out.
  if (response.status >= 500) throw new RazorpayError('NO_ANSWER', `Razorpay failed with HTTP ${response.status}`);
  if (!response.ok) throw new RazorpayError('REFUSED', `Razorpay refused the request with HTTP ${response.status}`);

  let json: unknown;
  try {
    json = await response.json();
  } catch {
    throw failed('BAD_RESPONSE', 'Razorpay answered with something other than JSON');
  }
  const parsed = answer.safeParse(json);
  if (!parsed.success) throw new RazorpayError('BAD_RESPONSE', 'Razorpay answered without the expected fields');
  return parsed.data;
}
