import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { eq, inArray, sql } from 'drizzle-orm';
import type { Db } from '../db.ts';
import { contentItems, contentRevisions, media, publishedUrls, redirects, sitePages } from '../schema.ts';
import { MediaStore } from './media.ts';

/**
 * Staging gets production's content (spec #139, ticket #161): a content-only copy to test code
 * against. It takes production's Paths, Lessons, Articles, Glossary terms and Labs (Published and
 * Draft, every Revision), the media they use (details and files), redirects, the addresses that
 * have been live and the site pages' search fields. It never takes Accounts or anything about a
 * person: every reference to someone (authors, uploaders, who scheduled or asked for review) is
 * left empty, and comments, locks and Releases stay behind.
 *
 * Staging's own copy of that content is replaced; its Fixtures (which exist only in staging and
 * test) are kept. Running it again gives the same result.
 */
export interface CopyReport {
  items: number;
  revisions: number;
  media: number;
  files: number;
  redirects: number;
}

type Revision = typeof contentRevisions.$inferSelect;

export async function copyContent(from: Db, to: Db, opts: { fromMedia: string; toMedia: string; now: Date }): Promise<CopyReport> {
  // ---- read production: content only, never Fixtures (production has none) ----
  const items = await from.select().from(contentItems).where(eq(contentItems.fixture, false));
  const ids = items.map((i) => i.id);
  const revisions: Revision[] = ids.length ? await from.select().from(contentRevisions).where(inArray(contentRevisions.itemId, ids)) : [];
  const hashes = [...new Set(revisions.flatMap((r) => Object.values(r.media)))];
  const mediaRows = hashes.length ? await from.select().from(media).where(inArray(media.sha256, hashes)) : [];
  const redirectRows = await from.select().from(redirects);
  const urlRows = await from.select().from(publishedUrls);
  const pageRows = await from.select().from(sitePages);

  // ---- the files first, so the database never names an image staging lacks ----
  const source = new MediaStore(from, { now: () => opts.now }, opts.fromMedia);
  const target = new MediaStore(to, { now: () => opts.now }, opts.toMedia);
  let files = 0;
  for (const sha of hashes) {
    const dest = target.pathOf(sha);
    if (existsSync(dest)) continue;
    const bytes = await source.read(sha);
    if (!bytes) throw new Error(`production media ${sha} is missing`);
    mkdirSync(dirname(dest), { recursive: true });
    writeFileSync(dest, bytes, { mode: 0o640 });
    files++;
  }

  await to.transaction(async (tx) => {
    // ---- staging's non-Fixture content goes ----
    await tx.update(contentItems).set({ publishedRevisionId: null, workingRevisionId: null }).where(eq(contentItems.fixture, false));
    await tx.delete(contentItems).where(eq(contentItems.fixture, false));
    await tx.delete(redirects);
    await tx.delete(publishedUrls);
    await tx.delete(sitePages);

    // ---- production's comes in, with new ids and no people ----
    const itemIds = new Map<number, number>();
    for (const i of items) {
      const [row] = await tx
        .insert(contentItems)
        .values({ kind: i.kind, pathSlug: i.pathSlug, slug: i.slug, state: i.state, fixture: false, position: i.position, publishError: i.publishError, createdBy: null, createdAt: i.createdAt, updatedAt: i.updatedAt })
        .returning({ id: contentItems.id });
      itemIds.set(i.id, row!.id);
    }
    const revIds = new Map<number, number>();
    for (const r of revisions) {
      const [row] = await tx
        .insert(contentRevisions)
        .values({
          itemId: itemIds.get(r.itemId)!,
          status: r.status,
          fields: r.fields,
          body: r.body,
          checkpoint: r.checkpoint,
          media: r.media,
          authorId: null,
          note: r.note,
          contentUpdatedAt: r.contentUpdatedAt,
          createdAt: r.createdAt,
          publishedAt: r.publishedAt,
          discardedAt: r.discardedAt,
          publishAt: r.publishAt,
          scheduledBy: null,
          scheduledNote: r.scheduledNote,
          scheduledWith: r.scheduledWith?.map((id) => itemIds.get(id)).filter((id): id is number => id !== undefined) ?? null,
          reviewAskedAt: r.reviewAskedAt,
          reviewAskedBy: null,
        })
        .returning({ id: contentRevisions.id });
      revIds.set(r.id, row!.id);
    }
    for (const i of items) {
      await tx
        .update(contentItems)
        .set({ publishedRevisionId: i.publishedRevisionId ? (revIds.get(i.publishedRevisionId) ?? null) : null, workingRevisionId: i.workingRevisionId ? (revIds.get(i.workingRevisionId) ?? null) : null })
        .where(eq(contentItems.id, itemIds.get(i.id)!));
    }
    for (const m of mediaRows) {
      await tx
        .insert(media)
        .values({ ...m, uploadedBy: null })
        .onConflictDoUpdate({ target: media.sha256, set: { filename: m.filename, type: m.type, size: m.size, width: m.width, height: m.height, alt: m.alt, uploadedBy: null, unusedSince: null } });
    }
    if (redirectRows.length) await tx.insert(redirects).values(redirectRows.map((r) => ({ ...r, createdBy: null })));
    if (urlRows.length) await tx.insert(publishedUrls).values(urlRows);
    if (pageRows.length) await tx.insert(sitePages).values(pageRows.map((p) => ({ ...p, updatedBy: null })));
  });

  return { items: items.length, revisions: revisions.length, media: mediaRows.length, files, redirects: redirectRows.length };
}

/** Rows anywhere in the copy that still name a person: always none (checked by the tests). */
export async function peopleIn(db: Db): Promise<number> {
  const rows = await db.execute(sql`
    select (select count(*) from content_items where not fixture and created_by is not null)
         + (select count(*) from content_revisions r join content_items i on i.id = r.item_id where not i.fixture and (r.author_id is not null or r.scheduled_by is not null or r.review_asked_by is not null))
         + (select count(*) from redirects where created_by is not null)
         + (select count(*) from site_pages where updated_by is not null) as n`);
  return Number((rows.rows[0] as { n: string | number }).n);
}
