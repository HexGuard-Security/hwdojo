import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { type ContentSet, type ContentSource, type SourceArticle, filesSource, LEVELS, Problems, rootPathsRetired, type SourceLesson, type SourceMedia, type SourcePath, splitFrontmatter } from '@hwdojo/content';
import { and, asc, eq, inArray, isNotNull, max, sql } from 'drizzle-orm';
import { parse, stringify } from 'yaml';
import type { Db } from '../db.ts';
import { contentItems, contentRevisions, publishedUrls, redirects, releaseItems, users } from '../schema.ts';
import { labTextOf, labWithText } from './labs.ts';
import { urlOf } from './moves.ts';
import { MediaStore, mediaDirFor, type MediaType, sniff } from './media.ts';
import { sitePagesYaml } from './site-pages.ts';

/**
 * Paths and Lessons in Postgres (ADR 0009; spec #139, ticket #142). An item's words are in
 * Revisions; the build reads the current Published Revision, and outside production also a
 * Draft's working Revision. A Published item's unpublished changes are never built.
 */

type Item = typeof contentItems.$inferSelect;
type Revision = typeof contentRevisions.$inferSelect;
type Fields = Record<string, unknown>;

/** JSON with object keys sorted, so values compare equal whatever order jsonb stored them in. */
export const stable = (v: unknown): string =>
  JSON.stringify(v, (_k, x: unknown) => (x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => (a < b ? -1 : 1))) : x));

/** The document the build reads: the Revision's fields as frontmatter, with the item's state as its status. */
const documentOf = (state: string, rev: Revision) => `---\n${stringify({ ...(rev.fields as Fields), status: state })}---\n${rev.body}`;

/**
 * Which Revision a build of `set` reads for an item, or null when the item stays out of it.
 * Drafts are built only when they're Fixtures (outside production), which exist to exercise Draft
 * handling on staging; real Drafts are never built anywhere and are seen in the admin's preview
 * (#146), so an unfinished one can't break a Release.
 */
function revisionFor(item: Item, revisions: Map<number, Revision>, set: ContentSet): Revision | null {
  // Fixtures exist for the test suites only: never built on staging or production.
  if (item.fixture && set !== 'test') return null;
  if (item.state === 'draft') return set === 'production' || !item.fixture || !item.workingRevisionId ? null : (revisions.get(item.workingRevisionId) ?? null);
  return item.publishedRevisionId ? (revisions.get(item.publishedRevisionId) ?? null) : null;
}

/**
 * A ContentSource over Postgres: Paths, Lessons, the catalogue, Articles, Glossary terms, Labs'
 * text, redirects, pricing, the Site notice and the site pages' search fields. From git it still
 * reads the Lab packages (with their text for a Lab or Step not in Postgres yet) and
 * published-urls.txt, added to the addresses in Postgres. The build reads the legal pages from git.
 * Media is written to a fresh folder per build so relative image references resolve as before.
 */
/**
 * A dry run of Publish (#144): items as if `revisionId` were their Published Revision and `state`
 * their state, so Publish can check a production build before anything changes.
 */
export type Overlay = Map<number, { revisionId: number; state: string }>;

export async function postgresSource(db: Db, contentDir: string, set: ContentSet, overlay: Overlay = new Map()): Promise<ContentSource> {
  const files = filesSource(contentDir, set);
  const items = (await db.select().from(contentItems).orderBy(asc(contentItems.fixture), asc(contentItems.pathSlug), asc(contentItems.slug))).map((item) => {
    const o = overlay.get(item.id);
    return o ? { ...item, state: o.state, publishedRevisionId: o.revisionId } : item;
  });
  const ids = [...new Set(items.flatMap((i) => [i.publishedRevisionId, i.workingRevisionId]).filter((id): id is number => id !== null))];
  const revisions = new Map((ids.length ? await db.select().from(contentRevisions).where(inArray(contentRevisions.id, ids)) : []).map((r) => [r.id, r]));
  const hashes = [...new Set([...revisions.values()].flatMap((r) => Object.values(r.media)))];
  // Originals from the media library's disk store (#153); a build only ever copies what its Revisions use.
  const bytes = await new MediaStore(db, { now: () => new Date() }, mediaDirFor()).readMany(hashes);

  const mediaRoot = mkdtempSync(join(tmpdir(), 'hwdojo-content-media-'));
  const mediaOf = (name: string, rev: Revision): SourceMedia => {
    const dir = join(mediaRoot, name);
    mkdirSync(dir, { recursive: true });
    const out: string[] = [];
    for (const [file, hash] of Object.entries(rev.media)) {
      const data = bytes.get(hash);
      if (!data) throw new Error(`content media ${hash} (${name}/${file}) is missing`);
      writeFileSync(join(dir, file), data);
      out.push(join(dir, file));
    }
    return { dir, files: out.sort() };
  };

  const paths: SourcePath[] = [];
  for (const path of items.filter((i) => i.kind === 'path')) {
    const rev = revisionFor(path, revisions, set);
    if (!rev) {
      // A Draft Path a production build leaves out: it and its Lessons still exist, as Drafts.
      const lessonSlugs = items.filter((i) => i.kind === 'lesson' && i.pathSlug === path.slug).map((i) => i.slug);
      paths.push({ slug: path.slug, withheld: true, doc: { name: `path:${path.slug}`, text: '' }, lessons: [], otherLessons: lessonSlugs, media: { dir: mediaRoot, files: [] }, updatedAt: null });
      continue;
    }
    const lessons: SourceLesson[] = [];
    const otherLessons: string[] = [];
    for (const lesson of items.filter((i) => i.kind === 'lesson' && i.pathSlug === path.slug)) {
      const lrev = revisionFor(lesson, revisions, set);
      if (!lrev) {
        otherLessons.push(lesson.slug);
        continue;
      }
      lessons.push({
        slug: lesson.slug,
        doc: { name: `lesson:${path.slug}/${lesson.slug}`, text: documentOf(lesson.state, lrev) },
        checkpoint: lrev.checkpoint === null ? null : { name: `checkpoint:${path.slug}/${lesson.slug}`, text: lrev.checkpoint },
        media: mediaOf(`${path.slug}/${lesson.slug}`, lrev),
        updatedAt: lrev.contentUpdatedAt?.toISOString() ?? null,
      });
    }
    paths.push({
      slug: path.slug,
      doc: { name: `path:${path.slug}`, text: documentOf(path.state, rev) },
      lessons,
      otherLessons,
      media: mediaOf(path.slug, rev),
      updatedAt: rev.contentUpdatedAt?.toISOString() ?? null,
    });
  }

  // Articles (#155): the byline is the writer's public author name (never an email), and the date
  // is the first Publish. A Draft left out of this build is handed over as a bare stub (no words),
  // so a link to it reads "is a Draft" rather than "does not exist".
  const articleItems = items.filter((i) => i.kind === 'article');
  const creators = [...new Set(articleItems.map((i) => i.createdBy).filter((x): x is string => Boolean(x)))];
  const authorNames = new Map(creators.length ? (await db.select({ id: users.id, authorName: users.authorName }).from(users).where(inArray(users.id, creators))).map((u) => [u.id, u.authorName]) : []);
  const firstPublished = new Map(
    articleItems.length
      ? (
          await db
            .select({ itemId: contentRevisions.itemId, at: sql`min(${contentRevisions.publishedAt})`.mapWith(contentRevisions.publishedAt) })
            .from(contentRevisions)
            .where(and(inArray(contentRevisions.itemId, articleItems.map((i) => i.id)), isNotNull(contentRevisions.publishedAt)))
            .groupBy(contentRevisions.itemId)
        ).map((r) => [r.itemId, r.at as Date | null])
      : [],
  );
  const articles: SourceArticle[] = [];
  for (const article of articleItems) {
    const rev = revisionFor(article, revisions, set);
    if (!rev) {
      articles.push({ slug: article.slug, withheld: true, doc: { name: `article:${article.slug}`, text: '' }, media: { dir: mediaRoot, files: [] }, updatedAt: null });
      continue;
    }
    const fields = { ...(rev.fields as Fields) };
    const author = (article.createdBy ? authorNames.get(article.createdBy) : null)?.trim();
    if (author) fields.author = author;
    const first = firstPublished.get(article.id);
    if (!fields.published && first && article.state !== 'draft') fields.published = first.toISOString();
    articles.push({
      slug: article.slug,
      doc: { name: `article:${article.slug}`, text: `---\n${stringify({ ...fields, status: article.state })}---\n${rev.body}` },
      media: mediaOf(`articles/${article.slug}`, rev),
      updatedAt: rev.contentUpdatedAt?.toISOString() ?? null,
    });
  }

  // Glossary terms (#156): as Articles, without byline or date.
  const terms: SourceArticle[] = [];
  for (const term of items.filter((i) => i.kind === 'term')) {
    const rev = revisionFor(term, revisions, set);
    if (!rev) {
      terms.push({ slug: term.slug, withheld: true, doc: { name: `term:${term.slug}`, text: '' }, media: { dir: mediaRoot, files: [] }, updatedAt: null });
      continue;
    }
    terms.push({
      slug: term.slug,
      doc: { name: `term:${term.slug}`, text: documentOf(term.state, rev) },
      media: mediaOf(`glossary/${term.slug}`, rev),
      updatedAt: rev.contentUpdatedAt?.toISOString() ?? null,
    });
  }

  // The catalogue: listed Paths by Level, in catalogue order.
  const catalogue = Object.fromEntries(LEVELS.map((l) => [l, [] as string[]]));
  // Retired Paths leave the catalogue (retiring in the admin can't edit it, #144).
  for (const path of items.filter((i) => i.kind === 'path' && i.position !== null && i.state !== 'retired').sort((a, b) => (a.position ?? 0) - (b.position ?? 0))) {
    const rev = revisionFor(path, revisions, set);
    const level = rev ? (rev.fields as Fields).level : null;
    if (typeof level === 'string' && level in catalogue) catalogue[level]!.push(path.slug);
  }

  const sitePagesText = await sitePagesYaml(db);
  const redirectRows = await db.select({ from: redirects.from, to: redirects.to }).from(redirects).orderBy(asc(redirects.from));
  const liveRows = await db.select({ url: publishedUrls.url }).from(publishedUrls);

  return {
    catalogues: () => [{ name: 'catalogue', text: stringify(catalogue) }],
    paths: () => paths,
    articles: () => articles,
    // The Site notice (#165): the setting's Published Revision, if one was ever set.
    siteNotice: () => {
      const item = items.find((i) => i.kind === 'setting' && i.slug === 'site-notice');
      const rev = item?.publishedRevisionId ? revisions.get(item.publishedRevisionId) : undefined;
      return rev ? { name: 'settings:site-notice', text: stringify(rev.fields) } : null;
    },
    terms: () => terms,
    // Labs (#152): the package from git, the text from Postgres.
    labs: (problems) =>
      files.labs(problems).flatMap((lab) => {
        const item = items.find((i) => i.kind === 'lab' && i.slug === lab.slug);
        // A package that hasn't been imported yet is a Draft until it is.
        if (!item) return [labWithText(lab, 'draft', {}, splitFrontmatter(lab.doc.text)?.body ?? '')];
        const rev = revisionFor(item, revisions, set);
        if (!rev) {
          // A real Draft isn't built anywhere; its package still exists, so Paths can name it as a Draft.
          return [labWithText(lab, 'draft', {}, splitFrontmatter(lab.doc.text)?.body ?? '')];
        }
        return [{ ...labWithText(lab, item.state, rev.fields as Fields, rev.body), updatedAt: rev.contentUpdatedAt?.toISOString() ?? null }];
      }),
    // Pass prices and checkout open/closed (#164): the setting's Published Revision, never the file.
    pricing: () => {
      const setting = (fixture: boolean) => items.find((i) => i.kind === 'setting' && i.slug === 'pricing' && i.fixture === fixture);
      const item = (set === 'test' ? setting(true) : undefined) ?? setting(false);
      const rev = item ? (item.publishedRevisionId ? revisions.get(item.publishedRevisionId) : undefined) : undefined;
      return rev ? { name: 'settings:pricing', text: stringify(rev.fields) } : null;
    },
    // Redirects live in Postgres (#158); every address that has been live must stay live or redirect.
    redirects: () => ({ name: 'redirects', text: stringify(redirectRows.map((r) => ({ from: r.from, to: r.to }))) }),
    sitePages: () => ({ name: 'site-pages', text: sitePagesText }),
    publishedUrls: () => [...new Set([...files.publishedUrls(), ...liveRows.map((r) => r.url)])].sort(),
  };
}

/**
 * Why a build that will be released must not start: the source has no pricing. buildContent would
 * put an empty placeholder with checkout closed in its place. Null when there are prices.
 */
export function missingPricing(source: Pick<ContentSource, 'pricing'>): string | null {
  if (source.pricing()) return null;
  return 'No Published prices were found in Postgres, so nothing was built. The import (import-cli.ts) sets them the first time; it leaves a pricing setting that already exists alone, even one with no Published Revision.';
}

export interface ImportReport {
  imported: number;
  skipped: number;
  /** Fixture items brought back in line with their files (they stay files by design). */
  fixturesSynced: number;
  /** Fixture items removed because this set has none (staging, production): they were the suites' content. */
  fixturesRemoved?: number;
  /** Items whose files differ from what's in Postgres: content is edited in the admin now, so git edits aren't taken. */
  differs: string[];
  /** Redirects from content/redirects.yaml not yet in Postgres (#158); those already there are left alone. */
  redirects: number;
}

/**
 * The one-time import (ticket #142): Paths, Lessons, their Checkpoints and media, and the
 * catalogue order, from the content files into Postgres, unchanged. Items already in the
 * database are left alone, so running it again changes nothing. Draft items get a working
 * Revision; Published and Retired ones a Published Revision dated like their git history.
 */
export async function importContent(db: Db, contentDir: string, set: ContentSet, now: Date): Promise<ImportReport> {
  const problems = new Problems();
  const retired = rootPathsRetired(contentDir);
  const source = filesSource(contentDir, set, { rootPathsRetired: retired });
  const sourcePaths = source.paths(problems);
  const sourceArticles = source.articles?.(problems) ?? [];
  const sourceTerms = source.terms?.(problems) ?? [];
  const sourceLabs = source.labs(problems);
  const catalogues = source.catalogues(problems);
  if (problems.errors.length) throw new Error(`content files have problems:\n${problems.errors.map((p) => `${p.file}: ${p.message}`).join('\n')}`);

  const order = new Map<string, number>();
  for (const doc of catalogues) {
    const parsed = (parse(doc.text) ?? {}) as Record<string, string[] | undefined>;
    for (const level of LEVELS) for (const slug of parsed[level] ?? []) if (!order.has(slug)) order.set(slug, order.size);
  }

  const report: ImportReport = { imported: 0, skipped: 0, fixturesSynced: 0, differs: [], redirects: 0 };
  const redirectDoc = source.redirects();
  const fileRedirects = redirectDoc ? ((parse(redirectDoc.text) ?? []) as { from?: unknown; to?: unknown }[]).filter((r) => typeof r?.from === 'string' && typeof r?.to === 'string') : [];
  const fileUrls = source.publishedUrls();
  await db.transaction(async (tx) => {
    const saveMedia = async (media: SourceMedia) => {
      const out: Record<string, string> = {};
      for (const file of media.files) {
        const data = readFileSync(file);
        const ext = basename(file).split('.').pop()?.toLowerCase() === 'jpeg' ? 'jpg' : basename(file).split('.').pop()?.toLowerCase();
        const type = (sniff(data) ?? ext) as MediaType;
        out[basename(file)] = await new MediaStore(tx as unknown as Db, { now: () => now }, mediaDirFor()).put(data, { filename: basename(file), type });
      }
      return out;
    };
    const importItem = async (kind: 'path' | 'lesson' | 'article' | 'term' | 'lab', pathSlug: string, slug: string, docText: string, extra: { checkpoint: string | null; media: SourceMedia; updatedAt: string | null; fixture: boolean; position: number | null }) => {
      const split = splitFrontmatter(docText);
      if (!split) throw new Error(`${kind} ${pathSlug}/${slug} has no frontmatter`);
      const { status, ...fields } = split.data as Fields & { status: string };
      const [existing] = await tx
        .select()
        .from(contentItems)
        .where(and(eq(contentItems.kind, kind), eq(contentItems.pathSlug, pathSlug), eq(contentItems.slug, slug)));
      if (existing) {
        report.skipped += 1;
        const currentId = existing.workingRevisionId ?? existing.publishedRevisionId;
        const [current] = currentId ? await tx.select().from(contentRevisions).where(eq(contentRevisions.id, currentId)) : [];
        const media = await saveMedia(extra.media);
        const same =
          current !== undefined &&
          existing.state === status &&
          stable(current.fields) === stable(fields) &&
          current.body === split.body &&
          current.checkpoint === extra.checkpoint &&
          stable(current.media) === stable(media);
        // A real content file now owns a slug a Fixture used to have (a renamed Fixture): the item
        // becomes real, with the file's state and text, and is no longer built as a Fixture.
        if (existing.fixture && !extra.fixture) {
          const published = status !== 'draft';
          const [rev] = await tx
            .insert(contentRevisions)
            .values({ itemId: existing.id, status: published ? 'published' : 'working', fields, body: split.body, checkpoint: extra.checkpoint, media, note: 'Imported from the content files (was a Fixture)', contentUpdatedAt: extra.updatedAt ? new Date(extra.updatedAt) : null, publishedAt: published ? now : null })
            .returning({ id: contentRevisions.id });
          await tx
            .update(contentItems)
            .set({ fixture: false, state: status, position: extra.position, ...(published ? { publishedRevisionId: rev!.id, workingRevisionId: null } : { publishedRevisionId: null, workingRevisionId: rev!.id }), updatedAt: now })
            .where(eq(contentItems.id, existing.id));
          report.skipped -= 1;
          report.imported += 1;
          return;
        }
        // catalogue.yaml owns the Path order (the admin can't edit it): a Path imported before it
        // was listed, or listed in a new place, takes its position from the file on every run.
        if (kind === 'path' && (!retired || existing.fixture) && existing.position !== extra.position) {
          await tx.update(contentItems).set({ position: extra.position }).where(eq(contentItems.id, existing.id));
        }
        if (same) return;
        if (!existing.fixture) {
          report.differs.push(urlOf({ kind, pathSlug, slug }));
          return;
        }
        // Fixtures follow their files: a new Published (or working, for a Draft) Revision.
        const published = status !== 'draft';
        const [rev] = await tx
          .insert(contentRevisions)
          .values({ itemId: existing.id, status: published ? 'published' : 'working', fields, body: split.body, checkpoint: extra.checkpoint, media, note: 'Synced from the fixture files', contentUpdatedAt: extra.updatedAt ? new Date(extra.updatedAt) : null, publishedAt: published ? now : null })
          .returning({ id: contentRevisions.id });
        await tx
          .update(contentItems)
          .set({ state: status, position: extra.position, ...(published ? { publishedRevisionId: rev!.id, workingRevisionId: null } : { workingRevisionId: rev!.id }), updatedAt: now })
          .where(eq(contentItems.id, existing.id));
        report.fixturesSynced += 1;
        return;
      }
      const [item] = await tx.insert(contentItems).values({ kind, pathSlug, slug, state: status, fixture: extra.fixture, position: extra.position, createdAt: now, updatedAt: now }).returning({ id: contentItems.id });
      const published = status !== 'draft';
      const [rev] = await tx
        .insert(contentRevisions)
        .values({
          itemId: item!.id,
          status: published ? 'published' : 'working',
          fields,
          body: split.body,
          checkpoint: extra.checkpoint,
          media: await saveMedia(extra.media),
          note: 'Imported from the content files',
          contentUpdatedAt: extra.updatedAt ? new Date(extra.updatedAt) : null,
          publishedAt: published ? now : null,
        })
        .returning({ id: contentRevisions.id });
      await tx
        .update(contentItems)
        .set(published ? { publishedRevisionId: rev!.id } : { workingRevisionId: rev!.id })
        .where(eq(contentItems.id, item!.id));
      report.imported += 1;
    };

    // The remaining Fixture catalogue starts after the last real Path, including any gaps.
    if (retired && order.size) {
      const [last] = await tx
        .select({ position: max(contentItems.position) })
        .from(contentItems)
        .where(and(eq(contentItems.kind, 'path'), eq(contentItems.fixture, false)));
      const offset = (last?.position ?? -1) + 1;
      for (const [slug, position] of order) order.set(slug, offset + position);
    }
    for (const path of sourcePaths) {
      const fixture = path.doc.name.startsWith('fixtures/');
      await importItem('path', '', path.slug, path.doc.text, { checkpoint: null, media: path.media, updatedAt: path.updatedAt, fixture, position: order.get(path.slug) ?? null });
      for (const lesson of path.lessons) {
        await importItem('lesson', path.slug, lesson.slug, lesson.doc.text, { checkpoint: lesson.checkpoint?.text ?? null, media: lesson.media, updatedAt: lesson.updatedAt, fixture, position: null });
      }
    }
    // Labs (#152): their text, once; the package stays in git.
    for (const lab of sourceLabs) {
      const text = labTextOf(lab);
      if (!text) continue;
      const docText = `---\n${stringify({ ...text.fields, status: text.status })}---\n${text.body}`;
      await importItem('lab', '', lab.slug, docText, { checkpoint: null, media: { dir: lab.dir, files: [] }, updatedAt: lab.updatedAt, fixture: lab.name.startsWith('fixtures/'), position: null });
    }
    // Pass prices (#164): once, from the pricing file this set reads (the Fixtures' only for test).
    const pricingDoc = source.pricing();
    if (pricingDoc) {
      const fixture = pricingDoc.name.startsWith('fixtures/');
      const [existing] = await tx.select({ id: contentItems.id }).from(contentItems).where(and(eq(contentItems.kind, 'setting'), eq(contentItems.slug, 'pricing'), eq(contentItems.fixture, fixture)));
      if (existing) report.skipped += 1;
      else {
        const [item] = await tx.insert(contentItems).values({ kind: 'setting', slug: 'pricing', state: 'published', fixture, createdAt: now, updatedAt: now }).returning({ id: contentItems.id });
        const [rev] = await tx
          .insert(contentRevisions)
          .values({ itemId: item!.id, status: 'published', fields: (parse(pricingDoc.text) ?? {}) as Fields, body: '', note: 'Imported from the pricing file', publishedAt: now })
          .returning({ id: contentRevisions.id });
        await tx.update(contentItems).set({ publishedRevisionId: rev!.id }).where(eq(contentItems.id, item!.id));
        report.imported += 1;
      }
    }
    for (const [kind, docs] of [
      ['article', sourceArticles],
      ['term', sourceTerms],
    ] as const) {
      for (const d of docs) await importItem(kind, '', d.slug, d.doc.text, { checkpoint: null, media: d.media, updatedAt: d.updatedAt, fixture: d.doc.name.startsWith('fixtures/'), position: null });
    }
    // Redirects and the addresses that have been live move to Postgres too; the files' are taken once.
    for (const r of fileRedirects) {
      const added = await tx
        .insert(redirects)
        .values({ from: r.from as string, to: r.to as string, kind: 'imported', reason: 'Imported from content/redirects.yaml', createdAt: now, updatedAt: now })
        .onConflictDoNothing()
        .returning({ from: redirects.from });
      report.redirects += added.length;
    }
    if (fileUrls.length) await tx.insert(publishedUrls).values(fileUrls.map((url) => ({ url, firstLiveAt: now }))).onConflictDoNothing();
    // Fixtures belong to the test set: anywhere else (staging, where earlier builds imported them),
    // they're removed with everything that hangs off them, and their addresses are forgotten.
    if (set !== 'test') {
      const fixtures = await tx.select().from(contentItems).where(eq(contentItems.fixture, true));
      if (fixtures.length) {
        const ids = fixtures.map((f) => f.id);
        await tx.update(contentItems).set({ workingRevisionId: null, publishedRevisionId: null }).where(inArray(contentItems.id, ids));
        await tx.delete(releaseItems).where(inArray(releaseItems.itemId, ids));
        await tx.delete(contentItems).where(inArray(contentItems.id, ids));
        const urls = fixtures.map((f) => urlOf({ kind: f.kind, pathSlug: f.pathSlug, slug: f.slug }));
        await tx.delete(publishedUrls).where(inArray(publishedUrls.url, urls));
        report.fixturesRemoved = fixtures.length;
      }
    }
  });
  return report;
}

/**
 * The draft-leak check for a production build (ticket #142): no Draft item's address or title
 * may appear in what the build produced. (Published items' unpublished changes are never read
 * by a build at all: the source hands over Published Revisions only.) Returns problems found.
 */
export async function draftLeaks(db: Db, result: { content: { paths: { title: string }[]; lessons: { title: string }[]; articles?: { title: string }[]; terms?: { title: string }[] }; manifest: { urls: string[] } }, mediaOut?: string): Promise<string[]> {
  const drafts = await db
    .select({ kind: contentItems.kind, pathSlug: contentItems.pathSlug, slug: contentItems.slug, fields: contentRevisions.fields })
    .from(contentItems)
    .leftJoin(contentRevisions, eq(contentRevisions.id, contentItems.workingRevisionId))
    .where(eq(contentItems.state, 'draft'));
  const built = new Set(result.manifest.urls);
  const titles = new Set([...result.content.paths, ...result.content.lessons, ...(result.content.articles ?? []), ...(result.content.terms ?? [])].map((p) => p.title));
  const out: string[] = [];
  for (const d of drafts) {
    const url = urlOf(d);
    if (built.has(url)) out.push(`Draft ${d.kind} ${url} is in a production build`);
    const title = (d.fields as Fields | null)?.title;
    if (typeof title === 'string' && titles.has(title)) out.push(`the Draft ${d.kind} title "${title}" is in a production build`);
  }
  if (mediaOut) out.push(...(await draftOnlyMedia(db, mediaOut)));
  return out;
}

/**
 * Images only Drafts or unpublished changes use (#153) must not be in a production build. Built
 * image files are named after the first 12 hex digits of the original's hash.
 */
export async function draftOnlyMedia(db: Db, mediaOut: string): Promise<string[]> {
  if (!existsSync(mediaOut)) return [];
  const rows = (
    await db.execute(sql`
      select m.value as sha256, bool_or(i.published_revision_id = r.id and i.state in ('published', 'retired') and not i.fixture) as live
      from content_revisions r join content_items i on i.id = r.item_id, jsonb_each_text(r.media) m
      where r.id = i.published_revision_id or r.id = i.working_revision_id
      group by m.value`)
  ).rows as { sha256: string; live: boolean }[];
  const draftOnly = new Map(rows.filter((r) => !r.live).map((r) => [r.sha256.slice(0, 12), r.sha256]));
  if (!draftOnly.size) return [];
  const out: string[] = [];
  for (const file of readdirSync(mediaOut)) {
    const sha = draftOnly.get(file.slice(0, 12));
    if (sha) out.push(`the Draft-only image ${sha} is in a production build (${file})`);
  }
  return out;
}
