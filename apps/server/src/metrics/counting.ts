import type { Clock } from '@hwdojo/shared';
import { sql } from 'drizzle-orm';
import type { Db } from '../db.ts';
import { dailyCounters, pageViewsDaily } from '../schema.ts';

/**
 * First-party, aggregate-only counting (the analytics decision): daily rows with
 * no Account id, IP, user agent or any identifier. Nothing here can be joined to
 * a person.
 */
export type Metric = 'bench_open' | 'pass_offer_view' | 'not_found' | 'campaign_visit';

const BOT = /bot|crawl|spider|slurp|bingpreview|mediapartners|facebookexternalhit|embedly|quora link preview|whatsapp|telegram|discord|preview|lighthouse|pagespeed|gtmetrix|pingdom|uptime|monitor|curl|wget|python|httpie|go-http|java\/|okhttp|axios|node-fetch|undici|libwww|scrapy/i;

export const isBot = (ua: string | undefined) => !ua || BOT.test(ua);

/** Speculative loads (link prefetch, Speculation Rules) aren't views. */
export const isPrefetch = (h: Headers) => /prefetch|prerender/i.test(`${h.get('sec-purpose') ?? ''} ${h.get('purpose') ?? ''} ${h.get('x-moz') ?? ''}`);

export function deviceClass(ua: string): 'phone' | 'tablet' | 'desktop' {
  if (/iPad|Tablet|PlayBook|Silk|Kindle|(Android(?!.*Mobile))/i.test(ua)) return 'tablet';
  if (/Mobi|iPhone|iPod|Android|Windows Phone/i.test(ua)) return 'phone';
  return 'desktop';
}

/** "/labs/x/" and "/labs/x/index.html" count as "/labs/x". */
export function normalisePath(path: string): string {
  const p = path.replace(/\/index\.html$/, '/').replace(/\.html$/, '');
  return p.length > 1 ? p.replace(/\/+$/, '') : '/';
}

export class Counting {
  private readonly db: Db;
  private readonly clock: Clock;
  private readonly ownHost: string;
  constructor(db: Db, clock: Clock, origin: string) {
    this.db = db;
    this.clock = clock;
    this.ownHost = new URL(origin).hostname;
  }

  private day() {
    return this.clock.now().toISOString().slice(0, 10);
  }

  async increment(metric: Metric, key: string): Promise<void> {
    await this.db
      .insert(dailyCounters)
      .values({ day: this.day(), metric, key: key.slice(0, 200), count: 1 })
      .onConflictDoUpdate({ target: [dailyCounters.day, dailyCounters.metric, dailyCounters.key], set: { count: sql`${dailyCounters.count} + 1` } });
  }

  /**
   * A page that wasn't found (#159): the path and a daily count, nothing else (no IP, referrer
   * or agent), for "Most-requested missing pages". API calls and prefetches don't count.
   */
  async notFound(request: Request, path: string): Promise<void> {
    if (request.method !== 'GET' && request.method !== 'HEAD') return;
    if (path === '/api' || path.startsWith('/api/') || isPrefetch(request.headers)) return;
    await this.increment('not_found', normalisePath(path));
  }

  /** The missing paths asked for most since `days` ago, with when each was last asked for. */
  async missingPages(days = 30, limit = 50) {
    const since = new Date(this.clock.now().getTime() - days * 86_400_000).toISOString().slice(0, 10);
    const rows = await this.db.execute(sql`
      select c.key as path, sum(c.count)::bigint as count, max(c.day)::text as last_day
      from daily_counters c
      where c.metric = 'not_found' and c.day >= ${since}::date
        and not exists (select 1 from redirects r where r.from_path = c.key)
      group by c.key order by sum(c.count) desc, c.key limit ${limit}`);
    return (rows.rows as { path: string; count: string | number; last_day: string }[]).map((r) => ({ path: r.path, count: Number(r.count), lastDay: r.last_day }));
  }

  /** Missing-page counts older than 90 days go (the report looks back 30). */
  async deleteOldMissing(days = 90): Promise<number> {
    const before = new Date(this.clock.now().getTime() - days * 86_400_000).toISOString().slice(0, 10);
    const rows = await this.db.delete(dailyCounters).where(sql`${dailyCounters.metric} = 'not_found' and ${dailyCounters.day} < ${before}::date`).returning({ key: dailyCounters.key });
    return rows.length;
  }

  /** Called for each HTML page served. Skips bots and prefetches; keeps only coarse, non-identifying facts. */
  async pageView(request: Request, path: string): Promise<void> {
    const h = request.headers;
    const ua = h.get('user-agent') ?? undefined;
    if (request.method !== 'GET' || isBot(ua) || isPrefetch(h)) return;
    const page = normalisePath(path);
    let referrerHost = '';
    try {
      const host = new URL(h.get('referer') ?? '').hostname.toLowerCase();
      if (host && host !== this.ownHost) referrerHost = host.slice(0, 253);
    } catch {
      // No or malformed Referer: counted as direct.
    }
    const utm = (new URL(request.url).searchParams.get('utm_source') ?? '').trim().toLowerCase().replace(/[^a-z0-9._-]/g, '').slice(0, 64);
    const country = /^[A-Z0-9]{2}$/.test(h.get('cf-ipcountry') ?? '') ? (h.get('cf-ipcountry') as string) : '';
    await this.db
      .insert(pageViewsDaily)
      .values({ day: this.day(), path: page.slice(0, 300), referrerHost, utmSource: utm, country, device: deviceClass(ua ?? ''), views: 1 })
      .onConflictDoUpdate({
        target: [pageViewsDaily.day, pageViewsDaily.path, pageViewsDaily.referrerHost, pageViewsDaily.utmSource, pageViewsDaily.country, pageViewsDaily.device],
        set: { views: sql`${pageViewsDaily.views} + 1` },
      });
    if (page === '/pricing') await this.increment('pass_offer_view', 'pricing');
    // A visit from a Campaign's link (#171): counted per Campaign, never per person.
    const campaign = new URL(request.url).searchParams.get('utm_campaign') ?? '';
    if (/^campaign-\d{1,12}$/.test(campaign)) await this.increment('campaign_visit', campaign);
  }
}
