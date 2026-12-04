import { fixedClock } from '@hwdojo/shared';
import { eq, sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import type { PaymentProvider, RefundRequest } from '../src/payments/provider.ts';
import { Refunds } from '../src/payments/refunds.ts';
import { adminActions, purchases, users } from '../src/schema.ts';
import { useTestDatabase } from './test-database.ts';

// Refunds and Receipts, stubbed (spec #139, ticket #168).
const database = useTestDatabase();
const NOW = new Date('2026-12-10T12:00:00Z');

beforeEach(async () => {
  const db = database.current.db;
  await db.execute(sql`truncate purchases, pass_entries restart identity cascade`);
  await db.execute(sql`delete from users where id in ('admin-1', 'buyer-1')`);
  await db.insert(users).values([
    { id: 'admin-1', name: 'Asha', email: 'asha@test.hwdojo.com', role: 'admin' },
    { id: 'buyer-1', name: 'Bo', email: 'bo@test.hwdojo.com' },
  ]);
  await db.insert(purchases).values([
    { id: 'pur_recent', userId: 'buyer-1', plan: '3m', months: 3, currency: 'INR', amountMinor: 149900, provider: 'razorpay', providerRef: 'pay_1', status: 'paid', createdAt: new Date('2026-12-05T10:00:00Z'), paidAt: new Date('2026-12-05T10:01:00Z') },
    { id: 'pur_old', userId: 'buyer-1', plan: '3m', months: 3, currency: 'USD', amountMinor: 1900, provider: 'paddle', providerRef: 'txn_1', status: 'paid', createdAt: new Date('2026-11-01T10:00:00Z'), paidAt: new Date('2026-11-01T10:01:00Z') },
    { id: 'pur_pending', userId: 'buyer-1', plan: '3m', months: 3, currency: 'INR', amountMinor: 149900, provider: 'razorpay', providerRef: null, status: 'pending', createdAt: NOW },
  ]);
});

const notConnected: PaymentProvider = { id: 'razorpay', createCheckout: async () => ({ redirectUrl: '/' }), parseWebhook: async () => null };

describe('Refund…', { timeout: 60_000 }, () => {
  it('with no provider support: says so, and nothing changes', async () => {
    const db = database.current.db;
    const refunds = new Refunds(db, fixedClock(NOW), [notConnected]);
    expect(await refunds.refund('pur_recent', 'admin-1', 'Asked within 14 days')).toBe('NOT_CONNECTED');
    expect((await db.select().from(purchases).where(eq(purchases.id, 'pur_recent')))[0]!.status).toBe('paid');
    expect(await db.select().from(adminActions).where(eq(adminActions.action, 'refund-request'))).toEqual([]);
    expect(await refunds.refund('pur_pending', 'admin-1', 'x')).toBe('NOT_PAID');
  });

  it('through the provider interface the payment tickets implement: a full refund, recorded with the reason', async () => {
    const db = database.current.db;
    const asked: RefundRequest[] = [];
    const razorpay: PaymentProvider = { ...notConnected, refund: async (r) => void asked.push(r) };
    expect(await new Refunds(db, fixedClock(NOW), [razorpay]).refund('pur_recent', 'admin-1', 'Bought by mistake')).toBe('REQUESTED');
    expect(asked).toEqual([{ purchaseId: 'pur_recent', providerRef: 'pay_1', amountMinor: 149900, currency: 'INR', reason: 'Bought by mistake' }]);
    // The provider's webhook confirms it later; until then it stays paid.
    expect((await db.select().from(purchases).where(eq(purchases.id, 'pur_recent')))[0]!.status).toBe('paid');
    expect((await db.select().from(adminActions).where(eq(adminActions.action, 'refund-request')))[0]).toMatchObject({ targetId: 'buyer-1', reason: 'Bought by mistake' });
  });

  it('shows the 14-day window, and Receipts only once the provider has them', async () => {
    const db = database.current.db;
    const none = new Refunds(db, fixedClock(NOW), [notConnected]);
    expect(await none.details('pur_recent')).toMatchObject({ withinWindow: true, windowEnds: '2026-12-19T10:01:00.000Z', refundConnected: false, receipt: null });
    expect(await none.details('pur_old')).toMatchObject({ withinWindow: false, receipt: null });
    const withReceipts: PaymentProvider = { ...notConnected, receipt: async () => ({ viewUrl: 'https://rzp.io/r/1', canResend: true }), resendReceipt: async () => undefined };
    expect(await new Refunds(db, fixedClock(NOW), [withReceipts]).details('pur_recent')).toMatchObject({ receipt: { viewUrl: 'https://rzp.io/r/1', canResend: true } });
    expect(await none.resendReceipt('pur_recent')).toBe('NOT_AVAILABLE');
  });
});
