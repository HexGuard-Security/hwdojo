import { fixedClock } from '@hwdojo/shared';
import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import type { Email, Mailer } from '../src/email/mailer.ts';
import { Passes } from '../src/passes/service.ts';
import { PassReminders, dueReminder, pingHealthcheck } from '../src/passes/reminders.ts';
import { passEntries, users } from '../src/schema.ts';
import { Browser, NOW, authApp } from './auth-harness.ts';
import { useTestDatabase } from './test-database.ts';

const database = useTestDatabase();
const DAY = 86_400_000;
let n = 0;

/** A Learner whose Pass (a Grant of `days`) started at NOW, so it ends at NOW + days. */
async function learner(days: number) {
  const { app } = await authApp(database.current);
  n += 1;
  const email = `remind-${n}-${Date.now()}@test.hwdojo.com`;
  await new Browser(app, `203.0.113.${(n % 200) + 20}`).signInWithCode(database.current, email);
  const [row] = await database.current.db.select({ id: users.id }).from(users).where(eq(users.email, email));
  const id = row?.id ?? '';
  await database.current.db.insert(passEntries).values({ userId: id, source: 'grant', days, acquiredAt: NOW });
  return { id, email };
}

function runner(at: Date) {
  const clock = fixedClock(at);
  const sent: Email[] = [];
  const mailer: Mailer = { send: async (e) => void sent.push(e) };
  const db = database.current.db;
  const reminders = new PassReminders({ db, passes: new Passes(db, clock), mailer, clock, baseUrl: 'https://hwdojo.com' });
  const to = (email: string) => sent.filter((e) => e.to === email).map((e) => e.kind);
  return { reminders, sent, to };
}
const at = (days: number) => new Date(NOW.getTime() + days * DAY);

describe('which reminder is due', () => {
  it('7 days before (catching up if a day is missed), and on the day; nothing otherwise', () => {
    const end = new Date('2026-12-20T15:00:00Z');
    expect(dueReminder(end, new Date('2026-12-12T23:59:00Z'))).toBeNull();
    expect(dueReminder(end, new Date('2026-12-13T00:00:00Z'))).toEqual({ kind: 'ending-soon', daysLeft: 7 });
    expect(dueReminder(end, new Date('2026-12-19T10:00:00Z'))).toEqual({ kind: 'ending-soon', daysLeft: 1 });
    expect(dueReminder(end, new Date('2026-12-20T18:00:00Z'))).toEqual({ kind: 'ends-today', daysLeft: 0 });
    expect(dueReminder(end, new Date('2026-12-21T00:00:00Z'))).toBeNull();
  });
});

describe('the reminder run', () => {
  it('sends the 7-day reminder and the on-the-day reminder, each once, even if the job runs twice', async () => {
    const me = await learner(30);
    const { reminders: early, to: earlyTo } = runner(at(22));
    await early.run();
    expect(earlyTo(me.email)).toEqual([]);

    const week = runner(at(23));
    await week.reminders.run();
    await week.reminders.run();
    expect(week.to(me.email)).toEqual(['pass-reminder-ending-soon']);
    expect(week.sent.find((e) => e.to === me.email)?.subject).toBe('Your hwdojo Pass ends in 7 days');
    // The next days don't repeat it.
    const later = runner(at(25));
    await later.reminders.run();
    expect(later.to(me.email)).toEqual([]);

    const day = runner(at(30));
    await day.reminders.run();
    await day.reminders.run();
    expect(day.to(me.email)).toEqual(['pass-reminder-ends-today']);
    expect(day.sent.find((e) => e.to === me.email)?.text).toContain('Your Pass ends today, 31 Dec 2026');
  });

  it('a new end date (more Pass time) gets its own reminders', async () => {
    const me = await learner(10);
    const first = runner(at(3));
    await first.reminders.run();
    expect(first.to(me.email)).toEqual(['pass-reminder-ending-soon']);
    await database.current.db.insert(passEntries).values({ userId: me.id, source: 'grant', days: 5, acquiredAt: at(4) });
    const after = runner(at(8));
    await after.reminders.run();
    expect(after.to(me.email)).toEqual(['pass-reminder-ending-soon']);
    expect(after.sent.find((e) => e.to === me.email)?.subject).toBe('Your hwdojo Pass ends in 7 days');
  });

  it('honours the Pass reminders switch and skips undeliverable addresses', async () => {
    const off = await learner(7);
    const bounced = await learner(7);
    await database.current.db.update(users).set({ passReminders: false }).where(eq(users.id, off.id));
    await database.current.db.update(users).set({ emailUndeliverable: true }).where(eq(users.id, bounced.id));
    const run = runner(at(0));
    const result = await run.reminders.run();
    expect(run.to(off.email)).toEqual([]);
    expect(run.to(bounced.email)).toEqual([]);
    expect(result.skipped).toBeGreaterThanOrEqual(2);
    // Turning reminders back on before the day still gets the on-the-day reminder.
    await database.current.db.update(users).set({ passReminders: true }).where(eq(users.id, off.id));
    const day = runner(at(7));
    await day.reminders.run();
    expect(day.to(off.email)).toEqual(['pass-reminder-ends-today']);
  });

  it('a failed send is retried on the next run', async () => {
    const me = await learner(7);
    const clock = fixedClock(at(0));
    const db = database.current.db;
    let fail = true;
    const sent: string[] = [];
    const flaky: Mailer = {
      async send(e) {
        if (e.to !== me.email) return;
        if (fail) throw new Error('Resend down');
        sent.push(e.kind);
      },
    };
    const reminders = new PassReminders({ db, passes: new Passes(db, clock), mailer: flaky, clock, baseUrl: 'https://hwdojo.com' });
    expect((await reminders.run()).failed).toBe(1);
    fail = false;
    await reminders.run();
    expect(sent).toEqual(['pass-reminder-ending-soon']);
  });

  it('no reminder for a Pass that has already ended or a revoked Grant', async () => {
    const ended = await learner(3);
    const revoked = await learner(5);
    await database.current.db.update(passEntries).set({ cancelledAt: NOW, cancelReason: 'revoked' }).where(eq(passEntries.userId, revoked.id));
    const run = runner(at(4));
    await run.reminders.run();
    expect(run.to(ended.email)).toEqual([]);
    expect(run.to(revoked.email)).toEqual([]);
  });
});

describe('Healthchecks.io', () => {
  it('pings start, success and fail URLs, and never throws', async () => {
    const calls: string[] = [];
    const fake = (async (url: string | URL | Request) => {
      calls.push(String(url));
      return new Response('OK');
    }) as typeof fetch;
    await pingHealthcheck('https://hc-ping.com/abc', 'start', '', fake);
    await pingHealthcheck('https://hc-ping.com/abc', 'success', '{}', fake);
    await pingHealthcheck('https://hc-ping.com/abc/', 'fail', 'boom', fake);
    await pingHealthcheck(undefined, 'start', '', fake);
    expect(calls).toEqual(['https://hc-ping.com/abc/start', 'https://hc-ping.com/abc', 'https://hc-ping.com/abc/fail']);
    await expect(pingHealthcheck('https://hc-ping.com/abc', 'start', '', (async () => Promise.reject(new Error('offline'))) as typeof fetch)).resolves.toBeUndefined();
  });
});
