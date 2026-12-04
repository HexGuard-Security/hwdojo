import { createHmac, randomBytes } from 'node:crypto';
import { fixedClock } from '@hwdojo/shared';
import { eq, sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { Admin } from '../src/admin/service.ts';
import { resendWebhookRoutes, suppressUndeliverable } from '../src/email/deliverability.ts';
import type { Email } from '../src/email/mailer.ts';
import { deleteOldEmailRecords, recordEmails } from '../src/email/record.ts';
import { adminActions, emailLog, users } from '../src/schema.ts';
import { EmailProblems } from '../src/support/email-problems.ts';
import { useTestDatabase } from './test-database.ts';

// The email record and Email problems (spec #139, ticket #166).
const database = useTestDatabase();
const NOW = new Date('2026-12-05T09:00:00Z');
const SECRET = `whsec_${randomBytes(24).toString('base64')}`;

function signed(body: unknown) {
  const payload = JSON.stringify(body);
  const id = `msg_${randomBytes(8).toString('hex')}`;
  const ts = String(Math.floor(Date.now() / 1000));
  const sig = createHmac('sha256', Buffer.from(SECRET.replace(/^whsec_/, ''), 'base64')).update(`${id}.${ts}.${payload}`).digest('base64');
  return { method: 'POST', body: payload, headers: { 'content-type': 'application/json', 'svix-id': id, 'svix-timestamp': ts, 'svix-signature': `v1,${sig}` } };
}

beforeEach(async () => {
  const db = database.current.db;
  await db.execute(sql`truncate email_log restart identity`);
  await db.execute(sql`delete from users where id in ('admin-1', 'learner-1')`);
  await db.insert(users).values([
    { id: 'admin-1', name: 'Asha', email: 'asha@test.hwdojo.com', role: 'admin' },
    { id: 'learner-1', name: 'Lee', email: 'Lee@test.hwdojo.com' },
  ]);
});

function setup(fail = false) {
  const db = database.current.db;
  const clock = fixedClock(NOW);
  let n = 0;
  const provider = {
    send: async () => {
      if (fail) throw new Error('Resend is down');
      n += 1;
      return { id: `re_${n}`, outcome: 'sent' as const };
    },
  };
  const mailer = recordEmails(suppressUndeliverable(provider, db), db, clock);
  return { db, clock, mailer };
}
const email = (kind: string, subject: string): Email => ({ to: 'lee@test.hwdojo.com', kind, subject, text: 'secret body 482913', html: '<p>secret body 482913</p>' });

describe('the email record', { timeout: 60_000 }, () => {
  it('records each email by Account, kind, subject and result, never the body; codes are blanked out', async () => {
    const { db, mailer } = setup();
    await mailer.send(email('sign-in-code', 'Your hwdojo sign-in code: 482913'));
    await mailer.send(email('pass-granted', 'Pass time added to your hwdojo Account'));
    const rows = await db.select().from(emailLog).orderBy(emailLog.id);
    expect(rows.map((r) => [r.userId, r.kind, r.subject, r.status, r.providerId])).toEqual([
      ['learner-1', 'sign-in-code', 'Your hwdojo sign-in code: ••••••', 'sent', 're_1'],
      ['learner-1', 'pass-granted', 'Pass time added to your hwdojo Account', 'sent', 're_2'],
    ]);
    expect(JSON.stringify(rows)).not.toContain('482913');
    expect(JSON.stringify(rows)).not.toContain('secret body');
  });

  it('records suppressed and failed sends too; delivery results come from the webhook, a bounce never overwritten', async () => {
    const { db, mailer } = setup();
    await mailer.send(email('pass-granted', 'Pass time added'));
    const hook = resendWebhookRoutes({ db, secret: SECRET });
    expect((await hook.request('/', signed({ type: 'email.delivered', data: { email_id: 're_1', to: ['lee@test.hwdojo.com'] } }))).status).toBe(200);
    expect((await db.select().from(emailLog))[0]!.status).toBe('delivered');

    await mailer.send(email('legal-change', 'Changes to our Terms'));
    await hook.request('/', signed({ type: 'email.bounced', data: { email_id: 're_2', to: ['lee@test.hwdojo.com'], bounce: { type: 'Permanent' } } }));
    await hook.request('/', signed({ type: 'email.delivered', data: { email_id: 're_2', to: ['lee@test.hwdojo.com'] } }));
    expect((await db.select().from(emailLog).where(eq(emailLog.providerId, 're_2')))[0]!.status).toBe('bounced');

    // Bounced: the Account is undeliverable, so the next email isn't sent, and that's recorded.
    await mailer.send(email('pass-granted', 'Pass time added'));
    expect((await db.select().from(emailLog).orderBy(emailLog.id)).at(-1)).toMatchObject({ status: 'suppressed', providerId: null });

    const failing = setup(true);
    await expect(failing.mailer.send(email('sign-in-code', 'Your hwdojo sign-in code: 111111'))).rejects.toThrow('Resend is down');
    expect((await db.select().from(emailLog).orderBy(emailLog.id)).at(-1)).toMatchObject({ status: 'failed', subject: 'Your hwdojo sign-in code: ••••••' });
  });

  it('shows on the Account; records older than 90 days are deleted', async () => {
    const { db, clock, mailer } = setup();
    await mailer.send(email('pass-granted', 'Pass time added'));
    expect((await new Admin(db, clock).account('learner-1'))!.emails).toEqual([{ kind: 'pass-granted', subject: 'Pass time added', status: 'sent', sentAt: NOW.toISOString() }]);
    expect(await deleteOldEmailRecords(db, new Date(NOW.getTime() + 89 * 86_400_000))).toBe(0);
    expect(await deleteOldEmailRecords(db, new Date(NOW.getTime() + 91 * 86_400_000))).toBe(1);
  });
});

describe('Email problems', { timeout: 60_000 }, () => {
  it('lists Accounts whose mail bounced or complained; Allow email again clears the flag and is recorded', async () => {
    const { db, clock, mailer } = setup();
    await mailer.send(email('pass-granted', 'Pass time added'));
    await resendWebhookRoutes({ db, secret: SECRET }).request('/', signed({ type: 'email.complained', data: { email_id: 're_1', to: ['lee@test.hwdojo.com'] } }));
    const problems = new EmailProblems(db, clock);
    expect(await problems.list()).toEqual([{ userId: 'learner-1', email: 'Lee@test.hwdojo.com', undeliverable: true, problem: { status: 'complained', kind: 'pass-granted', at: expect.any(String) } }]);

    expect(await problems.allow('learner-1', 'admin-1', 'They asked to get email again')).toBeNull();
    expect((await db.select().from(users).where(eq(users.id, 'learner-1')))[0]!.emailUndeliverable).toBe(false);
    expect(await problems.allow('learner-1', 'admin-1', 'Again')).toBe('NOT_FLAGGED');
    const [action] = await db.select().from(adminActions).where(eq(adminActions.action, 'email-allow'));
    expect(action).toMatchObject({ actorId: 'admin-1', targetId: 'learner-1', reason: 'They asked to get email again' });
  });
});
