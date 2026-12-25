import type { Clock } from '@hwdojo/shared';
import { createPaddleCheckout, type PaddleSettings, requestPaddleRefund } from './paddle-client.ts';
import { parsePaddleWebhook } from './paddle-webhook.ts';
import type { PaymentProvider } from './provider.ts';

/*
 * Paddle as a PaymentProvider (ADR 0004). providers.ts connects it to the sandbox only, never in
 * production.
 *
 * NOT CHECKED AGAINST PADDLE. It joins paddle-client.ts and paddle-webhook.ts, and each lists what to confirm
 * in the Paddle sandbox before production uses this. The tax category for a Pass is still an open question
 * there.
 *
 * Paddle issues the invoice for a USD Purchase. Fetching it isn't built, so `receipt` and `resendReceipt` are
 * absent and the admin offers neither.
 */

export interface PaddleProviderSettings extends PaddleSettings {
  /** Signs the webhooks. Not the API key. While it's empty, every webhook is refused. */
  webhookSecret: string;
  /** Decides whether a webhook's timestamp is recent enough. */
  clock: Clock;
}

export function paddleProvider({ webhookSecret, clock, ...settings }: PaddleProviderSettings): PaymentProvider {
  return {
    id: 'paddle',
    createCheckout: (request) => createPaddleCheckout(settings, request),
    parseWebhook: (request) => parsePaddleWebhook(webhookSecret, clock, request),
    refund: (request) => requestPaddleRefund(settings, request),
  };
}
