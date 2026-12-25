import { fixedClock } from '@hwdojo/shared';
import { sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { Admin } from '../src/admin/service.ts';
import { AgentTokens } from '../src/authoring/tokens.ts';
import { Contact } from '../src/contact/service.ts';
import type { Email } from '../src/email/mailer.ts';
import { supportDeskRoutes } from '../src/support/desk-routes.ts';
import { Support } from '../src/support/service.ts';
import { authApp } from './auth-harness.ts';
import { useTestDatabase } from './test-database.ts';

const database = useTestDatabase();
const NOW = new Date('2026-12-26T09:00:00Z');

beforeEach(async () => {
  await database.current.db.execute(sql`truncate agent_tokens, contact_messages, support_replies restart identity cascade`);
});

async function setup() {
  const { db } = database.current;
  const clock = fixedClock(NOW);
  const sent: Email[] = [];
  const mail = { broken: false };
  const mailer = {
    send: async (e: Email) => {
      if (mail.broken) throw new Error('down');
      sent.push(e);
    },
  };
  const support = new Support(db, clock, mailer, new Admin(db, clock));
  const contact = new Contact(db, mailer, clock);
  const tokens = new AgentTokens(db, clock);
  const app = supportDeskRoutes({ tokens, support });
  const { token } = await tokens.create('desk', 'Replies from Operations', null, 'support');
  const call = (path: string, json?: unknown, t = token) =>
    app.request(path, { method: json ? 'POST' : 'GET', headers: { authorization: `Bearer ${t}`, 'content-type': 'application/json' }, ...(json ? { body: JSON.stringify(json) } : {}) });
  return { contact, support, tokens, token, call, sent, mail };
}

describe('the support desk API', { timeout: 60_000 }, () => {
  it('needs a token made for support, which opens nothing else', async () => {
    const { tokens, token, call } = await setup();
    const metrics = await tokens.create('m', 'Totals', null, 'metrics');
    expect((await call('/messages', undefined, metrics.token)).status).toBe(401);
    expect((await call('/messages', undefined, 'hwa_wrong')).status).toBe(401);
    expect((await call('/messages')).status).toBe(200);
    const { app } = await authApp(database.current);
    for (const [path, status] of [['/api/metrics', 401], ['/api/authoring/items', 401], ['/api/admin/support', 404]] as const)
      expect((await app.request(path, { headers: { authorization: `Bearer ${token}` } })).status, path).toBe(status);
  });

  it('lists new messages, marks private ones and leaves out HW101 invites', async () => {
    const { contact, call } = await setup();
    await contact.submit({ email: 'a@example.org', topic: 'labs', message: 'The Bench is blank.', account: null });
    await contact.submit({ email: 'b@example.org', topic: 'privacy', message: 'What do you keep?', account: null });
    await contact.submitInvite({ email: 'c@example.org', name: 'C', event: 'Con', message: 'Come along to our event.' });
    const { messages } = (await (await call('/messages')).json()) as { messages: Record<string, unknown>[] };
    expect(messages).toEqual([
      { id: 1, turn: 0, email: 'a@example.org', sender: null, topic: 'Labs and Lessons', message: 'The Bench is blank.', private: false, createdAt: NOW.toISOString(), thread: [{ id: 0, from: 'them', body: 'The Bench is blank.', at: NOW.toISOString() }] },
      expect.objectContaining({ id: 2, topic: 'Privacy', private: true }),
    ]);
  });

  it('sends a reply once, however often it is asked', async () => {
    const { contact, call, sent } = await setup();
    await contact.submit({ email: 'a@example.org', topic: 'labs', message: 'The Bench is blank.', account: null });
    sent.length = 0;
    const both = await Promise.all([call('/messages/1/reply', { body: 'Reload the page.' }), call('/messages/1/reply', { body: 'Reload the page.' })]);
    expect(both.map((r) => r.status).sort()).toEqual([200, 409]);
    expect((await call('/messages/1/reply', { body: 'Again' })).status).toBe(409);
    expect(sent.map((e) => [e.to, e.kind])).toEqual([['a@example.org', 'support-reply']]);
    expect((await call('/messages/9/reply', { body: 'x' })).status).toBe(404);
    expect((await call('/messages/1/reply', { body: ' ' })).status).toBe(400);
  });

  it('a failed send leaves the message New, so it can be tried again', async () => {
    const { contact, call, mail } = await setup();
    await contact.submit({ email: 'a@example.org', topic: 'labs', message: 'The Bench is blank.', account: null });
    mail.broken = true;
    expect((await call('/messages/1/reply', { body: 'Reload.' })).status).toBe(502);
    mail.broken = false;
    expect((await call('/messages/1/reply', { body: 'Reload.' })).status).toBe(200);
  });
});
