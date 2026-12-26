import { createHmac, timingSafeEqual } from 'node:crypto';
import type { Clock } from '@hwdojo/shared';
import { z } from 'zod';
import type { PaymentEvent } from './provider.ts';

/*
 * Reads signed Paddle Billing webhooks (ADR 0004). Only paddle.ts uses this: with the sandbox, never
 * in production.
 *
 * NOT CHECKED AGAINST PADDLE. The header format and field names come from general knowledge of Paddle
 * Billing, not from its current documentation or a real webhook. Check them against the Paddle sandbox
 * before production uses this. That includes the action name `chargeback_reverse` and the status it arrives
 * with: if either differs, a reversed chargeback is ignored and nobody is told.
 *
 * A Paddle adjustment carries no Purchase ID, only the transaction it adjusts. The Purchase learns that
 * transaction when its payment completes, so the service can't match a Refund that arrives first. It
 * then stores nothing and answers 503, and the Refund applies when it is delivered again after the
 * payment. That relies on Paddle retrying after a non-2xx answer: confirm it in the Paddle sandbox. A
 * refund for a payment this site never took also gets 503, until Paddle gives up.
 */

export const PADDLE_SIGNATURE_HEADER = 'paddle-signature';

/** How far a webhook's timestamp may be from our clock, in either direction. */
export const PADDLE_TIMESTAMP_TOLERANCE_MS = 5 * 60_000;

const paddleEvent = z.object({ event_id: z.string().min(1), event_type: z.string(), data: z.unknown().optional() });

const minorUnits = z.string().regex(/^\d+$/).transform(BigInt);

const completedTransaction = z.object({
  id: z.string().min(1),
  currency_code: z.enum(['INR', 'USD']),
  custom_data: z.object({ purchaseId: z.string().min(1) }),
  details: z.object({ totals: z.object({ subtotal: minorUnits, discount: minorUnits }) }),
});

const transactionWithId = z.object({ id: z.string().min(1) });

const refundAdjustment = z.object({
  status: z.enum(['approved', 'rejected']),
  action: z.enum(['refund', 'chargeback', 'chargeback_reverse']),
  type: z.unknown().optional(),
  transaction_id: z.string().min(1),
});

const adjustmentOutcome = z.object({ status: z.string().min(1), action: z.string().min(1) });
const adjustedTransaction = z.object({ transaction_id: z.string().min(1) });

/** The outcomes a person must see even when the transaction ID is unusable. */
const OUTCOMES_TO_FOLLOW_UP = ['approved refund', 'approved chargeback', 'approved chargeback_reverse', 'rejected refund'];

/** Verifies a Paddle webhook and turns it into events; null when the signature is wrong, as in `parseWebhook`. */
export async function parsePaddleWebhook(secret: string, clock: Clock, request: Request): Promise<PaymentEvent[] | null> {
  const signature = readSignature(request.headers.get(PADDLE_SIGNATURE_HEADER) ?? '');
  // Anyone can sign with an empty secret, so a missing one must never verify.
  if (!secret || !signature) return null;
  if (Math.abs(clock.now().getTime() - Number(signature.ts) * 1000) > PADDLE_TIMESTAMP_TOLERANCE_MS) return null;

  // The bytes as sent: decoding them to text first could change what was signed.
  const body = Buffer.from(await request.arrayBuffer());
  const expected = createHmac('sha256', secret).update(`${signature.ts}:`).update(body).digest();
  if (!signature.hashes.some((given) => given.length === expected.length && timingSafeEqual(given, expected))) return null;

  // A signed body we can't understand changes nothing.
  let json: unknown;
  try {
    json = JSON.parse(body.toString('utf8'));
  } catch {
    return [];
  }
  const event = paddleEvent.safeParse(json);
  if (!event.success) return [];
  const { event_id: eventId, event_type: type, data } = event.data;
  if (type === 'adjustment.created' || type === 'adjustment.updated') return refund(eventId, data);
  // An adjustment is logged even with no data at all; any other event without it is ignored.
  if (data === undefined) return [];
  if (type === 'transaction.completed') return purchaseCompleted(eventId, data);
  return [];
}

/** `ts=<unix seconds>;h1=<hex>`, with one h1 for each secret while Paddle rotates them. */
function readSignature(header: string): { ts: string; hashes: Buffer[] } | null {
  const parts = header.split(';').map((part) => part.trim());
  const times = parts.filter((part) => part.startsWith('ts='));
  const ts = times[0]?.slice('ts='.length) ?? '';
  const hashes = parts.filter((part) => /^h1=[0-9a-f]{64}$/i.test(part)).map((part) => Buffer.from(part.slice('h1='.length), 'hex'));
  return times.length === 1 && /^\d+$/.test(ts) && hashes.length > 0 ? { ts, hashes } : null;
}

function purchaseCompleted(eventId: string, data: unknown): PaymentEvent[] {
  const transaction = completedTransaction.safeParse(data);
  if (!transaction.success) return unreadablePayment(eventId, data);
  const { id: providerRef, currency_code: currency, custom_data, details } = transaction.data;
  // The Pass price as paid: after any discount, and never with the tax Paddle adds.
  const amountMinor = Number(details.totals.subtotal - details.totals.discount);
  if (!Number.isSafeInteger(amountMinor) || amountMinor <= 0) return unreadablePayment(eventId, data);
  return [{ eventId, type: 'purchase-completed', purchaseId: custom_data.purchaseId, providerRef, amountMinor, currency }];
}

/** Someone may have paid and got no Pass time. No event is stored, so a repeated delivery may log again. */
function unreadablePayment(eventId: string, data: unknown): PaymentEvent[] {
  const providerRef = transactionWithId.safeParse(data).data?.id;
  console.error(JSON.stringify({ msg: 'paddle payment could not be read', event: eventId, providerRef }));
  return [];
}

function refund(eventId: string, data: unknown): PaymentEvent[] {
  const adjustment = refundAdjustment.safeParse(data);
  if (!adjustment.success) return unreadableAdjustment(eventId, data);
  if (adjustment.data.status === 'rejected') {
    // No event is stored, so a repeated delivery may log again.
    if (adjustment.data.action === 'refund') {
      console.error(JSON.stringify({ msg: 'paddle refund was rejected', event: eventId, providerRef: adjustment.data.transaction_id }));
    }
    return [];
  }
  // The chargeback ended the Pass time, so the Learner may have paid and have no Pass. A person decides what to do.
  if (adjustment.data.action === 'chargeback_reverse') {
    console.error(JSON.stringify({ msg: 'paddle chargeback was reversed', event: eventId, providerRef: adjustment.data.transaction_id }));
    return [];
  }
  // A Refund ends all the Pass time a Purchase gave, so money back in part needs a person to look at it.
  if (adjustment.data.action === 'refund' && adjustment.data.type !== 'full') {
    console.error(JSON.stringify({ msg: 'paddle refund is not marked full', event: eventId, providerRef: adjustment.data.transaction_id }));
    return [];
  }
  return [{ eventId, type: 'refund', providerRef: adjustment.data.transaction_id }];
}

/**
 * Someone may keep Pass time after getting their money back, still be owed a refund, or have paid and have no Pass.
 * Other outcomes, such as a credit or a pending approval, stay silent. No event is stored, so a repeated delivery may log again.
 */
function unreadableAdjustment(eventId: string, data: unknown): PaymentEvent[] {
  const outcome = adjustmentOutcome.safeParse(data).data;
  if (outcome && !OUTCOMES_TO_FOLLOW_UP.includes(`${outcome.status} ${outcome.action}`)) return [];
  const providerRef = adjustedTransaction.safeParse(data).data?.transaction_id;
  console.error(JSON.stringify({ msg: 'paddle adjustment could not be read', event: eventId, providerRef }));
  return [];
}
