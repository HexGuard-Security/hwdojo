import { createHmac, randomBytes } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { deleteOldContactMessages } from '../src/contact/service.ts';
import { suppressUndeliverable } from '../src/email/deliverability.ts';
import type { Email, Mailer } from '../src/email/mailer.ts';
import { sinkMailer } from '../src/email/sink.ts';
import { contactMessages, users } from '../src/schema.ts';
import { Browser, NOW, authApp } from './auth-harness.ts';
import { useTestDatabase } from './test-database.ts';

const database = useTestDatabase();
const SECRET = `whsec_${randomBytes(24).toString('base64')}`;
let n = 0;
const uniqueEmail = (tag: string) => `${tag}-${++n}-${Date.now()}@test.hwdojo.com`;

/** Records every email, and still writes to the sink so sign-in codes can be read. */
function capturing() {
  const sent: Email[] = [];
  const sink = sinkMailer(database.current.db);
  const mailer: Mailer = {
    async send(e) {
      sent.push(e);
      await sink.send(e);
    },
  };
  return { sent, mailer };
}

async function setup(opts: { turnstile?: (t: string | undefined) => Promise<boolean> } = {}) {
  const { sent, mailer } = capturing();
  const ctx = await authApp(database.current, { mailer, env: { RESEND_WEBHOOK_SECRET: SECRET }, ...(opts.turnstile ? { turnstile: opts.turnstile } : {}) });
  return { ...ctx, sent };
}

/** Signs a payload the way Resend (Standard Webhooks / Svix) does. */
function signed(body: unknown, secret = SECRET) {
  const payload = JSON.stringify(body);
  const id = `msg_${randomBytes(8).toString('hex')}`;
  const ts = String(Math.floor(Date.now() / 1000));
  const key = Buffer.from(secret.replace(/^whsec_/, ''), 'base64');
  const sig = createHmac('sha256', key).update(`${id}.${ts}.${payload}`).digest('base64');
  return { method: 'POST', body: payload, headers: { 'content-type': 'application/json', 'svix-id': id, 'svix-timestamp': ts, 'svix-signature': `v1,${sig}` } };
}

const undeliverable = async (email: string) =>
  (await database.current.db.select({ u: users.emailUndeliverable }).from(users).where(eq(users.email, email)))[0]?.u;

describe('bounces and complaints', () => {
  it('a hard bounce or a complaint marks the Account undeliverable; a temporary bounce does not', async () => {
    const { app } = await setup();
    const [a, b, c] = [uniqueEmail('bounce'), uniqueEmail('complain'), uniqueEmail('soft')];
    for (const e of [a, b, c]) await new Browser(app).signInWithCode(database.current, e);

    const bounce = await app.request('/api/webhooks/resend', signed({ type: 'email.bounced', data: { to: [a.toUpperCase()], bounce: { type: 'Permanent' } } }));
    expect(bounce.status).toBe(200);
    await app.request('/api/webhooks/resend', signed({ type: 'email.complained', data: { to: [b] } }));
    await app.request('/api/webhooks/resend', signed({ type: 'email.bounced', data: { to: [c], bounce: { type: 'Temporary' } } }));
    expect([await undeliverable(a), await undeliverable(b), await undeliverable(c)]).toEqual([true, true, false]);
  });

  it('refuses unsigned or wrongly signed events', async () => {
    const { app } = await setup();
    const email = uniqueEmail('forged');
    await new Browser(app).signInWithCode(database.current, email);
    const event = { type: 'email.bounced', data: { to: [email], bounce: { type: 'Permanent' } } };
    expect((await app.request('/api/webhooks/resend', { method: 'POST', body: JSON.stringify(event) })).status).toBe(400);
    expect((await app.request('/api/webhooks/resend', signed(event, `whsec_${randomBytes(24).toString('base64')}`))).status).toBe(400);
    expect(await undeliverable(email)).toBe(false);
  });

  it('an undeliverable address gets only sign-in codes, and signing in with a code lifts the mark', async () => {
    const { app } = await setup();
    const email = uniqueEmail('suppressed');
    const browser = new Browser(app);
    await browser.signInWithCode(database.current, email);
    await app.request('/api/webhooks/resend', signed({ type: 'email.bounced', data: { to: [email], bounce: { type: 'Permanent' } } }));

    const { sent, mailer } = capturing();
    const guarded = suppressUndeliverable(mailer, database.current.db);
    await guarded.send({ to: email, kind: 'purchase-confirmation', subject: 's', text: 't', html: 'h' });
    await guarded.send({ to: email, kind: 'sign-in-code', subject: 's', text: '123456', html: 'h' });
    expect(sent.map((e) => e.kind)).toEqual(['sign-in-code']);

    expect((await browser.signInWithCode(database.current, email)).status).toBe(200);
    expect(await undeliverable(email)).toBe(false);
    await guarded.send({ to: email, kind: 'purchase-confirmation', subject: 's', text: 't', html: 'h' });
    expect(sent.map((e) => e.kind)).toEqual(['sign-in-code', 'purchase-confirmation']);
  });
});

describe('the contact form', () => {
  const message = { topic: 'labs', message: 'The uart-console Lab will not accept my baud rate.' };

  it('stores the message and forwards it to support@ with Reply-To set to the sender', async () => {
    const { app, sent } = await setup();
    const email = uniqueEmail('visitor');
    const res = await new Browser(app, '198.51.100.20').fetch('/api/contact', { method: 'POST', json: { email: ` ${email.toUpperCase()} `, ...message } });
    expect(res.status).toBe(200);
    const [row] = await database.current.db.select().from(contactMessages).where(eq(contactMessages.email, email));
    expect(row).toMatchObject({ topic: 'labs', message: message.message, userId: null });
    const forward = sent.find((e) => e.kind === 'contact' && e.replyTo === email);
    expect(forward).toMatchObject({ to: 'support@hwdojo.com', subject: `Contact (Labs and Lessons) from ${email}` });
    expect(forward?.text).toContain(message.message);
  });

  it('records the Account when the sender is signed in', async () => {
    const { app } = await setup();
    const email = uniqueEmail('member');
    const browser = new Browser(app, '198.51.100.21');
    await browser.signInWithCode(database.current, email);
    await browser.fetch('/api/contact', { method: 'POST', json: { email, ...message } });
    const [row] = await database.current.db.select().from(contactMessages).where(eq(contactMessages.email, email));
    expect(row?.userId).toBeTruthy();
  });

  it('checks Turnstile, the Origin and the fields', async () => {
    const { app } = await setup({ turnstile: async (t) => t === 'good' });
    const visitor = new Browser(app, '198.51.100.22');
    const email = uniqueEmail('checks');
    const post = (json: unknown, headers: Record<string, string> = { 'x-turnstile-token': 'good' }) => visitor.fetch('/api/contact', { method: 'POST', json, headers });
    expect((await post({ email, ...message }, { 'x-turnstile-token': 'bad' })).status).toBe(403);
    expect((await post({ email, ...message }, { 'x-turnstile-token': 'good', origin: 'https://evil.example' })).status).toBe(403);
    const bad = await post({ email: 'not-an-email', topic: 'cats', message: 'short' });
    expect(bad.status).toBe(400);
    expect(((await bad.json()) as { fields: string[] }).fields.sort()).toEqual(['email', 'message', 'topic']);
  });

  it('limits messages per address and per IP', async () => {
    const { app } = await setup();
    const email = uniqueEmail('chatty');
    const statuses: number[] = [];
    for (let i = 0; i < 4; i++) statuses.push((await new Browser(app, `198.51.100.${30 + i}`).fetch('/api/contact', { method: 'POST', json: { email, ...message } })).status);
    expect(statuses).toEqual([200, 200, 200, 429]);

    const oneIp = new Browser(app, '198.51.100.99');
    const fromIp: number[] = [];
    for (let i = 0; i < 6; i++) fromIp.push((await oneIp.fetch('/api/contact', { method: 'POST', json: { email: uniqueEmail('ip'), ...message } })).status);
    expect(fromIp).toEqual([200, 200, 200, 200, 200, 429]);
  });

  it('deletes stored messages after 12 months', async () => {
    const db = database.current.db;
    const email = uniqueEmail('old');
    await db.insert(contactMessages).values([
      { email, topic: 'other', message: 'thirteen months old', createdAt: new Date('2025-11-01T00:00:00Z') },
      { email, topic: 'other', message: 'eleven months old', createdAt: new Date('2026-01-01T00:00:00Z') },
    ]);
    expect(await deleteOldContactMessages(db, NOW)).toBeGreaterThanOrEqual(1);
    const left = await db.select({ m: contactMessages.message }).from(contactMessages).where(eq(contactMessages.email, email));
    expect(left.map((r) => r.m)).toEqual(['eleven months old']);
  });
});

describe('email previews', () => {
  it('lists and renders every template outside production', async () => {
    const { app } = await setup();
    const index = await (await app.request('/dev/emails')).text();
    expect(index).toContain('/dev/emails/sign-in-code');
    expect(await (await app.request('/dev/emails/sign-in-code.txt')).text()).toContain('482913');
    expect((await app.request('/dev/emails/nope')).status).toBe(404);
  });
});

