import { and, eq, inArray, sql } from 'drizzle-orm';
import { Hono } from 'hono';
import { Resend } from 'resend';
import type { Db } from '../db.ts';
import { users } from '../schema.ts';
import type { Email, Mailer } from './mailer.ts';
import { recordDelivery } from './record.ts';

/** Always attempted, even to an undeliverable address: it is how a Learner proves the address works again. */
const ALWAYS_SENT = new Set(['sign-in-code']);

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

interface ResendEvent {
  type?: string;
  data?: { to?: unknown; bounce?: { type?: string }; email_id?: string };
}

/**
 * POST /api/webhooks/resend: hard bounces and spam complaints mark the Account
 * undeliverable. Authenticated by the Standard Webhooks (Svix) signature only.
 */
export function resendWebhookRoutes({ db, secret }: { db: Db; secret: string }) {
  // The client is used only to verify signatures; it never sends with this key.
  const verifier = new Resend('re_verify_only');
  const app = new Hono();
  app.post('/', async (c) => {
    const payload = await c.req.text();
    let event: ResendEvent;
    try {
      event = verifier.webhooks.verify({
        payload,
        headers: {
          id: c.req.header('svix-id') ?? '',
          timestamp: c.req.header('svix-timestamp') ?? '',
          signature: c.req.header('svix-signature') ?? '',
        },
        webhookSecret: secret,
      }) as ResendEvent;
    } catch {
      return c.json({ code: 'BAD_SIGNATURE' }, 400);
    }
    const to = Array.isArray(event.data?.to) ? event.data.to.filter((a): a is string => typeof a === 'string') : [];
    // email.bounced is documented as permanent; a bounce explicitly marked temporary is ignored anyway.
    const hard = event.type === 'email.bounced' && !/^(temporary|transient)$/i.test(event.data?.bounce?.type ?? '');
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
