import { eq, sql } from 'drizzle-orm';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { EMAIL_LIMITS } from '../src/auth/guard.ts';
import { latestEmail } from '../src/email/sink.ts';
import { accounts, sessions, users } from '../src/schema.ts';
import { Browser, NOW, authApp } from './auth-harness.ts';
import { useTestDatabase } from './test-database.ts';

const database = useTestDatabase();
let n = 0;
/** A fresh test-domain address and client IP per test, so limits never leak between tests. */
const unique = () => {
  n += 1;
  return { email: `learner${n}-${Date.now()}@test.hwdojo.com`, ip: `198.51.100.${n}` };
};

afterEach(() => vi.restoreAllMocks());

/** GitHub, mocked at the provider boundary: it signs in someone new to it whose verified email is `email`. */
let githubIds = 424242;
function mockGitHub(email: string) {
  githubIds += 1;
  const githubId = githubIds;
  const realFetch = globalThis.fetch;
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    if (url.startsWith('https://github.com/login/oauth/access_token')) {
      return Response.json({ access_token: 'gh-token', token_type: 'bearer', scope: 'read:user,user:email' });
    }
    if (url === 'https://api.github.com/user') {
      return Response.json({ id: githubId, login: 'ada', name: 'Ada', email: null, avatar_url: '' });
    }
    if (url === 'https://api.github.com/user/emails') {
      return Response.json([{ email, primary: true, verified: true, visibility: 'private' }]);
    }
    return realFetch(input, init);
  });
}

describe('signing in with an email code', () => {
  it('sends a code by email and signs in with it, creating an Account', async () => {
    const { app } = await authApp(database.current);
    const { email, ip } = unique();
    const browser = new Browser(app, ip);

    const signIn = await browser.signInWithCode(database.current, email);
    expect(signIn.status).toBe(200);

    const mail = await latestEmail(database.current.db, email, 'sign-in-code');
    expect(mail?.subject).toMatch(/^Your hwdojo sign-in code: \d{6}$/);
    // The only image is the hosted logo (spec #95), beside the text wordmark.
    expect(mail?.html.match(/<img\b/g)).toHaveLength(1);
    expect(mail?.html).toContain('src="https://hwdojo.com/email/logo@2x.png"');

    const session = await browser.session();
    expect(session?.user).toMatchObject({ email, emailVerified: true, termsVersion: '2026-12-01' });
  });

  it('records which Terms the new Account accepted, and when', async () => {
    const { app } = await authApp(database.current);
    const { email, ip } = unique();
    await new Browser(app, ip).signInWithCode(database.current, email);
    const [row] = await database.current.db.select().from(users).where(eq(users.email, email));
    expect(row?.termsVersion).toBe('2026-12-01');
    expect(row?.termsAcceptedAt?.toISOString()).toBe(NOW.toISOString());
    expect(row?.name).toBe(email.split('@')[0]);
  });

  it('keeps no IP address or user agent with the session', async () => {
    const { app } = await authApp(database.current);
    const { email, ip } = unique();
    await new Browser(app, ip).signInWithCode(database.current, email);
    const rows = await database.current.db
      .select({ ip: sessions.ipAddress, ua: sessions.userAgent })
      .from(sessions)
      .innerJoin(users, eq(users.id, sessions.userId))
      .where(eq(users.email, email));
    expect(rows).toEqual([{ ip: null, ua: null }]);
  });

  it('rejects a wrong code', async () => {
    const { app } = await authApp(database.current);
    const { email, ip } = unique();
    const browser = new Browser(app, ip);
    await browser.sendCode(email);
    const res = await browser.fetch('/api/auth/sign-in/email-otp', { method: 'POST', json: { email, otp: '000000' } });
    expect(res.ok).toBe(false);
    expect(await browser.session()).toBeNull();
  });
});

describe('abuse protection on requesting codes', () => {
  it('requires a passing Turnstile check for real addresses', async () => {
    const { app } = await authApp(database.current, { turnstile: async (token) => token === 'good' });
    const { ip } = unique();
    const email = `real-${Date.now()}@example.com`;
    const browser = new Browser(app, ip);
    const res = await browser.sendCode(email, 'bad');
    expect(res.status).toBe(403);
    expect(await res.json()).toMatchObject({ code: 'TURNSTILE_FAILED' });
    expect(await latestEmail(database.current.db, email, 'sign-in-code')).toBeUndefined();
    expect((await browser.sendCode(email, 'good')).status).toBe(200);
  });

  it('outside production, test-domain addresses skip Turnstile (their mail only reaches the sink)', async () => {
    const { app } = await authApp(database.current, { turnstile: async () => false });
    const { email, ip } = unique();
    expect((await new Browser(app, ip).sendCode(email, 'none')).status).toBe(200);
  });

  it('limits codes per email address, whatever the IP', async () => {
    const { app } = await authApp(database.current);
    const { email } = unique();
    const max = EMAIL_LIMITS[0]?.max ?? 3;
    for (let i = 0; i < max; i++) {
      expect((await new Browser(app, `192.0.2.${i + 1}`).sendCode(email)).status).toBe(200);
    }
    const blocked = await new Browser(app, '192.0.2.99').sendCode(email);
    expect(blocked.status).toBe(429);
    expect(blocked.headers.get('retry-after')).toBe(String(15 * 60));
    expect(await blocked.json()).toMatchObject({ code: 'TOO_MANY_CODES' });
  });

  it('limits codes per IP address, whatever the email', async () => {
    const { app } = await authApp(database.current);
    const browser = new Browser(app, '198.18.0.1');
    const statuses: number[] = [];
    for (let i = 0; i < 12; i++) statuses.push((await browser.sendCode(`ip-limit-${i}-${Date.now()}@test.hwdojo.com`)).status);
    expect(statuses.slice(0, 10).every((s) => s === 200)).toBe(true);
    expect(statuses.at(-1)).toBe(429);
  });
});

describe('sessions', () => {
  it('sign out everywhere ends every session of the Account', async () => {
    const { app } = await authApp(database.current);
    const { email, ip } = unique();
    const laptop = new Browser(app, ip);
    const phone = new Browser(app, ip);
    await laptop.signInWithCode(database.current, email);
    await phone.signInWithCode(database.current, email);
    expect(await phone.session()).not.toBeNull();

    const res = await laptop.fetch('/api/auth/revoke-sessions', { method: 'POST', json: {} });
    expect(res.status).toBe(200);
    expect(await phone.session()).toBeNull();
    expect(await laptop.session()).toBeNull();
  });

  it('session lookups are never rate limited (every page load makes one)', async () => {
    const { app } = await authApp(database.current);
    const { email, ip } = unique();
    const browser = new Browser(app, ip);
    await browser.signInWithCode(database.current, email);
    const statuses = new Set<number>();
    for (let i = 0; i < 150; i++) statuses.add((await browser.fetch('/api/auth/get-session')).status);
    expect([...statuses]).toEqual([200]);
  });

  it('sessions last about 30 days', async () => {
    const { app } = await authApp(database.current);
    const { email, ip } = unique();
    await new Browser(app, ip).signInWithCode(database.current, email);
    const [row] = await database.current.db
      .select({ expiresAt: sessions.expiresAt, createdAt: sessions.createdAt })
      .from(sessions)
      .innerJoin(users, eq(users.id, sessions.userId))
      .where(eq(users.email, email));
    const days = ((row?.expiresAt.getTime() ?? 0) - (row?.createdAt.getTime() ?? 0)) / 86_400_000;
    expect(days).toBeGreaterThan(29.9);
    expect(days).toBeLessThan(30.1);
  });
});

describe('disabled Accounts', () => {
  it('cannot sign in, and are told why', async () => {
    const { app } = await authApp(database.current);
    const { email, ip } = unique();
    await new Browser(app, ip).signInWithCode(database.current, email);
    await database.current.db.update(users).set({ banned: true }).where(eq(users.email, email));

    const res = await new Browser(app, ip).signInWithCode(database.current, email);
    expect(res.status).toBe(403);
    const body = (await res.json()) as { code?: string; message?: string };
    expect(body.code).toBe('BANNED_USER');
    expect(body.message).toContain('This Account is disabled');
  });

  it('signing in with GitHub, are sent back to the sign-in page with BANNED_USER', async () => {
    const { app } = await authApp(database.current);
    const { email, ip } = unique();
    await new Browser(app, ip).signInWithCode(database.current, email);
    await database.current.db.update(users).set({ banned: true }).where(eq(users.email, email));
    mockGitHub(email);

    const browser = new Browser(app, ip);
    const start = await browser.fetch('/api/auth/sign-in/social', {
      method: 'POST',
      json: { provider: 'github', callbackURL: '/paths', errorCallbackURL: '/sign-in?next=%2Fpaths' },
    });
    const state = new URL(((await start.json()) as { url: string }).url).searchParams.get('state');
    const callback = await browser.fetch(`/api/auth/callback/github?code=gh-code&state=${state}`);

    expect(callback.status).toBe(302);
    const back = new URL(callback.headers.get('location') ?? '', 'https://hwdojo.com');
    expect(back.pathname).toBe('/sign-in');
    expect(back.searchParams.get('next')).toBe('/paths');
    expect(back.searchParams.get('error')).toBe('BANNED_USER');
    expect(await browser.session()).toBeNull();
  });
});

describe('linking sign-in methods by verified email', () => {
  it('a GitHub sign-in with the same verified email lands in the same Account', async () => {
    const { app } = await authApp(database.current);
    const { email, ip } = unique();
    await new Browser(app, ip).signInWithCode(database.current, email);
    const [existing] = await database.current.db.select().from(users).where(eq(users.email, email));

    mockGitHub(email);

    const browser = new Browser(app, ip);
    const start = await browser.fetch('/api/auth/sign-in/social', { method: 'POST', json: { provider: 'github', callbackURL: '/' } });
    expect(start.status).toBe(200);
    const { url } = (await start.json()) as { url: string };
    const state = new URL(url).searchParams.get('state');
    expect(state).toBeTruthy();

    const callback = await browser.fetch(`/api/auth/callback/github?code=gh-code&state=${state}`);
    expect(callback.status).toBe(302);
    expect(callback.headers.get('location')).toBe('/');

    const session = await browser.session();
    expect(session?.user.id).toBe(existing?.id);
    const methods = await database.current.db
      .select({ provider: accounts.providerId })
      .from(accounts)
      .where(eq(accounts.userId, existing?.id ?? ''));
    expect(methods.map((m) => m.provider)).toContain('github');
    const [{ count } = { count: 0 }] = await database.current.db.execute<{ count: number }>(
      sql`select count(*)::int as count from users where email = ${email}`,
    ).then((r) => r.rows);
    expect(count).toBe(1);
  });
});
