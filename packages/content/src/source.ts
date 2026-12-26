import { execFileSync } from 'node:child_process';
import { existsSync, lstatSync, readdirSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { parse } from 'yaml';
import { splitFrontmatter } from './frontmatter.ts';
import { isMediaFile } from './media.ts';
import type { ContentSet } from './model.ts';
import type { Problems } from './problems.ts';

/**
 * Where the content build gets authored content: Paths, Lessons, Labs' text, redirects,
 * pricing and the last Release's Published URLs (spec #139, ticket #140). The build validates
 * and renders what a source hands it; a source only finds and reads. Today the only source is
 * the content files in git; content in Postgres (ADR 0009) becomes a second one.
 *
 * Lab packages (Board, firmware, Checks) and the legal pages stay in git and are read from
 * the content directory directly, whatever the source.
 */
export interface ContentSource {
  /** Catalogue documents, in order; the first is required. */
  catalogues(problems: Problems): SourceText[];
  /** Every Path with its Lessons, whatever their status (the build decides what's visible). */
  paths(problems: Problems): SourcePath[];
  /** Every Lab, whatever its status. */
  labs(problems: Problems): SourceLab[];
  /** Every Article, whatever its status (#155); none if the source has no Articles yet. */
  articles?(problems: Problems): SourceArticle[];
  /** Every Glossary term, whatever its status (#156). Same shape as an Article. */
  terms?(problems: Problems): SourceArticle[];
  pricing(): SourceText | null;
  redirects(): SourceText | null;
  /** The site's own pages' search fields (#157); none means every page uses its defaults. */
  sitePages?(): SourceText | null;
  /** The Site notice (#165), set in the admin; none in the content files. */
  siteNotice?(): SourceText | null;
  /** The last Release's Published URLs, which a production build may not lose. */
  publishedUrls(): string[];
}

/** A document's text and the name problems about it are reported under. */
export interface SourceText {
  name: string;
  text: string;
}

/** Media next to an item: relative image references resolve against `dir`. */
export interface SourceMedia {
  dir: string;
  /** Media files in `dir` (absolute paths), so unreferenced ones can be reported. */
  files: string[];
}

export interface SourceLesson {
  slug: string;
  doc: SourceText;
  checkpoint: SourceText | null;
  media: SourceMedia;
  updatedAt: string | null;
}

export interface SourcePath {
  slug: string;
  /** Held but not handed over (a Draft Path a production build leaves out): links to it, or to its Lessons, are "a Draft". */
  withheld?: boolean;
  doc: SourceText;
  lessons: SourceLesson[];
  /**
   * Lessons the source holds for this Path but doesn't hand over (a Postgres source keeps Draft
   * Lessons out of production builds entirely). They count as existing, so a Path may list them.
   */
  otherLessons?: string[];
  media: SourceMedia;
  updatedAt: string | null;
}

export interface SourceArticle {
  slug: string;
  /** Held by the source but not handed over (a Draft a Postgres build leaves out): it exists, so links to it are "a Draft", but it's never built. */
  withheld?: boolean;
  doc: SourceText;
  media: SourceMedia;
  updatedAt: string | null;
}

export interface SourceLab {
  slug: string;
  /** The Lab's folder, for problems about the Lab as a whole. */
  name: string;
  /** The Lab package's folder in git: firmware, checks.ts, solution. */
  dir: string;
  doc: SourceText;
  /** Step files in order, named NN-<slug>.md. */
  steps: { fileName: string; doc: SourceText }[];
  updatedAt: string | null;
}

const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/** Content folders in a directory. Names starting with _ or . are not content (content/labs/_tests holds the Labs' own tests). */
const listDirs = (dir: string) =>
  existsSync(dir) ? readdirSync(dir).filter((name) => !/^[_.]/.test(name) && statSync(join(dir, name)).isDirectory()).sort() : [];

/** Date of the last git commit touching a file or folder, or null (not in git, or uncommitted). */
export function gitUpdated(path: string): string | null {
  try {
    const out = execFileSync('git', ['log', '-1', '--format=%cI', '--', path], { cwd: statSync(path).isDirectory() ? path : join(path, '..'), stdio: ['ignore', 'pipe', 'ignore'] })
      .toString()
      .trim();
    return out ? new Date(out).toISOString() : null;
  } catch {
    return null;
  }
}

/** content/published-urls.txt: the last Release's Published URLs (one per line). */
export function readPublishedUrls(contentDir: string): string[] {
  const file = join(contentDir, 'published-urls.txt');
  if (!existsSync(file)) return [];
  return readFileSync(file, 'utf8')
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith('#'));
}

const CHECKPOINT_INDEX = 'private-checkpoints.txt';

/** Public lesson keys only. Never use an index line as a filesystem path. */
function checkpointIndex(contentDir: string) {
  const file = join(contentDir, CHECKPOINT_INDEX);
  const stat = lstatSync(file, { throwIfNoEntry: false });
  if (!stat) return null;
  const keys = new Set<string>();
  const errors: string[] = [];
  if (!stat.isFile()) return { keys, errors: ['expected a regular file'] };
  for (const [i, line] of readFileSync(file, 'utf8').split(/\r?\n/).entries()) {
    if (!line) continue;
    const parts = line.split('/');
    if (parts.length !== 2 || !parts.every((part) => SLUG.test(part))) {
      errors.push(`line ${i + 1} must be a path slug and lesson slug separated by /`);
    } else if (keys.has(line)) {
      errors.push(`duplicate lesson on line ${i + 1}`);
    } else keys.add(line);
  }
  return { keys, errors };
}

/**
 * The content files in git: `content/`, plus `content/fixtures/` for the test set only (the suites'
 * own content; staging shows only real content, so its admin stays clean).
 * Folder names, missing files and media listings are this source's business; it reports
 * problems about them under paths relative to the content directory.
 */
export function filesSource(contentDir: string, contentSet: ContentSet, opts: { withholdDrafts?: boolean } = {}): ContentSource {
  const roots = contentSet === 'test' ? [contentDir, join(contentDir, 'fixtures')] : [contentDir];
  /**
   * withholdDrafts: build as Postgres does (store.ts). Real Drafts, outside fixtures/, are never
   * built in any set: they're reviewed in the admin's preview. A Draft Path is left out (and off the
   * catalogue), a Draft Lesson becomes an "other" Lesson of its Path, and a Draft Article or Term a
   * bare stub. Importing reads them all, so this is off by default.
   */
  const withheld = (root: string, file: string) => {
    if (!opts.withholdDrafts || root !== contentDir || !existsSync(file)) return false;
    const data = splitFrontmatter(readFileSync(file, 'utf8'))?.data as { status?: unknown } | undefined;
    return data?.status === 'draft';
  };
  const draftPaths = new Set(listDirs(join(contentDir, 'paths')).filter((slug) => withheld(contentDir, join(contentDir, 'paths', slug, 'path.md'))));
  const rel = (file: string) => relative(contentDir, file);
  const text = (file: string): SourceText => ({ name: rel(file), text: readFileSync(file, 'utf8') });
  const optional = (file: string) => (existsSync(file) ? text(file) : null);
  const index = checkpointIndex(contentDir);
  const checkpoint = (root: string, pathSlug: string, lessonSlug: string, problems: Problems): SourceText | null => {
    const local = join(root, 'paths', pathSlug, 'lessons', lessonSlug, 'checkpoint.yaml');
    // Synthetic source trees and test Fixtures keep their own local documents.
    if (!index || root !== contentDir) return optional(local);
    if (lstatSync(local, { throwIfNoEntry: false })) {
      problems.error(rel(local), 'real checkpoints belong in the private Labs submodule');
    }
    if (!index.keys.has(`${pathSlug}/${lessonSlug}`)) return null;

    // Only keys validated as two slugs can match. Reject links out of the private tree.
    const name = join('labs', '_checkpoints', pathSlug, lessonSlug, 'checkpoint.yaml');
    const file = join(contentDir, name);
    if (!lstatSync(file, { throwIfNoEntry: false })?.isFile() || realpathSync(file) !== join(realpathSync(contentDir), name)) {
      problems.error(name, 'missing or invalid private checkpoint, check the pinned content/labs submodule');
      return null;
    }
    return text(file);
  };
  const mediaIn = (dir: string): SourceMedia => ({
    dir,
    files: readdirSync(dir)
      .map((name) => join(dir, name))
      .filter((full) => statSync(full).isFile() && isMediaFile(full)),
  });

  /** Articles and Glossary terms: one folder each, with index.md and its media. */
  const documents = (folder: string, problems: Problems): SourceArticle[] => {
    const out: SourceArticle[] = [];
    for (const root of roots) {
      for (const docSlug of listDirs(join(root, folder))) {
        const dir = join(root, folder, docSlug);
        const file = join(dir, 'index.md');
        if (!SLUG.test(docSlug)) problems.error(rel(dir), 'folder name must be lowercase words joined by hyphens');
        if (!existsSync(file)) {
          problems.error(rel(dir), 'missing index.md');
          continue;
        }
        if (withheld(root, file)) {
          out.push({ slug: docSlug, withheld: true, doc: { name: rel(file), text: '' }, media: { dir, files: [] }, updatedAt: null });
          continue;
        }
        out.push({ slug: docSlug, doc: text(file), media: mediaIn(dir), updatedAt: gitUpdated(dir) });
      }
    }
    return out;
  };

  return {
    catalogues(problems) {
      const out: SourceText[] = [];
      for (const root of roots) {
        const file = join(root, 'catalogue.yaml');
        if (existsSync(file) && root === contentDir && draftPaths.size) {
          const listed = (parse(readFileSync(file, 'utf8')) ?? {}) as Record<string, unknown>;
          const kept = Object.fromEntries(Object.entries(listed).map(([level, slugs]) => [level, Array.isArray(slugs) ? slugs.filter((s) => !draftPaths.has(String(s))) : slugs]));
          out.push({ name: rel(file), text: JSON.stringify(kept) });
        } else if (existsSync(file)) out.push(text(file));
        else if (root === contentDir) problems.error('catalogue.yaml', 'missing');
      }
      return out;
    },

    paths(problems) {
      for (const error of index?.errors ?? []) problems.error(CHECKPOINT_INDEX, error);
      const out: SourcePath[] = [];
      for (const root of roots) {
        for (const pathSlug of listDirs(join(root, 'paths'))) {
          const dir = join(root, 'paths', pathSlug);
          const file = join(dir, 'path.md');
          if (!SLUG.test(pathSlug)) problems.error(rel(dir), 'folder name must be lowercase words joined by hyphens');
          if (!existsSync(file)) {
            problems.error(rel(dir), 'missing path.md');
            continue;
          }
          if (root === contentDir && draftPaths.has(pathSlug)) {
            out.push({ slug: pathSlug, withheld: true, doc: { name: rel(file), text: '' }, lessons: [], otherLessons: listDirs(join(dir, 'lessons')), media: { dir, files: [] }, updatedAt: null });
            continue;
          }
          const lessons: SourceLesson[] = [];
          const otherLessons: string[] = [];
          for (const lessonSlug of listDirs(join(dir, 'lessons'))) {
            const ldir = join(dir, 'lessons', lessonSlug);
            const lfile = join(ldir, 'index.md');
            if (!SLUG.test(lessonSlug)) problems.error(rel(ldir), 'folder name must be lowercase words joined by hyphens');
            if (!existsSync(lfile)) {
              problems.error(rel(ldir), 'missing index.md');
              continue;
            }
            if (withheld(root, lfile)) {
              otherLessons.push(lessonSlug);
              continue;
            }
            lessons.push({
              slug: lessonSlug,
              doc: text(lfile),
              checkpoint: checkpoint(root, pathSlug, lessonSlug, problems),
              media: mediaIn(ldir),
              updatedAt: gitUpdated(ldir),
            });
          }
          out.push({ slug: pathSlug, doc: text(file), lessons, ...(otherLessons.length ? { otherLessons } : {}), media: mediaIn(dir), updatedAt: gitUpdated(dir) });
        }
      }
      return out;
    },

    articles: (problems) => documents('articles', problems),
    terms: (problems) => documents('glossary', problems),

    labs(problems) {
      const out: SourceLab[] = [];
      for (const root of roots) {
        for (const labSlug of listDirs(join(root, 'labs'))) {
          const dir = join(root, 'labs', labSlug);
          const file = join(dir, 'lab.md');
          if (!SLUG.test(labSlug)) problems.error(rel(dir), 'folder name must be lowercase words joined by hyphens');
          if (!existsSync(file)) {
            problems.error(rel(dir), 'missing lab.md');
            continue;
          }
          const stepDir = join(dir, 'steps');
          const steps = (existsSync(stepDir) ? readdirSync(stepDir).filter((n) => n.endsWith('.md')).sort() : []).map((fileName) => ({
            fileName,
            doc: text(join(stepDir, fileName)),
          }));
          out.push({ slug: labSlug, name: rel(dir), dir, doc: text(file), steps, updatedAt: gitUpdated(dir) });
        }
      }
      return out;
    },

    // Staging and test buy with fake providers, so their prices (and open checkout) are Fixtures (#164).
    pricing: () => (contentSet === 'test' ? optional(join(contentDir, 'fixtures', 'pricing.yaml')) : null) ?? optional(join(contentDir, 'pricing.yaml')),
    redirects: () => optional(join(contentDir, 'redirects.yaml')),
    sitePages: () => optional(join(contentDir, 'site-pages.yaml')),
    publishedUrls: () => readPublishedUrls(contentDir),
  };
}

/** The test CLI and Release scan still read the files left after Paths move to Postgres. */
export function remainingFilesSource(contentDir: string, contentSet: 'staging' | 'test', opts?: { withholdDrafts?: boolean }): ContentSource {
  const catalogue = lstatSync(join(contentDir, 'catalogue.yaml'), { throwIfNoEntry: false });
  const paths = lstatSync(join(contentDir, 'paths'), { throwIfNoEntry: false });
  if (catalogue && !paths) throw new Error('paths missing alongside catalogue.yaml');
  if (paths && !catalogue) throw new Error('catalogue.yaml missing alongside paths');

  const source = filesSource(contentDir, contentSet, opts);
  if (!catalogue && !paths) {
    source.catalogues = () => {
      if (contentSet === 'staging') return [];
      const name = 'fixtures/catalogue.yaml';
      return [{ name, text: readFileSync(join(contentDir, name), 'utf8') }];
    };
  }
  return source;
}
