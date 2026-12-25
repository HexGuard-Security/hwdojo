import { type Clock, formatDate } from '@hwdojo/shared';
import { and, desc, eq, inArray, ne, sql } from 'drizzle-orm';
import type { Admin } from '../admin/service.ts';
import type { Db } from '../db.ts';
import type { Mailer } from '../email/mailer.ts';
import { contactForwardEmail, supportReplyEmail } from '../email/templates.ts';
import { adminActions, contactMessages, supportReplies, users } from '../schema.ts';
import { SUPPORT_ADDRESS } from '../contact/service.ts';
import { answerText, bareAddress, isAutomatic, type ReceivedEmail, type ReplyAddresses } from './inbound.ts';

/**
 * The Support inbox (spec #139, ticket #163). Contact messages are New until an Admin replies
 * (Replied) or closes them (Closed). A reply is sent from support@ with the message quoted and
 * kept with it. The sender's answer joins the conversation and makes it New again, with a copy to
 * support@ (when receiving is set up; until then answers go to support@ only). Each message shows the
 * sender's Account (matched by who was signed in, else by email) and their earlier messages.
 * Deleting spam is an Admin action with a reason. Conversations go 12 months after their last
 * activity (the retention job).
 */
export const SUPPORT_FROM = 'hwdojo support <support@mail.hwdojo.com>';
export const STATES = ['new', 'replied', 'closed'] as const;
export type State = (typeof STATES)[number];
export type SupportError = 'NOT_FOUND' | 'EMPTY' | 'TOO_LONG' | 'SEND_FAILED' | 'HW101_MESSAGE';

const TOPICS: Record<string, string> = { account: 'Account and sign-in', passes: 'Passes and payments', labs: 'Labs and Lessons', privacy: 'Privacy', other: 'Something else', invite: 'HW101: invite to an event' };

export class Support {
  private readonly db: Db;
  private readonly clock: Clock;
  private readonly mailer: Mailer;
  private readonly admin: Admin;
  private readonly addresses: ReplyAddresses | null;
  constructor(db: Db, clock: Clock, mailer: Mailer, admin: Admin, addresses: ReplyAddresses | null = null) {
    this.addresses = addresses;
    this.db = db;
    this.clock = clock;
    this.mailer = mailer;
    this.admin = admin;
  }

  /** The inbox, newest activity first, filtered by state. */
  async list(state: State | 'all' = 'new') {
    const rows = await this.db
      .select({ id: contactMessages.id, email: contactMessages.email, topic: contactMessages.topic, message: contactMessages.message, state: contactMessages.state, createdAt: contactMessages.createdAt, lastActivityAt: contactMessages.lastActivityAt, site: contactMessages.site })
      .from(contactMessages)
      .where(state === 'all' ? undefined : eq(contactMessages.state, state))
      .orderBy(desc(sql`coalesce(${contactMessages.lastActivityAt}, ${contactMessages.createdAt})`), desc(contactMessages.id))
      .limit(200);
    return rows.map((r) => ({ id: r.id, email: r.email, topic: TOPICS[r.topic] ?? r.topic, preview: r.message.slice(0, 140), state: r.state as State, createdAt: r.createdAt.toISOString(), lastActivityAt: (r.lastActivityAt ?? r.createdAt).toISOString(), site: r.site }));
  }

  /**
   * New conversations, oldest first, for the founder's desk. HW101 invites are answered elsewhere.
   * `message` is what to answer now and `turn` names it: 0 is the first message, else an answer's id.
   */
  async waiting() {
    const rows = await this.db
      .select({ id: contactMessages.id, email: contactMessages.email, topic: contactMessages.topic, message: contactMessages.message, createdAt: contactMessages.createdAt })
      .from(contactMessages)
      .where(and(eq(contactMessages.state, 'new'), ne(contactMessages.site, 'hw101')))
      .orderBy(contactMessages.id)
      .limit(50);
    const all = rows.length ? await this.db.select().from(supportReplies).where(inArray(supportReplies.messageId, rows.map((r) => r.id))).orderBy(supportReplies.id) : [];
    return rows.map((r) => {
      const later = all.filter((x) => x.messageId === r.id);
      const last = later.findLast((x) => x.inbound);
      const thread = [{ id: 0, from: 'them', body: r.message, at: r.createdAt.toISOString() }, ...later.map((x) => ({ id: x.id, from: x.inbound ? 'them' : 'us', body: x.body, at: x.sentAt.toISOString() }))];
      return {
        id: r.id,
        turn: last?.id ?? 0,
        email: r.email,
        // Set only when the answer came from another address. Replies still go to `email`.
        sender: last?.sender && last.sender !== r.email.toLowerCase() ? last.sender : null,
        topic: TOPICS[r.topic] ?? r.topic,
        message: last?.body ?? r.message,
        private: r.topic === 'privacy',
        createdAt: (last?.sentAt ?? r.createdAt).toISOString(),
        thread,
      };
    });
  }

  async newCount(): Promise<number> {
    const [row] = await this.db.select({ n: sql<number>`count(*)::int` }).from(contactMessages).where(eq(contactMessages.state, 'new'));
    return row?.n ?? 0;
  }

  /** One message with its replies, the sender's Account (by sign-in, else by email) and their earlier messages. */
  async get(id: number) {
    const [m] = await this.db.select().from(contactMessages).where(eq(contactMessages.id, id));
    if (!m) return null;
    const replies = await this.db
      .select({ id: supportReplies.id, body: supportReplies.body, sentAt: supportReplies.sentAt, by: users.name, inbound: supportReplies.inbound, sender: supportReplies.sender })
      .from(supportReplies)
      .leftJoin(users, eq(users.id, supportReplies.authorId))
      .where(eq(supportReplies.messageId, id))
      .orderBy(supportReplies.id);
    let accountId = m.userId;
    let matchedBy: 'sign-in' | 'email' | null = accountId ? 'sign-in' : null;
    if (!accountId) {
      const [byEmail] = await this.db.select({ id: users.id }).from(users).where(eq(sql`lower(${users.email})`, m.email.toLowerCase()));
      if (byEmail) {
        accountId = byEmail.id;
        matchedBy = 'email';
      }
    }
    const account = accountId ? await this.admin.account(accountId) : null;
    const earlier = await this.db
      .select({ id: contactMessages.id, topic: contactMessages.topic, state: contactMessages.state, createdAt: contactMessages.createdAt })
      .from(contactMessages)
      .where(and(eq(contactMessages.email, m.email), ne(contactMessages.id, id)))
      .orderBy(desc(contactMessages.createdAt))
      .limit(20);
    return {
      id: m.id,
      email: m.email,
      topic: TOPICS[m.topic] ?? m.topic,
      message: m.message,
      state: m.state as State,
      createdAt: m.createdAt.toISOString(),
      replies: replies.map((r) => ({ id: r.id, body: r.body, sentAt: r.sentAt.toISOString(), by: r.inbound ? (r.sender ?? m.email) : (r.by ?? 'Deleted Account'), inbound: r.inbound })),
      account: account ? { ...account, matchedBy } : null,
      earlier: earlier.map((e) => ({ id: e.id, topic: TOPICS[e.topic] ?? e.topic, state: e.state as State, createdAt: e.createdAt.toISOString() })),
    };
  }

  /** Sends a reply from support@, quoting what it answers, keeps it, and marks the message Replied. */
  async reply(id: number, body: string, actorId: string): Promise<{ replyId: number } | SupportError> {
    const text = body.trim();
    if (!text) return 'EMPTY';
    if (text.length > 10_000) return 'TOO_LONG';
    const [m] = await this.db.select().from(contactMessages).where(eq(contactMessages.id, id));
    if (!m) return 'NOT_FOUND';
    // HW101 invites (ADR 0009) are answered from hello@hw101.me, never from HWDOJO's support@.
    if (m.site === 'hw101') return 'HW101_MESSAGE';
    const now = this.clock.now();
    const last = await this.lastAnswer(id);
    const email = await supportReplyEmail({ body: text, original: last?.body ?? m.message, sentAt: formatDate(last?.sentAt ?? m.createdAt), topic: TOPICS[m.topic] ?? m.topic });
    try {
      await this.mailer.send({ to: m.email, from: SUPPORT_FROM, replyTo: this.addresses?.of(id) ?? SUPPORT_ADDRESS, kind: 'support-reply', ...email });
    } catch (e) {
      console.error(JSON.stringify({ msg: 'support reply not sent', message: id, error: String(e) }));
      return 'SEND_FAILED';
    }
    const [row] = await this.db.insert(supportReplies).values({ messageId: id, authorId: actorId, body: text, sentAt: now }).returning({ id: supportReplies.id });
    // An answer that arrived while this was being sent still needs a reply, so the message stays New.
    const newer = sql`exists (select 1 from ${supportReplies} where ${supportReplies.messageId} = ${id} and ${supportReplies.inbound} and ${supportReplies.id} > ${last?.id ?? 0})`;
    await this.db.update(contactMessages).set({ state: sql`case when ${newer} then 'new' else 'replied' end`, lastActivityAt: now }).where(eq(contactMessages.id, id));
    return { replyId: row!.id };
  }

  /** The sender's latest answer by email, if any. */
  async lastAnswer(id: number) {
    const [row] = await this.db
      .select({ id: supportReplies.id, body: supportReplies.body, sentAt: supportReplies.sentAt })
      .from(supportReplies)
      .where(and(eq(supportReplies.messageId, id), eq(supportReplies.inbound, true)))
      .orderBy(desc(supportReplies.id))
      .limit(1);
    return row ?? null;
  }

  /**
   * An answer that came in by email: kept once however often Resend delivers it, the message is New
   * again, and support@ gets a copy. An automatic answer is kept without reopening anything.
   */
  async receive(id: number, providerId: string, email: ReceivedEmail): Promise<'kept' | 'seen' | 'gone'> {
    const body = answerText(email);
    const sender = bareAddress(email.from);
    const automatic = isAutomatic(email.headers);
    const now = this.clock.now();
    const found = await this.db.transaction(async (tx) => {
      // The lock makes two deliveries of one email take turns.
      const [m] = await tx.select().from(contactMessages).where(eq(contactMessages.id, id)).for('update');
      if (!m) return null;
      const [seen] = await tx.select({ id: supportReplies.id }).from(supportReplies).where(and(eq(supportReplies.messageId, id), eq(supportReplies.providerId, providerId)));
      if (seen) return 'seen' as const;
      await tx.insert(supportReplies).values({ messageId: id, authorId: null, body, sentAt: now, inbound: true, sender, providerId });
      await tx.update(contactMessages).set({ ...(automatic ? {} : { state: 'new' }), lastActivityAt: now }).where(eq(contactMessages.id, id));
      return m;
    });
    if (found === 'seen') return 'seen';
    // A deleted conversation keeps nothing here, but the mailbox still gets the copy.
    const copy = await contactForwardEmail({ from: sender, topic: found ? (TOPICS[found.topic] ?? found.topic) : 'Deleted conversation', message: body, account: null, id });
    try {
      await this.mailer.send({ to: SUPPORT_ADDRESS, replyTo: sender, kind: 'support-answer', idempotencyKey: `support-answer-${providerId}`, ...copy });
    } catch (e) {
      console.error(JSON.stringify({ msg: 'support answer not copied to the mailbox', message: id, error: String(e) }));
    }
    return found ? 'kept' : 'gone';
  }

  async setState(id: number, state: State): Promise<'NOT_FOUND' | null> {
    const done = await this.db.update(contactMessages).set({ state, lastActivityAt: this.clock.now() }).where(eq(contactMessages.id, id)).returning({ id: contactMessages.id });
    return done.length ? null : 'NOT_FOUND';
  }

  /** Deletes spam (with its replies): an Admin action with a reason. The record keeps no copy of the message. */
  async remove(ids: number[], actorId: string, reason: string): Promise<number> {
    if (!ids.length) return 0;
    const gone = await this.db.delete(contactMessages).where(inArray(contactMessages.id, ids)).returning({ id: contactMessages.id, email: contactMessages.email });
    if (gone.length) await this.db.insert(adminActions).values({ actorId, targetId: null, action: 'support-delete', details: { messages: gone.map((g) => g.id), count: gone.length }, reason, createdAt: this.clock.now() });
    return gone.length;
  }
}
