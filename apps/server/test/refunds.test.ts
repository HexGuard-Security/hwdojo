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
  // admin_actions refuses deletes, so each test starts by emptying it whole.
  await db.execute(sql`truncate purchases, pass_entries, admin_actions restart identity cascade`);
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

const requests = () => database.current.db.select().from(adminActions).where(eq(adminActions.action, 'refund-request')).orderBy(adminActions.id);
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

describe('asking for the same refund again', { timeout: 60_000 }, () => {
  /** Razorpay with refunds, counting what reaches it. */
  function connected(answer: () => Promise<void> = async () => {}) {
    const asked: RefundRequest[] = [];
    const provider: PaymentProvider = {
      ...notConnected,
      refund: async (r) => {
        asked.push(r);
        await answer();
      },
    };
    return { asked, refunds: new Refunds(database.current.db, fixedClock(NOW), [provider]) };
  }
  const lastId = async (refunds: Refunds) => (await refunds.details('pur_recent'))?.lastRequest?.id;

  it('records the first request once, before the provider is called and outside any transaction', async () => {
    const seen: number[] = [];
    // Another connection sees the row, and can lock the Purchase, only once the transaction is over.
    const { asked, refunds } = connected(async () => {
      seen.push((await requests()).length);
      await database.current.db.execute(sql`select 1 from purchases where id = 'pur_recent' for update nowait`);
    });
    expect((await refunds.details('pur_recent'))?.lastRequest).toBeNull();
    expect(await refunds.refund('pur_recent', 'admin-1', 'Bought by mistake')).toBe('REQUESTED');
    expect(seen).toEqual([1]);
    expect(asked).toHaveLength(1);
    const rows = await requests();
    expect(rows).toEqual([expect.objectContaining({ actorId: 'admin-1', targetId: 'buyer-1', reason: 'Bought by mistake', details: { purchase: 'pur_recent', amountMinor: 149900, currency: 'INR' } })]);
    expect((await refunds.details('pur_recent'))?.lastRequest).toEqual({ id: rows[0]!.id, at: NOW.toISOString() });
    // Another Purchase by the same Learner is not affected.
    expect((await refunds.details('pur_old'))?.lastRequest).toBeNull();
  });

  it('a second request does not reach the provider', async () => {
    const { asked, refunds } = connected();
    await refunds.refund('pur_recent', 'admin-1', 'Bought by mistake');
    expect(await refunds.refund('pur_recent', 'admin-1', 'Pressed again')).toBe('ALREADY_REQUESTED');
    expect(asked).toHaveLength(1);
    expect(await requests()).toHaveLength(1);
  });

  it('two first requests at the same moment reach the provider once', async () => {
    const { asked, refunds } = connected();
    const results = await Promise.all([refunds.refund('pur_recent', 'admin-1', 'First Admin'), refunds.refund('pur_recent', 'admin-1', 'Second Admin')]);
    expect(results.sort()).toEqual(['ALREADY_REQUESTED', 'REQUESTED']);
    expect(asked).toHaveLength(1);
    expect(await requests()).toHaveLength(1);
  });

  it('a provider that fails leaves a record, and a plain retry is blocked', async () => {
    const { asked, refunds } = connected(async () => {
      throw new Error('timed out');
    });
    expect(await refunds.refund('pur_recent', 'admin-1', 'Bought by mistake')).toBe('NOT_CONFIRMED');
    expect(await requests()).toHaveLength(1);
    expect(await refunds.refund('pur_recent', 'admin-1', 'Try again')).toBe('ALREADY_REQUESTED');
    expect(asked).toHaveLength(1);
    expect(await requests()).toHaveLength(1);
  });

  it('a confirmed repeat works once, and an out-of-date request ID is refused', async () => {
    const { asked, refunds } = connected();
    await refunds.refund('pur_recent', 'admin-1', 'Bought by mistake');
    const first = await lastId(refunds);
    expect(await refunds.refund('pur_recent', 'admin-1', 'Provider rejected it', first)).toBe('REQUESTED');
    expect(await refunds.refund('pur_recent', 'admin-1', 'Old page', first)).toBe('ALREADY_REQUESTED');
    expect(asked.map((r) => r.reason)).toEqual(['Bought by mistake', 'Provider rejected it']);
    expect(await requests()).toHaveLength(2);
    expect(await lastId(refunds)).toBeGreaterThan(first!);
  });

  it('two confirmed repeats at the same moment reach the provider once', async () => {
    const { asked, refunds } = connected();
    await refunds.refund('pur_recent', 'admin-1', 'Bought by mistake');
    const first = await lastId(refunds);
    const results = await Promise.all([refunds.refund('pur_recent', 'admin-1', 'First Admin', first), refunds.refund('pur_recent', 'admin-1', 'Second Admin', first)]);
    expect(results.sort()).toEqual(['ALREADY_REQUESTED', 'REQUESTED']);
    expect(asked).toHaveLength(2);
    expect(await requests()).toHaveLength(2);
  });

  it('every refusal writes nothing and sends nothing', async () => {
    const db = database.current.db;
    await db.insert(purchases).values([
      { id: 'pur_noref', userId: 'buyer-1', plan: '3m', months: 3, currency: 'INR', amountMinor: 149900, provider: 'razorpay', providerRef: null, status: 'paid', createdAt: NOW, paidAt: NOW },
      { id: 'pur_refunded', userId: 'buyer-1', plan: '3m', months: 3, currency: 'INR', amountMinor: 149900, provider: 'razorpay', providerRef: 'pay_2', status: 'refunded', createdAt: NOW, paidAt: NOW, refundedAt: NOW },
    ]);
    const { asked, refunds } = connected();
    expect(await refunds.refund('pur_nobody', 'admin-1', 'No such Purchase')).toBe('NOT_FOUND');
    expect(await refunds.refund('pur_pending', 'admin-1', 'Not paid yet')).toBe('NOT_PAID');
    expect(await refunds.refund('pur_refunded', 'admin-1', 'Already refunded')).toBe('NOT_PAID');
    expect(await refunds.refund('pur_old', 'admin-1', 'No Paddle here')).toBe('NOT_CONNECTED');
    expect(await refunds.refund('pur_noref', 'admin-1', 'No provider reference')).toBe('NO_PROVIDER_REF');
    expect(asked).toEqual([]);
    expect(await requests()).toEqual([]);
  });
});
