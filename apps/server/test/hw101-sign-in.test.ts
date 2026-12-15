import { describe, expect, it } from 'vitest';
import { totpAt } from '../src/auth/totp.ts';
import { Browser, hw101App, hw101Browser, NOW } from './auth-harness.ts';
import { useTestDatabase } from './test-database.ts';

// Signing in on the hw101.me host (plan 2, task 3).
const database = useTestDatabase();
let n = 0;
const unique = () => {
  n += 1;
  return { email: `signin${n}-${Date.now()}@example.org`, ip: `198.51.100.${n}` };
};
const turnstile = async (token: string | undefined) => token === 'ok';

describe('sign-in on hw101.me', () => {
  it('needs the Turnstile check for a code, then signs in with it', async () => {
    const { app } = await hw101App(database.current, { turnstile });
    const { email, ip } = unique();
    const browser = hw101Browser(app, ip);
    const refused = await browser.sendCode(email, 'bad');
    expect(refused.status).toBe(403);
    expect(await refused.json()).toMatchObject({ code: 'TURNSTILE_FAILED' });
    expect((await browser.signInWithCode(database.current, email)).status).toBe(200);
    expect((await browser.session())?.user).toMatchObject({ email });
    expect((await browser.fetch('/api/auth/get-session')).headers.get('cache-control')).toBe('no-store');
  });

  it('limits codes per email address, shared with hwdojo.com', async () => {
    const { app, hwdojo } = await hw101App(database.current, { turnstile });
    const { email } = unique();
    expect((await new Browser(hwdojo, '198.51.100.230').sendCode(email)).status).toBe(200);
    expect((await hw101Browser(app, '198.51.100.231').sendCode(email)).status).toBe(200);
    expect((await hw101Browser(app, '198.51.100.232').sendCode(email)).status).toBe(200);
    expect((await hw101Browser(app, '198.51.100.233').sendCode(email)).status).toBe(429);
  });

  it('never exposes Better Auth\'s admin endpoints', async () => {
    const { app } = await hw101App(database.current);
    const res = await hw101Browser(app).fetch('/api/auth/admin/list-users');
    expect(res.status).toBe(404);
  });

  it('still answers none of HWDOJO\'s own APIs', async () => {
    const { app } = await hw101App(database.current);
    for (const path of ['/api/account/settings', '/api/learning/x', '/api/admin/overview', '/healthz']) {
      const res = await hw101Browser(app).fetch(path);
      expect(res.status, path).toBe(404);
      expect(await res.text()).toContain('HW101 not found');
    }
  });
});

describe('two-step sign-in on hw101.me', () => {
  it('holds the session until the authenticator code, then signs in', async () => {
    const { app, hwdojo } = await hw101App(database.current);
    const { email, ip } = unique();
    const learner = new Browser(hwdojo, ip);
    await learner.signInWithCode(database.current, email);
    const setup = (await (await learner.fetch('/api/account/mfa/setup', { method: 'POST', json: {} })).json()) as { secret: string };
    expect((await learner.fetch('/api/account/mfa/enable', { method: 'POST', json: { code: totpAt(setup.secret, NOW.getTime()) } })).status).toBe(200);

    const member = hw101Browser(app, ip);
    expect((await member.signInWithCode(database.current, email)).ok).toBe(true);
    expect(await member.session()).toBeNull();
    expect(await (await member.fetch('/api/community/two-step')).json()).toEqual({ pending: true });
    expect((await member.fetch('/api/auth/list-sessions')).status).toBe(403);
    expect((await member.fetch('/api/community/two-step', { method: 'POST', json: { code: '123456' } })).status).toBe(400);
    const other = await member.fetch('/api/community/two-step', { method: 'POST', headers: { origin: 'https://evil.example' }, json: { code: '123456' } });
    expect(other.status).toBe(403);
    const ok = await member.fetch('/api/community/two-step', { method: 'POST', json: { code: totpAt(setup.secret, NOW.getTime() + 30_000) } });
    expect(ok.status).toBe(200);
    expect((await member.session())?.user).toMatchObject({ email });
    expect(await (await member.fetch('/api/community/two-step')).json()).toEqual({ pending: false });
  });
});

describe('sign-in options', () => {
  it('names only the providers set up for hw101.me', async () => {
    const plain = await hw101App(database.current, { env: { GITHUB_CLIENT_ID: 'x', GITHUB_CLIENT_SECRET: 'x', GOOGLE_CLIENT_ID: 'g', GOOGLE_CLIENT_SECRET: 'g' } });
    const res = await hw101Browser(plain.app).fetch('/api/community/sign-in-options');
    expect(await res.json()).toEqual({ providers: [] });
    const both = await hw101App(database.current, { env: { GOOGLE_CLIENT_ID: 'g', GOOGLE_CLIENT_SECRET: 'g', HW101_GOOGLE: 'on', HW101_GITHUB_CLIENT_ID: 'h', HW101_GITHUB_CLIENT_SECRET: 'h' } });
    expect(await (await hw101Browser(both.app).fetch('/api/community/sign-in-options')).json()).toEqual({ providers: ['google', 'github'] });
  });
});
