import type { Currency } from '@hwdojo/content';

/**
 * What a provider tells us, once its webhook signature checks out. A completed Purchase carries what was
 * paid: `amountMinor` is the Pass price in the currency's smallest unit (paise, cents), a positive integer,
 * before any tax the provider adds on top. Every adapter must supply that figure, not the total charged:
 * Pass time is given only when it and the currency match the Purchase.
 */
export type PaymentEvent =
  | { eventId: string; type: 'purchase-completed'; purchaseId: string; providerRef: string; amountMinor: number; currency: Currency }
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
  /**
   * A full refund (#168), asked for by an Admin. The provider's webhook then confirms it with a
   * 'refund' event, which ends the Pass time. Razorpay (#47) and Paddle (#48) implement it; until
   * then it's absent and the admin says so.
   */
  refund?(request: RefundRequest): Promise<void>;
  /** The Receipt (INR) or invoice (USD) for a paid Purchase, once the provider has one (#168). */
  receipt?(purchase: { purchaseId: string; providerRef: string }): Promise<{ viewUrl: string; canResend: boolean } | null>;
  /** Sends the Receipt to the buyer again (INR, #168). */
  resendReceipt?(purchase: { purchaseId: string; providerRef: string }): Promise<void>;
}

export interface RefundRequest {
  purchaseId: string;
  providerRef: string;
  amountMinor: number;
  currency: Currency;
  reason: string;
}
