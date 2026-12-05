import type { Clock } from '@hwdojo/shared';
import { and, desc, eq, gte, inArray, isNull, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { Db } from '../db.ts';
import type { Mailer } from '../email/mailer.ts';
import { campaignEmail } from '../email/templates.ts';
import { passEnd } from '../passes/ledger.ts';
import { adminActions, campaignSends, campaigns, dailyCounters, itemProgress, passEntries, users } from '../schema.ts';
import type { MarketingConsent } from './consent.ts';
import { type CampaignSender, type CampaignState, NEWS_FROM, campaignTag } from './sender.ts';

/** Who a Campaign goes to (#171): everyone opted in, or one fixed group of them. */
export const audienceSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('everyone') }),
  z.object({ kind: z.literal('pass') }),
  z.object({ kind: z.literal('no-pass') }),
  z.object({ kind: z.literal('path'), path: z.string().min(1).max(200) }),
  z.object({ kind: z.literal('joined'), days: z.number().int().min(1).max(3650) }),
]);
export type Audience = z.infer<typeof audienceSchema>;

export interface CampaignsOptions {
  /** Null until the marketing Resend account is set up (#170): test sends are refused. */
  mailer: Mailer | null;
  sender: CampaignSender;
  consent: MarketingConsent;
  baseUrl: string;
  address: string;
  /** The effective date of the Privacy Policy that covers marketing email (#172). Send stays off until then. */
  privacyVersion: string | null;
  /** The marketing plan's daily sending cap, for the warning (none: no warning). */
  dailyCap: number | null;
}

export type CampaignError = 'NOT_FOUND' | 'NOT_EDITABLE' | 'NOT_ALLOWED_YET' | 'NOT_CONFIGURED' | 'EMPTY' | 'IN_THE_PAST' | 'NOT_STARTABLE' | 'NOT_SCHEDULED' | 'NOT_SENDING' | 'SEND_FAILED';

/**
 * Campaigns in the admin (spec #139, ticket #171): write, choose who gets it (with a live count that
 * is exactly who would get it now), check with previews and a test send to yourself, then send now or
 * schedule (cancellable until it starts), stop during a send, and read the results: counts and the
 * visits its tagged links brought. The send itself is the pipeline's (#170).
 */
export class Campaigns {
  private readonly db: Db;
  private readonly clock: Clock;
  private readonly opts: CampaignsOptions;
  constructor(db: Db, clock: Clock, opts: CampaignsOptions) {
    this.db = db;
    this.clock = clock;
    this.opts = opts;
  }

  /** The Accounts this audience means right now: opted in, deliverable, in the group. */
  async recipients(audience: Audience): Promise<string[]> {
    const eligible = and(eq(users.marketingConsent, true), isNull(users.marketingBouncedAt), eq(users.emailUndeliverable, false));
    if (audience.kind === 'everyone') return (await this.db.select({ id: users.id }).from(users).where(eligible)).map((r) => r.id);
    if (audience.kind === 'joined') {
      const since = new Date(this.clock.now().getTime() - audience.days * 86_400_000);
      return (await this.db.select({ id: users.id }).from(users).where(and(eligible, gte(users.createdAt, since)))).map((r) => r.id);
    }
    if (audience.kind === 'path') {
      const rows = await this.db.selectDistinct({ id: users.id }).from(users).innerJoin(itemProgress, eq(itemProgress.userId, users.id)).where(and(eligible, eq(itemProgress.path, audience.path)));
      return rows.map((r) => r.id);
    }
    // Has a Pass now, or not: the same rule as entitlement (ADR 0004), the Pass's end date.
    const ids = (await this.db.select({ id: users.id }).from(users).where(eligible)).map((r) => r.id);
    const entries = ids.length ? await this.db.select().from(passEntries).where(inArray(passEntries.userId, ids)) : [];
    const byUser = new Map<string, typeof entries>();
    for (const e of entries) byUser.set(e.userId, [...(byUser.get(e.userId) ?? []), e]);
    const now = this.clock.now();
    const has = (id: string) => {
      const end = passEnd((byUser.get(id) ?? []).map((e) => ({ acquiredAt: e.acquiredAt, months: e.months, days: e.days, cancelled: e.cancelledAt !== null })));
      return end !== null && end > now;
    };
    return ids.filter((id) => (audience.kind === 'pass' ? has(id) : !has(id)));
  }

  /** The stored audience, read safely (an unknown shape means everyone). */
  audienceOf(raw: Record<string, unknown>): Audience {
    const parsed = audienceSchema.safeParse(raw);
    return parsed.success ? parsed.data : { kind: 'everyone' };
  }

  /** Send is allowed once the Privacy Policy covering marketing email is in effect. */
  sendAllowed(): boolean {
    const v = this.opts.privacyVersion;
    return !!v && /^\d{4}-\d{2}-\d{2}$/.test(v) && v <= this.clock.now().toISOString().slice(0, 10);
  }

  private async stats(ids: number[]) {
    if (!ids.length) return new Map<number, Record<string, number>>();
    const rows = await this.db
      .select({ id: campaignSends.campaignId, status: campaignSends.status, n: sql<number>`count(*)::int` })
      .from(campaignSends)
      .where(inArray(campaignSends.campaignId, ids))
      .groupBy(campaignSends.campaignId, campaignSends.status);
    const out = new Map<number, Record<string, number>>();
    for (const r of rows) out.set(r.id, { ...(out.get(r.id) ?? {}), [r.status]: r.n });
    return out;
  }

  private async visits(ids: number[]) {
    if (!ids.length) return new Map<number, number>();
    const rows = await this.db
      .select({ key: dailyCounters.key, n: sql<number>`sum(${dailyCounters.count})::int` })
      .from(dailyCounters)
      .where(and(eq(dailyCounters.metric, 'campaign_visit'), inArray(dailyCounters.key, ids.map(campaignTag))))
      .groupBy(dailyCounters.key);
    return new Map(rows.map((r) => [Number(r.key.replace('campaign-', '')), r.n]));
  }

  async list() {
    const rows = await this.db.select().from(campaigns).orderBy(desc(campaigns.updatedAt)).limit(200);
    const stats = await this.stats(rows.map((r) => r.id));
    const visits = await this.visits(rows.map((r) => r.id));
    return rows.map((r) => ({
      id: r.id,
      subject: r.subject,
      state: r.state as CampaignState,
      scheduledAt: r.scheduledAt?.toISOString() ?? null,
      startedAt: r.startedAt?.toISOString() ?? null,
      updatedAt: r.updatedAt.toISOString(),
      sent: stats.get(r.id)?.sent ?? 0,
      visits: visits.get(r.id) ?? 0,
    }));
  }

  async get(id: number) {
    const [c] = await this.db.select().from(campaigns).where(eq(campaigns.id, id));
    if (!c) return null;
    const audience = this.audienceOf(c.audience);
    const count = (await this.recipients(audience)).length;
    const s = (await this.stats([id])).get(id) ?? {};
    const today = this.clock.now().toISOString().slice(0, 10);
    const [sentToday] = await this.db
      .select({ n: sql<number>`count(*)::int` })
      .from(campaignSends)
      .where(and(eq(campaignSends.status, 'sent'), sql`${campaignSends.updatedAt} >= ${`${today}T00:00:00Z`}::timestamptz`));
    const cap = this.opts.dailyCap;
    return {
      id: c.id,
      subject: c.subject,
      preview: c.preview,
      body: c.body,
      audience,
      state: c.state as CampaignState,
      scheduledAt: c.scheduledAt?.toISOString() ?? null,
      startedAt: c.startedAt?.toISOString() ?? null,
      finishedAt: c.finishedAt?.toISOString() ?? null,
      count,
      results: { queued: (s.queued ?? 0) + (s.claimed ?? 0), sent: s.sent ?? 0, skipped: s.skipped ?? 0, failed: s.failed ?? 0, visits: (await this.visits([id])).get(id) ?? 0 },
      tag: campaignTag(id),
      sendAllowed: this.sendAllowed(),
      privacyVersion: this.opts.privacyVersion,
      configured: this.opts.mailer !== null,
      cap: cap ? { daily: cap, sentToday: sentToday?.n ?? 0, over: count + (sentToday?.n ?? 0) > cap } : null,
    };
  }

  async create(actorId: string, subject: string): Promise<number> {
    const now = this.clock.now();
    const [c] = await this.db.insert(campaigns).values({ subject, createdBy: actorId, createdAt: now, updatedAt: now }).returning({ id: campaigns.id });
    return c!.id;
  }

  /** Only a draft (or a schedule waiting to be confirmed) can change. */
  async update(id: number, fields: { subject?: string | undefined; preview?: string | undefined; body?: string | undefined; audience?: Audience | undefined }): Promise<CampaignError | null> {
    const [c] = await this.db.select({ state: campaigns.state }).from(campaigns).where(eq(campaigns.id, id));
    if (!c) return 'NOT_FOUND';
    if (c.state !== 'draft') return 'NOT_EDITABLE';
    const set = Object.fromEntries(Object.entries(fields).filter(([, v]) => v !== undefined));
    await this.db.update(campaigns).set({ ...set, updatedAt: this.clock.now() }).where(eq(campaigns.id, id));
    return null;
  }

  /** The email as a recipient would get it (with a sample Unsubscribe link). */
  async render(id: number) {
    const [c] = await this.db.select().from(campaigns).where(eq(campaigns.id, id));
    if (!c) return null;
    return campaignEmail({ subject: c.subject, preview: c.preview, body: c.body, tag: campaignTag(id), unsubscribeUrl: `${this.opts.baseUrl}/unsubscribe?u=preview&s=preview`, address: this.opts.address });
  }

  /** A test send: only to the Admin asking, "[Test]" in the subject, never counted in the results. */
  async test(id: number, admin: { id: string; email: string }): Promise<CampaignError | null> {
    if (!this.opts.mailer) return 'NOT_CONFIGURED';
    const [c] = await this.db.select().from(campaigns).where(eq(campaigns.id, id));
    if (!c) return 'NOT_FOUND';
    if (!c.subject.trim() || !c.body.trim()) return 'EMPTY';
    const query = this.opts.consent.linkParams(admin.id);
    const email = await campaignEmail({ subject: `[Test] ${c.subject}`, preview: c.preview, body: c.body, tag: campaignTag(id), unsubscribeUrl: `${this.opts.baseUrl}/unsubscribe?${query}`, address: this.opts.address });
    try {
      await this.opts.mailer.send({ ...email, to: admin.email, kind: 'campaign-test', from: NEWS_FROM });
    } catch {
      return 'SEND_FAILED';
    }
    return null;
  }

  private async ready(id: number): Promise<CampaignError | { state: string; audience: Audience }> {
    if (!this.sendAllowed()) return 'NOT_ALLOWED_YET';
    if (!this.opts.mailer) return 'NOT_CONFIGURED';
    const [c] = await this.db.select().from(campaigns).where(eq(campaigns.id, id));
    if (!c) return 'NOT_FOUND';
    if (!c.subject.trim() || !c.body.trim()) return 'EMPTY';
    return { state: c.state, audience: this.audienceOf(c.audience) };
  }

  private async audit(actorId: string, action: string, id: number, details: Record<string, unknown> = {}) {
    await this.db.insert(adminActions).values({ actorId, targetId: null, action, details: { campaign: id, ...details }, reason: '', createdAt: this.clock.now() });
  }

  /** Send now (also confirms a late schedule). Returns how many were queued. */
  async sendNow(id: number, actorId: string): Promise<CampaignError | { queued: number }> {
    const ready = await this.ready(id);
    if (typeof ready === 'string') return ready;
    const queued = await this.opts.sender.start(id, await this.recipients(ready.audience));
    if (typeof queued === 'string') return queued;
    await this.audit(actorId, 'campaign-send', id, { queued });
    return { queued };
  }

  async schedule(id: number, at: Date, actorId: string): Promise<CampaignError | null> {
    const ready = await this.ready(id);
    if (typeof ready === 'string') return ready;
    if (ready.state !== 'draft') return 'NOT_EDITABLE';
    if (at.getTime() <= this.clock.now().getTime()) return 'IN_THE_PAST';
    await this.db.update(campaigns).set({ state: 'scheduled', scheduledAt: at, updatedAt: this.clock.now() }).where(and(eq(campaigns.id, id), eq(campaigns.state, 'draft')));
    await this.audit(actorId, 'campaign-schedule', id, { at: at.toISOString() });
    return null;
  }

  /** Cancel a schedule (or a late one waiting) before it starts: back to a draft. */
  async cancel(id: number, actorId: string): Promise<CampaignError | null> {
    const changed = await this.db
      .update(campaigns)
      .set({ state: 'draft', scheduledAt: null, updatedAt: this.clock.now() })
      .where(and(eq(campaigns.id, id), inArray(campaigns.state, ['scheduled', 'waiting'])))
      .returning({ id: campaigns.id });
    if (!changed.length) return 'NOT_SCHEDULED';
    await this.audit(actorId, 'campaign-cancel', id);
    return null;
  }

  async stop(id: number, actorId: string): Promise<CampaignError | { skipped: number }> {
    const r = await this.opts.sender.stop(id);
    if (typeof r === 'string') return r;
    await this.audit(actorId, 'campaign-stop', id, r);
    return r;
  }

  /** A draft nobody sent can be deleted. */
  async remove(id: number): Promise<CampaignError | null> {
    const gone = await this.db.delete(campaigns).where(and(eq(campaigns.id, id), eq(campaigns.state, 'draft'))).returning({ id: campaigns.id });
    return gone.length ? null : 'NOT_EDITABLE';
  }
}

/** The Campaigns service and its sender, wired together (server and the per-minute job). */
export function campaignStack(db: Db, clock: Clock, opts: Omit<CampaignsOptions, 'sender'>, Sender: typeof CampaignSender) {
  const unconfigured: Mailer = {
    send() {
      throw new Error('marketing email is not configured (MARKETING_RESEND_API_KEY)');
    },
  };
  let campaignsRef: Campaigns | null = null;
  const sender = new Sender(db, clock, opts.mailer ?? unconfigured, opts.consent, {
    baseUrl: opts.baseUrl,
    address: opts.address,
    audience: async (raw) => (campaignsRef ? campaignsRef.recipients(campaignsRef.audienceOf(raw)) : undefined),
  });
  campaignsRef = new Campaigns(db, clock, { ...opts, sender });
  return { sender, campaigns: campaignsRef };
}
