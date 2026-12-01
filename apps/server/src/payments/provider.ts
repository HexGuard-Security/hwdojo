import type { Currency } from '@hwdojo/content';

/** What a provider tells us, once its webhook signature checks out. */
export type PaymentEvent =
  | { eventId: string; type: 'purchase-completed'; purchaseId: string; providerRef: string }
  | { eventId: string; type: 'refund'; purchaseId?: string; providerRef?: string };

export interface CheckoutRequest {
  purchaseId: string;
  plan: string;
  months: number;
  currency: Currency;
  amountMinor: number;
  account: { id: string; email: string };
}

/**
 * The one payment interface (ADR 0004). Razorpay (INR) and Paddle (USD) implement
 * it in their own tickets; a fake implements it for tests and staging.
 */
export interface PaymentProvider {
  readonly id: string;
  /** Starts a checkout; the browser goes to `redirectUrl`. */
  createCheckout(request: CheckoutRequest): Promise<{ redirectUrl: string }>;
  /** Verifies a webhook and turns it into events; null when the signature is wrong. */
  parseWebhook(request: Request): Promise<PaymentEvent[] | null>;
}
