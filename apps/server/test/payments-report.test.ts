import { fixedClock } from '@hwdojo/shared';
import { eq, sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { PaymentsReport } from '../src/payments/report.ts';
import { adminActions, passEntries, purchases, users } from '../src/schema.ts';
import { useTestDatabase } from './test-database.ts';

// Payments list and export (spec #139, ticket #167).
const database = useTestDatabase();
const NOW = new Date('2026-12-05T12:00:00Z');
const at = (iso: string) => new Date(iso);

beforeEach(async () => {
  const db = database.current.db;
  await db.execute(sql`truncate purchases, pass_entries restart identity cascade`);
  await db.execute(sql`delete from users where id in ('admin-1', 'buyer-1', 'buyer-2')`);
  await db.insert(users).values([
    { id: 'admin-1', name: 'Asha', email: 'asha@test.hwdojo.com', role: 'admin' },
    { id: 'buyer-1', name: 'Bo', email: 'bo@test.hwdojo.com' },
    { id: 'buyer-2', name: 'Cy', email: '=cmd@test.hwdojo.com' },
  ]);
  await db.insert(purchases).values([
    { id: 'pur_1', userId: 'buyer-1', plan: '3m', months: 3, currency: 'INR', amountMinor: 149900, provider: 'fake', providerRef: 'r1', status: 'paid', createdAt: at('2026-12-01T10:00:00Z'), paidAt: at('2026-12-01T10:01:00Z') },
    { id: 'pur_2', userId: 'buyer-1', plan: '12m', months: 12, currency: 'INR', amountMinor: 399900, provider: 'fake', providerRef: 'r2', status: 'refunded', createdAt: at('2026-12-02T10:00:00Z'), paidAt: at('2026-12-02T10:01:00Z'), refundedAt: at('2026-12-03T10:00:00Z') },
    { id: 'pur_3', userId: 'buyer-2', plan: '3m', months: 3, currency: 'USD', amountMinor: 1900, provider: 'fake', providerRef: 'r3', status: 'paid', createdAt: at('2026-12-03T10:00:00Z'), paidAt: at('2026-12-03T10:01:00Z') },
    { id: 'pur_4', userId: 'buyer-2', plan: '12m', months: 12, currency: 'USD', amountMinor: 4900, provider: 'fake', providerRef: null, status: 'pending', createdAt: at('2026-12-05T10:00:00Z') },
    { id: 'pur_5', userId: 'buyer-1', plan: '3m', months: 3, currency: 'INR', amountMinor: 149900, provider: 'fake', providerRef: null, status: 'pending', createdAt: at('2026-12-05T11:30:00Z') },
  ]);
  await db.insert(passEntries).values({ userId: 'buyer-1', source: 'grant', months: 0, days: 14, acquiredAt: at('2026-12-04T09:00:00Z') });
});

describe('Payments', { timeout: 60_000 }, () => {
  it('lists Purchases and Grants together, newest first, with filters', async () => {
    const r = new PaymentsReport(database.current.db, fixedClock(NOW));
    expect((await r.list()).map((x) => x.id)).toEqual(['pur_5', 'pur_4', 'grant_1', 'pur_3', 'pur_2', 'pur_1']);
    expect((await r.list({ currency: 'INR' })).map((x) => x.id)).toEqual(['pur_5', 'pur_2', 'pur_1']);
    expect((await r.list({ status: 'refunded' })).map((x) => x.id)).toEqual(['pur_2']);
    expect((await r.list({ source: 'grant' }))[0]).toMatchObject({ id: 'grant_1', days: 14, currency: null, amountMinor: null, status: 'active', email: 'bo@test.hwdojo.com' });
    expect((await r.list({ from: '2026-12-02', to: '2026-12-03' })).map((x) => x.id)).toEqual(['pur_3', 'pur_2']);
  });

  it('totals each currency on its own: paid, refunded and net', async () => {
    const r = new PaymentsReport(database.current.db, fixedClock(NOW));
    expect(await r.totals()).toEqual({
      INR: { paidMinor: 549800, refundedMinor: 399900, netMinor: 149900 },
      USD: { paidMinor: 1900, refundedMinor: 0, netMinor: 1900 },
    });
  });

  it('shows Purchases pending for over an hour', async () => {
    const r = new PaymentsReport(database.current.db, fixedClock(NOW));
    expect((await r.stuck()).map((p) => p.id)).toEqual(['pur_4']);
  });

  it('exports a CSV for a range, with email addresses only when asked for; each export is recorded', async () => {
    const db = database.current.db;
    const r = new PaymentsReport(db, fixedClock(NOW));
    const without = await r.exportCsv({ from: '2026-12-01', to: '2026-12-03', emails: false, actorId: 'admin-1', reason: 'Monthly books' });
    const lines = without.trim().split('\n');
    expect(lines[0]).toBe('when,account,source,plan,months,days,currency,amount,status,provider,provider_ref,id');
    expect(lines).toHaveLength(4);
    expect(lines[1]).toBe('2026-12-03T10:00:00.000Z,buyer-2,purchase,3m,3,0,USD,19.00,paid,fake,r3,pur_3');
    expect(without).not.toContain('@test.hwdojo.com');

    const withEmails = await r.exportCsv({ from: '2026-12-01', to: '2026-12-05', emails: true, actorId: 'admin-1', reason: 'For the accountant' });
    expect(withEmails.split('\n')[0]).toBe('when,account,email,source,plan,months,days,currency,amount,status,provider,provider_ref,id');
    expect(withEmails).toContain(',bo@test.hwdojo.com,');
    // A value that a spreadsheet would run as a formula is defused.
    expect(withEmails).toContain(",'=cmd@test.hwdojo.com,");
    const actions = await db.select().from(adminActions).where(eq(adminActions.action, 'payments-export'));
    expect(actions.map((a) => [a.reason, (a.details as { emails: boolean }).emails, (a.details as { rows: number }).rows])).toEqual([
      ['Monthly books', false, 3],
      ['For the accountant', true, 6],
    ]);
  });
});
