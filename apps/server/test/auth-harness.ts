import type { ServerManifest } from '@hwdojo/content';
import { fixedClock } from '@hwdojo/shared';
import { createApp } from '../src/app.ts';
import type { TurnstileVerifier } from '../src/auth/turnstile.ts';
import { loadConfig } from '../src/config.ts';
import type { Database } from '../src/db.ts';
import type { Mailer } from '../src/email/mailer.ts';
import { latestEmail } from '../src/email/sink.ts';
import { createServices } from '../src/services.ts';
import { makeStaticDir } from './static-fixture.ts';

export const BASE_URL = 'http://localhost:4199';
export const NOW = new Date('2026-12-01T10:00:00Z');

export async function authApp(
  database: Database,
  opts: { turnstile?: TurnstileVerifier; manifest?: ServerManifest; env?: Record<string, string>; mailer?: Mailer } = {},
) {
  const config = loadConfig({
    APP_ENV: 'test',
    DATABASE_URL: 'postgres://unused',
    BASE_URL,
    MAIL_TRANSPORT: 'sink',
    TERMS_VERSION: '2026-12-01',
    GITHUB_CLIENT_ID: 'test-github-id',
    GITHUB_CLIENT_SECRET: 'test-github-secret',
    ...opts.env,
  });
  const clock = fixedClock(NOW);
  const services = await createServices(config, database, {
    clock,
    manifest: opts.manifest ?? { contentSet: 'test', urls: [], paths: [], redirects: [], termsVersion: null, lessons: [], labs: [], pricing: { placeholder: true, checkoutOpen: false, plans: [] }, checkpoints: {} },
    ...(opts.turnstile ? { turnstile: opts.turnstile } : {}),
    ...(opts.mailer ? { mailer: opts.mailer } : {}),
  });
  const app = createApp({ ...services, staticDir: makeStaticDir() });
  return { app, config, clock };
}

/** A tiny cookie jar for driving the app like a browser. */
export class Browser {
  cookies = new Map<string, string>();
  private app: { request: (path: string, init?: RequestInit) => Response | Promise<Response> };
  private ip: string;
  private origin: string;
  private codeKind: string;
  constructor(
    app: { request: (path: string, init?: RequestInit) => Response | Promise<Response> },
    ip = '203.0.113.10',
    /** hw101.me's tests drive the hw101 app: its origin, and its own kind of code email. */
    site: { origin?: string; codeKind?: string } = {},
  ) {
    this.app = app;
    this.ip = ip;
    this.origin = site.origin ?? BASE_URL;
    this.codeKind = site.codeKind ?? 'sign-in-code';
  }

  async fetch(path: string, init: RequestInit & { json?: unknown } = {}): Promise<Response> {
    const headers = new Headers(init.headers);
    if (!headers.has('origin')) headers.set('origin', this.origin);
    headers.set('cf-connecting-ip', this.ip);
    if (this.cookies.size) headers.set('cookie', [...this.cookies].map(([k, v]) => `${k}=${v}`).join('; '));
    let body = init.body;
    if (init.json !== undefined) {
      headers.set('content-type', 'application/json');
      body = JSON.stringify(init.json);
    }
    const res = await this.app.request(path, { ...init, headers, ...(body !== undefined ? { body } : {}) });
    for (const c of res.headers.getSetCookie()) {
      const [pair] = c.split(';');
      const [name, ...value] = (pair ?? '').split('=');
      if (!name) continue;
      if (/max-age=0/i.test(c) || value.join('=') === '') this.cookies.delete(name);
      else this.cookies.set(name, value.join('='));
    }
    return res;
  }

  sendCode(email: string, token = 'ok') {
    return this.fetch('/api/auth/email-otp/send-verification-otp', {
      method: 'POST',
      headers: { 'x-turnstile-token': token },
      json: { email, type: 'sign-in' },
    });
  }

  async signInWithCode(database: Database, email: string): Promise<Response> {
    const sent = await this.sendCode(email);
    if (!sent.ok) throw new Error(`send code failed: ${sent.status} ${await sent.text()}`);
    const mail = await latestEmail(database.db, email, this.codeKind);
    const code = /\b(\d{6})\b/.exec(mail?.text ?? '')?.[1];
    if (!code) throw new Error('no sign-in code in the outbox');
    return this.fetch('/api/auth/sign-in/email-otp', { method: 'POST', json: { email, otp: code } });
  }

  async session(): Promise<{ user: Record<string, unknown> } | null> {
    const res = await this.fetch('/api/auth/get-session');
    return (await res.json()) as { user: Record<string, unknown> } | null;
  }
}
