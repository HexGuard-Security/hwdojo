import { randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildContent, ContentBuildError, defaultSearchTitle, filesSource, Problems, SEARCH_LIMITS, secretsOf, type ServerManifest, splitFrontmatter } from '@hwdojo/content';
import type { Clock } from '@hwdojo/shared';
import { and, eq, inArray, sql } from 'drizzle-orm';
import { parse as parseYaml, stringify as stringifyYaml } from 'yaml';
import type { Db } from '../db.ts';
import { contentComments, contentItems, contentRevisions, itemProgress, releaseItems, releases, users } from '../schema.ts';
import { MAX_UPLOAD_BYTES, MediaStore, mediaDirFor, type UploadError } from './media.ts';
import { hasPackage, type LabStepText, labTextOf, packageSteps } from './labs.ts';
import { urlOf } from './moves.ts';
import type { Preview } from './preview.ts';
import { type Overlay, postgresSource } from './store.ts';

/**
 * The admin's Content list and what Editors do there before the editor exists (spec #139,
 * ticket #144): see every item and its state, start a Draft, delete their own never-published
 * Drafts, and check a Publish before it's made.
 */

type Fields = Record<string, unknown>;
const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
export const slugify = (title: string) =>
  title
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60)
    .replace(/-+$/, '');

export type CreateError = 'BAD_SLUG' | 'SLUG_TAKEN' | 'NO_SUCH_PATH' | 'BAD_TITLE';
export type SaveError = 'NOT_FOUND' | 'PUBLISHING' | 'RETIRED' | 'NOT_A_LESSON';

/** A Checkpoint as the editor edits it (#147). Saved as the build's checkpoint YAML; the build checks it at Publish. */
export interface EditableQuestion {
  id: string;
  kind: 'single' | 'multiple' | 'short';
  prompt: string;
  options?: { id: string; text: string }[] | undefined;
  answer?: string | string[] | undefined;
  accepted?: string[] | undefined;
  explanation: string;
}
export type EditableCheckpoint = { questions: EditableQuestion[] } | null;

/** The YAML the build reads, keys in the files' order and only those the question's kind uses. No questions: no Checkpoint. */
export function checkpointYaml(checkpoint: EditableCheckpoint): string | null {
  if (!checkpoint || checkpoint.questions.length === 0) return null;
  const questions = checkpoint.questions.map((q) =>
    q.kind === 'short'
      ? { id: q.id, kind: q.kind, prompt: q.prompt, accepted: q.accepted ?? [], explanation: q.explanation }
      : { id: q.id, kind: q.kind, prompt: q.prompt, options: q.options ?? [], answer: q.kind === 'multiple' ? (Array.isArray(q.answer) ? q.answer : q.answer ? [q.answer] : []) : (Array.isArray(q.answer) ? (q.answer[0] ?? '') : (q.answer ?? '')), explanation: q.explanation },
  );
  return stringifyYaml({ questions }, { lineWidth: 0 });
}

/** A build problem in a writer's words: a Checkpoint's are labelled, with questions counted from 1. */
export function problemText(p: { file: string; message: string }): string {
  if (!p.file.startsWith('checkpoint:')) return p.message;
  const message = p.message.replace(/^questions\.(\d+)(?:\.(\w+))?(?:\.(\d+))?:?\s*/, (_m, q: string, field?: string, n?: string) => `question ${Number(q) + 1}${field ? `, ${field}${n === undefined ? '' : ` ${Number(n) + 1}`}` : ''}: `);
  return `Checkpoint ${message}`;
}

/** The stored YAML for the editor; a file it can't read comes back as its text, so nothing is lost. */
function editableCheckpoint(text: string | null): { checkpoint: EditableCheckpoint; checkpointText?: string } {
  if (text === null) return { checkpoint: null };
  try {
    const parsed = parseYaml(text) as { questions?: unknown } | null;
    if (parsed && Array.isArray(parsed.questions)) {
      const questions = (parsed.questions as Record<string, unknown>[]).map((q) => ({
        ...(q as unknown as EditableQuestion),
        ...(q.kind === 'short' ? { accepted: ((q.accepted as unknown[] | undefined) ?? []).map(String) } : {}),
      }));
      return { checkpoint: { questions } };
    }
  } catch {
    // fall through
  }
  return { checkpoint: null, checkpointText: text };
}
/** The fields the editor writes; the rest (a Path's Level, a Lesson's Lab) keep their values. */
const SEARCH = ['searchTitle', 'searchDescription', 'hideFromSearch'] as const;
const EDITABLE = { path: ['title', 'summary', 'icon', 'modules', ...SEARCH], lesson: ['title', 'summary', 'minutes', ...SEARCH], article: ['title', 'summary', 'cover', 'coverAlt', 'related', ...SEARCH], term: ['title', 'aka', 'definition', 'related', ...SEARCH], lab: ['title', 'summary', 'minutes', 'learn', 'steps'] } as const;
/** Fields that go back to unset when emptied: search overrides, and an Article's cover. */
const CLEARABLE = [...SEARCH, 'cover', 'coverAlt'] as const;
type Kind = keyof typeof EDITABLE;
/** Merges the editor's fields; a search override set empty (or the switch off) is removed, so the page uses its default. */
function mergeFields(fields: Fields, patch: Fields): Fields {
  const out = { ...fields, ...patch };
  for (const k of CLEARABLE) if (out[k] === null || out[k] === '' || out[k] === false) delete out[k];
  return out;
}
/** Uploads (#153): checked by `processUpload`; the request body may be this big. */
export const MAX_IMAGE_BYTES = MAX_UPLOAD_BYTES;
export const MEDIA_TYPES = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', svg: 'image/svg+xml', gif: 'image/gif', avif: 'image/avif' } as Record<string, string>;
export type DeleteError = 'NOT_FOUND' | 'NOT_A_DRAFT' | 'NOT_YOURS' | 'LAB_PACKAGE';

export interface PublishCheck {
  /** What stops the Publish: messages from a production build with these items as Published. */
  errors: string[];
  /** Labs (#152): how many Learners are partway through each Lab being Published. */
  partway?: { title: string; learners: number }[];
  /** Worth a look, but Publish may go ahead. */
  warnings: string[];
  /** For a Path: its Draft Lessons, which can go live in the same Release. */
  companions: { id: number; title: string; url: string }[];
}

/** Preview builds kept at once; each holds its images in a temporary folder. */
const PREVIEW_CACHE = 6;
interface PreviewBuild {
  /** Names the build's image folder in its addresses. */
  key: string;
  preview: Preview;
  mediaDir: string;
}

export class ContentAdmin {
  private readonly previews = new Map<string, Promise<PreviewBuild | null>>();
  private readonly db: Db;
  private readonly clock: Clock;
  private readonly contentDir: string;
  private readonly manifest: ServerManifest;
  readonly media: MediaStore;
  constructor(db: Db, clock: Clock, contentDir: string, manifest: ServerManifest, media?: MediaStore) {
    this.media = media ?? new MediaStore(db, clock, mediaDirFor());
    this.db = db;
    this.clock = clock;
    this.contentDir = contentDir;
    this.manifest = manifest;
  }

  /** Every Path and Lesson with its state and last change, plus the running build's Labs (read-only until they move here). */
  async list(viewerId: string) {
    // Settings (#164) are items too, edited in Settings rather than the Content list.
    const items = (await this.db.select().from(contentItems).orderBy(contentItems.fixture, contentItems.pathSlug, contentItems.slug)).filter((i) => i.kind !== 'setting');
    const ids = items.flatMap((i) => [i.workingRevisionId, i.publishedRevisionId]).filter((x): x is number => x !== null);
    const revs = new Map(
      (ids.length
        ? await this.db
            .select({ id: contentRevisions.id, fields: contentRevisions.fields, publishAt: contentRevisions.publishAt, reviewAskedAt: contentRevisions.reviewAskedAt, reviewAskedBy: contentRevisions.reviewAskedBy, authorId: contentRevisions.authorId, createdAt: contentRevisions.createdAt, publishedAt: contentRevisions.publishedAt, author: users.name })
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
    // Ask for review (#151): who asked, and whether this viewer has commented since.
    const askers = [...new Set([...revs.values()].map((r) => r.reviewAskedBy).filter((x): x is string => Boolean(x)))];
    const askerNames = new Map(askers.length ? (await this.db.select({ id: users.id, name: users.name }).from(users).where(inArray(users.id, askers))).map((u) => [u.id, u.name]) : []);
    const viewerComments = new Map(
      (
        await this.db
          .select({ itemId: contentComments.itemId, last: sql`max(${contentComments.createdAt})`.mapWith(contentComments.createdAt) })
          .from(contentComments)
          .where(eq(contentComments.authorId, viewerId))
          .groupBy(contentComments.itemId)
      ).map((c) => [c.itemId, c.last as Date]),
    );
    const pathTitles = new Map(items.filter((i) => i.kind === 'path').map((i) => [i.slug, String((revs.get(i.workingRevisionId ?? i.publishedRevisionId ?? -1)?.fields as Fields | undefined)?.title ?? i.slug)]));

    const review = (rev: { reviewAskedAt: Date | null; reviewAskedBy: string | null } | undefined, itemId: number) => {
      const at = rev?.reviewAskedAt ?? null;
      const seen = viewerComments.get(itemId);
      return {
        reviewAsked: at !== null,
        reviewAskedAt: at?.toISOString() ?? null,
        reviewAskedBy: at ? (askerNames.get(rev?.reviewAskedBy ?? '') ?? null) : null,
        /** This viewer asked, or has commented since it was asked. */
        reviewedByViewer: at !== null && (rev?.reviewAskedBy === viewerId || (seen !== undefined && seen >= at)),
      };
    };
    const rows = items.map((i) => {
      const latest = revs.get(i.workingRevisionId ?? i.publishedRevisionId ?? -1);
      const title = String((latest?.fields as Fields | undefined)?.title ?? i.slug);
      return {
        id: i.id,
        kind: i.kind as 'path' | 'lesson' | 'article' | 'term' | 'lab',
        slug: i.slug,
        url: urlOf(i),
        title,
        path: i.kind === 'lesson' ? (pathTitles.get(i.pathSlug) ?? i.pathSlug) : null,
        state: i.state,
        hasChanges: i.state !== 'draft' && i.workingRevisionId !== null,
        publishError: i.publishError,
        publishing: publishing.get(i.id) ?? null,
        ...review(i.workingRevisionId ? revs.get(i.workingRevisionId) : undefined, i.id),
        scheduledAt: (i.workingRevisionId ? revs.get(i.workingRevisionId)?.publishAt?.toISOString() : null) ?? null,
        changedAt: (latest?.publishedAt ?? latest?.createdAt ?? i.updatedAt).toISOString() as string | null,
        changedBy: latest?.author ?? (latest?.authorId ? null : 'Imported'),
        mine: i.createdBy === viewerId || (latest?.authorId === viewerId && i.workingRevisionId !== null),
        neverPublished: i.state === 'draft' && i.publishedRevisionId === null,
        createdByViewer: i.createdBy === viewerId,
        fixture: i.fixture,
        readOnly: false,
      };
    });
    return rows;
  }

  /** One item as the editor opens it: its latest words (working, else Published) and its media. */
  async get(id: number) {
    const [item] = await this.db.select().from(contentItems).where(eq(contentItems.id, id));
    if (!item) return null;
    const revId = item.workingRevisionId ?? item.publishedRevisionId;
    const [rev] = revId ? await this.db.select().from(contentRevisions).where(eq(contentRevisions.id, revId)) : [];
    const fields = (rev?.fields ?? {}) as Fields;
    return {
      id: item.id,
      kind: item.kind as Kind,
      slug: item.slug,
      pathSlug: item.pathSlug,
      url: urlOf(item),
      state: item.state,
      hasChanges: item.state !== 'draft' && item.workingRevisionId !== null,
      /** Has been live: changing its address redirects the old one (#158). */
      everPublished: item.publishedRevisionId !== null,
      publishing: await this.publishing(id),
      scheduledAt: (item.workingRevisionId ? rev?.publishAt?.toISOString() : null) ?? null,
      fields: Object.fromEntries(EDITABLE[item.kind as Kind].map((k) => [k, fields[k] ?? (k === 'related' || k === 'aka' ? [] : null)])),
      /** A Lesson's Path title, for its default search title (#157). */
      pathTitle: item.kind === 'lesson' ? await this.pathTitle(item.pathSlug) : null,
      body: rev?.body ?? '',
      ...(item.kind === 'lesson' ? editableCheckpoint(rev?.checkpoint ?? null) : { checkpoint: null }),
      ...(item.kind === 'lab' ? this.labDetails(item.slug, fields) : {}),
      media: Object.entries((rev?.media ?? {}) as Record<string, string>).map(([file, sha256]) => ({ file, sha256 })),
    };
  }

  /**
   * A Lab's package as the running code has it (#152): Board, tools, whether it's there at all, and
   * its Steps in package order with their text (the Revision's, else the package's own).
   */
  private labDetails(slug: string, fields: Fields) {
    const lab = filesSource(this.contentDir, 'test').labs(new Problems()).find((l) => l.slug === slug);
    const fromFiles = lab ? labTextOf(lab) : null;
    const saved = new Map(((fields.steps as LabStepText[] | undefined) ?? []).map((st) => [st.slug, st]));
    const filed = new Map(((fromFiles?.fields.steps as LabStepText[] | undefined) ?? []).map((st) => [st.slug, st]));
    const fm = lab ? ((splitFrontmatter(lab.doc.text)?.data ?? {}) as Fields) : {};
    return {
      access: (fields.access ?? fm.access ?? 'free') as 'free' | 'paid',
      labPackage: lab ? { present: true, board: String(fm.board ?? ''), tools: Array.isArray(fm.tools) ? fm.tools.map(String) : [] } : { present: false, board: '', tools: [] as string[] },
      steps: (lab ? packageSteps(lab) : []).map(({ slug: s }) => saved.get(s) ?? filed.get(s) ?? { slug: s, title: '', hints: [], body: '' }),
    };
  }

  private async pathTitle(slug: string): Promise<string> {
    const [path] = await this.db.select().from(contentItems).where(and(eq(contentItems.kind, 'path'), eq(contentItems.slug, slug)));
    const revId = path?.workingRevisionId ?? path?.publishedRevisionId;
    const [rev] = revId ? await this.db.select({ fields: contentRevisions.fields }).from(contentRevisions).where(eq(contentRevisions.id, revId)) : [];
    return String((rev?.fields as Fields | undefined)?.title ?? slug);
  }

  private async publishing(id: number) {
    const [row] = await this.db
      .select({ status: releases.status })
      .from(releaseItems)
      .innerJoin(releases, eq(releases.id, releaseItems.releaseId))
      .where(and(eq(releaseItems.itemId, id), inArray(releases.status, ['pending', 'building'])));
    return row?.status ?? null;
  }

  /**
   * Autosave: the editor's words go into the item's working Revision (made from the Published one
   * the first time). The live page doesn't change until Publish. Refused while the item is in a
   * Release that hasn't gone live, since a failed Release puts the working Revision back.
   */
  async save(
    id: number,
    input: { body?: string | undefined; fields?: Record<string, unknown> | undefined; media?: Record<string, string> | undefined; checkpoint?: EditableCheckpoint | undefined },
    actorId: string,
  ): Promise<{ revisionId: number } | SaveError> {
    return this.db.transaction(async (tx) => {
      const [item] = await tx.select().from(contentItems).where(eq(contentItems.id, id)).for('update');
      if (!item) return 'NOT_FOUND';
      if (item.state === 'retired') return 'RETIRED';
      if (await this.publishing(id)) return 'PUBLISHING';
      if (input.checkpoint !== undefined && item.kind !== 'lesson') return 'NOT_A_LESSON';
      const checkpoint = input.checkpoint === undefined ? {} : { checkpoint: checkpointYaml(input.checkpoint) };
      const now = this.clock.now();
      const allowed = EDITABLE[item.kind as Kind] as readonly string[];
      const patch = Object.fromEntries(Object.entries(input.fields ?? {}).filter(([k]) => allowed.includes(k)));
      // A Lab's Steps are the package's (#152): text for its Steps only, in its order; none added, removed or moved.
      if (item.kind === 'lab' && Array.isArray(patch.steps)) {
        const known = this.labDetails(item.slug, {}).steps.map((st) => st.slug);
        const given = new Map((patch.steps as LabStepText[]).map((st) => [st.slug, st]));
        patch.steps = known.flatMap((slug) => {
          const st = given.get(slug);
          return st ? [{ slug, title: String(st.title), hints: (st.hints ?? []).map(String).filter(Boolean), body: String(st.body ?? '') }] : [];
        });
      }
      if (item.workingRevisionId) {
        const [rev] = await tx.select().from(contentRevisions).where(eq(contentRevisions.id, item.workingRevisionId));
        await tx
          .update(contentRevisions)
          .set({ fields: mergeFields(rev!.fields as Fields, patch), ...(input.body === undefined ? {} : { body: input.body }), ...checkpoint, media: { ...(rev!.media as Record<string, string>), ...input.media }, authorId: actorId, createdAt: now })
          .where(eq(contentRevisions.id, item.workingRevisionId));
        await tx.update(contentItems).set({ updatedAt: now }).where(eq(contentItems.id, id));
        return { revisionId: item.workingRevisionId };
      }
      const [base] = item.publishedRevisionId ? await tx.select().from(contentRevisions).where(eq(contentRevisions.id, item.publishedRevisionId)) : [];
      const [rev] = await tx
        .insert(contentRevisions)
        .values({
          itemId: id,
          status: 'working',
          fields: mergeFields((base?.fields ?? {}) as Fields, patch),
          body: input.body ?? base?.body ?? '',
          checkpoint: base?.checkpoint ?? null,
          ...checkpoint,
          media: { ...((base?.media ?? {}) as Record<string, string>), ...input.media },
          authorId: actorId,
          createdAt: now,
        })
        .returning();
      await tx.update(contentItems).set({ workingRevisionId: rev!.id, publishError: null, updatedAt: now }).where(eq(contentItems.id, id));
      return { revisionId: rev!.id };
    });
  }

  /** Uploads an image to the media library and puts it next to the item (#153). */
  async addImage(id: number, name: string, bytes: Uint8Array, actorId: string): Promise<{ file: string; sha256: string; alt: string } | SaveError | UploadError | 'NO_SUCH_IMAGE'> {
    if (!(await this.get(id))) return 'NOT_FOUND';
    const stored = await this.media.upload(bytes, name, actorId);
    if (typeof stored === 'string') return stored;
    return this.attach(id, stored.sha256, actorId);
  }

  /**
   * Puts a library image next to the item under a file name of its own, for a figure to use, and
   * returns its default alt text to suggest. Each figure keeps its own alt text.
   */
  async attach(id: number, sha256: string, actorId: string): Promise<{ file: string; sha256: string; alt: string } | SaveError | 'NO_SUCH_IMAGE'> {
    const current = await this.get(id);
    if (!current) return 'NOT_FOUND';
    const info = await this.media.info(sha256);
    if (!info) return 'NO_SUCH_IMAGE';
    const already = current.media.find((m) => m.sha256 === sha256);
    if (already) return { file: already.file, sha256, alt: info.alt };
    const ext = info.type === 'jpg' ? 'jpg' : info.type;
    const stem = slugify(info.filename.replace(/\.[a-z0-9]+$/i, '')) || 'image';
    const taken = new Set(current.media.map((m) => m.file));
    let file = `${stem}.${ext}`;
    for (let n = 2; taken.has(file); n++) file = `${stem}-${n}.${ext}`;
    const saved = await this.save(id, { media: { [file]: sha256 } }, actorId);
    return typeof saved === 'string' ? saved : { file, sha256, alt: info.alt };
  }

  /** An image's bytes, for the editor (staff only: Draft images have no public address). */
  async image(sha256: string) {
    return this.media.read(sha256);
  }

  /** Link search: Paths, Lessons and Labs by title or address, as the references the build checks. */
  async links(query: string) {
    const q = query.trim().toLowerCase();
    const items = await this.list('');
    return items
      .filter((i) => i.state !== 'retired' && (!q || i.title.toLowerCase().includes(q) || i.slug.includes(q)))
      .slice(0, 20)
      .map((i) => ({
        ref: i.kind === 'path' ? `path:${i.slug}` : i.kind === 'lab' ? `lab:${i.slug}` : i.kind === 'article' ? `article:${i.slug}` : i.kind === 'term' ? `term:${i.slug}` : `lesson:${i.url.split('/')[2]}/${i.slug}`,
        title: i.title,
        kind: i.kind,
        path: i.path,
        state: i.state,
      }));
  }

  /**
   * Exact preview (#146): the item built exactly as Publish would build it now (its working
   * Revision over everything else as it is), or the problems that would stop the Publish.
   * Builds are cached until any content changes.
   */
  async preview(id: number): Promise<PreviewBuild | null> {
    const [[item], stamp] = await Promise.all([
      this.db.select().from(contentItems).where(eq(contentItems.id, id)),
      this.db.execute(sql`select coalesce(max(updated_at)::text, '') || ':' || count(*) as stamp from content_items`),
    ]);
    if (!item) return null;
    const cacheKey = `${id}:${String((stamp.rows[0] as { stamp: string }).stamp)}`;
    let build = this.previews.get(cacheKey);
    if (!build) {
      build = this.buildPreview(item).catch((e: unknown) => {
        this.previews.delete(cacheKey);
        throw e;
      });
      this.previews.set(cacheKey, build);
      while (this.previews.size > PREVIEW_CACHE) {
        const [oldest, old] = this.previews.entries().next().value!;
        this.previews.delete(oldest);
        void old.then((b) => b && rmSync(b.mediaDir, { recursive: true, force: true })).catch(() => undefined);
      }
    }
    return build;
  }

  /** The folder holding a preview build's images, by its key. */
  async previewMedia(key: string): Promise<string | null> {
    for (const build of this.previews.values()) {
      const b = await build.catch(() => null);
      if (b?.key === key) return b.mediaDir;
    }
    return null;
  }

  private async buildPreview(item: typeof contentItems.$inferSelect): Promise<PreviewBuild> {
    const overlay: Overlay = new Map();
    if (item.workingRevisionId) overlay.set(item.id, { revisionId: item.workingRevisionId, state: item.state === 'draft' ? 'published' : item.state });
    const set = item.fixture ? 'test' : 'production';
    const key = randomBytes(12).toString('hex');
    const mediaDir = mkdtempSync(join(tmpdir(), 'hwdojo-preview-'));
    const title = String(((await this.get(item.id))?.fields.title as string | null) ?? item.slug);
    try {
      const built = await buildContent({ contentDir: this.contentDir, contentSet: set, media: { dir: mediaDir, urlPrefix: `/api/admin/content/preview-media/${key}` }, source: await postgresSource(this.db, this.contentDir, set, overlay) });
      const path = built.content.paths.find((p) => p.slug === (item.kind === 'path' ? item.slug : item.pathSlug));
      if (item.kind === 'path' && path) return { key, mediaDir, preview: { kind: 'path', path } };
      const lesson = built.content.lessons.find((l) => l.pathSlug === item.pathSlug && l.slug === item.slug);
      if (item.kind === 'lesson' && lesson) return { key, mediaDir, preview: { kind: 'lesson', lesson, path } };
      const article = built.content.articles.find((a) => a.slug === item.slug);
      if (item.kind === 'article' && article) return { key, mediaDir, preview: { kind: 'article', article } };
      const term = built.content.terms.find((t) => t.slug === item.slug);
      if (item.kind === 'term' && term) return { key, mediaDir, preview: { kind: 'term', term } };
      const lab = built.content.labs.find((l) => l.slug === item.slug);
      if (item.kind === 'lab' && lab) return { key, mediaDir, preview: { kind: 'lab', lab } };
      return { key, mediaDir, preview: { kind: 'problems', title, problems: ['This page isn’t part of the site build: its Path may be a Draft or Retired.'] } };
    } catch (e) {
      if (!(e instanceof ContentBuildError)) throw e;
      return { key, mediaDir, preview: { kind: 'problems', title, problems: [...new Set(e.problems.filter((p) => p.severity === 'error').map(problemText))] } };
    }
  }

  /** Starts a Draft Path or Lesson; its words come with the editor (#145). */
  async createDraft(input: { kind: 'path' | 'lesson' | 'article' | 'term'; title: string; pathSlug?: string | undefined; slug?: string | undefined }, actorId: string): Promise<{ id: number; url: string } | CreateError> {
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
      const fields: Fields = input.kind === 'path' ? { title, level: 'CHH', summary: '', modules: [] } : input.kind === 'article' ? { title, summary: '', related: [] } : input.kind === 'term' ? { title, aka: [], definition: '', related: [] } : { title, summary: '', minutes: 5 };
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
    // A Lab comes from its Lab package in git (#152): it goes when the package does.
    if (item.kind === 'lab') return 'LAB_PACKAGE';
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
  /** What a Publish of these items would meet (see publishCheck). */
  check(itemIds: number[]): Promise<PublishCheck> {
    return publishCheck(this.db, this.contentDir, itemIds);
  }
}

/**
 * Checks a Publish before it's made: a production build with these items as Published. Errors
 * block; warnings don't. Also used when a scheduled Publish runs (#150).
 */
export async function publishCheck(db: Db, contentDir: string, itemIds: number[]): Promise<PublishCheck> {
  const items = itemIds.length ? await db.select().from(contentItems).where(inArray(contentItems.id, itemIds)) : [];
  const overlay: Overlay = new Map();
  for (const i of items) if (i.workingRevisionId) overlay.set(i.id, { revisionId: i.workingRevisionId, state: i.state === 'draft' ? 'published' : i.state });

  const errors: string[] = [];
  // Links from these items to pages that are still Drafts: they don't block, they show as plain text.
  const draftLinks: string[] = [];
  const keyOf = (i: (typeof items)[number]) => (i.kind === 'path' ? `path:${i.slug}` : i.kind === 'lesson' ? `lesson:${i.pathSlug}/${i.slug}` : `${i.kind}:${i.slug}`);
  const checkedFiles = new Set(items.map(keyOf));
  const noteDraftLinks = (problems: readonly { file: string; message: string; severity?: string }[]) => {
    for (const p of problems) if (p.severity !== 'error' && checkedFiles.has(p.file) && /is a Draft/.test(p.message)) draftLinks.push(p.message);
  };
  // A Lab can't go live before its Lab package ships in a code Release (#152).
  for (const i of items) if (i.kind === 'lab' && !hasPackage(contentDir, i.slug)) errors.push(`The Lab “${i.slug}” has no Lab package in the running code yet: it can be Published once its package ships in a code Release.`);
  const media = mkdtempSync(join(tmpdir(), 'hwdojo-publish-check-'));
  let built: Awaited<ReturnType<typeof buildContent>> | null = null;
  try {
    // Fixtures are only ever built in the test set, so a Fixture is checked there.
    const set = items.some((i) => i.fixture) ? 'test' : 'production';
    built = await buildContent({ contentDir, contentSet: set, media: { dir: media, urlPrefix: '/media' }, source: await postgresSource(db, contentDir, set, overlay) });
  } catch (e) {
    if (!(e instanceof ContentBuildError)) throw e;
    for (const p of e.problems.filter((x) => x.severity === 'error')) errors.push(problemText(p));
    noteDraftLinks(e.problems);
  } finally {
    rmSync(media, { recursive: true, force: true });
  }
  if (built) noteDraftLinks(built.warnings);
  if (built) {
    const publicModel = JSON.stringify(built.content);
    for (const secret of secretsOf(built.manifest)) if (secret.text.trim().length >= 12 && publicModel.includes(secret.text)) errors.push(`Server-only material would be public: ${secret.label}`);
  }

  // Search-result warnings (#157), from what the pages will actually show: overrides, else defaults.
  const warnings: string[] = [...new Set(draftLinks)];
  const pages = [
    ...(built?.content.paths ?? []).map((p) => ({ key: `path:${p.slug}`, title: p.title, search: p.search })),
    ...(built?.content.lessons ?? []).map((l) => ({ key: `lesson:${l.pathSlug}/${l.slug}`, title: l.title, search: l.search })),
    ...(built?.content.articles ?? []).map((a) => ({ key: `article:${a.slug}`, title: a.title, search: a.search })),
    ...(built?.content.terms ?? []).map((t) => ({ key: `term:${t.slug}`, title: t.title, search: t.search })),
  ];
  const revIds = items.map((i) => i.workingRevisionId).filter((x): x is number => x !== null);
  const revs = new Map((revIds.length ? await db.select().from(contentRevisions).where(inArray(contentRevisions.id, revIds)) : []).map((r) => [r.id, r]));
  for (const item of items) {
    const rev = item.workingRevisionId ? revs.get(item.workingRevisionId) : undefined;
    if (!rev) continue;
    const key = item.kind === 'path' ? `path:${item.slug}` : item.kind === 'article' || item.kind === 'term' ? `${item.kind}:${item.slug}` : `lesson:${item.pathSlug}/${item.slug}`;
    const f = rev.fields as Fields;
    const name = String(f.title ?? item.slug);
    // Without a build (it failed), judge from the fields themselves.
    const search = pages.find((p) => p.key === key)?.search ?? { title: String(f.searchTitle ?? defaultSearchTitle(name, item.kind === 'lesson' ? item.pathSlug : undefined)), description: String(f.searchDescription ?? f.summary ?? f.definition ?? ''), hidden: Boolean(f.hideFromSearch) };
    if (search.title.length > SEARCH_LIMITS.title) warnings.push(`“${name}”: the search title (“${search.title}”) is over ${SEARCH_LIMITS.title} characters, so Google will cut it off`);
    if (search.description.length > SEARCH_LIMITS.description) warnings.push(`“${name}”: the search description is over ${SEARCH_LIMITS.description} characters, so Google will cut it off`);
    if (search.description.length > 0 && search.description.length < SEARCH_LIMITS.thinDescription) warnings.push(`“${name}”: the search description is under ${SEARCH_LIMITS.thinDescription} characters, which makes a thin search result`);
    if (pages.some((p) => p.key !== key && p.search.title === search.title)) warnings.push(`“${name}”: another page has the same search title (“${search.title}”)`);
  }

  // A Path's Draft Lessons, offered to go live with it.
  const companions: PublishCheck['companions'] = [];
  for (const path of items.filter((i) => i.kind === 'path')) {
    const drafts = await db.select().from(contentItems).where(and(eq(contentItems.kind, 'lesson'), eq(contentItems.pathSlug, path.slug), eq(contentItems.state, 'draft')));
    for (const d of drafts) {
      if (itemIds.includes(d.id) || !d.workingRevisionId) continue;
      const [rev] = await db.select({ fields: contentRevisions.fields }).from(contentRevisions).where(eq(contentRevisions.id, d.workingRevisionId));
      companions.push({ id: d.id, title: String((rev?.fields as Fields | undefined)?.title ?? d.slug), url: urlOf(d) });
    }
  }
  const partway: NonNullable<PublishCheck['partway']> = [];
  for (const lab of items.filter((i) => i.kind === 'lab')) {
    const [row] = await db.select({ n: sql<number>`count(distinct ${itemProgress.userId})::int` }).from(itemProgress).where(and(eq(itemProgress.kind, 'lab'), eq(itemProgress.item, lab.slug), eq(itemProgress.state, 'in_progress')));
    const rev = lab.workingRevisionId ? revs.get(lab.workingRevisionId) : undefined;
    partway.push({ title: String((rev?.fields as Fields | undefined)?.title ?? lab.slug), learners: row?.n ?? 0 });
  }
  return { errors: [...new Set(errors)], warnings, companions, ...(partway.length ? { partway } : {}) };
}
