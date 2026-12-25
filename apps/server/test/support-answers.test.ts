import { createHmac, randomBytes } from 'node:crypto';
import { fixedClock } from '@hwdojo/shared';
import { sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { Admin } from '../src/admin/service.ts';
import { AgentTokens } from '../src/authoring/tokens.ts';
import { loadConfig } from '../src/config.ts';
import { Contact, SUPPORT_ADDRESS } from '../src/contact/service.ts';
import { resendWebhookRoutes } from '../src/email/deliverability.ts';
import type { Email } from '../src/email/mailer.ts';
import { supportDeskRoutes } from '../src/support/desk-routes.ts';
import { type ReceivedEmail, replyAddresses } from '../src/support/inbound.ts';
import { Support } from '../src/support/service.ts';
import { useTestDatabase } from './test-database.ts';

const database = useTestDatabase();
const SECRET = `whsec_${randomBytes(24).toString('base64')}`;

beforeEach(async () => {
  await database.current.db.execute(sql`truncate agent_tokens, contact_messages, support_replies restart identity cascade`);
});

/** Signs a payload the way Resend (Standard Webhooks / Svix) does. */
function signed(body: unknown) {
  const payload = JSON.stringify(body);
  const ts = String(Math.floor(Date.now() / 1000));
  const sig = createHmac('sha256', Buffer.from(SECRET.slice(6), 'base64')).update(`msg_1.${ts}.${payload}`).digest('base64');
  return { method: 'POST', body: payload, headers: { 'content-type': 'application/json', 'svix-id': 'msg_1', 'svix-timestamp': ts, 'svix-signature': `v1,${sig}` } };
}

interface Waiting { id: number; turn: number; message: string; sender: string | null; thread: { from: string; body: string }[] }

async function setup() {
  const { db } = database.current;
  const clock = fixedClock(new Date('2026-12-26T09:00:00Z'));
  const sent: Email[] = [];
  const w = { onSend: async () => {}, down: false, fetched: 0 };
  const mailer = { send: async (e: Email) => { sent.push(e); if (e.kind === 'support-reply') await w.onSend(); } };
  const addresses = replyAddresses('test-secret');
  const support = new Support(db, clock, mailer, new Admin(db, clock), addresses);
  const inbox = new Map<string, ReceivedEmail>();
  const fetch = async (id: string) => {
    w.fetched++;
    if (w.down) throw new Error('down');
    return inbox.get(id)!;
  };
  const hook = resendWebhookRoutes({ db, secret: SECRET, answers: { addresses, fetch, support } });
  const answer = (id: string, text: string, over: Partial<ReceivedEmail> & { to?: string } = {}) => {
    const { to = addresses.of(1), ...rest } = over;
    inbox.set(id, { from: 'A <a@example.org>', text, html: null, headers: {}, attachments: [], ...rest });
    return hook.request('/', signed({ type: 'email.received', data: { email_id: id, to: [to] } }));
  };
  const tokens = new AgentTokens(db, clock);
  const { token } = await tokens.create('desk', 'Replies', null, 'support');
  const desk = supportDeskRoutes({ tokens, support });
  const headers = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };
  const waiting = async () => ((await (await desk.request('/messages', { headers })).json()) as { messages: Waiting[] }).messages;
  const reply = async (body: string, turn?: number) => (await desk.request('/messages/1/reply', { method: 'POST', headers, body: JSON.stringify({ body, turn }) })).status;
  await new Contact(db, mailer, clock).submit({ email: 'a@example.org', topic: 'labs', message: 'The Bench is blank.', account: null });
  return { w, support, sent, addresses, answer, waiting, reply };
}

describe('answers to Support replies', { timeout: 60_000 }, () => {
  it('join their conversation, reopen it and are copied to support@', async () => {
    const { sent, addresses, answer, waiting, reply } = await setup();
    expect(await reply('Reload the page.', 0)).toBe(200);
    expect(sent.at(-1)!.replyTo).toBe(addresses.of(1));
    expect(await waiting()).toEqual([]);
    expect((await answer('re_1', 'Still blank.')).status).toBe(200);
    expect(sent.at(-1)).toMatchObject({ to: SUPPORT_ADDRESS, replyTo: 'a@example.org', kind: 'support-answer' });
    const [m] = await waiting();
    expect(m).toMatchObject({ id: 1, message: 'Still blank.', sender: null });
    expect(m!.thread.map((x) => [x.from, x.body])).toEqual([['them', 'The Bench is blank.'], ['us', 'Reload the page.'], ['them', 'Still blank.']]);
    expect(await reply('Try Firefox.', m!.turn)).toBe(200);
    expect(sent.at(-1)!.text).toContain('> Still blank.');
    expect(await waiting()).toEqual([]);
  });

  it('are kept once, however often they are delivered', async () => {
    const { sent, support, answer, reply } = await setup();
    await reply('Reload.');
    await Promise.all([answer('re_1', 'Thanks'), answer('re_1', 'Thanks')]);
    await reply('Welcome.');
    await answer('re_1', 'Thanks');
    const m = await support.get(1);
    expect(m!.state).toBe('replied');
    expect(m!.replies.map((r) => [r.inbound, r.by])).toEqual([[false, expect.any(String)], [true, 'a@example.org'], [false, expect.any(String)]]);
    expect(sent.filter((e) => e.kind === 'support-answer')).toHaveLength(1);
  });

  it('stop a reply written before they came', async () => {
    const { answer, waiting, reply, sent } = await setup();
    await answer('re_1', 'One more thing');
    expect(await reply('Old draft', 0)).toBe(409);
    expect(sent.filter((e) => e.kind === 'support-reply')).toEqual([]);
    expect(await reply('Both answered', (await waiting())[0]!.turn)).toBe(200);
  });

  it('that arrive while a reply is being sent still wait for one', async () => {
    const { w, answer, waiting, reply } = await setup();
    w.onSend = async () => void (await answer('re_1', 'Wait, it broke again'));
    expect(await reply('Reload.', 0)).toBe(200);
    expect((await waiting())[0]).toMatchObject({ message: 'Wait, it broke again' });
  });

  it('from another address are marked, and the reply still goes to the first one', async () => {
    const { answer, waiting, reply, sent } = await setup();
    await reply('Reload.');
    await answer('re_1', 'Send me the details', { from: 'B <b@example.net>' });
    expect((await waiting())[0]!.sender).toBe('b@example.net');
    await reply('Hello');
    expect(sent.at(-1)!.to).toBe('a@example.org');
  });

  it('that are automatic are kept without reopening', async () => {
    const { support, answer, reply, waiting } = await setup();
    await reply('Reload.');
    await answer('re_1', 'I am away', { headers: { 'Auto-Submitted': 'auto-replied' } });
    expect(await waiting()).toEqual([]);
    expect((await support.get(1))!.replies).toHaveLength(2);
  });

  it('that cannot be read are asked for again, and other mail is never read', async () => {
    const { w, answer, waiting } = await setup();
    expect((await answer('re_0', 'Spam', { to: 'support@mail.hwdojo.com' })).status).toBe(200);
    expect((await answer('re_0', 'Forged', { to: `reply+1.${'0'.repeat(24)}@mail.hwdojo.com` })).status).toBe(200);
    expect(w.fetched).toBe(0);
    w.down = true;
    expect((await answer('re_1', 'Hi')).status).toBe(503);
    w.down = false;
    expect((await answer('re_1', 'Hi')).status).toBe(200);
    expect((await waiting())[0]!.message).toBe('Hi');
  });

  it('to a deleted conversation reach the mailbox and nothing is kept', async () => {
    const { support, answer, sent, addresses } = await setup();
    await database.current.db.execute(sql`truncate contact_messages, support_replies cascade`);
    await answer('re_1', 'Hello?', { to: addresses.of(1) });
    expect(sent.at(-1)).toMatchObject({ to: SUPPORT_ADDRESS, kind: 'support-answer' });
    expect(await support.get(1)).toBeNull();
  });
});

it('receiving needs both the key and the webhook', () => {
  const env = { APP_ENV: 'test', DATABASE_URL: 'postgres://x', RESEND_RECEIVING_API_KEY: 're_x' };
  expect(loadConfig(env).mail.receivingApiKey).toBeUndefined();
  expect(loadConfig({ ...env, RESEND_WEBHOOK_SECRET: 'whsec_x' }).mail.receivingApiKey).toBe('re_x');
});
