import type { ServerManifest } from '@hwdojo/content';
import { fixedClock } from '@hwdojo/shared';
import { describe, expect, it } from 'vitest';
import { Admin } from '../src/admin/service.ts';
import { pageViewsDaily, passEntries, purchases, users } from '../src/schema.ts';
import { Browser, NOW, authApp } from './auth-harness.ts';
import { useTestDatabase } from './test-database.ts';

// The admin Overview dashboard (#282): totals against the previous period, daily series, countries.
const database = useTestDatabase();
const manifest = { contentSet: 'test', urls: [], paths: [], redirects: [], termsVersion: null, lessons: [], checkpoints: {}, labs: [], pricing: { placeholder: true, checkoutOpen: false, plans: [] } } as unknown as ServerManifest;

type Dash = {
  days: number;
  from: string;
  to: string;
  current: { views: number; signUps: number; sales: number; benchOpens: number };
  previous: { views: number; signUps: number; sales: number; benchOpens: number };
  revenue: { currency: string; amountMinor: number }[];
  activePasses: number;
  daily: { day: string; views: number; signUps: number }[];
  countries: { key: string; views: number }[];
  pages: { key: string; views: number }[];
};

async function setup() {
  const ctx = await authApp(database.current, { manifest });
  const email = `dash-admin-${Date.now()}@test.hwdojo.com`;
  const admin = new Browser(ctx.app, '203.0.113.81');
  await admin.signInWithCode(database.current, email);
  await new Admin(database.current.db, fixedClock(NOW)).bootstrapAdmin(email);
  await admin.signInWithCode(database.current, email);
  const get = async (days = 7) => (await (await admin.fetch(`/api/admin/dashboard?days=${days}`)).json()) as Dash;
  return { ctx, admin, get };
}

const day = (offset: number) => new Date(NOW.getTime() - offset * 86_400_000).toISOString().slice(0, 10);

describe('the Overview dashboard', () => {
  it('counts the range against the period before it, day by day, and by country', async () => {
    const { get } = await setup();
    const before = await get(7);
    expect(before.daily).toHaveLength(7);
    expect(before.to).toBe(day(0));
    expect(before.from).toBe(day(6));

    const tag = `${Date.now()}`;
    const db = database.current.db;
    const view = (offset: number, country: string, views: number) => ({ day: day(offset), path: `/dash-${tag}`, referrerHost: '', utmSource: '', country, device: 'desktop', views });
    await db.insert(pageViewsDaily).values([view(0, 'IN', 5), view(2, 'US', 3), view(8, 'IN', 4)]);
    const id = `dash-${tag}`;
    await db.insert(users).values({ id, name: 'Dash', email: `dash-${tag}@example.com`, createdAt: new Date(NOW.getTime() - 3_600_000) });
    await db.insert(purchases).values({ id: `dash-p-${tag}`, userId: id, plan: '3m', months: 3, currency: 'USD', amountMinor: 4900, provider: 'fake', status: 'paid', createdAt: NOW, paidAt: new Date(NOW.getTime() - 60_000) });
    await db.insert(passEntries).values({ userId: id, source: 'purchase', purchaseId: `dash-p-${tag}`, months: 3, acquiredAt: new Date(NOW.getTime() - 60_000) });

    const after = await get(7);
    expect(after.current.views - before.current.views).toBe(8);
    expect(after.previous.views - before.previous.views).toBe(4);
    expect(after.current.signUps - before.current.signUps).toBe(1);
    expect(after.current.sales - before.current.sales).toBe(1);
    expect(after.activePasses - before.activePasses).toBe(1);
    const usd = (d: Dash) => d.revenue.find((r) => r.currency === 'USD')?.amountMinor ?? 0;
    expect(usd(after) - usd(before)).toBe(4900);
    const today = (d: Dash) => d.daily.find((x) => x.day === day(0))?.views ?? 0;
    expect(today(after) - today(before)).toBe(5);
    const country = (d: Dash, c: string) => d.countries.find((x) => x.key === c)?.views ?? 0;
    expect(country(after, 'IN') - country(before, 'IN')).toBe(5);
    expect(country(after, 'US') - country(before, 'US')).toBe(3);
  });

  it('takes 7, 30 or 90 days, and is for Admins only', async () => {
    const { ctx, admin, get } = await setup();
    expect((await get(30)).daily).toHaveLength(30);
    expect((await admin.fetch('/api/admin/dashboard?days=12')).status).toBe(400);
    const learner = new Browser(ctx.app, '203.0.113.82');
    await learner.signInWithCode(database.current, `dash-learner-${Date.now()}@test.hwdojo.com`);
    expect((await learner.fetch('/api/admin/dashboard?days=7')).status).toBe(404);
  });
});
