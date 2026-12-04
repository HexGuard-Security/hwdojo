import type { Clock } from '@hwdojo/shared';
import { and, eq, inArray, isNotNull, like, or, sql } from 'drizzle-orm';
import type { Db } from '../db.ts';
import { contentItems, contentMoves, contentRevisions, publishedUrls, redirects, releaseItems, releases as releasesTable, users } from '../schema.ts';
import { urlOf } from './moves.ts';
import type { Releases } from './releases.ts';

/**
 * Redirects (spec #139, ticket #158), in the Search & links section. Each points straight at a
 * live address on this site: a new one that would make a chain is collapsed onto the final
 * address, and redirects already pointing at its old address follow it. Loops, outside targets
 * and targets that aren't live are refused. An address that has been live can't lose its redirect.
 * Changes reach the site through a content Release, like a Publish.
 *
 * Changing a live item's slug (its address) adds the redirect itself, and for a Path one for each
 * of its Lessons; references in other pages follow the new address, and Learners' Progress moves
 * when the Release goes live (moves.ts).
 */
type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];
type Fields = Record<string, unknown>;

/** Lowercase, hyphenated, no trailing slash: the form the server matches after canonicalising. */
const PATH = /^\/[a-z0-9]+(?:-[a-z0-9]+)*(?:\/[a-z0-9]+(?:-[a-z0-9]+)*)*$/;
const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
/** The server's own areas, never content addresses. */
const RESERVED = /^\/(?:api|admin|og|media|_astro|legal|account|sign-in)(?:\/|$)/;

export type RedirectError = 'BAD_FROM' | 'BAD_TO' | 'EXTERNAL' | 'FROM_IS_LIVE' | 'TO_NOT_LIVE' | 'LOOP' | 'NOT_FOUND' | 'REQUIRED';
export type SlugError = 'NOT_FOUND' | 'BAD_SLUG' | 'NO_CHANGE' | 'SLUG_TAKEN' | 'PUBLISHING' | 'LAB_PACKAGE';

export class RedirectsAdmin {
  private readonly db: Db;
  private readonly clock: Clock;
  private readonly releases: Releases;
  /** Live addresses that aren't content items: the site's own pages and the Labs. */
  private readonly siteUrls: Set<string>;
  constructor(db: Db, clock: Clock, releases: Releases, siteUrls: string[]) {
    this.db = db;
    this.clock = clock;
    this.releases = releases;
    this.siteUrls = new Set(siteUrls);
  }

  /** Every redirect, newest first, with who made it and whether its old address must keep one. */
  async list() {
    const rows = await this.db
      .select({ from: redirects.from, to: redirects.to, kind: redirects.kind, reason: redirects.reason, at: redirects.updatedAt, by: users.name, createdBy: redirects.createdBy, required: publishedUrls.url })
      .from(redirects)
      .leftJoin(users, eq(users.id, redirects.createdBy))
      .leftJoin(publishedUrls, eq(publishedUrls.url, redirects.from))
      .orderBy(sql`${redirects.updatedAt} desc`, redirects.from);
    return rows.map((r) => ({
      from: r.from,
      to: r.to,
      kind: r.kind as 'imported' | 'slug' | 'manual',
      reason: r.reason,
      at: r.at.toISOString(),
      by: r.by ?? (r.createdBy || r.kind !== 'imported' ? 'Deleted Account' : 'Imported'),
      required: Boolean(r.required),
    }));
  }

  /** Content addresses live on the site now (Published or Retired, not Fixtures). */
  private async liveContent(tx: Tx | Db) {
    const rows = await tx
      .select({ kind: contentItems.kind, slug: contentItems.slug, pathSlug: contentItems.pathSlug })
      .from(contentItems)
      .where(and(eq(contentItems.fixture, false), isNotNull(contentItems.publishedRevisionId), inArray(contentItems.state, ['published', 'retired'])));
    return new Set(rows.map(urlOf));
  }
  private async anyItemAt(tx: Tx | Db, url: string) {
    const rows = await tx.select({ kind: contentItems.kind, slug: contentItems.slug, pathSlug: contentItems.pathSlug }).from(contentItems);
    return rows.some((i) => urlOf(i) === url);
  }

  /** Adds (or re-points) a redirect by hand, with a reason. */
  async add(input: { from: string; to: string; reason: string }, actorId: string): Promise<{ from: string; to: string } | RedirectError> {
    const to = input.to.trim();
    if (/^[a-z][a-z0-9+.-]*:|^\/\//i.test(to)) return 'EXTERNAL';
    const from = canonical(input.from);
    if (!from || !PATH.test(from) || RESERVED.test(from)) return 'BAD_FROM';
    const target = canonical(to);
    if (!target || (!PATH.test(target) && target !== '/')) return 'BAD_TO';
    const result = await this.db.transaction(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext('hwdojo-redirects'))`);
      if (this.siteUrls.has(from) || (await this.anyItemAt(tx, from))) return 'FROM_IS_LIVE' as const;
      const final = await this.finalTarget(tx, target);
      if (target === from || final === from) return 'LOOP' as const;
      if (!this.siteUrls.has(final) && !(await this.liveContent(tx)).has(final)) return 'TO_NOT_LIVE' as const;
      await this.put(tx, from, final, 'manual', input.reason, actorId);
      return { from, to: final };
    });
    if (typeof result !== 'string') await this.releases.request(actorId);
    return result;
  }

  /** Removes a redirect, unless its old address has been live (it would disappear). */
  async remove(fromInput: string, actorId: string): Promise<RedirectError | null> {
    const from = canonical(fromInput) ?? '';
    const error = await this.db.transaction(async (tx) => {
      const [row] = await tx.select().from(redirects).where(eq(redirects.from, from));
      if (!row) return 'NOT_FOUND' as const;
      const [owed] = await tx.select().from(publishedUrls).where(eq(publishedUrls.url, from));
      if (owed) return 'REQUIRED' as const;
      await tx.delete(redirects).where(eq(redirects.from, from));
      return null;
    });
    if (!error) await this.releases.request(actorId);
    return error;
  }

  /**
   * Changes an item's slug. A Draft that was never Published just moves. A live item (or one live
   * before) gets redirects from its old addresses, references to it follow, and a content Release
   * puts the new address live, moving Learners' Progress with it.
   */
  async changeSlug(itemId: number, slug: string, actorId: string): Promise<{ url: string; redirects: number } | SlugError> {
    if (!SLUG.test(slug) || slug.length > 60) return 'BAD_SLUG';
    const now = this.clock.now();
    const result = await this.db.transaction(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext('hwdojo-content-release'))`);
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext('hwdojo-redirects'))`);
      const [item] = await tx.select().from(contentItems).where(eq(contentItems.id, itemId)).for('update');
      if (!item) return 'NOT_FOUND' as const;
      if (item.slug === slug) return 'NO_CHANGE' as const;
      // A Lab's address is its Lab package's folder name in git (#152).
      if (item.kind === 'lab') return 'LAB_PACKAGE' as const;
      const [inRelease] = await tx
        .select({ id: releaseItems.releaseId })
        .from(releaseItems)
        .innerJoin(releasesTable, eq(releasesTable.id, releaseItems.releaseId))
        .where(and(eq(releaseItems.itemId, itemId), inArray(releasesTable.status, ['pending', 'building'])));
      if (inRelease) return 'PUBLISHING' as const;
      const [taken] = await tx.select({ id: contentItems.id }).from(contentItems).where(and(eq(contentItems.kind, item.kind), eq(contentItems.pathSlug, item.pathSlug), eq(contentItems.slug, slug)));
      if (taken) return 'SLUG_TAKEN' as const;

      const oldUrl = urlOf(item);
      const newUrl = urlOf({ ...item, slug });
      const children = item.kind === 'path' ? await tx.select().from(contentItems).where(and(eq(contentItems.kind, 'lesson'), eq(contentItems.pathSlug, item.slug))) : [];
      // A redirect already at a new address is fine only if it's this item's own, from before
      // (moving back): it goes, since the page lives there again. Anyone else's is a clash.
      const into = (to: string) => to === oldUrl || to.startsWith(`${oldUrl}/`);
      for (const url of [newUrl, ...children.map((c) => urlOf({ ...c, pathSlug: slug }))]) {
        const [occupied] = await tx.select().from(redirects).where(eq(redirects.from, url));
        if (occupied && !into(occupied.to)) return 'SLUG_TAKEN' as const;
        if (occupied) await tx.delete(redirects).where(eq(redirects.from, url));
      }

      await rewriteReferences(tx, item, slug);
      await tx.update(contentItems).set({ slug, updatedAt: now }).where(eq(contentItems.id, itemId));
      if (item.kind === 'path') await tx.update(contentItems).set({ pathSlug: slug, updatedAt: now }).where(and(eq(contentItems.kind, 'lesson'), eq(contentItems.pathSlug, item.slug)));

      // Redirects for every address that has been live (Fixtures never are, outside staging).
      const owed = await tx.select({ url: publishedUrls.url }).from(publishedUrls);
      const wasLive = (i: typeof item) => !i.fixture && (i.publishedRevisionId !== null || owed.some((o) => o.url === urlOf(i)));
      const moves: [string, string][] = [];
      if (wasLive(item)) moves.push([oldUrl, newUrl]);
      for (const c of children) if (wasLive(c)) moves.push([urlOf(c), urlOf({ ...c, pathSlug: slug })]);
      const reason = `Address changed from ${oldUrl} to ${newUrl}`;
      for (const [from, to] of moves) await this.put(tx, from, to, 'slug', reason, actorId);
      // Redirects into anything under the old address follow it.
      const under = await tx.select().from(redirects).where(or(eq(redirects.to, oldUrl), like(redirects.to, `${oldUrl}/%`)));
      for (const r of under) await tx.update(redirects).set({ to: newUrl + r.to.slice(oldUrl.length), updatedAt: now }).where(eq(redirects.from, r.from));
      await tx.delete(redirects).where(sql`${redirects.from} = ${redirects.to}`);

      if (item.publishedRevisionId !== null && (item.kind === 'path' || item.kind === 'lesson')) {
        await tx.insert(contentMoves).values({ kind: item.kind, fromPath: item.pathSlug, fromSlug: item.slug, toPath: item.pathSlug, toSlug: slug, createdAt: now });
      }
      return { url: newUrl, redirects: moves.length, live: item.publishedRevisionId !== null };
    });
    if (typeof result === 'string') return result;
    if (result.live) await this.releases.request(actorId);
    return { url: result.url, redirects: result.redirects };
  }

  /** Follows redirects from an address to where they finally land. */
  private async finalTarget(tx: Tx, url: string) {
    let at = url;
    for (let i = 0; i < 20; i++) {
      const [next] = await tx.select({ to: redirects.to }).from(redirects).where(eq(redirects.from, at));
      if (!next) return at;
      at = next.to;
    }
    return at;
  }

  /** Writes from → to and points anything that landed on `from` at `to` instead (no chains). */
  private async put(tx: Tx, from: string, to: string, kind: 'slug' | 'manual', reason: string, actorId: string) {
    const now = this.clock.now();
    await tx
      .insert(redirects)
      .values({ from, to, kind, reason, createdBy: actorId, createdAt: now, updatedAt: now })
      .onConflictDoUpdate({ target: redirects.from, set: { to, kind, reason, createdBy: actorId, updatedAt: now } });
    await tx.update(redirects).set({ to, updatedAt: now }).where(eq(redirects.to, from));
  }
}

/** An address as the server matches it: lowercase, no trailing slash, no query. */
function canonical(input: string): string | null {
  const s = input.trim();
  if (!s.startsWith('/')) return null;
  const path = s.split(/[?#]/)[0]!.toLowerCase();
  return path.length > 1 ? path.replace(/\/+$/, '') : '/';
}

/**
 * Pages refer to Paths and Lessons as `path:<slug>` and `lesson:<path>/<slug>`; a Path lists its
 * Lessons by slug. All of an item's Revisions follow its new slug (history included, so a Restore
 * still builds). The words around the reference don't change.
 */
async function rewriteReferences(tx: Tx, item: typeof contentItems.$inferSelect, slug: string) {
  const end = '(?![a-z0-9-])';
  const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const rules: [RegExp, string][] =
    item.kind === 'path'
      ? [
          [new RegExp(`\\bpath:${esc(item.slug)}${end}`, 'g'), `path:${slug}`],
          [new RegExp(`\\blesson:${esc(item.slug)}/`, 'g'), `lesson:${slug}/`],
        ]
      : item.kind === 'article' || item.kind === 'term'
        ? [[new RegExp(`\\b${item.kind}:${esc(item.slug)}${end}`, 'g'), `${item.kind}:${slug}`]]
        : [[new RegExp(`\\blesson:${esc(item.pathSlug)}/${esc(item.slug)}${end}`, 'g'), `lesson:${item.pathSlug}/${slug}`]];
  const needle = item.kind === 'path' ? `%:${item.slug}%` : item.kind === 'article' || item.kind === 'term' ? `%${item.kind}:${item.slug}%` : `%lesson:${item.pathSlug}/${item.slug}%`;
  const rewrite = (text: string) => rules.reduce((b, [re, to]) => b.replace(re, to), text);
  const revs = await tx.select({ id: contentRevisions.id, body: contentRevisions.body }).from(contentRevisions).where(like(contentRevisions.body, needle));
  for (const r of revs) {
    const body = rewrite(r.body);
    if (body !== r.body) await tx.update(contentRevisions).set({ body }).where(eq(contentRevisions.id, r.id));
  }
  // An Article's Related list (#155) holds references too.
  const withRelated = await tx.select({ id: contentRevisions.id, fields: contentRevisions.fields }).from(contentRevisions).where(like(sql`${contentRevisions.fields}->>'related'`, needle));
  for (const r of withRelated) {
    const fields = r.fields as Fields;
    if (!Array.isArray(fields.related)) continue;
    const related = (fields.related as unknown[]).map((x) => (typeof x === 'string' ? rewrite(x) : x));
    await tx.update(contentRevisions).set({ fields: { ...fields, related } }).where(eq(contentRevisions.id, r.id));
  }
  if (item.kind === 'lesson') {
    // The Path's Modules list it by slug, in every Revision.
    const [path] = await tx.select({ id: contentItems.id }).from(contentItems).where(and(eq(contentItems.kind, 'path'), eq(contentItems.slug, item.pathSlug)));
    if (!path) return;
    const pathRevs = await tx.select({ id: contentRevisions.id, fields: contentRevisions.fields }).from(contentRevisions).where(eq(contentRevisions.itemId, path.id));
    for (const r of pathRevs) {
      const fields = r.fields as Fields;
      const modules = fields.modules as { items?: { lesson?: string }[] }[] | undefined;
      if (!Array.isArray(modules)) continue;
      let changed = false;
      const next = modules.map((m) => ({
        ...m,
        items: (m.items ?? []).map((i) => {
          if (i.lesson !== item.slug) return i;
          changed = true;
          return { ...i, lesson: slug };
        }),
      }));
      if (changed) await tx.update(contentRevisions).set({ fields: { ...fields, modules: next } }).where(eq(contentRevisions.id, r.id));
    }
  }
}
