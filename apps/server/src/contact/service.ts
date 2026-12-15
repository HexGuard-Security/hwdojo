import { type Clock, CONTACT_TOPICS, type ContactTopic, systemClock } from '@hwdojo/shared';
import { and, count, eq, gte, lt, sql } from 'drizzle-orm';
import type { Db } from '../db.ts';
import type { Mailer } from '../email/mailer.ts';
import { contactForwardEmail, inviteForwardEmail } from '../email/templates.ts';
import { contactMessages } from '../schema.ts';

export const SUPPORT_ADDRESS = 'support@hwdojo.com';
/** "Invite HW101 to your event" (ADR 0009): HW101's own inbox and sender, never HWDOJO's. */
export const INVITE_ADDRESS = 'hello@hw101.me';
export const INVITE_FROM = 'HW101 <no-reply@hw101.me>';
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

  /** Whether this address has used up its messages for the hour (both forms count together). */
  private async overLimit(email: string, now: Date): Promise<boolean> {
    const [recent] = await this.db
      .select({ n: count() })
      .from(contactMessages)
      .where(and(eq(contactMessages.email, email), gte(contactMessages.createdAt, new Date(now.getTime() - 60 * 60 * 1000))));
    return (recent?.n ?? 0) >= PER_EMAIL_PER_HOUR;
  }

  /**
   * "Invite HW101 to your event": stored as an hw101 message (same 12-month retention), then
   * forwarded to hello@hw101.me from HW101's sender with Reply-To set to the organiser.
   */
  async submitInvite(input: { email: string; name: string; event: string; when?: string; where?: string; message: string }): Promise<'OK' | 'TOO_MANY'> {
    const email = input.email.trim().toLowerCase();
    const now = this.clock.now();
    if (await this.overLimit(email, now)) return 'TOO_MANY';
    const message = [`Name: ${input.name}`, `Event: ${input.event}`, `When: ${input.when || 'not given'}`, `Where: ${input.where || 'not given'}`, '', input.message].join('\n');
    const [row] = await this.db
      .insert(contactMessages)
      .values({ email, topic: 'invite', site: 'hw101', message, userId: null, createdAt: now, state: 'new', lastActivityAt: now })
      .returning({ id: contactMessages.id });
    const rendered = await inviteForwardEmail({ from: email, name: input.name, event: input.event, when: input.when ?? '', where: input.where ?? '', message: input.message, id: row?.id ?? 0 });
    // The invite is stored either way (the crew can read it in the admin); a failed send is logged, not
    // shown to the organiser, who would otherwise retry and store it again.
    try {
      await this.mailer.send({ to: INVITE_ADDRESS, from: INVITE_FROM, replyTo: email, kind: 'hw101-invite', ...rendered });
    } catch (error) {
      console.error(JSON.stringify({ msg: 'hw101 invite not emailed', id: row?.id ?? null, error: String(error) }));
    }
    return 'OK';
  }

  /** Stores the message, then forwards it to support@ with Reply-To set to the sender. */
  async submit(input: { email: string; topic: ContactTopic; message: string; account: { id: string; email: string } | null }): Promise<'OK' | 'TOO_MANY'> {
    const email = input.email.trim().toLowerCase();
    const now = this.clock.now();
    if (await this.overLimit(email, now)) return 'TOO_MANY';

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
