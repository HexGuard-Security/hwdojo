import type { ContentSet, Currency } from '@hwdojo/content';
import type { Clock } from '@hwdojo/shared';
import { and, eq, inArray } from 'drizzle-orm';
import type { Db } from '../db.ts';
import { adminActions, contentItems, contentRevisions, releaseItems, releases } from '../schema.ts';
import type { Releases } from '../content/releases.ts';
import type { Schedules } from '../content/schedules.ts';
import { publishCheck } from '../content/admin.ts';

/**
 * Pass prices and Checkout open or closed in Settings (spec #139, ticket #164). They're a setting
 * item with Revisions, like a page: a change is an Admin action with a reason, goes live through a
 * content Release (so the Pricing page and the server's checkout change together), and can be
 * scheduled with Publish at…. Passes already bought keep what was paid: a price is read at checkout.
 */
export interface PricingSettings {
  placeholder: boolean;
  checkoutOpen: boolean;
  plans: { id: string; months: number; prices: Record<Currency, number> }[];
}
type Fields = { placeholder?: boolean; checkoutOpen?: boolean; plans?: { id: string; months: number }[]; prices?: Record<Currency, Record<string, number>> };

const toSettings = (f: Fields): PricingSettings => ({
  placeholder: f.placeholder ?? false,
  checkoutOpen: f.checkoutOpen ?? !(f.placeholder ?? false),
  plans: (f.plans ?? []).map((p) => ({ id: p.id, months: p.months, prices: { INR: f.prices?.INR?.[p.id] ?? 0, USD: f.prices?.USD?.[p.id] ?? 0 } })),
});

export type PricingError = 'NOT_SET_UP' | 'BAD_PLANS' | 'PUBLISHING' | 'NO_CHANGE' | 'NOT_IN_FUTURE' | 'TOO_FAR' | { errors: string[] };

export class PricingSettingsAdmin {
  private readonly db: Db;
  private readonly clock: Clock;
  private readonly releases: Releases;
  private readonly schedules: Schedules;
  private readonly contentDir: string;
  private readonly set: ContentSet;
  constructor(db: Db, clock: Clock, opts: { releases: Releases; schedules: Schedules; contentDir: string; set: ContentSet }) {
    this.db = db;
    this.clock = clock;
    this.releases = opts.releases;
    this.schedules = opts.schedules;
    this.contentDir = opts.contentDir;
    this.set = opts.set;
  }

  /** The setting this environment builds from: only the test set uses the Fixtures' prices (as the content source does). */
  private async item() {
    const rows = await this.db.select().from(contentItems).where(and(eq(contentItems.kind, 'setting'), eq(contentItems.slug, 'pricing')));
    return (this.set === 'test' ? rows.find((r) => r.fixture) : undefined) ?? rows.find((r) => !r.fixture) ?? null;
  }

  async get(): Promise<{ live: PricingSettings; pending: PricingSettings | null; scheduledAt: string | null; publishing: boolean } | 'NOT_SET_UP'> {
    const item = await this.item();
    if (!item?.publishedRevisionId) return 'NOT_SET_UP';
    const [live] = await this.db.select().from(contentRevisions).where(eq(contentRevisions.id, item.publishedRevisionId));
    const [working] = item.workingRevisionId ? await this.db.select().from(contentRevisions).where(eq(contentRevisions.id, item.workingRevisionId)) : [];
    const publishing =
      (await this.db.select({ id: releaseItems.releaseId }).from(releaseItems).innerJoin(releases, eq(releases.id, releaseItems.releaseId)).where(and(eq(releaseItems.itemId, item.id), inArray(releases.status, ['pending', 'building']))).limit(1)).length > 0;
    return { live: toSettings(live!.fields as Fields), pending: working ? toSettings(working.fields as Fields) : null, scheduledAt: working?.publishAt?.toISOString() ?? null, publishing };
  }

  /** Sets new prices and checkout state, now or at a time. Plans (which Passes exist) don't change here. */
  async change(next: PricingSettings, opts: { actorId: string; reason: string; at?: Date | null }): Promise<{ releaseId: number | null; publishAt: string | null } | PricingError> {
    const item = await this.item();
    if (!item?.publishedRevisionId) return 'NOT_SET_UP';
    const current = await this.get();
    if (current === 'NOT_SET_UP') return current;
    if (current.publishing) return 'PUBLISHING';
    const plans = current.live.plans;
    if (next.plans.length !== plans.length || next.plans.some((p, i) => p.id !== plans[i]!.id || p.months !== plans[i]!.months)) return 'BAD_PLANS';
    if (next.plans.some((p) => !Number.isSafeInteger(p.prices.INR) || !Number.isSafeInteger(p.prices.USD) || p.prices.INR <= 0 || p.prices.USD <= 0)) return 'BAD_PLANS';
    const same = JSON.stringify(next) === JSON.stringify(current.live) && !current.pending;
    if (same) return 'NO_CHANGE';

    const now = this.clock.now();
    const fields: Fields = {
      placeholder: next.placeholder,
      checkoutOpen: next.checkoutOpen,
      plans: next.plans.map((p) => ({ id: p.id, months: p.months })),
      prices: { INR: Object.fromEntries(next.plans.map((p) => [p.id, p.prices.INR])), USD: Object.fromEntries(next.plans.map((p) => [p.id, p.prices.USD])) },
    };
    // The change waits as unpublished changes (cancelling a schedule keeps them until replaced).
    if (item.workingRevisionId) {
      await this.db.update(contentRevisions).set({ fields, authorId: opts.actorId, createdAt: now, publishAt: null, scheduledBy: null }).where(eq(contentRevisions.id, item.workingRevisionId));
    } else {
      const [rev] = await this.db.insert(contentRevisions).values({ itemId: item.id, status: 'working', fields, body: '', authorId: opts.actorId, createdAt: now }).returning({ id: contentRevisions.id });
      await this.db.update(contentItems).set({ workingRevisionId: rev!.id, updatedAt: now }).where(eq(contentItems.id, item.id));
    }
    const check = await publishCheck(this.db, this.contentDir, [item.id]);
    if (check.errors.length) return { errors: check.errors };

    await this.db.insert(adminActions).values({ actorId: opts.actorId, targetId: null, action: 'settings-pricing', details: { from: current.live, to: next, at: opts.at?.toISOString() ?? null }, reason: opts.reason, createdAt: now });
    if (opts.at) {
      const scheduled = await this.schedules.schedule(item.id, opts.at, opts.actorId, { note: `Prices: ${opts.reason}` });
      return typeof scheduled === 'string' ? (scheduled as PricingError) : { releaseId: null, publishAt: scheduled.publishAt };
    }
    const published = await this.releases.publishMany([item.id], opts.actorId, `Prices: ${opts.reason}`);
    return typeof published === 'string' ? 'PUBLISHING' : { releaseId: published.releaseId, publishAt: null };
  }
}
