import { type Clock, formatDate } from '@hwdojo/shared';
import { and, eq, isNull, sql } from 'drizzle-orm';
import type { Db } from '../db.ts';
import type { Mailer } from '../email/mailer.ts';
import { passEndingSoonEmail, passEndsTodayEmail } from '../email/templates.ts';
import { passEntries, passRemindersSent, users } from '../schema.ts';
import type { Passes } from './service.ts';

export type ReminderKind = 'ending-soon' | 'ends-today';
/** "7 days before": sent once the end date is 7 or fewer days away (so a missed run catches up next day). */
export const SOON_DAYS = 7;

const DAY = 86_400_000;
const utcDay = (d: Date) => Math.floor(d.getTime() / DAY);

/** Which reminder (if any) is due for a Pass ending at `endsAt`, judged in whole UTC days. */
export function dueReminder(endsAt: Date, now: Date): { kind: ReminderKind; daysLeft: number } | null {
  const daysLeft = utcDay(endsAt) - utcDay(now);
  if (daysLeft === 0) return { kind: 'ends-today', daysLeft };
  if (daysLeft >= 1 && daysLeft <= SOON_DAYS) return { kind: 'ending-soon', daysLeft };
  return null;
}

/**
 * The daily Pass-expiry reminder run. Each (Account, end date, kind) is sent at
 * most once: the row is claimed before sending and released if sending fails.
 * Accounts with reminders off, or an undeliverable address, are skipped.
 */
export class PassReminders {
  private readonly db: Db;
  private readonly passes: Passes;
  private readonly mailer: Mailer;
  private readonly clock: Clock;
  private readonly baseUrl: string;
  constructor(opts: { db: Db; passes: Passes; mailer: Mailer; clock: Clock; baseUrl: string }) {
    this.db = opts.db;
    this.passes = opts.passes;
    this.mailer = opts.mailer;
    this.clock = opts.clock;
    this.baseUrl = opts.baseUrl;
  }

  async run(): Promise<{ checked: number; sent: number; skipped: number; failed: number }> {
    const now = this.clock.now();
    // Accounts with Pass time that hasn't been cancelled and could still be running.
    const candidates = await this.db
      .selectDistinct({ id: users.id, email: users.email, passReminders: users.passReminders, emailUndeliverable: users.emailUndeliverable })
      .from(users)
      .innerJoin(passEntries, and(eq(passEntries.userId, users.id), isNull(passEntries.cancelledAt)))
      .where(sql`${passEntries.acquiredAt} > ${new Date(now.getTime() - 5 * 366 * DAY).toISOString()}::timestamptz`);
    const result = { checked: candidates.length, sent: 0, skipped: 0, failed: 0 };
    for (const u of candidates) {
      const endsAt = await this.passes.endsAt(u.id);
      const due = endsAt ? dueReminder(endsAt, now) : null;
      if (!endsAt || !due) continue;
      if (!u.passReminders || u.emailUndeliverable) {
        result.skipped += 1;
        continue;
      }
      const claimed = await this.db
        .insert(passRemindersSent)
        .values({ userId: u.id, endsAt, kind: due.kind, sentAt: now })
        .onConflictDoNothing()
        .returning({ userId: passRemindersSent.userId });
      if (claimed.length === 0) continue; // already sent for this end date
      try {
        const common = { endsOn: formatDate(endsAt, 'UTC'), accountUrl: `${this.baseUrl}/account`, pricingUrl: `${this.baseUrl}/pricing` };
        const email = due.kind === 'ends-today' ? await passEndsTodayEmail(common) : await passEndingSoonEmail({ ...common, daysLeft: due.daysLeft });
        await this.mailer.send({ to: u.email, kind: `pass-reminder-${due.kind}`, ...email });
        result.sent += 1;
      } catch (error) {
        // Release the claim so tomorrow's run tries again.
        await this.db
          .delete(passRemindersSent)
          .where(and(eq(passRemindersSent.userId, u.id), eq(passRemindersSent.endsAt, endsAt), eq(passRemindersSent.kind, due.kind)));
        console.error(JSON.stringify({ msg: 'pass reminder failed', kind: due.kind, error: String(error) }));
        result.failed += 1;
      }
    }
    return result;
  }
}

/** Healthchecks.io: /start, then success or /fail with a short body. Never throws. */
export async function pingHealthcheck(url: string | undefined, phase: 'start' | 'success' | 'fail', body = '', fetchImpl: typeof fetch = fetch): Promise<void> {
  if (!url) return;
  const target = phase === 'success' ? url : `${url.replace(/\/$/, '')}/${phase}`;
  try {
    await fetchImpl(target, { method: 'POST', body, signal: AbortSignal.timeout(10_000) });
  } catch (error) {
    console.error(JSON.stringify({ msg: 'healthcheck ping failed', phase, error: String(error) }));
  }
}
