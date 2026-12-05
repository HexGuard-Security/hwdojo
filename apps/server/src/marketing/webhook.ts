import type { Clock } from '@hwdojo/shared';
import { and, eq, inArray, isNull, sql } from 'drizzle-orm';
import { Hono } from 'hono';
import type { Db } from '../db.ts';
import { isHardBounce, verifiedEvent } from '../email/deliverability.ts';
import { recordDelivery } from '../email/record.ts';
import { users } from '../schema.ts';
import type { MarketingConsent } from './consent.ts';

/**
 * POST /api/webhooks/resend-news: the marketing Resend account's events (#170). A spam complaint
 * unsubscribes the Account (in its consent history); a hard bounce stops Campaigns to the address
 * until a sign-in code confirms it again. Neither touches the transactional undeliverable flag: a
 * Learner who marks a newsletter as spam still gets their sign-in codes and Receipts.
 */
export function marketingWebhookRoutes({ db, clock, consent, secret }: { db: Db; clock: Clock; consent: MarketingConsent; secret: string }) {
  const app = new Hono();
  app.post('/', async (c) => {
    const event = await verifiedEvent(c.req.raw, secret);
    if (!event) return c.json({ code: 'BAD_SIGNATURE' }, 400);
    const to = Array.isArray(event.data?.to) ? event.data.to.filter((a): a is string => typeof a === 'string').map((a) => a.trim().toLowerCase()) : [];
    const accounts = to.length ? await db.select({ id: users.id }).from(users).where(inArray(sql`lower(${users.email})`, to)) : [];
    const hard = isHardBounce(event);
    if (event.type === 'email.complained') {
      for (const a of accounts) {
        const s = await consent.status(a.id);
        if (s?.subscribed) await consent.set(a.id, false, 'complaint');
      }
      console.log(JSON.stringify({ msg: 'campaign complaint: unsubscribed', accounts: accounts.length }));
    } else if (hard && accounts.length) {
      await db
        .update(users)
        .set({ marketingBouncedAt: clock.now() })
        .where(and(inArray(users.id, accounts.map((a) => a.id)), isNull(users.marketingBouncedAt)));
      console.log(JSON.stringify({ msg: 'campaign hard bounce: Campaigns stopped to the address', accounts: accounts.length }));
    }
    const id = event.data?.email_id;
    const status = event.type === 'email.delivered' ? 'delivered' : hard ? 'bounced' : event.type === 'email.complained' ? 'complained' : null;
    if (id && status) await recordDelivery(db, id, status, clock.now());
    return c.json({ ok: true });
  });
  return app;
}

/** Whether Campaigns may go to this Account at all (used by the admin's counts). */
export const campaignEligible = () => and(eq(users.marketingConsent, true), isNull(users.marketingBouncedAt));
