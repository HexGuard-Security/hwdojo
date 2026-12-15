import { fixedClock } from '@hwdojo/shared';
import { eq, sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { Admin } from '../src/admin/service.ts';
import { Contact, deleteOldContactMessages, SUPPORT_ADDRESS } from '../src/contact/service.ts';
import type { Email } from '../src/email/mailer.ts';
import { adminActions, contactMessages, supportReplies, users } from '../src/schema.ts';
import { Support, SUPPORT_FROM } from '../src/support/service.ts';
import { useTestDatabase } from './test-database.ts';

// The Support inbox (spec #139, ticket #163).
const database = useTestDatabase();
const NOW = new Date('2026-12-05T09:00:00Z');

beforeEach(async () => {
  const db = database.current.db;
  await db.execute(sql`truncate contact_messages, support_replies restart identity cascade`);
  await db.execute(sql`delete from users where id in ('admin-1', 'learner-1')`);
  await db.insert(users).values([
    { id: 'admin-1', name: 'Asha', email: 'asha@test.hwdojo.com', role: 'admin' },
    { id: 'learner-1', name: 'Lee', email: 'lee@test.hwdojo.com' },
  ]);
});

function setup() {
  const db = database.current.db;
  const clock = fixedClock(NOW);
  const sent: Email[] = [];
  const mailer = { send: async (e: Email) => void sent.push(e) };
  const contact = new Contact(db, mailer, clock);
  const support = new Support(db, clock, mailer, new Admin(db, clock));
  return { db, clock, sent, contact, support };
}

describe('the Support inbox', { timeout: 60_000 }, () => {
  it('new messages are New; replying sends from support@ with the message quoted, keeps the reply and marks it Replied', async () => {
    const { sent, contact, support } = setup();
    await contact.submit({ email: 'Lee@test.hwdojo.com', topic: 'labs', message: 'The baud rate seems wrong.\nWhat am I missing?', account: null });
    expect(await support.newCount()).toBe(1);
    const [listed] = await support.list('new');
    expect(listed).toMatchObject({ email: 'lee@test.hwdojo.com', topic: 'Labs and Lessons', state: 'new' });

    sent.length = 0;
    expect(await support.reply(listed!.id, '   ', 'admin-1')).toBe('EMPTY');
    expect(await support.reply(listed!.id, 'Set the adapter to 115200 baud first.', 'admin-1')).toMatchObject({ replyId: expect.any(Number) });
    expect(sent).toHaveLength(1);
    // From support@ (the sending domain), and answers go back to the support@ mailbox.
    expect(sent[0]).toMatchObject({ to: 'lee@test.hwdojo.com', from: SUPPORT_FROM, replyTo: SUPPORT_ADDRESS, kind: 'support-reply' });
    expect(sent[0]!.text).toContain('Set the adapter to 115200 baud first.');
    expect(sent[0]!.text).toContain('> The baud rate seems wrong.\n> What am I missing?');
    const m = (await support.get(listed!.id))!;
    expect(m).toMatchObject({ state: 'replied', replies: [{ body: 'Set the adapter to 115200 baud first.', by: 'Asha' }] });
    expect(await support.newCount()).toBe(0);
  });

  it('matches the sender’s Account by sign-in, else by email, and lists their earlier messages', async () => {
    const { contact, support } = setup();
    await contact.submit({ email: 'someone-else@example.com', topic: 'account', message: 'Signed in as Lee, writing from another address.', account: { id: 'learner-1', email: 'lee@test.hwdojo.com' } });
    await contact.submit({ email: 'lee@test.hwdojo.com', topic: 'passes', message: 'First question.', account: null });
    await contact.submit({ email: 'lee@test.hwdojo.com', topic: 'other', message: 'Second question.', account: null });
    await contact.submit({ email: 'stranger@example.com', topic: 'other', message: 'No Account here.', account: null });
    const all = await support.list('all');
    const bySignIn = (await support.get(all.find((x) => x.email === 'someone-else@example.com')!.id))!;
    expect(bySignIn.account).toMatchObject({ id: 'learner-1', matchedBy: 'sign-in' });
    const byEmail = (await support.get(all.find((x) => x.preview === 'Second question.')!.id))!;
    expect(byEmail.account).toMatchObject({ id: 'learner-1', matchedBy: 'email' });
    expect(byEmail.earlier.map((e) => e.topic)).toEqual(['Passes and payments']);
    expect((await support.get(all.find((x) => x.email === 'stranger@example.com')!.id))!.account).toBeNull();
  });

  it('close and reopen; deleting spam is recorded with a reason and takes the replies with it', async () => {
    const { db, contact, support } = setup();
    await contact.submit({ email: 'spam@example.com', topic: 'other', message: 'Buy now!', account: null });
    const [m] = await support.list('new');
    await support.reply(m!.id, 'No thanks.', 'admin-1');
    expect(await support.setState(m!.id, 'closed')).toBeNull();
    expect((await support.list('closed')).map((x) => x.id)).toEqual([m!.id]);
    expect(await support.remove([m!.id], 'admin-1', 'Spam')).toBe(1);
    expect(await db.select().from(supportReplies)).toEqual([]);
    expect(await db.select().from(contactMessages)).toEqual([]);
    const [action] = await db.select().from(adminActions).where(eq(adminActions.action, 'support-delete'));
    expect(action).toMatchObject({ actorId: 'admin-1', reason: 'Spam', details: { count: 1 } });
    expect(JSON.stringify(action!.details)).not.toContain('Buy now');
  });

  it('retention removes conversations 12 months after their last activity, not after the first message', async () => {
    const { db, clock, contact, support } = setup();
    await contact.submit({ email: 'old@example.com', topic: 'other', message: 'Old and quiet.', account: null });
    await contact.submit({ email: 'long@example.com', topic: 'other', message: 'Old but answered later.', account: null });
    const [quiet, answered] = [...(await support.list('all'))].sort((a, b) => a.id - b.id);
    clock.advance(200 * 86_400_000);
    await support.reply(answered!.id, 'Late answer.', 'admin-1');
    expect(await deleteOldContactMessages(db, new Date(NOW.getTime() + 370 * 86_400_000))).toBe(1);
    expect((await db.select({ id: contactMessages.id }).from(contactMessages)).map((r) => r.id)).toEqual([answered!.id]);
    expect(quiet).toBeTruthy();
  });

  it('won\'t answer an HW101 invite from support@hwdojo.com: those are answered from hello@hw101.me', async () => {
    const { db, sent, contact, support } = setup();
    await contact.submitInvite({ email: 'riya@example.org', name: 'Riya', event: 'NullCon', message: 'A village for two days, please.' });
    const [row] = await db.select().from(contactMessages);
    sent.length = 0;
    expect(await support.reply(row!.id, 'Thanks, we would love to come.', 'admin-1')).toBe('HW101_MESSAGE');
    expect(sent).toHaveLength(0);
    const list = await support.list();
    expect(list.find((m) => m.id === row!.id)?.site).toBe('hw101');
  });
});
