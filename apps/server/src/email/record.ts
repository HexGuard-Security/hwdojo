import type { Clock } from '@hwdojo/shared';
import { and, eq, inArray, lt, sql } from 'drizzle-orm';
import type { Db } from '../db.ts';
import { emailLog, users } from '../schema.ts';
import type { Email, Mailer, SendResult } from './mailer.ts';

/**
 * The email record (spec #139, ticket #166). Every transactional email is recorded as it's sent:
 * the recipient Account (if the address belongs to one), kind, subject and result. Never the body,
 * and codes and other people's names are kept out of subjects. Resend's webhook then moves it to delivered, bounced or
 * complained. Records go after 90 days.
 */
export const RECORD_DAYS = 90;
/** Kinds whose subject carries a one-time code. */
const CODE_KINDS = new Set(['sign-in-code', 'hw101-sign-in-code', 'email-change-code']);
/** A reply email's subject names another Member and what they were talking about: the record doesn't need to. */
const PLAIN_SUBJECTS: Record<string, string> = { 'forum-reply': 'New reply in a thread' };
export const recordedSubject = (kind: string, subject: string) => PLAIN_SUBJECTS[kind] ?? (CODE_KINDS.has(kind) ? subject.replace(/\d{4,}/g, '••••••') : subject);

export function recordEmails(inner: Mailer, db: Db, clock: Clock): Mailer {
  const record = async (email: Email, status: string, providerId: string | null) => {
    try {
      const now = clock.now();
      const [user] = await db.select({ id: users.id }).from(users).where(sql`lower(${users.email}) = ${email.to.toLowerCase()}`).limit(1);
      await db.insert(emailLog).values({ providerId, userId: user?.id ?? null, kind: email.kind, subject: recordedSubject(email.kind, email.subject), status, sentAt: now, updatedAt: now });
    } catch (e) {
      // The record never stops an email.
      console.error(JSON.stringify({ msg: 'email not recorded', kind: email.kind, error: String(e) }));
    }
  };
  return {
    async send(email: Email) {
      let result: SendResult;
      try {
        result = (await inner.send(email)) ?? {};
      } catch (e) {
        await record(email, 'failed', null);
        throw e;
      }
      await record(email, result.outcome ?? 'sent', result.id ?? null);
      return result;
    },
  };
}

/** Delivery results from Resend. A bounce or complaint is never overwritten by a later "delivered". */
export async function recordDelivery(db: Db, providerId: string, status: 'delivered' | 'bounced' | 'complained', now: Date): Promise<number> {
  const updated = await db
    .update(emailLog)
    .set({ status, updatedAt: now })
    .where(and(eq(emailLog.providerId, providerId), status === 'delivered' ? inArray(emailLog.status, ['sent', 'delivered']) : sql`true`))
    .returning({ id: emailLog.id });
  return updated.length;
}

export async function deleteOldEmailRecords(db: Db, now: Date): Promise<number> {
  const gone = await db.delete(emailLog).where(lt(emailLog.sentAt, new Date(now.getTime() - RECORD_DAYS * 86_400_000))).returning({ id: emailLog.id });
  return gone.length;
}
