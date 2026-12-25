import { and, eq, inArray, isNotNull, sql } from 'drizzle-orm';
import { Hono } from 'hono';
import { Resend } from 'resend';
import type { Db } from '../db.ts';
import { users } from '../schema.ts';
import type { Email, Mailer } from './mailer.ts';
import { recordDelivery } from './record.ts';
import type { FetchReceived, ReplyAddresses } from '../support/inbound.ts';
import type { Support } from '../support/service.ts';

/** Always attempted, even to an undeliverable address: it is how a Learner proves the address works again, on either site. */
const ALWAYS_SENT = new Set(['sign-in-code', 'hw101-sign-in-code']);

/**
 * Wraps the real mailer: an Account whose email bounced hard or complained gets
 * nothing but sign-in codes until it signs in with a code again.
 */
export function suppressUndeliverable(inner: Mailer, db: Db): Mailer {
  return {
    async send(email: Email) {
      if (!ALWAYS_SENT.has(email.kind)) {
        const [row] = await db
          .select({ id: users.id })
          .from(users)
          .where(and(sql`lower(${users.email}) = ${email.to.toLowerCase()}`, eq(users.emailUndeliverable, true)))
          .limit(1);
        if (row) {
          console.log(JSON.stringify({ msg: 'email suppressed: address undeliverable', kind: email.kind, account: row.id }));
          return { outcome: 'suppressed' };
        }
      }
      return inner.send(email);
    },
  };
}

/** Marks the Accounts with these addresses undeliverable. Returns how many changed. */
export async function markUndeliverable(db: Db, addresses: string[]): Promise<number> {
  const lower = [...new Set(addresses.map((a) => a.trim().toLowerCase()).filter(Boolean))];
  if (lower.length === 0) return 0;
  const changed = await db
    .update(users)
    .set({ emailUndeliverable: true })
    .where(and(inArray(sql`lower(${users.email})`, lower), eq(users.emailUndeliverable, false)))
    .returning({ id: users.id });
  return changed.length;
}

/** A code reached the Learner and came back: the address works. */
export async function markDeliverable(db: Db, userId: string): Promise<void> {
  await db.update(users).set({ emailUndeliverable: false }).where(and(eq(users.id, userId), eq(users.emailUndeliverable, true)));
}

/** Signing in with an emailed code confirms the address again for Campaigns too (#170). */
export async function clearMarketingBounce(db: Db, userId: string): Promise<void> {
  await db.update(users).set({ marketingBouncedAt: null }).where(and(eq(users.id, userId), isNotNull(users.marketingBouncedAt)));
}

export interface ResendEvent {
  type?: string;
  data?: { to?: unknown; received_for?: unknown; bounce?: { type?: string }; email_id?: string };
}

// The client is used only to verify signatures; it never sends with this key.
const verifier = new Resend('re_verify_only');

/** A Resend webhook event, if its Standard Webhooks (Svix) signature is right. */
export async function verifiedEvent(request: Request, secret: string): Promise<ResendEvent | null> {
  const payload = await request.text();
  try {
    return verifier.webhooks.verify({
      payload,
      headers: { id: request.headers.get('svix-id') ?? '', timestamp: request.headers.get('svix-timestamp') ?? '', signature: request.headers.get('svix-signature') ?? '' },
      webhookSecret: secret,
    }) as ResendEvent;
  } catch {
    return null;
  }
}

/** Resend's bounce events are permanent; one explicitly marked temporary is ignored anyway. */
export const isHardBounce = (event: ResendEvent) => event.type === 'email.bounced' && !/^(temporary|transient)$/i.test(event.data?.bounce?.type ?? '');

/** Where mail to a Support reply address goes. The webhook carries no text, so it is fetched. */
export interface Answers {
  addresses: ReplyAddresses;
  fetch: FetchReceived;
  support: Pick<Support, 'receive'>;
}
const strings = (v: unknown) => (Array.isArray(v) ? v.filter((a): a is string => typeof a === 'string') : []);

/**
 * POST /api/webhooks/resend: hard bounces and spam complaints mark the Account
 * undeliverable, and answers to Support replies join their conversation. Authenticated by the
 * Standard Webhooks (Svix) signature only.
 */
export function resendWebhookRoutes({ db, secret, answers }: { db: Db; secret: string; answers?: Answers }) {
  const app = new Hono();
  app.post('/', async (c) => {
    const event = await verifiedEvent(c.req.raw, secret);
    if (!event) return c.json({ code: 'BAD_SIGNATURE' }, 400);
    if (event.type === 'email.received') {
      const providerId = event.data?.email_id;
      const message = answers?.addresses.find([...strings(event.data?.received_for), ...strings(event.data?.to)]) ?? null;
      // Mail to any other address on the domain is not read.
      if (!answers || !providerId || message === null) return c.json({ ok: true });
      try {
        const result = await answers.support.receive(message, providerId, await answers.fetch(providerId));
        console.log(JSON.stringify({ msg: 'support answer received', message, result }));
      } catch (e) {
        // Resend tries again for about a day.
        console.error(JSON.stringify({ msg: 'support answer not read', message, error: String(e) }));
        return c.json({ code: 'NOT_READ' }, 503);
      }
      return c.json({ ok: true });
    }
    const to = strings(event.data?.to);
    const hard = isHardBounce(event);
    if (hard || event.type === 'email.complained') {
      const changed = await markUndeliverable(db, to);
      console.log(JSON.stringify({ msg: 'email marked undeliverable', event: event.type, accounts: changed }));
    }
    // The email record (#166): the result, by Resend's email id.
    const id = event.data?.email_id;
    const status = event.type === 'email.delivered' ? 'delivered' : hard ? 'bounced' : event.type === 'email.complained' ? 'complained' : null;
    if (id && status) await recordDelivery(db, id, status, new Date());
    return c.json({ ok: true });
  });
  return app;
}
