import type { Clock } from '@hwdojo/shared';
import { and, asc, eq, inArray, isNull, sql } from 'drizzle-orm';
import type { Db } from '../db.ts';
import type { Mailer } from '../email/mailer.ts';
import { campaignEmail } from '../email/templates.ts';
import { campaignSends, campaigns, users } from '../schema.ts';
import type { MarketingConsent } from './consent.ts';

/** Campaigns come from the news. subdomain, through the second Resend account (#170). */
export const NEWS_FROM = 'hwdojo <news@news.hwdojo.com>';
export const BATCH_SIZE = 100;

export interface SenderOptions {
  baseUrl: string;
  address: string;
  /** A Campaign's audience → its Accounts (undefined: everyone eligible). Set by the Campaigns service. */
  audience?: (audience: Record<string, unknown>) => Promise<string[] | undefined>;
}
/** A row claimed this long ago and never finished: its sender died mid-send. Retried with the same idempotency key. */
export const STALE_CLAIM_MS = 10 * 60_000;

/** A schedule missed by more than this waits for an Admin to confirm it (#171). */
export const LATE_MS = 6 * 3600_000;

export type CampaignState = 'draft' | 'scheduled' | 'waiting' | 'sending' | 'sent' | 'stopped';

/** The tag on a Campaign's hwdojo links (utm_campaign), counted per Campaign. */
export const campaignTag = (id: number) => `campaign-${id}`;

/**
 * The Campaign send pipeline (spec #139, ticket #170): our own Postgres queue, one row per Account
 * per Campaign (so nobody gets one twice), sent in batches of 100. Each row is claimed before it's
 * sent and sent with an idempotency key built from the Campaign and Account, so a sender that dies
 * mid-batch is resumed by the next run without a duplicate. Consent and marketing bounces are
 * checked again at send time.
 */
export class CampaignSender {
  private readonly db: Db;
  private readonly clock: Clock;
  private readonly mailer: Mailer;
  private readonly consent: MarketingConsent;
  private readonly opts: SenderOptions;
  constructor(db: Db, clock: Clock, mailer: Mailer, consent: MarketingConsent, opts: SenderOptions) {
    this.db = db;
    this.clock = clock;
    this.mailer = mailer;
    this.consent = consent;
    this.opts = opts;
  }

  /** Who a Campaign may go to right now: opted in, address not bounced for Campaigns. */
  private eligible() {
    return and(eq(users.marketingConsent, true), isNull(users.marketingBouncedAt), eq(users.emailUndeliverable, false));
  }

  /**
   * Starts a send: queues every eligible Account in `audience` (or everyone eligible), once.
   * Returns how many were queued.
   */
  async start(campaignId: number, audience?: string[]): Promise<number | 'NOT_FOUND' | 'NOT_STARTABLE'> {
    const now = this.clock.now();
    return this.db.transaction(async (tx) => {
      const [c] = await tx.select({ state: campaigns.state }).from(campaigns).where(eq(campaigns.id, campaignId)).for('update');
      if (!c) return 'NOT_FOUND';
      if (c.state !== 'draft' && c.state !== 'scheduled' && c.state !== 'waiting') return 'NOT_STARTABLE';
      const who = audience ? and(this.eligible(), inArray(users.id, audience.length ? audience : [''])) : this.eligible();
      const queued = await tx
        .insert(campaignSends)
        .select(tx.select({ campaignId: sql<number>`${campaignId}::bigint`.as('campaign_id'), userId: users.id, status: sql<string>`'queued'`.as('status'), providerId: sql<null>`null`.as('provider_id'), updatedAt: sql<Date>`${now.toISOString()}::timestamptz`.as('updated_at') }).from(users).where(who))
        .onConflictDoNothing()
        .returning({ userId: campaignSends.userId });
      await tx.update(campaigns).set({ state: 'sending', startedAt: now, updatedAt: now }).where(eq(campaigns.id, campaignId));
      return queued.length;
    });
  }

  /** Stop sending: whatever hasn't gone yet never goes. */
  async stop(campaignId: number): Promise<'NOT_FOUND' | 'NOT_SENDING' | { skipped: number }> {
    const now = this.clock.now();
    return this.db.transaction(async (tx) => {
      const [c] = await tx.select({ state: campaigns.state }).from(campaigns).where(eq(campaigns.id, campaignId)).for('update');
      if (!c) return 'NOT_FOUND';
      if (c.state !== 'sending') return 'NOT_SENDING';
      await tx.update(campaigns).set({ state: 'stopped', finishedAt: now, updatedAt: now }).where(eq(campaigns.id, campaignId));
      const skipped = await tx
        .update(campaignSends)
        .set({ status: 'skipped', updatedAt: now })
        .where(and(eq(campaignSends.campaignId, campaignId), eq(campaignSends.status, 'queued')))
        .returning({ userId: campaignSends.userId });
      return { skipped: skipped.length };
    });
  }

  /** Claims up to one batch: queued rows, and rows whose sender died mid-send. */
  private async claim(campaignId: number): Promise<string[]> {
    const now = this.clock.now();
    const stale = new Date(now.getTime() - STALE_CLAIM_MS);
    const rows = await this.db.execute<{ user_id: string }>(sql`
      update ${campaignSends} set status = 'claimed', updated_at = ${now.toISOString()}::timestamptz
      where (campaign_id, user_id) in (
        select campaign_id, user_id from ${campaignSends}
        where campaign_id = ${campaignId}
          and (status = 'queued' or (status = 'claimed' and updated_at < ${stale.toISOString()}::timestamptz))
        order by user_id
        limit ${BATCH_SIZE}
        for update skip locked)
      returning user_id`);
    return rows.rows.map((r) => r.user_id);
  }

  private async finish(campaignId: number, userId: string, status: 'sent' | 'skipped' | 'failed', providerId?: string) {
    await this.db
      .update(campaignSends)
      .set({ status, providerId: providerId ?? null, updatedAt: this.clock.now() })
      .where(and(eq(campaignSends.campaignId, campaignId), eq(campaignSends.userId, userId)));
  }

  /** Sends one batch of one Campaign. Returns what happened; `done` once nothing is left. */
  async sendBatch(campaignId: number): Promise<{ sent: number; skipped: number; failed: number; done: boolean }> {
    const result = { sent: 0, skipped: 0, failed: 0, done: false };
    const [c] = await this.db.select().from(campaigns).where(eq(campaigns.id, campaignId));
    if (!c || c.state !== 'sending') return { ...result, done: true };
    const ids = await this.claim(campaignId);
    if (ids.length) {
      const people = await this.db
        .select({ id: users.id, email: users.email, consent: users.marketingConsent, bounced: users.marketingBouncedAt, undeliverable: users.emailUndeliverable })
        .from(users)
        .where(inArray(users.id, ids))
        .orderBy(asc(users.id));
      const byId = new Map(people.map((p) => [p.id, p]));
      for (const id of ids) {
        // Stopped meanwhile: leave the rest unsent.
        const [now] = await this.db.select({ state: campaigns.state }).from(campaigns).where(eq(campaigns.id, campaignId));
        if (now?.state !== 'sending') {
          await this.db.update(campaignSends).set({ status: 'skipped', updatedAt: this.clock.now() }).where(and(eq(campaignSends.campaignId, campaignId), inArray(campaignSends.status, ['claimed', 'queued'])));
          return { ...result, done: true };
        }
        const p = byId.get(id);
        // Unsubscribed or bounced since it was queued (or the Account is gone).
        if (!p || !p.consent || p.bounced || p.undeliverable) {
          await this.finish(campaignId, id, 'skipped');
          result.skipped++;
          continue;
        }
        const query = this.consent.linkParams(id);
        const unsubscribeUrl = `${this.opts.baseUrl}/unsubscribe?${query}`;
        const email = await campaignEmail({ subject: c.subject, preview: c.preview, body: c.body, tag: campaignTag(campaignId), unsubscribeUrl, address: this.opts.address });
        try {
          const sent = await this.mailer.send({
            ...email,
            to: p.email,
            kind: 'campaign',
            from: NEWS_FROM,
            headers: { 'List-Unsubscribe': `<${this.opts.baseUrl}/api/marketing/unsubscribe?${query}>`, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' },
            idempotencyKey: `campaign-${campaignId}-${id}`,
          });
          await this.finish(campaignId, id, 'sent', sent?.id);
          result.sent++;
        } catch (e) {
          console.error(JSON.stringify({ msg: 'campaign send failed', campaign: campaignId, account: id, error: e instanceof Error ? e.message : String(e) }));
          await this.finish(campaignId, id, 'failed');
          result.failed++;
        }
      }
    }
    const [left] = await this.db
      .select({ n: sql<number>`count(*)::int` })
      .from(campaignSends)
      .where(and(eq(campaignSends.campaignId, campaignId), inArray(campaignSends.status, ['queued', 'claimed'])));
    if ((left?.n ?? 0) === 0) {
      const now = this.clock.now();
      await this.db.update(campaigns).set({ state: 'sent', finishedAt: now, updatedAt: now }).where(and(eq(campaigns.id, campaignId), eq(campaigns.state, 'sending')));
      result.done = true;
    }
    return result;
  }

  /**
   * The job (every minute): starts Campaigns whose schedule has come, then sends every sending
   * Campaign's queue batch by batch until it's empty or `maxBatches` is reached.
   */
  async run(maxBatches = 50): Promise<{ started: number; late: number; sent: number; skipped: number; failed: number }> {
    const total = { started: 0, late: 0, sent: 0, skipped: 0, failed: 0 };
    const now = this.clock.now();
    const due = await this.db
      .select({ id: campaigns.id, audience: campaigns.audience, scheduledAt: campaigns.scheduledAt })
      .from(campaigns)
      .where(and(eq(campaigns.state, 'scheduled'), sql`${campaigns.scheduledAt} <= ${now.toISOString()}::timestamptz`));
    for (const c of due) {
      // Missed by hours (the box was down): an Admin confirms before it goes.
      if (now.getTime() - c.scheduledAt!.getTime() > LATE_MS) {
        await this.db.update(campaigns).set({ state: 'waiting', updatedAt: now }).where(and(eq(campaigns.id, c.id), eq(campaigns.state, 'scheduled')));
        total.late++;
        continue;
      }
      const ids = this.opts.audience ? await this.opts.audience(c.audience) : undefined;
      if (typeof (await this.start(c.id, ids)) === 'number') total.started++;
    }
    const sending = await this.db.select({ id: campaigns.id }).from(campaigns).where(eq(campaigns.state, 'sending')).orderBy(asc(campaigns.id));
    let batches = 0;
    for (const c of sending) {
      for (;;) {
        if (batches++ >= maxBatches) return total;
        const r = await this.sendBatch(c.id);
        total.sent += r.sent;
        total.skipped += r.skipped;
        total.failed += r.failed;
        if (r.done || r.sent + r.skipped + r.failed === 0) break;
      }
    }
    return total;
  }
}
