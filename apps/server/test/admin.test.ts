import { fixedClock } from '@hwdojo/shared';
import { eq, sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { Admin } from '../src/admin/service.ts';
import { adminActions, itemProgress, users } from '../src/schema.ts';
import { Browser, NOW, authApp } from './auth-harness.ts';
import { useTestDatabase } from './test-database.ts';

const database = useTestDatabase();
let n = 0;

async function person(app: Awaited<ReturnType<typeof authApp>>['app']) {
  n += 1;
  const email = `admin-${n}-${Date.now()}@test.hwdojo.com`;
  const browser = new Browser(app, `203.0.113.${n + 40}`);
  await browser.signInWithCode(database.current, email);
  const [row] = await database.current.db.select({ id: users.id }).from(users).where(eq(users.email, email));
  return { browser, email, id: row?.id ?? '' };
}
const makeAdmin = (email: string) => new Admin(database.current.db, fixedClock(NOW)).bootstrapAdmin(email);
const post = (b: Browser, path: string, json: unknown) => b.fetch(path, { method: 'POST', json });

async function setup() {
  const ctx = await authApp(database.current);
  const admin = await person(ctx.app);
  expect(await makeAdmin(admin.email)).toBe('OK');
  // Roles are read from the session, so sign in again after becoming an Admin.
  await admin.browser.signInWithCode(database.current, admin.email);
  const learner = await person(ctx.app);
  return { ...ctx, admin, learner };
}

describe('who may use /api/admin', () => {
  it('signed-out → 404, a Learner → 404 (the admin doesn’t exist for them), an Admin → 200', async () => {
    const { app, admin, learner } = await setup();
    expect((await new Browser(app).fetch('/api/admin/me')).status).toBe(404);
    const forbidden = await learner.browser.fetch('/api/admin/me');
    expect(forbidden.status).toBe(404);
    expect(await forbidden.json()).toEqual({ code: 'NOT_FOUND' });
    expect(await (await admin.browser.fetch('/api/admin/me')).json()).toEqual({ id: admin.id, roles: ['admin'], sections: ['overview', 'content', 'search', 'releases', 'campaigns', 'support', 'community', 'accounts', 'payments', 'settings', 'metrics'], authorName: null });
  });

  it('an Admin whose sign-in is older than 12 hours must sign in again', async () => {
    const { admin, clock } = await setup();
    clock.advance(Date.now() - NOW.getTime() + 13 * 60 * 60 * 1000);
    const res = await admin.browser.fetch('/api/admin/me');
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ code: 'RECENT_SIGN_IN_REQUIRED' });
  });

  it('refuses cross-origin changes', async () => {
    const { admin, learner } = await setup();
    const res = await admin.browser.fetch(`/api/admin/accounts/${learner.id}/disabled`, {
      method: 'POST',
      json: { disabled: true, reason: 'test' },
      headers: { origin: 'https://evil.example' },
    });
    expect(res.status).toBe(403);
  });

  it("Better Auth's own admin endpoints (impersonate, remove user) don't exist", async () => {
    const { admin, learner } = await setup();
    for (const path of ['impersonate-user', 'remove-user', 'set-role', 'ban-user']) {
      const res = await admin.browser.fetch(`/api/auth/admin/${path}`, { method: 'POST', json: { userId: learner.id } });
      expect(res.status, path).toBe(404);
    }
    const [row] = await database.current.db.select().from(users).where(eq(users.id, learner.id));
    expect(row).toBeDefined();
  });
});

describe('Editor and Reviewer roles (spec #139, ticket #141)', () => {
  /** An Account given `role` by the Admin (with a reason), signed in again so the session carries it. */
  async function withRole(ctx: Awaited<ReturnType<typeof setup>>, role: 'editor' | 'reviewer') {
    const who = await person(ctx.app);
    const res = await post(ctx.admin.browser, `/api/admin/accounts/${who.id}/roles`, { role, grant: true, reason: `Hired as ${role}` });
    expect(res.status).toBe(200);
    await who.browser.signInWithCode(database.current, who.email);
    return who;
  }

  // Every /api/admin endpoint, and whether each role may use it.
  const ENDPOINTS: { method: 'GET' | 'POST'; path: (learnerId: string) => string; body?: unknown; editor: boolean; reviewer: boolean }[] = [
    { method: 'GET', path: () => '/api/admin/me', editor: true, reviewer: true },
    { method: 'GET', path: () => '/api/admin/content', editor: true, reviewer: true },
    { method: 'GET', path: () => '/api/admin/accounts?email=test', editor: false, reviewer: false },
    { method: 'GET', path: (id) => `/api/admin/accounts/${id}`, editor: false, reviewer: false },
    { method: 'POST', path: (id) => `/api/admin/accounts/${id}/disabled`, body: { disabled: true, reason: 'nope' }, editor: false, reviewer: false },
    { method: 'POST', path: (id) => `/api/admin/accounts/${id}/roles`, body: { role: 'admin', grant: true, reason: 'nope' }, editor: false, reviewer: false },
    { method: 'POST', path: (id) => `/api/admin/accounts/${id}/grants`, body: { months: 1, days: 0, reason: 'nope' }, editor: false, reviewer: false },
    { method: 'POST', path: (id) => `/api/admin/accounts/${id}/grants/1/revoke`, body: { reason: 'nope' }, editor: false, reviewer: false },
    { method: 'GET', path: () => '/api/admin/sharing', editor: false, reviewer: false },
    { method: 'GET', path: () => '/api/admin/audit', editor: false, reviewer: false },
    { method: 'GET', path: () => '/api/admin/metrics?days=30', editor: false, reviewer: false },
    { method: 'GET', path: () => '/api/admin/metrics/accounts.csv?days=30', editor: false, reviewer: false },
  ];

  it('an Admin can give and remove Editor and Reviewer, each recorded with its reason', async () => {
    const ctx = await setup();
    for (const role of ['editor', 'reviewer'] as const) {
      expect((await post(ctx.admin.browser, `/api/admin/accounts/${ctx.learner.id}/roles`, { role, grant: true, reason: `Make ${role}` })).status).toBe(200);
    }
    const account = (await (await ctx.admin.browser.fetch(`/api/admin/accounts/${ctx.learner.id}`)).json()) as { roles: string[] };
    expect(account.roles.sort()).toEqual(['editor', 'reviewer']);
    expect((await post(ctx.admin.browser, `/api/admin/accounts/${ctx.learner.id}/roles`, { role: 'editor', grant: false, reason: 'Left the team' })).status).toBe(200);
    const actions = await database.current.db.select().from(adminActions).where(eq(adminActions.targetId, ctx.learner.id));
    expect(actions.map((a) => [a.action, (a.details as { role: string }).role, a.reason])).toEqual([
      ['role-add', 'editor', 'Make editor'],
      ['role-add', 'reviewer', 'Make reviewer'],
      ['role-remove', 'editor', 'Left the team'],
    ]);
  });

  it('/me tells each role which sections it may use', async () => {
    const ctx = await setup();
    const editor = await withRole(ctx, 'editor');
    const reviewer = await withRole(ctx, 'reviewer');
    expect(await (await editor.browser.fetch('/api/admin/me')).json()).toMatchObject({ roles: ['editor'], sections: ['overview', 'content', 'search', 'releases'] });
    expect(await (await reviewer.browser.fetch('/api/admin/me')).json()).toMatchObject({ roles: ['reviewer'], sections: ['overview', 'content'] });
  });

  it('every endpoint refuses the roles that may not use it, and signed-out and Learners get nothing', async () => {
    const ctx = await setup();
    const editor = await withRole(ctx, 'editor');
    const reviewer = await withRole(ctx, 'reviewer');
    // Writes aim at a separate Account, so the Admin's own (allowed) calls don't change the callers.
    const target = await person(ctx.app);
    const call = (b: Browser, e: (typeof ENDPOINTS)[number]) => (e.method === 'GET' ? b.fetch(e.path(target.id)) : post(b, e.path(target.id), e.body));
    for (const e of ENDPOINTS) {
      const where = `${e.method} ${e.path('<id>')}`;
      expect((await call(new Browser(ctx.app), e)).status, `signed-out ${where}`).toBe(404);
      expect((await call(ctx.learner.browser, e)).status, `Learner ${where}`).toBe(404);
      expect((await call(ctx.admin.browser, e)).status, `Admin ${where}`).not.toBe(403);
      for (const [name, who, allowed] of [['Editor', editor, e.editor], ['Reviewer', reviewer, e.reviewer]] as const) {
        const res = await call(who.browser, e);
        if (allowed) expect(res.status, `${name} ${where}`).not.toBe(403);
        else {
          expect(res.status, `${name} ${where}`).toBe(403);
          expect(((await res.json()) as { code: string }).code).toBe('ADMIN_REQUIRED');
        }
      }
    }
    // Refused writes changed nothing: the only role-add on the target is the Admin's.
    const actions = await database.current.db.select().from(adminActions).where(eq(adminActions.targetId, target.id));
    expect(actions.every((a) => a.actorId === ctx.admin.id)).toBe(true);
  });
});

describe('finding and viewing Accounts', () => {
  it('searches by email and shows the Account', async () => {
    const { admin, learner } = await setup();
    await database.current.db.insert(itemProgress).values([
      { userId: learner.id, kind: 'lesson', path: 'p', item: 'a', state: 'complete', updatedAt: NOW },
      { userId: learner.id, kind: 'lab', path: '', item: 'blink-serial', state: 'complete', updatedAt: NOW },
    ]);
    const found = (await (await admin.browser.fetch(`/api/admin/accounts?email=${encodeURIComponent(learner.email.slice(0, 12))}`)).json()) as {
      accounts: { id: string }[];
    };
    expect(found.accounts.map((a) => a.id)).toContain(learner.id);
    const account = (await (await admin.browser.fetch(`/api/admin/accounts/${learner.id}`)).json()) as Record<string, unknown>;
    expect(account).toMatchObject({
      email: learner.email,
      roles: [],
      disabled: false,
      emailUndeliverable: false,
      progress: { lessonsComplete: 1, lessonsInProgress: 0, labsComplete: 1 },
    });
    expect((await admin.browser.fetch('/api/admin/accounts/nope')).status).toBe(404);
  });
});

describe('disabling and enabling', () => {
  it('disabling ends sessions, blocks sign-in and is logged with its reason; enabling undoes it', async () => {
    const { admin, learner } = await setup();
    expect((await post(admin.browser, `/api/admin/accounts/${learner.id}/disabled`, { disabled: true, reason: 'Shared Flags' })).status).toBe(200);
    expect(await learner.browser.session()).toBeNull();
    const again = await learner.browser.signInWithCode(database.current, learner.email);
    expect(again.status).toBe(403);

    expect((await post(admin.browser, `/api/admin/accounts/${learner.id}/disabled`, { disabled: false, reason: 'Appeal accepted' })).status).toBe(200);
    expect((await learner.browser.signInWithCode(database.current, learner.email)).status).toBe(200);

    const account = (await (await admin.browser.fetch(`/api/admin/accounts/${learner.id}`)).json()) as { audit: { action: string; reason: string; actor: string }[] };
    expect(account.audit.map((a) => [a.action, a.reason, a.actor])).toEqual([
      ['enable', 'Appeal accepted', admin.email],
      ['disable', 'Shared Flags', admin.email],
    ]);
  });

  it('needs a reason, and an Admin cannot disable themselves', async () => {
    const { admin, learner } = await setup();
    expect((await post(admin.browser, `/api/admin/accounts/${learner.id}/disabled`, { disabled: true, reason: ' ' })).status).toBe(400);
    const self = await post(admin.browser, `/api/admin/accounts/${admin.id}/disabled`, { disabled: true, reason: 'oops' });
    expect(self.status).toBe(409);
    expect(await self.json()).toEqual({ code: 'SELF_DISABLE' });
  });
});

describe('roles', () => {
  it('grants and removes roles, logged', async () => {
    const { admin, learner } = await setup();
    expect((await post(admin.browser, `/api/admin/accounts/${learner.id}/roles`, { role: 'reviewer', grant: true, reason: 'Reviews Lessons' })).status).toBe(200);
    const [row] = await database.current.db.select({ role: users.role }).from(users).where(eq(users.id, learner.id));
    expect(row?.role).toBe('reviewer');
    expect((await post(admin.browser, `/api/admin/accounts/${learner.id}/roles`, { role: 'reviewer', grant: true, reason: 'again' })).status).toBe(409);
  });

  it('nobody removes their own Admin role, and the last Admin stays', async () => {
    const { admin, learner } = await setup();
    const self = await post(admin.browser, `/api/admin/accounts/${admin.id}/roles`, { role: 'admin', grant: false, reason: 'stepping down' });
    expect(await self.json()).toEqual({ code: 'SELF_DEMOTE' });

    // Make the Learner an Admin too; then removing the original Admin is fine, but not the last one left.
    await post(admin.browser, `/api/admin/accounts/${learner.id}/roles`, { role: 'admin', grant: true, reason: 'Second Admin' });
    await learner.browser.signInWithCode(database.current, learner.email);
    // Only these two Admins should exist for the last-Admin rule to apply: demote any others from earlier tests.
    await database.current.db.execute(sql`update users set role = null where role like '%admin%' and id not in (${admin.id}, ${learner.id})`);
    expect((await post(learner.browser, `/api/admin/accounts/${admin.id}/roles`, { role: 'admin', grant: false, reason: 'Handover' })).status).toBe(200);
    // The learner is now the only Admin; no one else can remove them (and they can't remove themselves).
    const last = await new Admin(database.current.db, fixedClock(NOW)).setRole(admin.id, learner.id, 'admin', false, 'x');
    expect(last).toBe('LAST_ADMIN');
  });
});

describe('the audit log', () => {
  it('is append-only, and deleting an Account anonymises its entries', async () => {
    const { admin, learner } = await setup();
    await post(admin.browser, `/api/admin/accounts/${learner.id}/roles`, { role: 'reviewer', grant: true, reason: 'logged' });
    const db = database.current.db;
    await expect(db.update(adminActions).set({ reason: 'rewritten' }).where(eq(adminActions.targetId, learner.id))).rejects.toThrow();
    await expect(db.delete(adminActions).where(eq(adminActions.targetId, learner.id))).rejects.toThrow();
    await db.delete(users).where(eq(users.id, learner.id));
    const rows = await db.select().from(adminActions).where(eq(adminActions.reason, 'logged'));
    expect(rows.map((r) => [r.targetId, r.actorId])).toEqual([[null, admin.id]]);
  });
});
