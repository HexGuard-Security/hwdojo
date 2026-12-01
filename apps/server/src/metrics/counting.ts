import type { Clock } from '@hwdojo/shared';
import { sql } from 'drizzle-orm';
import type { Db } from '../db.ts';
import { dailyCounters, pageViewsDaily } from '../schema.ts';

/**
 * First-party, aggregate-only counting (the analytics decision): daily rows with
 * no Account id, IP, user agent or any identifier. Nothing here can be joined to
 * a person.
 */
export type Metric = 'bench_open' | 'pass_offer_view';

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
  }
}
