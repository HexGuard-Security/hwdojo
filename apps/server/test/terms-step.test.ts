import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { users } from '../src/schema.ts';
import { Browser, hw101App, hw101Browser, NOW } from './auth-harness.ts';
import { useTestDatabase } from './test-database.ts';

// An Account made on hw101.me hasn't accepted HWDOJO's Terms: hwdojo.com asks first (plan 2, task 4).
const database = useTestDatabase();
let n = 0;
const unique = () => {
  n += 1;
  return { email: `terms${n}-${Date.now()}@test.hwdojo.com`, ip: `198.51.100.${n + 100}` };
};

async function madeOnHw101() {
  const ctx = await hw101App(database.current);
  const { email, ip } = unique();
  await hw101Browser(ctx.app, ip).signInWithCode(database.current, email);
  const learner = new Browser(ctx.hwdojo, ip);
  await learner.signInWithCode(database.current, email);
  return { ...ctx, email, learner };
}

describe('HWDOJO\'s Terms for an Account made on hw101.me', () => {
  it('shows the session, with no Terms, so the site can ask', async () => {
    const { learner, email } = await madeOnHw101();
    expect((await learner.session())?.user).toMatchObject({ email, termsVersion: null });
    expect(await (await learner.fetch('/api/account/terms')).json()).toEqual({ version: '2026-12-01', accepted: false });
  });

  it('is signed out for everything else on hwdojo.com until it accepts', async () => {
    const { learner, email } = await madeOnHw101();
    expect((await learner.fetch('/api/account/settings')).status).toBe(401);
    expect((await learner.fetch('/api/learning/progress')).status).toBe(401);
    // Better Auth's own endpoints too, except the session lookup and signing out.
    const listed = await learner.fetch('/api/auth/list-sessions');
    expect(listed.status).toBe(403);
    expect(await listed.json()).toEqual({ code: 'TERMS_REQUIRED' });
    expect((await learner.fetch('/api/auth/update-user', { method: 'POST', json: { name: 'x' } })).status).toBe(403);
    // Even with a role, the admin stays hidden.
    await database.current.db.update(users).set({ role: 'admin' }).where(eq(users.email, email));
    expect((await learner.fetch('/admin')).status).toBe(404);
    expect((await learner.fetch('/api/admin/accounts')).status).toBeGreaterThanOrEqual(401);
  });

  it('accepts the Terms in effect, and only those', async () => {
    const { learner, email } = await madeOnHw101();
    const wrong = await learner.fetch('/api/account/terms', { method: 'POST', json: { version: '2025-01-01' } });
    expect(wrong.status).toBe(409);
    expect(await wrong.json()).toEqual({ code: 'TERMS_CHANGED' });
    const foreign = await learner.fetch('/api/account/terms', { method: 'POST', headers: { origin: 'https://evil.example' }, json: { version: '2026-12-01' } });
    expect(foreign.status).toBe(403);
    const ok = await learner.fetch('/api/account/terms', { method: 'POST', json: { version: '2026-12-01' } });
    expect(ok.status).toBe(200);
    const [row] = await database.current.db.select().from(users).where(eq(users.email, email));
    expect(row?.termsVersion).toBe('2026-12-01');
    expect(row?.termsAcceptedAt?.toISOString()).toBe(NOW.toISOString());
    expect((await learner.fetch('/api/account/settings')).status).toBe(200);
    expect((await learner.fetch('/api/auth/list-sessions')).status).toBe(200);
    expect(await (await learner.fetch('/api/account/terms')).json()).toEqual({ version: '2026-12-01', accepted: true });
  });

  it('can download its data, and delete the Account, without accepting', async () => {
    const { learner, email } = await madeOnHw101();
    const exported = await learner.fetch('/api/account/export');
    expect(exported.status).toBe(200);
    expect(await exported.json()).toMatchObject({ account: { email, termsVersion: null } });
    const deleted = await learner.fetch('/api/account/delete', { method: 'POST', json: { confirm: 'DELETE' } });
    expect(deleted.status).toBe(200);
    expect(await database.current.db.select().from(users).where(eq(users.email, email))).toEqual([]);
  });

  it('can still sign out', async () => {
    const { learner } = await madeOnHw101();
    expect((await learner.fetch('/api/auth/sign-out', { method: 'POST', json: {} })).status).toBe(200);
    expect(await learner.session()).toBeNull();
  });

  it('needs a sign-in to accept', async () => {
    const { hwdojo } = await hw101App(database.current);
    const res = await new Browser(hwdojo, '198.51.100.250').fetch('/api/account/terms', { method: 'POST', json: { version: '2026-12-01' } });
    expect(res.status).toBe(401);
  });

  it('changes nothing for an Account made on hwdojo.com', async () => {
    const { hwdojo } = await hw101App(database.current);
    const { email, ip } = unique();
    const learner = new Browser(hwdojo, ip);
    await learner.signInWithCode(database.current, email);
    expect((await learner.fetch('/api/account/settings')).status).toBe(200);
    const again = await learner.fetch('/api/account/terms', { method: 'POST', json: { version: '2026-12-01' } });
    expect(again.status).toBe(200);
    const [row] = await database.current.db.select().from(users).where(eq(users.email, email));
    expect(row?.termsAcceptedAt?.toISOString()).toBe(NOW.toISOString());
  });
});
