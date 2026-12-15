import { fixedClock } from '@hwdojo/shared';
import { eq, sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { Contact, deleteOldContactMessages, PER_EMAIL_PER_HOUR, SUPPORT_ADDRESS } from '../src/contact/service.ts';
import type { Email } from '../src/email/mailer.ts';
import { createHw101App } from '../src/hw101/app.ts';
import { INVITE_ADDRESS, INVITE_FROM, inviteRoutes, PER_IP_PER_HOUR } from '../src/hw101/invite.ts';
import { contactMessages } from '../src/schema.ts';
import { makeHw101StaticDir } from './static-fixture.ts';
import { useTestDatabase } from './test-database.ts';

// "Invite HW101 to your event" (plan 1, task 5).
const database = useTestDatabase();
const NOW = new Date('2026-12-15T09:00:00Z');
const ORIGIN = 'https://hw101.me';
const staticDir = makeHw101StaticDir();

beforeEach(async () => {
  await database.current.db.execute(sql`truncate contact_messages, support_replies restart identity cascade`);
});

function setup(opts: { turnstileOk?: boolean } = {}) {
  const db = database.current.db;
  const sent: Email[] = [];
  const contact = new Contact(db, { send: async (e: Email) => void sent.push(e) }, fixedClock(NOW));
  const invite = inviteRoutes({ contact, turnstile: async () => opts.turnstileOk ?? true, origin: ORIGIN, now: () => NOW.getTime() });
  const app = createHw101App({ staticDir, invite });
  let n = 0;
  const post = (body: unknown, headers: Record<string, string> = {}) =>
    app.request('http://hw101.me/api/invite', {
      method: 'POST',
      headers: { host: 'hw101.me', origin: ORIGIN, 'content-type': 'application/json', 'cf-connecting-ip': `198.51.100.${(n += 1)}`, 'x-turnstile-token': 'ok', ...headers },
      body: JSON.stringify(body),
    });
  return { db, sent, contact, post };
}

const good = { name: 'Riya', email: 'Riya@Example.org', event: 'NullCon', when: 'March 2027', where: 'Goa', message: 'We would love a hardware village on both days.' };

describe('Invite HW101 to your event', () => {
  it('stores an invite as a hw101 message and emails it to hello@hw101.me with Reply-To the sender', async () => {
    const { db, sent, post } = setup();
    const res = await post(good);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
    const [row] = await db.select().from(contactMessages);
    expect(row).toMatchObject({ site: 'hw101', topic: 'invite', email: 'riya@example.org', state: 'new' });
    expect(row?.message).toContain('NullCon');
    expect(row?.message).toContain('We would love a hardware village');
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ to: INVITE_ADDRESS, from: INVITE_FROM, replyTo: 'riya@example.org', kind: 'hw101-invite', subject: 'HW101 invite: NullCon' });
    expect(INVITE_ADDRESS).toBe('hello@hw101.me');
    expect(INVITE_FROM).toBe('HW101 <no-reply@hw101.me>');
  });

  it('keeps the invite and says it was received when the email can\'t be sent', async () => {
    const db = database.current.db;
    const contact = new Contact(db, { send: async () => { throw new Error('domain not verified'); } }, fixedClock(NOW));
    const app = createHw101App({ staticDir, invite: inviteRoutes({ contact, turnstile: async () => true, origin: ORIGIN, now: () => NOW.getTime() }) });
    const res = await app.request('http://hw101.me/api/invite', {
      method: 'POST',
      headers: { host: 'hw101.me', origin: ORIGIN, 'content-type': 'application/json', 'cf-connecting-ip': '198.51.100.250' },
      body: JSON.stringify(good),
    });
    expect(res.status).toBe(200);
    expect(await db.select().from(contactMessages)).toHaveLength(1);
  });

  it('never sends an invite to support@hwdojo.com', async () => {
    const { sent, post } = setup();
    await post(good);
    expect(sent.map((e) => e.to)).not.toContain(SUPPORT_ADDRESS);
    expect(JSON.stringify(sent)).not.toContain('hwdojo');
  });

  it('leaves HWDOJO contact messages on support@hwdojo.com, marked as hwdojo', async () => {
    const { db, sent, contact } = setup();
    await contact.submit({ email: 'lee@test.hwdojo.com', topic: 'labs', message: 'The baud rate seems wrong.', account: null });
    const [row] = await db.select().from(contactMessages);
    expect(row?.site).toBe('hwdojo');
    expect(sent[0]?.to).toBe(SUPPORT_ADDRESS);
    expect(sent[0]?.to).not.toBe(INVITE_ADDRESS);
  });

  it('refuses a failed Turnstile check, a foreign Origin, and bad input', async () => {
    expect((await setup({ turnstileOk: false }).post(good)).status).toBe(403);
    const { post, sent } = setup();
    const foreign = await post(good, { origin: 'https://hwdojo.com' });
    expect(foreign.status).toBe(403);
    expect(await foreign.json()).toEqual({ code: 'BAD_ORIGIN' });
    for (const bad of [{ ...good, event: undefined }, { ...good, message: 'too short' }, { ...good, message: 'x'.repeat(5001) }, { ...good, email: 'nope' }, { ...good, name: '' }]) {
      const res = await post(bad);
      expect(res.status, JSON.stringify(bad).slice(0, 60)).toBe(400);
      expect((await res.json()).code).toBe('INVALID');
    }
    expect(sent).toHaveLength(0);
  });

  it('limits invites per address and per IP like the contact form', async () => {
    const { post } = setup();
    for (let i = 0; i < PER_EMAIL_PER_HOUR; i += 1) expect((await post(good)).status).toBe(200);
    expect((await post(good)).status).toBe(429);

    const ip = setup();
    const fixed = { 'cf-connecting-ip': '203.0.113.7' };
    for (let i = 0; i < PER_IP_PER_HOUR; i += 1) expect((await ip.post({ ...good, email: `a${i}@example.org` }, fixed)).status).toBe(200);
    expect((await ip.post({ ...good, email: 'z@example.org' }, fixed)).status).toBe(429);
  });

  it('keeps invites under the 12-month retention', async () => {
    const { db } = setup();
    const old = new Date('2025-11-01T00:00:00Z');
    await db.insert(contactMessages).values({ email: 'x@example.org', topic: 'invite', site: 'hw101', message: 'old', createdAt: old, lastActivityAt: old });
    expect(await deleteOldContactMessages(db, NOW)).toBe(1);
    expect(await db.select().from(contactMessages).where(eq(contactMessages.site, 'hw101'))).toHaveLength(0);
  });
});
