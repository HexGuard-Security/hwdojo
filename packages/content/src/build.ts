import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { parse } from 'yaml';
import type { z } from 'zod';
import { splitFrontmatter } from './frontmatter.ts';
import { type LinkResolution, renderMarkdown } from './markdown.ts';
import { isMediaFile, type MediaOutput } from './media.ts';
import {
  type ContentSet,
  type GradedQuestion,
  LEVELS,
  type PublicCheckpoint,
  type PublicQuestion,
  type LessonPage,
  type Level,
  type ModulePage,
  type PathPage,
  type PathSummary,
  type ServerManifest,
  type SiteContent,
  lessonKey,
  lessonUrl,
  pathUrl,
} from './model.ts';
import { ContentBuildError, type Problem, Problems } from './problems.ts';
import {
  catalogueSchema,
  checkpointSchema,
  type LessonFrontmatter,
  lessonFrontmatter,
  type PathFrontmatter,
  pathFrontmatter,
} from './schema.ts';

export interface BuildOptions {
  /** The `content/` directory. Fixtures live in its `fixtures/` subdirectory. */
  contentDir: string;
  contentSet: ContentSet;
  media: MediaOutput;
}

export interface BuildResult {
  content: SiteContent;
  manifest: ServerManifest;
  warnings: Problem[];
}

interface LoadedLesson {
  slug: string;
  dir: string;
  file: string;
  fm: LessonFrontmatter;
  body: string;
}

interface LoadedPath {
  slug: string;
  dir: string;
  file: string;
  fm: PathFrontmatter;
  body: string;
  lessons: Map<string, LoadedLesson>;
}

const listDirs = (dir: string) =>
  existsSync(dir) ? readdirSync(dir).filter((name) => statSync(join(dir, name)).isDirectory()).sort() : [];

function readValidated<S extends z.ZodType>(
  file: string,
  rel: string,
  schema: S,
  problems: Problems,
): { fm: z.infer<S>; body: string } | null {
  const split = splitFrontmatter(readFileSync(file, 'utf8'));
  if (!split) {
    problems.error(rel, 'missing --- frontmatter --- block');
    return null;
  }
  const parsed = schema.safeParse(split.data);
  if (!parsed.success) {
    for (const issue of parsed.error.issues) problems.error(rel, `${issue.path.join('.') || 'frontmatter'}: ${issue.message}`);
    return null;
  }
  return { fm: parsed.data, body: split.body };
}

/** Reads a Lesson's checkpoint.yaml (if any) and splits it into public questions and server-only grading data. */
function loadCheckpoint(
  dir: string,
  rel: string,
  problems: Problems,
): { public: PublicCheckpoint; graded: GradedQuestion[] } | null {
  const file = join(dir, 'checkpoint.yaml');
  if (!existsSync(file)) return null;
  const parsed = checkpointSchema.safeParse(parse(readFileSync(file, 'utf8')) ?? {});
  if (!parsed.success) {
    for (const issue of parsed.error.issues) problems.error(rel, `${issue.path.join('.') || 'checkpoint'}: ${issue.message}`);
    return null;
  }
  const ids = new Set<string>();
  const publicQuestions: PublicQuestion[] = [];
  const graded: GradedQuestion[] = [];
  for (const q of parsed.data.questions) {
    if (ids.has(q.id)) problems.error(rel, `question id "${q.id}" is used twice`);
    ids.add(q.id);
    if (q.kind === 'short') {
      publicQuestions.push({ id: q.id, kind: 'short', prompt: q.prompt });
      graded.push({ id: q.id, kind: 'short', accepted: q.accepted, explanation: q.explanation });
      continue;
    }
    const optionIds = new Set<string>();
    for (const o of q.options) {
      if (optionIds.has(o.id)) problems.error(rel, `question "${q.id}": option id "${o.id}" is used twice`);
      optionIds.add(o.id);
    }
    const answers = q.kind === 'single' ? [q.answer] : q.answer;
    for (const a of answers) if (!optionIds.has(a)) problems.error(rel, `question "${q.id}": answer "${a}" is not one of its options`);
    if (q.kind === 'multiple' && new Set(q.answer).size !== q.answer.length) problems.error(rel, `question "${q.id}": answer lists an option twice`);
    publicQuestions.push({ id: q.id, kind: q.kind, prompt: q.prompt, options: q.options });
    graded.push(
      q.kind === 'single'
        ? { id: q.id, kind: 'single', answer: q.answer, explanation: q.explanation }
        : { id: q.id, kind: 'multiple', answer: q.answer, explanation: q.explanation },
    );
  }
  return { public: { questions: publicQuestions }, graded };
}

/** Builds the public content model and the server manifest, or throws ContentBuildError. */
export async function buildContent({ contentDir, contentSet, media }: BuildOptions): Promise<BuildResult> {
  const problems = new Problems();
  const includeDrafts = contentSet !== 'production';
  const roots = includeDrafts ? [contentDir, join(contentDir, 'fixtures')] : [contentDir];
  const rel = (file: string) => relative(contentDir, file);

  // ---- load ----
  const catalogue: Record<Level, string[]> = { CHH: [], CHHP: [], CHHE: [] };
  const paths = new Map<string, LoadedPath>();

  for (const root of roots) {
    const catalogueFile = join(root, 'catalogue.yaml');
    if (existsSync(catalogueFile)) {
      const parsed = catalogueSchema.safeParse(parse(readFileSync(catalogueFile, 'utf8')) ?? {});
      if (parsed.success) for (const level of LEVELS) catalogue[level].push(...parsed.data[level]);
      else for (const issue of parsed.error.issues) problems.error(rel(catalogueFile), `${issue.path.join('.')}: ${issue.message}`);
    } else if (root === contentDir) {
      problems.error('catalogue.yaml', 'missing');
    }

    for (const pathSlug of listDirs(join(root, 'paths'))) {
      const dir = join(root, 'paths', pathSlug);
      const file = join(dir, 'path.md');
      if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(pathSlug)) problems.error(rel(dir), 'folder name must be lowercase words joined by hyphens');
      if (!existsSync(file)) {
        problems.error(rel(dir), 'missing path.md');
        continue;
      }
      if (paths.has(pathSlug)) {
        problems.error(rel(file), `a Path named "${pathSlug}" already exists`);
        continue;
      }
      const loaded = readValidated(file, rel(file), pathFrontmatter, problems);
      if (!loaded) continue;
      const lessons = new Map<string, LoadedLesson>();
      for (const lessonSlug of listDirs(join(dir, 'lessons'))) {
        const ldir = join(dir, 'lessons', lessonSlug);
        const lfile = join(ldir, 'index.md');
        if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(lessonSlug)) problems.error(rel(ldir), 'folder name must be lowercase words joined by hyphens');
        if (!existsSync(lfile)) {
          problems.error(rel(ldir), 'missing index.md');
          continue;
        }
        const lesson = readValidated(lfile, rel(lfile), lessonFrontmatter, problems);
        if (lesson) lessons.set(lessonSlug, { slug: lessonSlug, dir: ldir, file: lfile, ...lesson });
      }
      paths.set(pathSlug, { slug: pathSlug, dir, file, ...loaded, lessons });
    }
  }

  const visible = (status: string) => status !== 'draft' || includeDrafts;

  // ---- catalogue rules ----
  const seenInCatalogue = new Map<string, Level>();
  for (const level of LEVELS) {
    for (const slug of catalogue[level]) {
      const path = paths.get(slug);
      if (seenInCatalogue.has(slug)) problems.error('catalogue.yaml', `Path "${slug}" is listed more than once`);
      seenInCatalogue.set(slug, level);
      if (!path) {
        // A Draft Path is not read in production, so its catalogue entry is simply skipped there.
        if (!includeDrafts && existsSync(join(contentDir, 'paths', slug))) continue;
        problems.error('catalogue.yaml', `Path "${slug}" does not exist`);
        continue;
      }
      if (path.fm.level !== level) problems.error('catalogue.yaml', `Path "${slug}" is listed under ${level} but its level is ${path.fm.level}`);
      if (path.fm.status === 'retired') problems.error('catalogue.yaml', `Path "${slug}" is Retired and must be removed from the catalogue`);
    }
  }
  for (const path of paths.values()) {
    if (path.fm.status === 'published' && !seenInCatalogue.has(path.slug)) {
      problems.error(rel(path.file), 'Published Path is missing from catalogue.yaml');
    }
  }

  // ---- module rules ----
  for (const path of paths.values()) {
    const f = rel(path.file);
    const listed = new Map<string, number>();
    const moduleSlugs = new Set<string>();
    let publishedRequired = 0;
    for (const mod of path.fm.modules) {
      if (moduleSlugs.has(mod.slug)) problems.error(f, `module slug "${mod.slug}" is used twice`);
      moduleSlugs.add(mod.slug);
      for (const item of mod.items) {
        if ('lab' in item) {
          problems.error(f, `Lab "${item.lab}" does not exist`);
          continue;
        }
        const lesson = path.lessons.get(item.lesson);
        if (!lesson) {
          // Draft Lessons aren't read in production, but their folder still counts as existing.
          const draftFolder = existsSync(join(path.dir, 'lessons', item.lesson, 'index.md'));
          if (!draftFolder) problems.error(f, `Lesson "${item.lesson}" does not exist in this Path`);
          continue;
        }
        listed.set(item.lesson, (listed.get(item.lesson) ?? 0) + 1);
        if (lesson.fm.status === 'retired') problems.error(f, `Lesson "${item.lesson}" is Retired and must be removed from its Module`);
        if (lesson.fm.status === 'published' && !item.optional) publishedRequired++;
      }
    }
    for (const lesson of path.lessons.values()) {
      const count = listed.get(lesson.slug) ?? 0;
      if (lesson.fm.status !== 'retired' && count === 0) problems.error(rel(lesson.file), 'Lesson is not listed in any Module of its Path');
      if (count > 1) problems.error(rel(lesson.file), 'Lesson is listed more than once in its Path');
    }
    if (path.fm.status === 'published' && publishedRequired === 0) {
      problems.error(f, 'Published Path has no Published required Items');
    }
  }

  // ---- links ----
  const isDraft = (status: string) => status === 'draft';
  const resolverFor = (sourceStatus: string) => (scheme: 'lesson' | 'lab' | 'path', target: string): LinkResolution => {
    if (scheme === 'lab') return { error: `Lab "${target}" does not exist` };
    if (scheme === 'path') {
      const path = paths.get(target);
      if (!path) return { error: `Path "${target}" does not exist` };
      if (isDraft(path.fm.status) && !isDraft(sourceStatus)) return { error: `Path "${target}" is a Draft` };
      return { url: pathUrl(target) };
    }
    const [pathSlug, lessonSlug, ...rest] = target.split('/');
    if (!pathSlug || !lessonSlug || rest.length) return { error: 'use lesson:<path>/<lesson>' };
    const path = paths.get(pathSlug);
    const lesson = path?.lessons.get(lessonSlug);
    if (!path || !lesson) return { error: `Lesson "${target}" does not exist` };
    if ((isDraft(lesson.fm.status) || isDraft(path.fm.status)) && !isDraft(sourceStatus)) return { error: `Lesson "${target}" is a Draft` };
    return { url: lessonUrl(pathSlug, lessonSlug) };
  };

  // ---- render ----
  const render = async (body: string, file: string, dir: string, status: string, referenced: Set<string>) =>
    renderMarkdown(body, {
      file: rel(file),
      dir,
      media,
      resolveLink: resolverFor(status),
      error: (m) => problems.error(rel(file), m),
      warn: (m) => problems.warn(rel(file), m),
      referencedMedia: referenced,
    });

  const checkUnreferencedMedia = (dir: string, referenced: Set<string>) => {
    for (const name of readdirSync(dir)) {
      const full = join(dir, name);
      if (statSync(full).isFile() && isMediaFile(name) && !referenced.has(full)) {
        problems.error(rel(full), 'media file is not referenced by any content');
      }
    }
  };

  const pathPages: PathPage[] = [];
  const lessonPages: LessonPage[] = [];
  const checkpoints: ServerManifest['checkpoints'] = {};
  const manifestLessons: ServerManifest['lessons'] = [];

  for (const path of paths.values()) {
    if (!visible(path.fm.status)) continue;
    const pathRefs = new Set<string>();
    const introHtml = await render(path.body, path.file, path.dir, path.fm.status, pathRefs);
    checkUnreferencedMedia(path.dir, pathRefs);

    const modules: ModulePage[] = path.fm.modules.map((mod) => ({
      slug: mod.slug,
      title: mod.title,
      items: mod.items.flatMap((item) => {
        if (!('lesson' in item)) return [];
        const lesson = path.lessons.get(item.lesson);
        if (!lesson || !visible(lesson.fm.status) || lesson.fm.status === 'retired') return [];
        return [
          {
            kind: 'lesson' as const,
            slug: lesson.slug,
            title: lesson.fm.title,
            minutes: lesson.fm.minutes,
            status: lesson.fm.status,
            optional: item.optional,
            url: lessonUrl(path.slug, lesson.slug),
          },
        ];
      }),
    }));
    const ordered = modules.flatMap((m) => m.items.map((item) => ({ item, module: m.title })));
    const itemCount = ordered.length;

    pathPages.push({
      slug: path.slug,
      title: path.fm.title,
      level: path.fm.level,
      summary: path.fm.summary,
      status: path.fm.status,
      url: pathUrl(path.slug),
      moduleCount: modules.length,
      itemCount,
      introHtml,
      modules,
    });

    for (const lesson of path.lessons.values()) {
      if (!visible(lesson.fm.status)) continue;
      const refs = new Set<string>();
      const html = await render(lesson.body, lesson.file, lesson.dir, lesson.fm.status, refs);
      checkUnreferencedMedia(lesson.dir, refs);
      const checkpoint = loadCheckpoint(lesson.dir, rel(join(lesson.dir, 'checkpoint.yaml')), problems);
      if (checkpoint) checkpoints[lessonKey(path.slug, lesson.slug)] = { questions: checkpoint.graded };
      manifestLessons.push({ path: path.slug, lesson: lesson.slug, status: lesson.fm.status, hasCheckpoint: checkpoint !== null });
      const position = ordered.findIndex((o) => o.item.slug === lesson.slug);
      const link = (i: number) => {
        const o = ordered[i];
        return o ? { title: o.item.title, url: o.item.url } : null;
      };
      lessonPages.push({
        pathSlug: path.slug,
        pathTitle: path.fm.title,
        slug: lesson.slug,
        title: lesson.fm.title,
        summary: lesson.fm.summary,
        minutes: lesson.fm.minutes,
        status: lesson.fm.status,
        url: lessonUrl(path.slug, lesson.slug),
        html,
        moduleTitle: position >= 0 ? (ordered[position]?.module ?? null) : null,
        previous: position >= 0 ? link(position - 1) : null,
        next: position >= 0 ? link(position + 1) : null,
        checkpoint: checkpoint?.public ?? null,
      });
    }
  }

  if (problems.errors.length > 0) throw new ContentBuildError(problems.list);

  const summaries = new Map(pathPages.map((p): [string, PathSummary] => [p.slug, summaryOf(p)]));
  const content: SiteContent = {
    contentSet,
    catalogue: LEVELS.map((level) => ({
      level,
      paths: catalogue[level].flatMap((slug) => {
        const s = summaries.get(slug);
        return s && s.status !== 'retired' ? [s] : [];
      }),
    })),
    paths: pathPages,
    lessons: lessonPages,
  };
  const manifest: ServerManifest = {
    contentSet,
    urls: [...pathPages.map((p) => p.url), ...lessonPages.map((l) => l.url)].sort(),
    lessons: manifestLessons,
    checkpoints,
  };
  return { content, manifest, warnings: problems.warnings };
}

function summaryOf(p: PathPage): PathSummary {
  return {
    slug: p.slug,
    title: p.title,
    level: p.level,
    summary: p.summary,
    status: p.status,
    url: p.url,
    moduleCount: p.moduleCount,
    itemCount: p.itemCount,
  };
}
