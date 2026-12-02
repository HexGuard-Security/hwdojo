import { type Clock, formatDate } from '@hwdojo/shared';
import { asc, eq, gt, and } from 'drizzle-orm';
import type { Db } from '../db.ts';
import type { Mailer } from '../email/mailer.ts';
import { legalChangeEmail } from '../email/templates.ts';
import { users } from '../schema.ts';

export const NOTICE_DAYS = 30;
const DAY = 86_400_000;

/**
 * Emails every Account (except undeliverable addresses) the 30-day notice of a
 * material change. Refuses if the change takes effect sooner than 30 days away.
 */
export async function sendLegalNotice(opts: {
  db: Db;
  mailer: Mailer;
  clock: Clock;
  policy: string;
  effective: string;
  summary: string;
  url: string;
  send: boolean;
}): Promise<{ recipients: number; sent: number; failed: number } | { error: string }> {
  const effective = new Date(`${opts.effective}T00:00:00Z`);
  if (Number.isNaN(effective.getTime())) return { error: `effective date "${opts.effective}" is not YYYY-MM-DD` };
  const days = Math.floor((effective.getTime() - opts.clock.now().getTime()) / DAY);
  if (days < NOTICE_DAYS) return { error: `the change takes effect in ${days} days: material changes need ${NOTICE_DAYS} days' notice` };
  if (opts.summary.trim().length < 10) return { error: 'a summary of what changes is required' };

  const email = await legalChangeEmail({ policy: opts.policy, effective: formatDate(effective, 'UTC'), summary: opts.summary.trim(), url: opts.url });
  let recipients = 0;
  let sent = 0;
  let failed = 0;
  // Page through Accounts by id so a large list never sits in memory at once.
  let after = '';
  for (;;) {
    const batch = await opts.db
      .select({ id: users.id, email: users.email })
      .from(users)
      .where(and(gt(users.id, after), eq(users.emailUndeliverable, false)))
      .orderBy(asc(users.id))
      .limit(500);
    if (batch.length === 0) break;
    for (const u of batch) {
      recipients += 1;
      if (!opts.send) continue;
      try {
        await opts.mailer.send({ to: u.email, kind: 'legal-change', ...email });
        sent += 1;
      } catch (error) {
        failed += 1;
        console.error(JSON.stringify({ msg: 'legal notice not sent', account: u.id, error: String(error) }));
      }
    }
    after = batch.at(-1)?.id ?? after;
  }
  return { recipients, sent, failed };
}
