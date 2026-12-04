import { createSign } from 'node:crypto';
import { readFileSync } from 'node:fs';
import type { Clock } from '@hwdojo/shared';
import { and, desc, eq, gte, lte, sql } from 'drizzle-orm';
import type { Db } from '../db.ts';
import { appMeta, dailyCounters, searchAnalytics, urlInspections } from '../schema.ts';

/**
 * Search Console (spec #139, ticket #160). A daily import of Google's search analytics (clicks,
 * impressions and position by day, query and page) and per-page URL inspection on request. Google
 * reports a day 2–3 days late, so each import fetches the last few days again; it keeps within
 * Google's quotas by stopping on a quota answer and carrying on the next day, and by capping URL
 * inspections below Google's 2,000 a day. With no credential configured, the report says what's
 * missing instead of failing.
 */
export const LATE_DAYS = 3;
export const FIRST_IMPORT_DAYS = 90;
export const INSPECT_PER_DAY = 1_900;
const PAGE_SIZE = 25_000;
const META = { lastImport: 'gsc:last-import', lastError: 'gsc:last-error', lastDay: 'gsc:last-day' } as const;
const SCOPE = 'https://www.googleapis.com/auth/webmasters.readonly';

export interface SearchConsoleSettings {
  credentialsFile: string;
  /** The property, e.g. "sc-domain:hwdojo.com". */
  site: string;
}

export interface Row {
  query: string;
  page: string;
  clicks: number;
  impressions: number;
  ctr: number;
  position: number;
}

const iso = (d: Date) => d.toISOString().slice(0, 10);
const addDays = (d: Date, n: number) => new Date(d.getTime() + n * 86_400_000);

class QuotaError extends Error {}

/** The Google APIs this needs, through a service account (a JWT exchanged for an access token). */
export class GoogleClient {
  private token: { value: string; until: number } | null = null;
  private readonly settings: SearchConsoleSettings;
  private readonly fetch: typeof fetch;
  private readonly clock: Clock;
  constructor(settings: SearchConsoleSettings, clock: Clock, doFetch: typeof fetch = fetch) {
    this.settings = settings;
    this.clock = clock;
    this.fetch = doFetch;
  }

  private async accessToken(): Promise<string> {
    const now = this.clock.now().getTime();
    if (this.token && this.token.until > now + 60_000) return this.token.value;
    const key = JSON.parse(readFileSync(this.settings.credentialsFile, 'utf8')) as { client_email: string; private_key: string; token_uri?: string };
    const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64url');
    const iat = Math.floor(now / 1000);
    const unsigned = `${b64({ alg: 'RS256', typ: 'JWT' })}.${b64({ iss: key.client_email, scope: SCOPE, aud: key.token_uri ?? 'https://oauth2.googleapis.com/token', iat, exp: iat + 3600 })}`;
    const signature = createSign('RSA-SHA256').update(unsigned).sign(key.private_key).toString('base64url');
    const res = await this.fetch(key.token_uri ?? 'https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: `${unsigned}.${signature}` }),
    });
    if (!res.ok) throw new Error(`Google sign-in failed (${res.status}): check the service account key`);
    const body = (await res.json()) as { access_token: string; expires_in: number };
    this.token = { value: body.access_token, until: now + body.expires_in * 1000 };
    return body.access_token;
  }

  private async post<T>(url: string, json: unknown): Promise<T> {
    const res = await this.fetch(url, { method: 'POST', headers: { authorization: `Bearer ${await this.accessToken()}`, 'content-type': 'application/json' }, body: JSON.stringify(json) });
    if (res.status === 429 || res.status === 403) {
      const text = await res.text();
      if (res.status === 429 || /quota|rateLimit/i.test(text)) throw new QuotaError(`Google's quota is used up for now (${res.status})`);
      throw new Error(`Google refused the request (${res.status}): the service account may not have access to ${this.settings.site}`);
    }
    if (!res.ok) throw new Error(`Google answered ${res.status}`);
    return (await res.json()) as T;
  }

  /** One day's rows by query and page, every page of them. */
  async analytics(day: string): Promise<{ query: string; page: string; clicks: number; impressions: number; position: number }[]> {
    const out: { query: string; page: string; clicks: number; impressions: number; position: number }[] = [];
    for (let startRow = 0; ; startRow += PAGE_SIZE) {
      const body = await this.post<{ rows?: { keys: string[]; clicks: number; impressions: number; position: number }[] }>(
        `https://www.googleapis.com/webmasters/v3/sites/${encodeURIComponent(this.settings.site)}/searchAnalytics/query`,
        { startDate: day, endDate: day, dimensions: ['query', 'page'], rowLimit: PAGE_SIZE, startRow, dataState: 'all' },
      );
      const rows = body.rows ?? [];
      for (const r of rows) out.push({ query: r.keys[0] ?? '', page: r.keys[1] ?? '', clicks: r.clicks, impressions: r.impressions, position: r.position });
      if (rows.length < PAGE_SIZE) return out;
    }
  }

  async inspect(url: string): Promise<Record<string, unknown>> {
    const body = await this.post<{ inspectionResult?: Record<string, unknown> }>('https://searchconsole.googleapis.com/v1/urlInspection/index:inspect', { inspectionUrl: url, siteUrl: this.settings.site });
    return body.inspectionResult ?? {};
  }
}

export class SearchConsole {
  private readonly db: Db;
  private readonly clock: Clock;
  private readonly settings: SearchConsoleSettings | null;
  private readonly client: GoogleClient | null;
  constructor(db: Db, clock: Clock, settings: SearchConsoleSettings | null, doFetch?: typeof fetch) {
    this.db = db;
    this.clock = clock;
    this.settings = settings;
    this.client = settings ? new GoogleClient(settings, clock, doFetch) : null;
  }

  private async meta(key: string) {
    const [row] = await this.db.select().from(appMeta).where(eq(appMeta.key, key));
    return row?.value ?? null;
  }
  private async setMeta(key: string, value: string) {
    const now = this.clock.now();
    await this.db.insert(appMeta).values({ key, value, updatedAt: now }).onConflictDoUpdate({ target: appMeta.key, set: { value, updatedAt: now } });
  }

  /**
   * The daily import: from the day after the last complete one (or 90 days back the first time) up
   * to yesterday. A day counts as complete once it's 3 days old; until then each run fetches it again,
   * since Google fills recent days in late.
   */
  async importDaily(): Promise<{ days: number; rows: number; stopped: string | null } | 'NOT_CONFIGURED'> {
    if (!this.client) return 'NOT_CONFIGURED';
    const today = new Date(`${iso(this.clock.now())}T00:00:00Z`);
    const lastDay = await this.meta(META.lastDay);
    // Every day after the last complete one: the not-yet-final days come again until they're final.
    const from = lastDay ? addDays(new Date(`${lastDay}T00:00:00Z`), 1) : addDays(today, -FIRST_IMPORT_DAYS);
    let days = 0;
    let rows = 0;
    let stopped: string | null = null;
    for (let d = from; d < today; d = addDays(d, 1)) {
      const day = iso(d);
      try {
        const got = await this.client.analytics(day);
        await this.db.transaction(async (tx) => {
          await tx.delete(searchAnalytics).where(eq(searchAnalytics.day, day));
          for (let i = 0; i < got.length; i += 1000) await tx.insert(searchAnalytics).values(got.slice(i, i + 1000).map((r) => ({ day, ...r })));
        });
        days++;
        rows += got.length;
        // Days older than the late window are complete.
        if (d <= addDays(today, -LATE_DAYS)) await this.setMeta(META.lastDay, day);
      } catch (e) {
        stopped = e instanceof Error ? e.message : String(e);
        break;
      }
    }
    await this.setMeta(META.lastImport, this.clock.now().toISOString());
    await this.setMeta(META.lastError, stopped ?? '');
    return { days, rows, stopped };
  }

  /** Top queries and pages over the last `days` days that have data. */
  async report(days = 28): Promise<
    | { configured: false; missing: string[] }
    | { configured: true; site: string; lastImport: string | null; problem: string | null; from: string | null; to: string | null; queries: Row[]; pages: Row[] }
  > {
    if (!this.settings) return { configured: false, missing: ['GSC_CREDENTIALS_FILE (a Google service account key with access to the hwdojo.com property)'] };
    const [latest] = await this.db.select({ day: sql<string>`max(${searchAnalytics.day})` }).from(searchAnalytics);
    const to = latest?.day ?? null;
    const from = to ? iso(addDays(new Date(`${to}T00:00:00Z`), -(days - 1))) : null;
    const top = async (by: 'query' | 'page'): Promise<Row[]> => {
      if (!from || !to) return [];
      const col = by === 'query' ? searchAnalytics.query : searchAnalytics.page;
      const rows = await this.db
        .select({
          key: col,
          clicks: sql<number>`sum(${searchAnalytics.clicks})::int`,
          impressions: sql<number>`sum(${searchAnalytics.impressions})::int`,
          // Position weighted by impressions, as Search Console aggregates it.
          position: sql<number>`sum(${searchAnalytics.position} * ${searchAnalytics.impressions}) / nullif(sum(${searchAnalytics.impressions}), 0)`,
        })
        .from(searchAnalytics)
        .where(and(gte(searchAnalytics.day, from), lte(searchAnalytics.day, to)))
        .groupBy(col)
        .orderBy(desc(sql`sum(${searchAnalytics.clicks})`), desc(sql`sum(${searchAnalytics.impressions})`), col)
        .limit(50);
      return rows.map((r) => ({ query: by === 'query' ? r.key : '', page: by === 'page' ? r.key : '', clicks: r.clicks, impressions: r.impressions, ctr: r.impressions ? r.clicks / r.impressions : 0, position: Number(r.position ?? 0) }));
    };
    return { configured: true, site: this.settings.site, lastImport: await this.meta(META.lastImport), problem: (await this.meta(META.lastError)) || null, from, to, queries: await top('query'), pages: await top('page') };
  }

  /** A page's index status: from Google on request (within the daily cap), else the last answer kept. */
  async inspect(url: string, fresh: boolean): Promise<{ result: Record<string, unknown>; inspectedAt: string } | 'NOT_CONFIGURED' | 'QUOTA' | 'NEVER' | { error: string }> {
    const [kept] = await this.db.select().from(urlInspections).where(eq(urlInspections.url, url));
    if (!fresh) return kept ? { result: kept.result, inspectedAt: kept.inspectedAt.toISOString() } : 'NEVER';
    if (!this.client) return 'NOT_CONFIGURED';
    const now = this.clock.now();
    const day = iso(now);
    const [used] = await this.db.select({ count: dailyCounters.count }).from(dailyCounters).where(and(eq(dailyCounters.day, day), eq(dailyCounters.metric, 'gsc_inspect'), eq(dailyCounters.key, 'all')));
    if ((used?.count ?? 0) >= INSPECT_PER_DAY) return 'QUOTA';
    await this.db
      .insert(dailyCounters)
      .values({ day, metric: 'gsc_inspect', key: 'all', count: 1 })
      .onConflictDoUpdate({ target: [dailyCounters.day, dailyCounters.metric, dailyCounters.key], set: { count: sql`${dailyCounters.count} + 1` } });
    try {
      const result = await this.client.inspect(url);
      await this.db.insert(urlInspections).values({ url, result, inspectedAt: now }).onConflictDoUpdate({ target: urlInspections.url, set: { result, inspectedAt: now } });
      return { result, inspectedAt: now.toISOString() };
    } catch (e) {
      return e instanceof QuotaError ? 'QUOTA' : { error: e instanceof Error ? e.message : String(e) };
    }
  }
}
