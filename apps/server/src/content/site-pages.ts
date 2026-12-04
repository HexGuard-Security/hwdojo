import { SITE_PAGES, type SitePageId } from '@hwdojo/content';
import type { Clock } from '@hwdojo/shared';
import { eq } from 'drizzle-orm';
import { stringify } from 'yaml';
import type { Db } from '../db.ts';
import { sitePages, users } from '../schema.ts';
import type { Releases } from './releases.ts';

/**
 * The site's own pages in search results (spec #139, ticket #157): the landing page, /paths,
 * /labs and Pricing each have a search title and description, edited in the admin's Search &
 * links section. Left empty, a page uses its defaults. A change joins the pending content
 * Release, which rebuilds the site with it, like a Publish.
 */
export class SitePagesAdmin {
  private readonly db: Db;
  private readonly clock: Clock;
  private readonly releases: Releases;
  constructor(db: Db, clock: Clock, releases: Releases) {
    this.db = db;
    this.clock = clock;
    this.releases = releases;
  }

  /** Every site page with its overrides (null: the default) and who last changed them. */
  async list() {
    const rows = await this.db.select({ page: sitePages.page, title: sitePages.searchTitle, description: sitePages.searchDescription, updatedAt: sitePages.updatedAt, by: users.name }).from(sitePages).leftJoin(users, eq(users.id, sitePages.updatedBy));
    return SITE_PAGES.map((page) => {
      const row = rows.find((r) => r.page === page);
      return { page, title: row?.title ?? null, description: row?.description ?? null, changedAt: row?.updatedAt.toISOString() ?? null, changedBy: row ? (row.by ?? 'Deleted Account') : null };
    });
  }

  /** Saves a page's overrides (empty: back to the default) and asks for a content Release. */
  async save(page: SitePageId, input: { title: string | null; description: string | null }, actorId: string): Promise<{ releaseId: number }> {
    const now = this.clock.now();
    const values = { searchTitle: input.title?.trim() || null, searchDescription: input.description?.trim() || null, updatedBy: actorId, updatedAt: now };
    await this.db
      .insert(sitePages)
      .values({ page, ...values })
      .onConflictDoUpdate({ target: sitePages.page, set: values });
    return { releaseId: await this.releases.request(actorId) };
  }
}

/** The overrides as the content build reads them (content/site-pages.yaml's shape). */
export async function sitePagesYaml(db: Db): Promise<string> {
  const rows = await db.select().from(sitePages);
  const out: Record<string, { title?: string; description?: string }> = {};
  for (const r of rows) {
    const entry = { ...(r.searchTitle ? { title: r.searchTitle } : {}), ...(r.searchDescription ? { description: r.searchDescription } : {}) };
    if (Object.keys(entry).length) out[r.page] = entry;
  }
  return stringify(out);
}
