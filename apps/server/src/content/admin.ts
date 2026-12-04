import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildContent, ContentBuildError, secretsOf, type ServerManifest } from '@hwdojo/content';
import type { Clock } from '@hwdojo/shared';
import { and, eq, inArray } from 'drizzle-orm';
import type { Db } from '../db.ts';
import { contentItems, contentRevisions, releaseItems, releases, users } from '../schema.ts';
import { type Overlay, postgresSource } from './store.ts';

/**
 * The admin's Content list and what Editors do there before the editor exists (spec #139,
 * ticket #144): see every item and its state, start a Draft, delete their own never-published
 * Drafts, and check a Publish before it's made.
 */

type Fields = Record<string, unknown>;
const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const urlOf = (i: { kind: string; slug: string; pathSlug: string }) => (i.kind === 'path' ? `/paths/${i.slug}` : `/paths/${i.pathSlug}/${i.slug}`);
export const slugify = (title: string) =>
  title
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60)
    .replace(/-+$/, '');

export type CreateError = 'BAD_SLUG' | 'SLUG_TAKEN' | 'NO_SUCH_PATH' | 'BAD_TITLE';
export type DeleteError = 'NOT_FOUND' | 'NOT_A_DRAFT' | 'NOT_YOURS';

export interface PublishCheck {
  /** What stops the Publish: messages from a production build with these items as Published. */
  errors: string[];
  /** Worth a look, but Publish may go ahead. */
  warnings: string[];
  /** For a Path: its Draft Lessons, which can go live in the same Release. */
  companions: { id: number; title: string; url: string }[];
}

export class ContentAdmin {
  private readonly db: Db;
  private readonly clock: Clock;
  private readonly contentDir: string;
  private readonly manifest: ServerManifest;
  constructor(db: Db, clock: Clock, contentDir: string, manifest: ServerManifest) {
    this.db = db;
    this.clock = clock;
    this.contentDir = contentDir;
    this.manifest = manifest;
  }

  /** Every Path and Lesson with its state and last change, plus the running build's Labs (read-only until they move here). */
  async list(viewerId: string) {
    const items = await this.db.select().from(contentItems).orderBy(contentItems.fixture, contentItems.pathSlug, contentItems.slug);
    const ids = items.flatMap((i) => [i.workingRevisionId, i.publishedRevisionId]).filter((x): x is number => x !== null);
    const revs = new Map(
      (ids.length
        ? await this.db
            .select({ id: contentRevisions.id, fields: contentRevisions.fields, authorId: contentRevisions.authorId, createdAt: contentRevisions.createdAt, publishedAt: contentRevisions.publishedAt, author: users.name })
            .from(contentRevisions)
            .leftJoin(users, eq(users.id, contentRevisions.authorId))
            .where(inArray(contentRevisions.id, ids))
        : []
      ).map((r) => [r.id, r]),
    );
    const pending = await this.db
      .select({ itemId: releaseItems.itemId, status: releases.status })
      .from(releaseItems)
      .innerJoin(releases, eq(releases.id, releaseItems.releaseId))
      .where(inArray(releases.status, ['pending', 'building']));
    const publishing = new Map(pending.map((p) => [p.itemId, p.status]));
    const pathTitles = new Map(items.filter((i) => i.kind === 'path').map((i) => [i.slug, String((revs.get(i.workingRevisionId ?? i.publishedRevisionId ?? -1)?.fields as Fields | undefined)?.title ?? i.slug)]));

    const rows = items.map((i) => {
      const latest = revs.get(i.workingRevisionId ?? i.publishedRevisionId ?? -1);
      const title = String((latest?.fields as Fields | undefined)?.title ?? i.slug);
      return {
        id: i.id,
        kind: i.kind as 'path' | 'lesson' | 'lab',
        slug: i.slug,
        url: urlOf(i),
        title,
        path: i.kind === 'lesson' ? (pathTitles.get(i.pathSlug) ?? i.pathSlug) : null,
        state: i.state,
        hasChanges: i.state !== 'draft' && i.workingRevisionId !== null,
        publishError: i.publishError,
        publishing: publishing.get(i.id) ?? null,
        // Arrive with Ask for review (#151) and Publish at… (#150).
        reviewAsked: false,
        scheduledAt: null as string | null,
        changedAt: (latest?.publishedAt ?? latest?.createdAt ?? i.updatedAt).toISOString() as string | null,
        changedBy: latest?.author ?? (latest?.authorId ? null : 'Imported'),
        mine: i.createdBy === viewerId || (latest?.authorId === viewerId && i.workingRevisionId !== null),
        neverPublished: i.state === 'draft' && i.publishedRevisionId === null,
        createdByViewer: i.createdBy === viewerId,
        fixture: i.fixture,
        readOnly: false,
      };
    });
    // Labs' text is still in git until "Labs in the admin" (#152): listed, not editable here.
    const labs = this.manifest.labs.map((l) => ({
      id: -1,
      kind: 'lab' as const,
      slug: l.slug,
      url: `/labs/${l.slug}`,
      title: l.title,
      path: null,
      state: l.status,
      hasChanges: false,
      publishError: null,
      publishing: null,
      reviewAsked: false,
      scheduledAt: null,
      changedAt: null,
      changedBy: null,
      mine: false,
      neverPublished: false,
      createdByViewer: false,
      fixture: false,
      readOnly: true,
    }));
    return [...rows, ...labs];
  }

  /** Starts a Draft Path or Lesson; its words come with the editor (#145). */
  async createDraft(input: { kind: 'path' | 'lesson'; title: string; pathSlug?: string | undefined; slug?: string | undefined }, actorId: string): Promise<{ id: number; url: string } | CreateError> {
    const title = input.title.trim();
    if (!title || title.length > 120) return 'BAD_TITLE';
    const slug = input.slug?.trim() || slugify(title);
    if (!SLUG.test(slug)) return 'BAD_SLUG';
    const pathSlug = input.kind === 'lesson' ? (input.pathSlug ?? '') : '';
    return this.db.transaction(async (tx) => {
      if (input.kind === 'lesson') {
        const [path] = await tx.select({ id: contentItems.id }).from(contentItems).where(and(eq(contentItems.kind, 'path'), eq(contentItems.slug, pathSlug)));
        if (!path) return 'NO_SUCH_PATH';
      }
      const [taken] = await tx.select({ id: contentItems.id }).from(contentItems).where(and(eq(contentItems.kind, input.kind), eq(contentItems.pathSlug, pathSlug), eq(contentItems.slug, slug)));
      if (taken) return 'SLUG_TAKEN';
      const now = this.clock.now();
      const [item] = await tx.insert(contentItems).values({ kind: input.kind, pathSlug, slug, state: 'draft', createdBy: actorId, createdAt: now, updatedAt: now }).returning();
      const fields: Fields = input.kind === 'path' ? { title, level: 'CHH', summary: '', modules: [] } : { title, summary: '', minutes: 5 };
      const [rev] = await tx.insert(contentRevisions).values({ itemId: item!.id, status: 'working', fields, body: '', authorId: actorId, createdAt: now }).returning();
      await tx.update(contentItems).set({ workingRevisionId: rev!.id }).where(eq(contentItems.id, item!.id));
      return { id: item!.id, url: urlOf(item!) };
    });
  }

  /** Deletes a never-published Draft: Admins any, Editors only their own. Published or Retired items are never deleted. */
  async deleteDraft(id: number, viewer: { id: string; admin: boolean }): Promise<DeleteError | null> {
    const [item] = await this.db.select().from(contentItems).where(eq(contentItems.id, id));
    if (!item) return 'NOT_FOUND';
    if (item.state !== 'draft' || item.publishedRevisionId !== null) return 'NOT_A_DRAFT';
    if (!viewer.admin && item.createdBy !== viewer.id) return 'NOT_YOURS';
    await this.db.transaction(async (tx) => {
      await tx.update(contentItems).set({ workingRevisionId: null }).where(eq(contentItems.id, id));
      await tx.delete(releaseItems).where(eq(releaseItems.itemId, id));
      await tx.delete(contentItems).where(eq(contentItems.id, id));
    });
    return null;
  }

  /**
   * Checks a Publish before it's made: a production build with these items' working Revisions as
   * Published (the build's own rules: alt text, links to unpublished pages, Modules…), server-only
   * Checkpoint answers absent from the public model, and the search-result warnings (#125).
   */
  async check(itemIds: number[]): Promise<PublishCheck> {
    const items = itemIds.length ? await this.db.select().from(contentItems).where(inArray(contentItems.id, itemIds)) : [];
    const overlay: Overlay = new Map();
    for (const i of items) if (i.workingRevisionId) overlay.set(i.id, { revisionId: i.workingRevisionId, state: i.state === 'draft' ? 'published' : i.state });

    const errors: string[] = [];
    const media = mkdtempSync(join(tmpdir(), 'hwdojo-publish-check-'));
    let built: Awaited<ReturnType<typeof buildContent>> | null = null;
    try {
      built = await buildContent({ contentDir: this.contentDir, contentSet: 'production', media: { dir: media, urlPrefix: '/media' }, source: await postgresSource(this.db, this.contentDir, 'production', overlay) });
    } catch (e) {
      if (!(e instanceof ContentBuildError)) throw e;
      for (const p of e.problems.filter((x) => x.severity === 'error')) errors.push(p.message);
    } finally {
      rmSync(media, { recursive: true, force: true });
    }
    if (built) {
      const publicModel = JSON.stringify(built.content);
      for (const secret of secretsOf(built.manifest)) if (secret.text.trim().length >= 12 && publicModel.includes(secret.text)) errors.push(`Server-only material would be public: ${secret.label}`);
    }

    // Search-result warnings, from the defaults until Search & sharing fields exist (#157).
    const warnings: string[] = [];
    const revIds = items.map((i) => i.workingRevisionId).filter((x): x is number => x !== null);
    const revs = revIds.length ? await this.db.select().from(contentRevisions).where(inArray(contentRevisions.id, revIds)) : [];
    const titles = (built?.content.paths ?? []).map((p) => p.title).concat((built?.content.lessons ?? []).map((l) => l.title));
    for (const rev of revs) {
      const f = rev.fields as Fields;
      const title = String(f.title ?? '');
      const summary = String(f.summary ?? '');
      if (`${title} · hwdojo`.length > 60) warnings.push(`“${title}”: the search title (“${title} · hwdojo”) is over 60 characters, so Google will cut it off`);
      if (summary.length > 160) warnings.push(`“${title}”: the summary is over 160 characters, so Google will cut the description off`);
      if (summary.length > 0 && summary.length < 50) warnings.push(`“${title}”: the summary is under 50 characters, which makes a thin search description`);
      if (titles.filter((t) => t === title).length > 1) warnings.push(`“${title}”: another page has the same title`);
    }

    // A Path's Draft Lessons, offered to go live with it.
    const companions: PublishCheck['companions'] = [];
    for (const path of items.filter((i) => i.kind === 'path')) {
      const drafts = await this.db.select().from(contentItems).where(and(eq(contentItems.kind, 'lesson'), eq(contentItems.pathSlug, path.slug), eq(contentItems.state, 'draft')));
      for (const d of drafts) {
        if (itemIds.includes(d.id) || !d.workingRevisionId) continue;
        const [rev] = await this.db.select({ fields: contentRevisions.fields }).from(contentRevisions).where(eq(contentRevisions.id, d.workingRevisionId));
        companions.push({ id: d.id, title: String((rev?.fields as Fields | undefined)?.title ?? d.slug), url: urlOf(d) });
      }
    }
    return { errors: [...new Set(errors)], warnings, companions };
  }
}
