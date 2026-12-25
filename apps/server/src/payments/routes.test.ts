import { fixedClock } from '@hwdojo/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Db } from '../db.ts';
import type { Passes } from '../passes/service.ts';
import type { PaymentEvent, PaymentProvider } from './provider.ts';
import { paymentRoutes } from './routes.ts';
import { Payments } from './service.ts';

/*
 * The webhook route's answer to a Refund no Purchase matches. The database here is a stand-in that only
 * stores event IDs, undoes them when a transaction throws and never finds a Purchase. What happens to
 * Purchases and Pass time is tested against Postgres, in test/early-refunds.test.ts.
 */
function setup() {
  let eventIds: string[] = [];
  const tx = {
    insert: () => ({
      values: ({ eventId }: { eventId: string }) => ({
        onConflictDoNothing: () => ({
          returning: async () => {
            if (eventIds.includes(eventId)) return [];
            eventIds.push(eventId);
            return [{ id: eventId }];
          },
        }),
      }),
    }),
    select: () => ({ from: () => ({ where: () => ({ for: async () => [] }) }) }),
  };
  const db = {
    transaction: async (run: (t: typeof tx) => Promise<unknown>) => {
      const before = [...eventIds];
      try {
        return await run(tx);
      } catch (error) {
        eventIds = before;
        throw error;
      }
    },
  } as unknown as Db;
  const passes = {} as Passes;
  const stub: PaymentProvider = {
    id: 'stub',
    createCheckout: async () => ({ redirectUrl: '/' }),
    parseWebhook: async (request) => (await request.json()) as PaymentEvent[],
  };
  const payments = new Payments({
    db,
    passes,
    mailer: { send: async () => {} },
    clock: fixedClock(new Date('2026-12-01T10:00:00Z')),
    pricing: { placeholder: true, checkoutOpen: false, plans: [] },
    providers: [stub],
    routing: { INR: null, USD: null },
  });
  const app = paymentRoutes({ payments, passes, origin: 'http://localhost', accountOf: async () => null });
  const unhandled = vi.fn();
  app.onError((error, c) => {
    unhandled(error);
    return c.text('unhandled', 500);
  });
  const post = (events: PaymentEvent[]) => app.request('/webhooks/stub', { method: 'POST', body: JSON.stringify(events) });
  return { post, unhandled, stored: () => eventIds };
}

describe('a webhook with a Refund no Purchase matches', () => {
  const logged = vi.fn();
  beforeEach(() => {
    logged.mockReset();
    vi.spyOn(console, 'error').mockImplementation(logged);
  });
  afterEach(() => vi.restoreAllMocks());

  it('gets 503 when it names only the payment: its event ID is not kept, the others in the request are', async () => {
    const { post, unhandled, stored } = setup();
    const named = (eventId: string): PaymentEvent => ({ eventId, type: 'refund', purchaseId: 'pur_nobody' });
    const res = await post([named('before'), { eventId: 'early', type: 'refund', providerRef: 'txn_1' }, named('after')]);
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ code: 'RETRY_LATER' });
    expect(stored()).toEqual(['before', 'after']);
    expect(unhandled).not.toHaveBeenCalled();
    expect(logged.mock.calls).toEqual([[JSON.stringify({ msg: 'refund matches no payment yet', provider: 'stub', event: 'early' })]]);
  });

  it('still gets 200 when it names a Purchase', async () => {
    const { post, stored } = setup();
    expect((await post([{ eventId: 'unknown', type: 'refund', purchaseId: 'pur_nobody' }])).status).toBe(200);
    expect(stored()).toEqual(['unknown']);
    expect(logged).not.toHaveBeenCalled();
  });
});
