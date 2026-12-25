import { fixedClock } from '@hwdojo/shared';
import { describe, expect, it, vi } from 'vitest';
import type { RefundResult, Refunds } from '../payments/refunds.ts';
import { adminRoutes } from './routes.ts';
import type { Admin } from './service.ts';

/*
 * What the admin's refund route answers for each result. Refunds is a stand-in here: its locking and
 * records are tested against Postgres, in test/refunds.test.ts.
 */
const NOW = new Date('2026-12-10T12:00:00Z');
const ORIGIN = 'http://localhost';

function setup(result: RefundResult) {
  const refund = vi.fn(async () => result);
  const app = adminRoutes({} as Admin, {
    clock: fixedClock(NOW),
    origin: ORIGIN,
    viewerOf: async () => ({ id: 'admin-1', role: 'admin', sessionCreatedAt: NOW }),
    refunds: { refund } as unknown as Refunds,
  });
  const post = (body: unknown) => app.request('/payments/pur_1/refund', { method: 'POST', headers: { origin: ORIGIN, 'content-type': 'application/json' }, body: JSON.stringify(body) });
  return { refund, post };
}

describe('POST /payments/:id/refund', () => {
  it('answers 202 once the provider took the request', async () => {
    const { refund, post } = setup('REQUESTED');
    const res = await post({ reason: 'Bought by mistake' });
    expect([res.status, await res.json()]).toEqual([202, { ok: true }]);
    expect(refund).toHaveBeenCalledExactlyOnceWith('pur_1', 'admin-1', 'Bought by mistake', undefined);
  });

  it.each([
    ['NOT_FOUND', 404],
    ['NOT_PAID', 409],
    ['NOT_CONNECTED', 409],
    ['NO_PROVIDER_REF', 409],
    ['ALREADY_REQUESTED', 409],
    ['NOT_CONFIRMED', 502],
  ] as const)('answers %s with %i and only the code', async (result, status) => {
    const res = await setup(result).post({ reason: 'Bought by mistake' });
    expect([res.status, await res.json()]).toEqual([status, { code: result }]);
  });

  it('passes on the earlier request the Admin was shown', async () => {
    const { refund, post } = setup('REQUESTED');
    expect((await post({ reason: 'Provider rejected it', previousRequest: 7 })).status).toBe(202);
    expect(refund).toHaveBeenCalledExactlyOnceWith('pur_1', 'admin-1', 'Provider rejected it', 7);
  });

  it.each([{ reason: '' }, { reason: 'Bad ID', previousRequest: '7' }, { reason: 'Bad ID', previousRequest: 0 }, { reason: 'Bad ID', previousRequest: null }])('refuses %j without asking for a refund', async (body) => {
    const { refund, post } = setup('REQUESTED');
    expect((await post(body)).status).toBe(400);
    expect(refund).not.toHaveBeenCalled();
  });
});
