import { readFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { type ContentSet, filesSource, LEVELS, Problems, type SourceMedia, splitFrontmatter } from '@hwdojo/content';
import { systemClock } from '@hwdojo/shared';
import { eq, inArray } from 'drizzle-orm';
import { parse } from 'yaml';
import type { Db } from '../db.ts';
import { contentItems, contentRevisions, media, publishedUrls, redirects } from '../schema.ts';
import { type LabStepText, labTextOf } from './labs.ts';
import { MediaStore, sha256Of } from './media.ts';
import { urlOf } from './moves.ts';
import { stable } from './store.ts';

/**
 * Does Postgres hold everything the content files do (issue #3)? A read-only comparison for a
 * maintainer to run before any content file is removed. Unlike importContent, it changes nothing:
 * every query runs in one read-only transaction, so the database itself refuses a write. Image
 * files are only read.
 *
 * The report holds addresses, counts and fixed phrases only, never a title, words or an answer,
 * because Drafts are compared too.
 */

type Fields = Record<string, unknown>;
type Item = typeof contentItems.$inferSelect;
type Revision = typeof contentRevisions.$inferSelect;

/** What issue #3 names, then the two kinds it doesn't. */
export const NAMED = { path: 'Paths', lesson: 'Lessons', lab: "Labs' text", setting: 'Settings', redirect: 'Redirects', url: 'Published URLs' } as const;
export const UNNAMED = { article: 'Articles', term: 'Glossary terms' } as const;
export type RetireType = keyof typeof NAMED | keyof typeof UNNAMED;

export interface TypeReport {
  files: number;
  /** Lost if the files went now: an address and why. */
  missing: { address: string; why: string }[];
  /** Held, with other content than the file's: expected, since editors work in the admin. */
  different: string[];
  onlyInPostgres: number;
}
/** The image files that Revisions use, history included. An image two items use is counted once but listed for both. */
export interface ImagesReport {
  used: number;
  missing: number;
  damaged: number;
  problems: { address: string; missing: number; damaged: number }[];
}
export interface RetireReport {
  types: Record<RetireType, TypeReport>;
  images: ImagesReport;
  /** The private content/labs submodule isn't here, so Labs' text and Checkpoints' words weren't compared. */
  labsAbsent: boolean;
}

/** Content files that can't be read or compared. Its message names files and repeated redirect sources, never anything else in them. */
export class UnreadableFiles extends Error {}

interface FileItem {
  type: RetireType;
  pathSlug: string;
  slug: string;
  state: string;
  fields: Fields;
  body: string;
  hasCheckpoint: boolean;
  /** Null when there is none, or when it's in the absent submodule. */
  checkpoint: string | null;
  media: Record<string, string>;
  position: number | null;
}

const addressOf = (i: { kind: string; pathSlug: string; slug: string }) => (i.kind === 'setting' ? `settings:${i.slug}` : urlOf(i));

/** Everything in the files, Drafts included. The sets it takes have no Fixtures. */
function readFiles(contentDir: string, set: Exclude<ContentSet, 'test'>) {
  const problems = new Problems();
  // A YAML error quotes the line it's about, so only the file's name goes on.
  const yaml = <T>(name: string, read: () => T | null): T | null => {
    try {
      const value = read();
      if (value === null) problems.error(name, 'missing frontmatter');
      return value;
    } catch {
      problems.error(name, 'invalid YAML');
      return null;
    }
  };
  const hashes = (m: SourceMedia) => Object.fromEntries(m.files.map((file) => [basename(file), sha256Of(readFileSync(file))]));

  const source = filesSource(contentDir, set);
  const paths = source.paths(problems);
  const labs = source.labs(problems);
  const labsAbsent = labs.length === 0;
  // Without the submodule each private Checkpoint is a problem: the Lesson has one, its words are unknown.
  const privateCheckpoints = join('labs', '_checkpoints');
  const unread = new Set(labsAbsent ? problems.errors.map((p) => p.file).filter((f) => f.startsWith(privateCheckpoints)) : []);

  const position = new Map<string, number>();
  for (const doc of source.catalogues(problems)) {
    const listed = yaml(doc.name, () => (parse(doc.text) ?? {}) as Record<string, string[] | undefined>);
    for (const level of LEVELS) for (const slug of listed?.[level] ?? []) if (!position.has(slug)) position.set(slug, position.size);
  }

  const items: FileItem[] = [];
  const add = (type: RetireType, pathSlug: string, slug: string, doc: { name: string; text: string }, extra: Partial<FileItem>) => {
    const split = yaml(doc.name, () => splitFrontmatter(doc.text));
    if (!split) return;
    const { status, ...fields } = split.data as Fields;
    items.push({ type, pathSlug, slug, state: String(status), fields, body: split.body, hasCheckpoint: false, checkpoint: null, media: {}, position: null, ...extra });
  };
  for (const path of paths) {
    add('path', '', path.slug, path.doc, { media: hashes(path.media), position: position.get(path.slug) ?? null });
    for (const lesson of path.lessons) {
      const hasCheckpoint = lesson.checkpoint !== null || unread.has(join(privateCheckpoints, path.slug, lesson.slug, 'checkpoint.yaml'));
      add('lesson', path.slug, lesson.slug, lesson.doc, { media: hashes(lesson.media), hasCheckpoint, checkpoint: lesson.checkpoint?.text ?? null });
    }
  }
  for (const lab of labs) {
    const text = yaml(lab.doc.name, () => labTextOf(lab));
    if (!text) continue;
    // labTextOf passes over a Step file it can't use; here that would hide text nobody imported.
    if ((text.fields.steps as LabStepText[]).length !== lab.steps.length) problems.error(lab.name, 'a Step file has a bad name or no frontmatter');
    add('lab', '', lab.slug, lab.doc, { state: text.status, fields: text.fields, body: text.body });
  }
  for (const doc of source.articles?.(problems) ?? []) add('article', '', doc.slug, doc.doc, { media: hashes(doc.media) });
  for (const doc of source.terms?.(problems) ?? []) add('term', '', doc.slug, doc.doc, { media: hashes(doc.media) });
  const pricing = source.pricing();
  if (pricing) {
    const fields = yaml(pricing.name, () => (parse(pricing.text) ?? {}) as Fields);
    if (fields) items.push({ type: 'setting', pathSlug: '', slug: 'pricing', state: 'published', fields, body: '', hasCheckpoint: false, checkpoint: null, media: {}, position: null });
  }

  const redirectDoc = source.redirects();
  const listed = redirectDoc ? yaml(redirectDoc.name, () => (parse(redirectDoc.text) ?? []) as unknown) : [];
  const fileRedirects = (Array.isArray(listed) ? listed : [listed]) as ({ from?: unknown; to?: unknown } | null)[];
  if (redirectDoc && fileRedirects.some((r) => typeof r?.from !== 'string' || typeof r.to !== 'string')) problems.error(redirectDoc.name, 'expected a list of from and to');
  // Postgres holds one redirect per source, so a repeated one can't be compared, even if its destinations agree.
  const sources = fileRedirects.map((r) => r?.from).filter((from) => typeof from === 'string');
  const repeated = new Set(sources.filter((from, i) => sources.indexOf(from) !== i));
  if (redirectDoc) for (const from of repeated) problems.error(redirectDoc.name, `repeated redirect source ${from}`);

  const errors = problems.errors.filter((p) => !unread.has(p.file));
  if (errors.length) throw new UnreadableFiles(errors.map((p) => `${p.file}: ${p.message}`).join('\n'));
  return { items, redirects: fileRedirects as { from: string; to: string }[], urls: [...new Set(source.publishedUrls())], labsAbsent };
}

/** Reads each image once, as the build would find it, and says which items' Revisions use a missing or damaged one. */
async function checkImages(store: MediaStore, revisions: { kind: string; pathSlug: string; slug: string; media: Record<string, string> }[]): Promise<ImagesReport> {
  const uses = new Map<string, Set<string>>();
  for (const r of revisions) for (const hash of Object.values(r.media)) uses.set(hash, (uses.get(hash) ?? new Set()).add(addressOf(r)));
  const report: ImagesReport = { used: uses.size, missing: 0, damaged: 0, problems: [] };
  const byAddress = new Map<string, ImagesReport['problems'][number]>();
  for (const [hash, addresses] of uses) {
    const state = await store.verify(hash);
    if (state === 'good') continue;
    report[state] += 1;
    for (const address of addresses) {
      const problem = byAddress.get(address) ?? { address, missing: 0, damaged: 0 };
      problem[state] += 1;
      byAddress.set(address, problem);
    }
  }
  report.problems = [...byAddress.values()].sort((a, b) => (a.address < b.address ? -1 : 1));
  return report;
}

/**
 * Compares the content files with Postgres, and the images its Revisions use with their hashes.
 * Takes only `transaction`, so no query can run outside it. `mediaDir` is the media library's
 * folder; throws UnreadableMedia if it can't be read.
 */
export async function retireCheck(db: Pick<Db, 'transaction'>, contentDir: string, set: Exclude<ContentSet, 'test'>, mediaDir: string): Promise<RetireReport> {
  let files: ReturnType<typeof readFiles>;
  try {
    files = readFiles(contentDir, set);
  } catch (e) {
    throw e instanceof UnreadableFiles ? e : new UnreadableFiles('the content folder could not be read');
  }

  const held = await db.transaction(
    async (tx) => {
      const items = await tx.select().from(contentItems).where(eq(contentItems.fixture, false));
      // Every Revision, history included: a Restore needs its images too.
      const images = await tx
        .select({ itemId: contentRevisions.itemId, media: contentRevisions.media, kind: contentItems.kind, pathSlug: contentItems.pathSlug, slug: contentItems.slug })
        .from(contentRevisions)
        .innerJoin(contentItems, eq(contentItems.id, contentRevisions.itemId));
      const used = items.flatMap((i) => [i.publishedRevisionId, i.workingRevisionId]).filter((id) => id !== null);
      return {
        items,
        revisions: used.length ? await tx.select().from(contentRevisions).where(inArray(contentRevisions.id, used)) : [],
        images,
        imageFiles: await checkImages(new MediaStore(tx as unknown as Db, systemClock, mediaDir), images),
        library: await tx.select({ sha256: media.sha256 }).from(media),
        redirects: await tx.select({ from: redirects.from, to: redirects.to, kind: redirects.kind }).from(redirects),
        urls: await tx.select({ url: publishedUrls.url }).from(publishedUrls),
      };
    },
    { accessMode: 'read only', isolationLevel: 'repeatable read' },
  );

  const types = Object.fromEntries(Object.keys({ ...NAMED, ...UNNAMED }).map((t) => [t, { files: 0, missing: [], different: [], onlyInPostgres: 0 }])) as unknown as RetireReport['types'];
  const miss = (type: RetireType, address: string, why: string) => types[type].missing.push({ address, why });

  const items = new Map(held.items.map((i) => [addressOf(i), i]));
  const revisions = new Map(held.revisions.map((r) => [r.id, r]));
  const revisionOf = (id: number | null) => (id === null ? undefined : revisions.get(id));
  const inFiles = new Set(files.items.map((f) => addressOf({ ...f, kind: f.type })));
  // A slug changed in the admin leaves a redirect from the file's address; a Draft Lesson only moves with its Path.
  const moved = new Map(held.redirects.filter((r) => r.kind === 'slug').map((r) => [r.from, r.to]));
  const movedItem = (f: FileItem, address: string): Item | undefined => {
    const path = f.type === 'lesson' ? moved.get(`/paths/${f.pathSlug}`) : undefined;
    const to = moved.get(address) ?? (path && `${path}/${f.slug}`);
    const item = to && !inFiles.has(to) ? items.get(to) : undefined;
    return item?.kind === f.type ? item : undefined;
  };

  const matched = new Set<number>();
  for (const f of files.items) {
    const report = types[f.type];
    const address = addressOf({ ...f, kind: f.type });
    report.files += 1;
    const here = items.get(address);
    const item = here ?? movedItem(f, address);
    if (!item) {
      miss(f.type, address, 'not in Postgres');
      continue;
    }
    matched.add(item.id);
    // The build leaves a Path with no position out of the catalogue. The import restores it only while catalogue.yaml exists.
    if (f.type === 'path' && f.position !== null && item.position === null && item.state !== 'retired') miss('path', address, 'no place in the Path order');
    const published = revisionOf(item.publishedRevisionId);
    const working = revisionOf(item.workingRevisionId);
    const current = working ?? published;
    if (!current) {
      // A live item without one is reported below, with those the files don't have.
      if (item.state === 'draft') miss(f.type, address, 'no Revision');
      continue;
    }
    // The import leaves an existing item alone, so one published in the files later is still a Draft here, and no build has it.
    if (f.state !== 'draft' && item.state === 'draft') miss(f.type, address, 'live in the files, only a Draft in Postgres');
    // Both what the build reads and what an editor would Publish next must have what the file has.
    const inUse = [published, working].filter((r): r is Revision => r !== undefined);
    if (f.hasCheckpoint && inUse.some((r) => r.checkpoint === null)) miss(f.type, address, 'no Checkpoint in its current Revision');
    if (f.type === 'lab') {
      // The build falls back to the package's text for a Step the Revision doesn't have.
      for (const { slug } of f.fields.steps as LabStepText[]) {
        if (inUse.some((r) => !((r.fields as { steps?: LabStepText[] }).steps ?? []).some((s) => s.slug === slug))) miss('lab', address, `no text for Step ${slug} in its current Revision`);
      }
    }
    const same =
      here !== undefined &&
      item.state === f.state &&
      (f.type !== 'path' || item.position === f.position) &&
      stable(current.fields) === stable(f.fields) &&
      current.body === f.body &&
      (current.checkpoint === f.checkpoint || (f.hasCheckpoint && f.checkpoint === null)) &&
      stable(current.media) === stable(f.media);
    if (!same) report.different.push(address);
  }

  const library = new Set(held.library.map((m) => m.sha256));
  const lost = new Map<number, Set<string>>();
  for (const r of held.images) for (const hash of Object.values(r.media)) if (!library.has(hash)) lost.set(r.itemId, (lost.get(r.itemId) ?? new Set()).add(hash));
  for (const [address, item] of items) {
    const type = item.kind as RetireType;
    if (!matched.has(item.id)) types[type].onlyInPostgres += 1;
    if (item.state !== 'draft' && item.publishedRevisionId === null) miss(type, address, 'no Published Revision');
    const images = lost.get(item.id)?.size;
    if (images) miss(type, address, `${images} image(s) not in the media library`);
  }

  const targets = new Map(held.redirects.map((r) => [r.from, r.to]));
  const from = new Set(files.redirects.map((r) => r.from));
  types.redirect.files = from.size;
  types.redirect.onlyInPostgres = held.redirects.filter((r) => !from.has(r.from)).length;
  for (const r of files.redirects) {
    if (!targets.has(r.from)) miss('redirect', r.from, 'not in Postgres');
    else if (targets.get(r.from) !== r.to) types.redirect.different.push(r.from);
  }
  const urls = new Set(held.urls.map((u) => u.url));
  types.url.files = files.urls.length;
  types.url.onlyInPostgres = held.urls.filter((u) => !files.urls.includes(u.url)).length;
  for (const url of files.urls) if (!urls.has(url)) miss('url', url, 'not in Postgres');

  return { types, images: held.imageFiles, labsAbsent: files.labsAbsent };
}

const missingIn = (report: RetireReport) => Object.values(report.types).reduce((n, t) => n + t.missing.length, report.images.missing);

/** 0: nothing is missing or damaged. 1: something is. 2: nothing found missing or damaged, but not everything could be compared. */
export const exitCodeOf = (report: RetireReport): 0 | 1 | 2 => (missingIn(report) || report.images.damaged ? 1 : report.labsAbsent ? 2 : 0);

/** The report as the command prints it. */
export function describeReport(report: RetireReport): string {
  const section = (heading: string, labels: Partial<Record<RetireType, string>>) => [
    heading,
    ...Object.entries(labels).flatMap(([type, label]) => {
      const t = report.types[type as RetireType];
      return [
        `  ${label}: ${t.files} in the files; ${t.missing.length} missing, ${t.different.length} different, ${t.onlyInPostgres} only in Postgres`,
        ...t.missing.map((m) => `    missing: ${m.address} (${m.why})`),
        ...t.different.map((address) => `    different: ${address}`),
      ];
    }),
  ];
  const { images } = report;
  const missing = missingIn(report);
  const lost = [missing && `${missing} missing`, images.damaged && `${images.damaged} damaged`].filter(Boolean).join(', ');
  return [
    ...section('Named in issue #3', NAMED),
    ...section('Not named in issue #3', UNNAMED),
    'Image files, older Revisions included',
    `  Images: ${images.used} used; ${images.missing} missing, ${images.damaged} damaged`,
    ...images.problems.filter((p) => p.missing).map((p) => `    missing: ${p.address} (${p.missing} image file(s) not found)`),
    ...images.problems.filter((p) => p.damaged).map((p) => `    damaged: ${p.address} (${p.damaged} image file(s) with other bytes than recorded)`),
    ...(report.labsAbsent ? ["incomplete: no Labs in content/labs (the private submodule), so Labs' text and private Checkpoints' words were not compared"] : []),
    lost ? `${lost}: keep the content files` : report.labsAbsent ? 'nothing else is missing, but this is not a pass' : 'nothing is missing',
  ].join('\n');
}
