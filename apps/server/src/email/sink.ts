import { and, desc, eq } from 'drizzle-orm';
import type { Db } from '../db.ts';
import { emailOutbox } from '../schema.ts';
import type { Email, Mailer } from './mailer.ts';

/**
 * Test mail sink: writes email to the outbox table instead of sending it.
 * Never used in production (the config refuses it there).
 * Attachments are dropped: the outbox keeps only the text columns.
 */
export function sinkMailer(db: Db): Mailer {
  return {
    async send(email: Email) {
      await db.insert(emailOutbox).values({ to: email.to.toLowerCase(), subject: email.subject, text: email.text, html: email.html, kind: email.kind });
    },
  };
}

/** The newest email of a kind sent to an address, if any. */
export async function latestEmail(db: Db, to: string, kind: string) {
  const [row] = await db
    .select()
    .from(emailOutbox)
    .where(and(eq(emailOutbox.to, to.toLowerCase()), eq(emailOutbox.kind, kind)))
    .orderBy(desc(emailOutbox.id))
    .limit(1);
  return row;
}
