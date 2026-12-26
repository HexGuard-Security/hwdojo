import { createHmac, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import type { PaymentEvent } from './provider.ts';

/*
 * Reads signed Razorpay webhooks (ADR 0004). Only razorpay.ts uses this: in test mode, never in
 * production.
 *
 * NOT CHECKED AGAINST RAZORPAY. The header names, event names and fields come from general knowledge of
 * Razorpay, not from its current documentation or a real webhook. Check them in Razorpay test mode before
 * production uses this. Check too that `amount` is the Pass price alone, with no fee or tax added.
 *
 * The signature carries no timestamp, so an old webhook verifies forever. Replay protection depends on the
 * service storing event IDs. The event ID header is not signed either, so a replay can carry a changed ID:
 * the Purchase's own status must make that harmless.
 *
 * The service finds a Purchase by its ID first and doesn't compare the payment ID. If one Purchase were
 * ever paid twice, refunding the extra payment would end its Pass time. That must be solved before
 * production uses this.
 */

export const RAZORPAY_SIGNATURE_HEADER = 'x-razorpay-signature';

/** Outside the signed body, so anyone holding a signed webhook can change it. Never treat it as proof. */
export const RAZORPAY_EVENT_ID_HEADER = 'x-razorpay-event-id';

const razorpayEvent = z.object({ event: z.string(), payload: z.unknown().optional() });

const paise = z.int().positive();
const purchaseNotes = z.object({ purchaseId: z.string().min(1) });

const paymentPayload = <T extends z.ZodType>(entity: T) => z.object({ payment: z.object({ entity }) });

const capturedPayment = paymentPayload(z.object({ id: z.string().min(1), amount: paise, currency: z.literal('INR'), notes: purchaseNotes }));

// A Refund can be matched by its payment, so notes we can't read don't stop it.
const returnedPayment = z.object({ id: z.string().min(1), notes: purchaseNotes.optional().catch(undefined) });
const refundWithPaymentId = z.object({ refund: z.object({ entity: z.object({ payment_id: z.string().min(1) }) }) });
const paymentWithId = paymentPayload(returnedPayment);
const lostDispute = z.object({ dispute: z.object({ entity: z.object({ payment_id: z.string().min(1) }) }) });
const refundedPayment = paymentPayload(
  returnedPayment.extend({ refund_status: z.literal('full'), amount: paise, amount_refunded: paise }).refine((payment) => payment.amount_refunded === payment.amount),
);

/** Verifies a Razorpay webhook and turns it into events; null when the signature is wrong, as in `parseWebhook`. */
export async function parseRazorpayWebhook(secret: string, request: Request): Promise<PaymentEvent[] | null> {
  const signature = request.headers.get(RAZORPAY_SIGNATURE_HEADER) ?? '';
  // Anyone can sign with an empty secret, so a missing one must never verify.
  if (!secret || !/^[0-9a-f]{64}$/i.test(signature)) return null;

  // The bytes as sent: decoding them to text first could change what was signed.
  const body = Buffer.from(await request.arrayBuffer());
  const expected = createHmac('sha256', secret).update(body).digest();
  if (!timingSafeEqual(Buffer.from(signature, 'hex'), expected)) return null;

  // Without an ID the service can't tell a repeat from a new event.
  const eventId = request.headers.get(RAZORPAY_EVENT_ID_HEADER);
  if (!eventId) {
    console.error(JSON.stringify({ msg: 'razorpay webhook has no event ID' }));
    return [];
  }

  // A signed body we can't understand changes nothing.
  let json: unknown;
  try {
    json = JSON.parse(body.toString('utf8'));
  } catch {
    return [];
  }
  const event = razorpayEvent.safeParse(json);
  if (!event.success) return [];
  const { event: type, payload } = event.data;
  // A lost dispute is logged even with no payload at all; any other event without one is ignored.
  if (payload === undefined && type !== 'payment.dispute.lost') return [];
  if (type === 'payment.captured') return purchaseCompleted(eventId, payload);
  if (type === 'refund.failed') {
    // No event is stored, so a repeated delivery may log again.
    const providerRef = refundWithPaymentId.safeParse(payload).data?.refund.entity.payment_id ?? paymentWithId.safeParse(payload).data?.payment.entity.id;
    console.error(JSON.stringify({ msg: 'razorpay refund failed', event: eventId, providerRef }));
    return [];
  }
  if (type === 'refund.processed') return refund(eventId, payload);
  if (type === 'payment.dispute.lost') return disputeLost(eventId, payload);
  return [];
}

function purchaseCompleted(eventId: string, payload: unknown): PaymentEvent[] {
  const captured = capturedPayment.safeParse(payload);
  if (!captured.success) {
    // Someone may have paid and got no Pass time. No event is stored, so a repeated delivery may log again.
    const providerRef = paymentWithId.safeParse(payload).data?.payment.entity.id;
    console.error(JSON.stringify({ msg: 'razorpay payment could not be read', event: eventId, providerRef }));
    return [];
  }
  const { id: providerRef, amount: amountMinor, currency, notes } = captured.data.payment.entity;
  return [{ eventId, type: 'purchase-completed', purchaseId: notes.purchaseId, providerRef, amountMinor, currency }];
}

function refund(eventId: string, payload: unknown): PaymentEvent[] {
  const refunded = refundedPayment.safeParse(payload);
  // A Refund ends all the Pass time a Purchase gave, so money back in part needs a person to look at it.
  if (!refunded.success) {
    // The refund's own payment ID only helps a person find it. No event is stored, so a repeated delivery may log again.
    const providerRef = paymentWithId.safeParse(payload).data?.payment.entity.id ?? refundWithPaymentId.safeParse(payload).data?.refund.entity.payment_id;
    console.error(JSON.stringify({ msg: 'razorpay payment is not shown as fully refunded', event: eventId, providerRef }));
    return [];
  }
  return [moneyReturned(eventId, refunded.data.payment.entity)];
}

/** A chargeback counts as a Refund, whatever its amount. */
function disputeLost(eventId: string, payload: unknown): PaymentEvent[] {
  const disputed = paymentWithId.safeParse(payload);
  if (!disputed.success) {
    // Someone may keep Pass time after a chargeback. The dispute's own payment ID only helps a person find it.
    // No event is stored, so a repeated delivery may log again.
    const providerRef = lostDispute.safeParse(payload).data?.dispute.entity.payment_id;
    console.error(JSON.stringify({ msg: 'razorpay lost dispute could not be read', event: eventId, providerRef }));
    return [];
  }
  return [moneyReturned(eventId, disputed.data.payment.entity)];
}

function moneyReturned(eventId: string, { id: providerRef, notes }: z.infer<typeof returnedPayment>): PaymentEvent {
  return { eventId, type: 'refund', providerRef, ...(notes && { purchaseId: notes.purchaseId }) };
}
