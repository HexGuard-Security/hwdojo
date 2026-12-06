import type { ServerManifest } from '@hwdojo/content';
import { fixedClock } from '@hwdojo/shared';
import { describe, expect, it } from 'vitest';
import { Admin } from '../src/admin/service.ts';
import { passEntries, purchases, users } from '../src/schema.ts';
import { Browser, NOW, authApp } from './auth-harness.ts';
import { useTestDatabase } from './test-database.ts';

// The Accounts table and its counts (#281).
const database = useTestDatabase();
const manifest = { contentSet: 'test', urls: [], paths: [], redirects: [], termsVersion: null, lessons: [], checkpoints: {}, labs: [], pricing: { placeholder: true, checkoutOpen: false, plans: [] } } as unknown as ServerManifest;

type Row = { id: string; email: string; roles: string[]; pass: string; paid: boolean; disabled: boolean };
type Directory = { summary: Record<string, number>; total: number; accounts: Row[] };

async function setup() {
  const ctx = await authApp(database.current, { manifest });
  const tag = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const adminEmail = `dir-admin-${tag}@test.hwdojo.com`;
  const admin = new Browser(ctx.app, '203.0.113.71');
  await admin.signInWithCode(database.current, adminEmail);
  await new Admin(database.current.db, fixedClock(NOW)).bootstrapAdmin(adminEmail);
  await admin.signInWithCode(database.current, adminEmail);
  const db = database.current.db;
  const make = async (name: string, extra: Partial<typeof users.$inferInsert> = {}) => {
    const id = `dir-${name}-${tag}`;
    await db.insert(users).values({ id, name, email: `${name}-${tag}@example.com`, createdAt: new Date(NOW.getTime() - 86_400_000), ...extra });
    return id;
  };
  const ids = {
    plain: await make('plain'),
    granted: await make('granted'),
    buyer: await make('buyer'),
    lapsed: await make('lapsed', { createdAt: new Date(NOW.getTime() - 60 * 86_400_000) }),
    editor: await make('editor', { role: 'editor' }),
    off: await make('off', { banned: true }),
  };
  await db.insert(passEntries).values({ userId: ids.granted, source: 'grant', months: 1, acquiredAt: NOW });
  await db.insert(purchases).values({ id: `dir-p-${tag}`, userId: ids.buyer, plan: '3m', months: 3, currency: 'USD', amountMinor: 4900, provider: 'fake', status: 'paid', createdAt: NOW, paidAt: NOW });
  await db.insert(passEntries).values({ userId: ids.buyer, source: 'purchase', purchaseId: `dir-p-${tag}`, months: 3, acquiredAt: NOW });
  await db.insert(passEntries).values({ userId: ids.lapsed, source: 'grant', months: 1, acquiredAt: new Date(NOW.getTime() - 50 * 86_400_000) });
  const get = async (q = '') => (await (await admin.fetch(`/api/admin/accounts/directory${q}`)).json()) as Directory;
  return { ctx, admin, ids, get, tag };
}

describe('the Accounts directory', () => {
  it('lists real Accounts with their Pass state, never test-domain ones', async () => {
    const { ids, get, tag } = await setup();
    const all = await get();
    const mine = all.accounts.filter((a) => a.email.includes(tag));
    expect(mine.map((a) => a.id).sort()).toEqual(Object.values(ids).sort());
    const by = (id: string) => mine.find((a) => a.id === id);
    expect(by(ids.granted)).toMatchObject({ pass: 'active', paid: false });
    expect(by(ids.buyer)).toMatchObject({ pass: 'active', paid: true });
    expect(by(ids.lapsed)).toMatchObject({ pass: 'ended' });
    expect(by(ids.plain)).toMatchObject({ pass: 'none', roles: [] });
    expect(by(ids.editor)?.roles).toEqual(['editor']);
    expect(all.accounts.some((a) => a.email.endsWith('@test.hwdojo.com'))).toBe(false);
    expect(all.total).toBe(all.summary.accounts);
  });

  it('filters and sorts, and the summary counts the whole set', async () => {
    const { ids, get, tag } = await setup();
    const only = async (filter: string) => (await get(`?filter=${filter}`)).accounts.filter((a) => a.email.includes(tag)).map((a) => a.id).sort();
    expect(await only('pass')).toEqual([ids.buyer, ids.granted].sort());
    expect(await only('paid')).toEqual([ids.buyer]);
    expect(await only('grant')).toEqual([ids.granted]);
    expect(await only('staff')).toEqual([ids.editor]);
    expect(await only('disabled')).toEqual([ids.off]);
    const byEmail = (await get('?sort=email')).accounts.map((a) => a.email);
    expect(byEmail).toEqual([...byEmail].sort((a, b) => a.localeCompare(b)));
    const s = (await get()).summary;
    expect(s.activePass).toBeGreaterThanOrEqual(2);
    expect(s.paying).toBeGreaterThanOrEqual(1);
    expect(s.disabled).toBeGreaterThanOrEqual(1);
    expect((await get('?filter=nope')).summary).toBeUndefined();
  });

  it('is for Admins only', async () => {
    const { ctx } = await setup();
    const learner = new Browser(ctx.app, '203.0.113.72');
    await learner.signInWithCode(database.current, `dir-learner-${Date.now()}@test.hwdojo.com`);
    expect((await learner.fetch('/api/admin/accounts/directory')).status).toBe(404);
  });
});
