import { createHmac, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import type { PaymentEvent, PaymentProvider } from './provider.ts';

const fakeEvent = z.union([
  z.object({
    eventId: z.string().min(1),
    type: z.literal('purchase-completed'),
    purchaseId: z.string().min(1),
    providerRef: z.string().min(1),
    amountMinor: z.number().int().positive(),
    currency: z.enum(['INR', 'USD']),
  }),
  z.object({ eventId: z.string().min(1), type: z.literal('refund'), purchaseId: z.string().min(1) }),
]);

export const FAKE_SIGNATURE_HEADER = 'x-fake-signature';

export const signFake = (secret: string, body: string) => createHmac('sha256', secret).update(body).digest('hex');

/**
 * A provider that never takes money: its checkout is a page on our own server and
 * its webhooks are signed with a shared secret. Never available in production.
 */
export function fakeProvider(secret: string): PaymentProvider {
  return {
    id: 'fake',
    async createCheckout({ purchaseId }) {
      return { redirectUrl: `/api/payments/fake/checkout/${encodeURIComponent(purchaseId)}` };
    },
    async parseWebhook(request) {
      const body = await request.text();
      const given = Buffer.from(request.headers.get(FAKE_SIGNATURE_HEADER) ?? '');
      const expected = Buffer.from(signFake(secret, body));
      if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
      // A signed body we can't understand changes nothing.
      let json: unknown;
      try {
        json = JSON.parse(body);
      } catch {
        return [];
      }
      const event = fakeEvent.safeParse(json);
      return event.success ? [event.data as PaymentEvent] : [];
    },
  };
}
