import type { Clock } from '@hwdojo/shared';
import { and, eq, inArray, isNotNull, sql } from 'drizzle-orm';
import type { Db } from '../db.ts';
import { appMeta, brokenLinks, contentItems, contentRevisions } from '../schema.ts';
import { urlOf } from './moves.ts';

/**
 * The weekly external link check (spec #139, ticket #159). It reads the Published Revision of every
 * Published page (not Fixtures), finds its links to other sites, and asks each once. It's polite:
 * one request at a time to any one site, a pause between them, a few sites at once, a short
 * timeout and an honest User-Agent. It never changes content: failures are listed in Search &
 * links (page, link, error, first seen), and a link that works again leaves the list.
 */

export interface LinkCheckOptions {
  fetch?: typeof fetch;
  /** Waits between two requests to the same site. */
  perHostDelayMs?: number;
  timeoutMs?: number;
  /** Sites checked at the same time. */
  concurrency?: number;
  sleep?: (ms: number) => Promise<void>;
}

export const USER_AGENT = 'hwdojo-link-check/1.0 (+https://hwdojo.com)';
const LAST_RUN = 'link-check:last-run';

/** http(s) links in Markdown: [text](url), <url>, [ref]: url, and bare addresses. */
export function externalLinks(markdown: string): string[] {
  const found = new Set<string>();
  for (const m of markdown.matchAll(/https?:\/\/[^\s<>()"'`\]]+(?:\([^\s<>()"'`]*\)[^\s<>()"'`\]]*)*/g)) {
    // Sentence punctuation after a bare address isn't part of it.
    const url = m[0].replace(/[.,;:!?*_]+$/, '');
    try {
      const u = new URL(url);
      if (u.hostname && u.hostname !== 'hwdojo.com' && !u.hostname.endsWith('.hwdojo.com')) found.add(u.href);
    } catch {
      // not an address after all
    }
  }
  return [...found];
}

export class LinkChecker {
  private readonly db: Db;
  private readonly clock: Clock;
  constructor(db: Db, clock: Clock) {
    this.db = db;
    this.clock = clock;
  }

  /** Checks every external link once and records what failed. */
  async run(opts: LinkCheckOptions = {}): Promise<{ links: number; broken: number; sites: number }> {
    const doFetch = opts.fetch ?? fetch;
    const delay = opts.perHostDelayMs ?? 2_000;
    const timeout = opts.timeoutMs ?? 15_000;
    const sleep = opts.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));

    const pages = await this.db
      .select({ id: contentItems.id, body: contentRevisions.body })
      .from(contentItems)
      .innerJoin(contentRevisions, eq(contentRevisions.id, contentItems.publishedRevisionId))
      .where(and(eq(contentItems.fixture, false), eq(contentItems.state, 'published'), isNotNull(contentItems.publishedRevisionId)));
    const usedBy = new Map<string, number[]>();
    for (const p of pages) for (const url of externalLinks(p.body)) usedBy.set(url, [...(usedBy.get(url) ?? []), p.id]);

    // One queue per site, worked through in order with a pause; a few sites at once.
    const bySite = new Map<string, string[]>();
    for (const url of usedBy.keys()) {
      const host = new URL(url).host;
      bySite.set(host, [...(bySite.get(host) ?? []), url]);
    }
    const failures = new Map<string, string>();
    const sites = [...bySite.values()];
    const worker = async () => {
      for (let queue = sites.shift(); queue; queue = sites.shift()) {
        for (const [i, url] of queue.entries()) {
          if (i > 0) await sleep(delay);
          const error = await check(doFetch, url, timeout);
          if (error) failures.set(url, error);
        }
      }
    };
    await Promise.all(Array.from({ length: Math.max(1, opts.concurrency ?? 4) }, worker));

    const now = this.clock.now();
    await this.db.transaction(async (tx) => {
      const before = await tx.select().from(brokenLinks);
      const keep = new Set<string>();
      for (const [url, error] of failures) {
        for (const itemId of usedBy.get(url) ?? []) {
          keep.add(`${itemId} ${url}`);
          await tx
            .insert(brokenLinks)
            .values({ itemId, url, error, firstSeen: now, lastSeen: now })
            .onConflictDoUpdate({ target: [brokenLinks.itemId, brokenLinks.url], set: { error, lastSeen: now } });
        }
      }
      for (const b of before) if (!keep.has(`${b.itemId} ${b.url}`)) await tx.delete(brokenLinks).where(and(eq(brokenLinks.itemId, b.itemId), eq(brokenLinks.url, b.url)));
      await tx
        .insert(appMeta)
        .values({ key: LAST_RUN, value: now.toISOString(), updatedAt: now })
        .onConflictDoUpdate({ target: appMeta.key, set: { value: now.toISOString(), updatedAt: now } });
    });
    return { links: usedBy.size, broken: failures.size, sites: bySite.size };
  }

  /** Failed links with the page they're on, newest first seen first; and when the check last ran. */
  async report() {
    const rows = await this.db
      .select({ itemId: brokenLinks.itemId, url: brokenLinks.url, error: brokenLinks.error, firstSeen: brokenLinks.firstSeen, lastSeen: brokenLinks.lastSeen, kind: contentItems.kind, slug: contentItems.slug, pathSlug: contentItems.pathSlug, fields: contentRevisions.fields })
      .from(brokenLinks)
      .innerJoin(contentItems, eq(contentItems.id, brokenLinks.itemId))
      .leftJoin(contentRevisions, eq(contentRevisions.id, contentItems.publishedRevisionId))
      .orderBy(sql`${brokenLinks.firstSeen} desc`, brokenLinks.url);
    const [last] = await this.db.select().from(appMeta).where(inArray(appMeta.key, [LAST_RUN]));
    return {
      lastRun: last?.value ?? null,
      links: rows.map((r) => ({
        itemId: r.itemId,
        page: { url: urlOf(r), title: String((r.fields as Record<string, unknown> | null)?.title ?? r.slug) },
        url: r.url,
        error: r.error,
        firstSeen: r.firstSeen.toISOString(),
        lastSeen: r.lastSeen.toISOString(),
      })),
    };
  }
}

/** Asks for a link (HEAD first; GET where a site won't answer HEAD). Null when it works. */
async function check(doFetch: typeof fetch, url: string, timeoutMs: number): Promise<string | null> {
  const ask = async (method: 'HEAD' | 'GET') => {
    const res = await doFetch(url, { method, redirect: 'follow', headers: { 'user-agent': USER_AGENT, accept: 'text/html,*/*;q=0.8' }, signal: AbortSignal.timeout(timeoutMs) });
    // Only the status matters; don't download pages.
    await res.body?.cancel().catch(() => undefined);
    return res;
  };
  try {
    let res = await ask('HEAD');
    if ([403, 405, 501].includes(res.status)) res = await ask('GET');
    if (res.status >= 400) return `${res.status} ${res.statusText || statusText(res.status)}`.trim();
    return null;
  } catch (e) {
    if (e instanceof Error && (e.name === 'TimeoutError' || e.name === 'AbortError')) return `timed out after ${Math.round(timeoutMs / 1000)} s`;
    const cause = (e as { cause?: { code?: string } }).cause?.code;
    return cause === 'ENOTFOUND' ? 'the site couldn’t be found' : cause ? `couldn’t connect (${cause})` : 'couldn’t connect';
  }
}

const statusText = (n: number) => ({ 404: 'Not Found', 410: 'Gone', 403: 'Forbidden', 500: 'Server Error', 503: 'Service Unavailable' })[n] ?? '';
