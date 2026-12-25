import type { PaymentProvider } from './provider.ts';
import { createRazorpayCheckout, type RazorpaySettings, requestRazorpayRefund } from './razorpay-client.ts';
import { parseRazorpayWebhook } from './razorpay-webhook.ts';

/*
 * Razorpay as a PaymentProvider (ADR 0004). providers.ts connects it in test mode only, never in
 * production.
 *
 * NOT CHECKED AGAINST RAZORPAY. It joins razorpay-client.ts and razorpay-webhook.ts, and each lists what to
 * confirm in Razorpay test mode before production uses this.
 *
 * Resolve before production uses this: a second payment for one Purchase. Payments in service.ts finds a
 * Purchase by its ID and doesn't compare the payment ID, so refunding an accidental second payment would end
 * the Pass time the first one gave.
 *
 * Receipts are not ready, so `receipt` and `resendReceipt` are absent and the admin offers neither.
 */

export interface RazorpayProviderSettings extends RazorpaySettings {
  /** Signs the webhooks. Not the key secret. While it's empty, every webhook is refused. */
  webhookSecret: string;
}

export function razorpayProvider({ webhookSecret, ...settings }: RazorpayProviderSettings): PaymentProvider {
  return {
    id: 'razorpay',
    createCheckout: (request) => createRazorpayCheckout(settings, request),
    parseWebhook: (request) => parseRazorpayWebhook(webhookSecret, request),
    refund: (request) => requestRazorpayRefund(settings, request),
  };
}
