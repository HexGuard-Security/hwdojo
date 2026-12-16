import { fixedClock } from '@hwdojo/shared';
import { desc, eq } from 'drizzle-orm';
import { Hono } from 'hono';
import { describe, expect, it } from 'vitest';
import { createAuth, createHw101Auth, HW101_COOKIE_PREFIX } from '../src/auth/auth.ts';
import { loadConfig } from '../src/config.ts';
import { recordEmails } from '../src/email/record.ts';
import { latestEmail, sinkMailer } from '../src/email/sink.ts';
import { emailLog, userMfa, users } from '../src/schema.ts';
import { BASE_URL, Browser, hw101App, hw101Browser as memberBrowser, NOW } from './auth-harness.ts';
import { useTestDatabase } from './test-database.ts';

// hw101.me's own sign-in on the same Accounts (plan 2, task 2).
const database = useTestDatabase();
const HW101 = 'http://hw101.localhost:4199';
let n = 0;
const unique = () => {
  n += 1;
  return { email: `member${n}-${Date.now()}@test.hwdojo.com`, ip: `198.51.100.${n}` };
};

function setup(env: Record<string, string> = {}) {
  const config = loadConfig({ APP_ENV: 'test', DATABASE_URL: 'postgres://unused', BASE_URL, HW101_BASE_URL: HW101, MAIL_TRANSPORT: 'sink', TERMS_VERSION: '2026-12-01', ...env });
  const db = database.current.db;
  const clock = fixedClock(NOW);
  const mailer = recordEmails(sinkMailer(db), db, clock);
  const mount = (auth: { handler: (r: Request) => Promise<Response> }) => {
    const app = new Hono();
    app.on(['GET', 'POST'], '/api/auth/*', (c) => auth.handler(c.req.raw));
    return app;
  };
  const hwdojoAuth = createAuth({ db, config, mailer, clock });
  const hw101Auth = createHw101Auth({ db, config, mailer, clock });
  return { config, hwdojo: mount(hwdojoAuth), hw101: mount(hw101Auth), hwdojoAuth, hw101Auth };
}

const hw101Browser = (app: Hono, ip: string) => new Browser(app, ip, { origin: HW101, codeKind: 'hw101-sign-in-code' });

describe('signing in on hw101.me', () => {
  it('creates an Account that has not accepted HWDOJO\'s Terms, with an HW101 code email', async () => {
    const { hw101 } = setup();
    const { email, ip } = unique();
    const res = await hw101Browser(hw101, ip).signInWithCode(database.current, email);
    expect(res.status).toBe(200);
    const [row] = await database.current.db.select().from(users).where(eq(users.email, email));
    expect(row?.termsVersion).toBeNull();
    expect(row?.termsAcceptedAt).toBeNull();
    expect(row?.marketingConsent).toBe(false);
    expect(row?.name).toBe(email.split('@')[0]);
    const mail = await latestEmail(database.current.db, email, 'hw101-sign-in-code');
    expect(mail?.subject).toMatch(/^Your HW101 sign-in code: \d{6}$/);
    expect(mail?.html).not.toContain('hwdojo');
    expect(await latestEmail(database.current.db, email, 'sign-in-code')).toBeUndefined();
    // The email record never keeps the code.
    const [logged] = await database.current.db.select().from(emailLog).where(eq(emailLog.kind, 'hw101-sign-in-code')).orderBy(desc(emailLog.id)).limit(1);
    expect(logged?.subject).toBe('Your HW101 sign-in code: ••••••');
  });

  it('sends the code from HW101, with replies going to hello@hw101.me', async () => {
    const sent: { from?: string; replyTo?: string; kind: string }[] = [];
    const config = loadConfig({ APP_ENV: 'test', DATABASE_URL: 'postgres://unused', BASE_URL, HW101_BASE_URL: HW101, MAIL_TRANSPORT: 'sink' });
    const auth = createHw101Auth({ db: database.current.db, config, mailer: { send: async (e) => (sent.push(e), {}) }, clock: fixedClock(NOW) });
    const { email } = unique();
    await auth.api.sendVerificationOTP({ body: { email, type: 'sign-in' } });
    expect(sent).toEqual([expect.objectContaining({ kind: 'hw101-sign-in-code', from: 'HW101 <no-reply@hw101.me>', replyTo: 'hello@hw101.me' })]);
  });

  it('signs an existing HWDOJO Account in to the same Account, leaving its Terms as they were', async () => {
    const { hwdojo, hw101 } = setup();
    const { email, ip } = unique();
    await new Browser(hwdojo, ip).signInWithCode(database.current, email);
    const [before] = await database.current.db.select().from(users).where(eq(users.email, email));
    const browser = hw101Browser(hw101, ip);
    await browser.signInWithCode(database.current, email);
    const session = await browser.session();
    expect(session?.user.id).toBe(before?.id);
    const [after] = await database.current.db.select().from(users).where(eq(users.email, email));
    expect(after?.termsVersion).toBe('2026-12-01');
    expect(after?.termsAcceptedAt?.toISOString()).toBe(before?.termsAcceptedAt?.toISOString());
  });

  it('still stamps HWDOJO\'s Terms on Accounts made on hwdojo.com', async () => {
    const { hwdojo } = setup();
    const { email, ip } = unique();
    await new Browser(hwdojo, ip).signInWithCode(database.current, email);
    const [row] = await database.current.db.select().from(users).where(eq(users.email, email));
    expect(row?.termsVersion).toBe('2026-12-01');
  });
});

describe('the two sites\' sessions stay apart', () => {
  it('names hw101.me\'s cookie hw101.session_token', async () => {
    const { hw101 } = setup();
    const { email, ip } = unique();
    const browser = hw101Browser(hw101, ip);
    await browser.signInWithCode(database.current, email);
    expect(HW101_COOKIE_PREFIX).toBe('hw101');
    expect([...browser.cookies.keys()]).toContain('hw101.session_token');
    expect([...browser.cookies.keys()].some((k) => k.startsWith('hwdojo.'))).toBe(false);
  });

  it('a hw101.me cookie is worthless on hwdojo.com, and the other way round', async () => {
    const { hwdojo, hw101, hwdojoAuth, hw101Auth } = setup();
    const { email, ip } = unique();
    const a = hw101Browser(hw101, ip);
    await a.signInWithCode(database.current, email);
    const b = new Browser(hwdojo, ip);
    await b.signInWithCode(database.current, email);
    const hw101Token = a.cookies.get('hw101.session_token') ?? '';
    const hwdojoToken = b.cookies.get('hwdojo.session_token') ?? '';
    expect(await hwdojoAuth.api.getSession({ headers: new Headers({ cookie: `hwdojo.session_token=${hw101Token}` }) })).toBeNull();
    expect(await hw101Auth.api.getSession({ headers: new Headers({ cookie: `hw101.session_token=${hwdojoToken}` }) })).toBeNull();
    // Each still works where it belongs.
    expect(await hw101Auth.api.getSession({ headers: new Headers({ cookie: `hw101.session_token=${hw101Token}` }) })).not.toBeNull();
  });
});

describe('the same protections as hwdojo.com', () => {
  it('sends the code even to an address marked undeliverable, and signing in with it clears the mark', async () => {
    const { app } = await hw101App(database.current);
    const { email, ip } = unique();
    const browser = memberBrowser(app, ip);
    await browser.signInWithCode(database.current, email);
    await database.current.db.update(users).set({ emailUndeliverable: true }).where(eq(users.email, email));
    const codes = () => database.current.db.select({ status: emailLog.status }).from(emailLog).where(eq(emailLog.kind, 'hw101-sign-in-code'));
    const before = (await codes()).length;
    const res = await browser.signInWithCode(database.current, email);
    expect((await codes()).slice(before).map((r) => r.status)).not.toContain('suppressed');
    expect(res.status).toBe(200);
    const [row] = await database.current.db.select().from(users).where(eq(users.email, email));
    expect(row?.emailUndeliverable).toBe(false);
  });

  it('holds the session for the authenticator code when the Account has two-step sign-in', async () => {
    const { hwdojo, hw101 } = setup();
    const { email, ip } = unique();
    await new Browser(hwdojo, ip).signInWithCode(database.current, email);
    const [row] = await database.current.db.select().from(users).where(eq(users.email, email));
    await database.current.db.insert(userMfa).values({ userId: row!.id, secret: 'x', enabledAt: NOW });
    const browser = hw101Browser(hw101, ip);
    await browser.signInWithCode(database.current, email);
    expect(browser.cookies.get('hw101.session_token')).toBeTruthy();
    const raw = (await browser.session()) as { session?: { mfaPending?: boolean } } | null;
    expect(raw?.session?.mfaPending).toBe(true);
  });

  it('a disabled Account can\'t sign in, and is pointed at hello@hw101.me', async () => {
    const { hw101 } = setup();
    const { email, ip } = unique();
    await hw101Browser(hw101, ip).signInWithCode(database.current, email);
    await database.current.db.update(users).set({ banned: true }).where(eq(users.email, email));
    const res = await hw101Browser(hw101, ip).signInWithCode(database.current, email);
    expect(res.status).toBe(403);
    const body = (await res.json()) as { code?: string; message?: string };
    expect(body.code).toBe('BANNED_USER');
    expect(body.message).toContain('hello@hw101.me');
  });

  it('offers only the providers configured for hw101.me', async () => {
    const none = setup({ GOOGLE_CLIENT_ID: 'g', GOOGLE_CLIENT_SECRET: 'g', GITHUB_CLIENT_ID: 'h', GITHUB_CLIENT_SECRET: 'h' });
    let ip = 200;
    const start = (app: Hono, provider: string) => hw101Browser(app, `198.51.100.${(ip += 1)}`).fetch('/api/auth/sign-in/social', { method: 'POST', json: { provider, callbackURL: '/' } });
    // hwdojo's GitHub app has one callback (hwdojo.com), and Google needs hw101.me's callback added first.
    expect((await start(none.hw101, 'github')).status).not.toBe(200);
    expect((await start(none.hw101, 'google')).status).not.toBe(200);
    const on = setup({ GOOGLE_CLIENT_ID: 'g', GOOGLE_CLIENT_SECRET: 'g', HW101_GOOGLE: 'on', HW101_GITHUB_CLIENT_ID: 'h1', HW101_GITHUB_CLIENT_SECRET: 'h1' });
    const gh = await start(on.hw101, 'github');
    expect(gh.status).toBe(200);
    const { url } = (await gh.json()) as { url: string };
    expect(new URL(url).searchParams.get('client_id')).toBe('h1');
    expect(new URL(url).searchParams.get('redirect_uri')).toBe(`${HW101}/api/auth/callback/github`);
    expect((await start(on.hw101, 'google')).status).toBe(200);
  });
});
