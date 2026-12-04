import { type Clock, CONTACT_TOPICS, type ContactTopic, systemClock } from '@hwdojo/shared';
import { and, count, eq, gte, lt, sql } from 'drizzle-orm';
import type { Db } from '../db.ts';
import type { Mailer } from '../email/mailer.ts';
import { contactForwardEmail } from '../email/templates.ts';
import { contactMessages } from '../schema.ts';

export const SUPPORT_ADDRESS = 'support@hwdojo.com';
/** Per sender address: at most this many messages an hour. (Per IP is the route's limit.) */
export const PER_EMAIL_PER_HOUR = 3;
export const RETENTION_MONTHS = 12;

const TOPIC_LABELS: Record<ContactTopic, string> = {
  account: 'Account and sign-in',
  passes: 'Passes and payments',
  labs: 'Labs and Lessons',
  privacy: 'Privacy',
  other: 'Something else',
};

export class Contact {
  private readonly db: Db;
  private readonly mailer: Mailer;
  private readonly clock: Clock;
  constructor(db: Db, mailer: Mailer, clock: Clock = systemClock) {
    this.db = db;
    this.mailer = mailer;
    this.clock = clock;
  }

  /** Stores the message, then forwards it to support@ with Reply-To set to the sender. */
  async submit(input: { email: string; topic: ContactTopic; message: string; account: { id: string; email: string } | null }): Promise<'OK' | 'TOO_MANY'> {
    const email = input.email.trim().toLowerCase();
    const now = this.clock.now();
    const [recent] = await this.db
      .select({ n: count() })
      .from(contactMessages)
      .where(and(eq(contactMessages.email, email), gte(contactMessages.createdAt, new Date(now.getTime() - 60 * 60 * 1000))));
    if ((recent?.n ?? 0) >= PER_EMAIL_PER_HOUR) return 'TOO_MANY';

    const [row] = await this.db
      .insert(contactMessages)
      .values({ email, topic: input.topic, message: input.message, userId: input.account?.id ?? null, createdAt: now, state: 'new', lastActivityAt: now })
      .returning({ id: contactMessages.id });
    const rendered = await contactForwardEmail({
      from: email,
      topic: TOPIC_LABELS[input.topic],
      message: input.message,
      account: input.account ? `${input.account.email} (${input.account.id})` : null,
      id: row?.id ?? 0,
    });
    await this.mailer.send({ to: SUPPORT_ADDRESS, replyTo: email, kind: 'contact', ...rendered });
    return 'OK';
  }
}

/** Retention: conversations (a message and its replies) go 12 months after their last activity (#163). Returns how many. */
export async function deleteOldContactMessages(db: Db, now: Date): Promise<number> {
  const cutoff = new Date(now);
  cutoff.setUTCMonth(cutoff.getUTCMonth() - RETENTION_MONTHS);
  const deleted = await db.delete(contactMessages).where(lt(sql`coalesce(${contactMessages.lastActivityAt}, ${contactMessages.createdAt})`, cutoff)).returning({ id: contactMessages.id });
  return deleted.length;
}

export const isTopic = (v: string): v is ContactTopic => (CONTACT_TOPICS as readonly string[]).includes(v);
