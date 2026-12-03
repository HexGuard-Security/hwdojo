import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { parse } from 'yaml';
import { z as zod } from 'zod';
import type { z } from 'zod';
import { splitFrontmatter } from './frontmatter.ts';
import { type LinkResolution, renderMarkdown } from './markdown.ts';
import { isMediaFile, type MediaOutput } from './media.ts';
import {
  type ContentSet,
  type GradedQuestion,
  type ItemSummary,
  LEVELS,
  type PublicCheckpoint,
  type PublicQuestion,
  LEGAL_PAGES,
  type LabPage,
  type LegalPage,
  type LessonPage,
  type Level,
  type ModulePage,
  type PathPage,
  type PathSummary,
  type Pricing,
  type ServerManifest,
  type SiteContent,
  benchUrl,
  labUrl,
  lessonKey,
  lessonUrl,
  pathUrl,
} from './model.ts';
import { ContentBuildError, type Problem, Problems } from './problems.ts';
import { BOARDS, TOOLS } from '@hwdojo/bench/registry';
import { loadHex } from '@hwdojo/bench';
import { encodedPlaceholder, encodingFor, findAll, flagLength, REAL_LOOKING_FLAG } from '@hwdojo/shared/flags';
import { build as esbuild } from 'esbuild';
import {
  catalogueSchema,
  checkpointSchema,
  pricingSchema,
  type LabFrontmatter,
  labFrontmatter,
  stepFrontmatter,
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

interface LoadedLab {
  slug: string;
  dir: string;
  file: string;
  fm: LabFrontmatter;
  body: string;
  steps: { slug: string; file: string; title: string; hints: string[]; body: string }[];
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

/** The firmware image as bytes: Intel HEX is parsed into flash, anything else is raw. */
export function imageBytes(file: string): Uint8Array {
  if (file.endsWith('.hex')) return new Uint8Array(loadHex(readFileSync(file, 'utf8')).buffer);
  return new Uint8Array(readFileSync(file));
}

/** ADR 0003: the encoded placeholder appears exactly once, at the declared length, with a known encoding. */
function checkFlagPlaceholder(fm: LabFrontmatter, firmware: string, file: string, problems: Problems): void {
  const { word, length, encoding: name } = fm.flag;
  if (flagLength(word) !== length) {
    problems.error(file, `flag.length is ${length}, but a Flag with the word "${word}" is ${flagLength(word)} characters`);
    return;
  }
  const encoding = encodingFor(name);
  if (!encoding) {
    problems.error(file, `flag.encoding "${name}" is not a known encoding`);
    return;
  }
  const found = findAll(imageBytes(firmware), encodedPlaceholder(length, encoding)).length;
  if (found !== 1) {
    problems.error(file, `the firmware must contain the ${name}-encoded Flag placeholder of length ${length} exactly once (found ${found})`);
  }
}

/** No real-looking Flag anywhere in the Lab folder, as text or inside a binary. */
function checkNoRealFlags(dir: string, rel: (f: string) => string, problems: Problems): void {
  const walk = (d: string): string[] =>
    readdirSync(d).flatMap((n) => (statSync(join(d, n)).isDirectory() ? walk(join(d, n)) : [join(d, n)]));
  for (const f of walk(dir)) {
    const text = f.endsWith('.hex') ? Buffer.from(imageBytes(f)).toString('latin1') : readFileSync(f).toString('latin1');
    if (REAL_LOOKING_FLAG.test(text)) problems.error(rel(f), 'contains something that looks like a real Flag');
  }
}

/**
 * Bundles a Lab's checks.ts into a browser ES module, then loads it to confirm
 * there is exactly one Check (a function) per Step, keyed by the Step's slug.
 */
async function bundleChecks(lab: LoadedLab, rel: (f: string) => string, problems: Problems): Promise<string> {
  const entry = join(lab.dir, 'checks.ts');
  if (!existsSync(entry)) return '';
  let code: string;
  try {
    const out = await esbuild({ entryPoints: [entry], bundle: true, format: 'esm', platform: 'browser', target: 'es2022', write: false, minify: true, logLevel: 'silent' });
    code = out.outputFiles[0]?.text ?? '';
  } catch (error) {
    problems.error(rel(entry), `checks.ts does not compile: ${String(error).split('\n')[0]}`);
    return '';
  }
  let checks: Record<string, unknown>;
  try {
    const mod = (await import(`data:text/javascript;base64,${Buffer.from(code).toString('base64')}`)) as { default?: unknown };
    checks = mod.default && typeof mod.default === 'object' ? (mod.default as Record<string, unknown>) : {};
  } catch (error) {
    problems.error(rel(entry), `checks.ts failed to load: ${String(error)}`);
    return code;
  }
  const slugs = new Set(lab.steps.map((s) => s.slug));
  for (const slug of slugs) if (typeof checks[slug] !== 'function') problems.error(rel(entry), `Step "${slug}" has no Check`);
  for (const key of Object.keys(checks)) if (!slugs.has(key)) problems.error(rel(entry), `Check "${key}" has no Step`);
  return code;
}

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

/** Reading time at about 200 words a minute, from the rendered body. */
export function readingMinutes(html: string): number {
  const words = html
    .replace(/<pre[\s\S]*?<\/pre>/g, ' ')
    .replace(/<[^>]+>/g, ' ')
    .split(/\s+/)
    .filter(Boolean).length;
  return Math.max(1, Math.round(words / 200));
}

/** Pages outside the content files that a redirect may point at. */
export const STATIC_URLS = ['/', '/paths', '/labs', '/pricing', '/contact'];
const URL_SHAPE = /^\/(?:[a-z0-9]+(?:-[a-z0-9]+)*\/?)*$/;

/**
 * content/redirects.yaml: a list of { from, to } (renamed URLs, served as 301s).
 * Sources must be gone, targets must exist, and redirects never chain.
 */
export function loadRedirects(contentDir: string, liveUrls: Set<string>, problems: Problems): { from: string; to: string }[] {
  const file = join(contentDir, 'redirects.yaml');
  if (!existsSync(file)) return [];
  const raw = (parse(readFileSync(file, 'utf8')) ?? []) as unknown;
  if (!Array.isArray(raw)) {
    problems.error('redirects.yaml', 'must be a list of { from, to }');
    return [];
  }
  const out: { from: string; to: string }[] = [];
  const froms = new Set<string>();
  for (const [i, r] of raw.entries()) {
    const from = typeof r?.from === 'string' ? r.from : '';
    const to = typeof r?.to === 'string' ? r.to : '';
    const where = `redirects.yaml entry ${i + 1}`;
    for (const [name, url] of [['from', from], ['to', to]] as const) {
      if (!URL_SHAPE.test(url) || (url !== '/' && url.endsWith('/'))) problems.error(where, `${name} "${url}" must be a lowercase, hyphenated path like /paths/new-slug, with no trailing slash`);
    }
    if (liveUrls.has(from)) problems.error(where, `${from} still exists, so it can't be redirected`);
    if (!liveUrls.has(to) && !STATIC_URLS.includes(to)) problems.error(where, `${to} is not a page in this build`);
    if (froms.has(from)) problems.error(where, `${from} is redirected twice`);
    froms.add(from);
    out.push({ from, to });
  }
  for (const r of out) if (froms.has(r.to)) problems.error('redirects.yaml', `${r.from} → ${r.to} chains into another redirect: point it at the final URL`);
  return out;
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

const legalFrontmatter = zod.object({ title: zod.string().min(1), description: zod.string().min(1) }).strict();
const accessibilityFrontmatter = legalFrontmatter.extend({ updated: zod.iso.date() }).strict();
const sellerSchema = zod.object({ legalName: zod.string(), tradingAs: zod.string(), entity: zod.string(), city: zod.string(), state: zod.string(), country: zod.string(), grievanceOfficer: zod.string() }).strict();
/** Site pages the legal texts may link to directly. */
export const LEGAL_SITE_PATHS = ['/', '/pricing', '/contact', '/account', '/accessibility', '/legal/terms', '/legal/privacy', '/legal/refunds', '/.well-known/security.txt'] as const;
/** A value someone still has to fill in, e.g. "[City]". */
export const PLACEHOLDER = /\[(?:Seller|City|State|Grievance|Confirm)[^\]]*\]/;

/**
 * content/legal: Terms, Privacy and Refunds as dated versions (<page>/<YYYY-MM-DD>.md; the
 * newest is in effect), the accessibility statement, and seller.yaml, whose values fill
 * {{seller.<field>}} so the seller is named in one place.
 */
async function buildLegal(contentDir: string, problems: Problems, render: (body: string, file: string, dir: string) => Promise<string>) {
  const dir = join(contentDir, 'legal');
  const legal: LegalPage[] = [];
  if (!existsSync(dir)) return { legal, accessibility: null, placeholders: [] as string[], seller: null };
  const sellerFile = join(dir, 'seller.yaml');
  const sellerParsed = sellerSchema.safeParse(existsSync(sellerFile) ? parse(readFileSync(sellerFile, 'utf8')) : {});
  if (!sellerParsed.success) problems.error('legal/seller.yaml', sellerParsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; '));
  const seller: Record<string, string> = sellerParsed.success ? sellerParsed.data : {};
  const placeholders: string[] = [];
  const fill = (text: string, file: string) => {
    const out = text.replace(/\{\{seller\.(\w+)\}\}/g, (m, k: string) => {
      if (!(k in seller)) problems.error(file, `${m}: seller.yaml has no "${k}"`);
      return seller[k] ?? m;
    });
    const left = PLACEHOLDER.exec(out);
    if (left) placeholders.push(`${file}: ${left[0]}`);
    return out;
  };
  for (const id of LEGAL_PAGES) {
    const pageDir = join(dir, id);
    const files = existsSync(pageDir) ? readdirSync(pageDir).filter((f) => f.endsWith('.md')).sort().reverse() : [];
    if (files.length === 0) {
      problems.error(`legal/${id}`, 'needs at least one version, named <YYYY-MM-DD>.md');
      continue;
    }
    const versions: LegalPage['versions'] = [];
    let title = '';
    let description = '';
    for (const name of files) {
      const file = `legal/${id}/${name}`;
      const effective = name.replace(/\.md$/, '');
      if (!/^\d{4}-\d{2}-\d{2}$/.test(effective) || Number.isNaN(Date.parse(effective))) {
        problems.error(file, 'name must be the effective date, <YYYY-MM-DD>.md');
        continue;
      }
      const split = splitFrontmatter(readFileSync(join(pageDir, name), 'utf8'));
      if (!split) {
        problems.error(file, 'missing frontmatter (title, description)');
        continue;
      }
      const { data, body } = split;
      const fm = legalFrontmatter.safeParse(data);
      if (!fm.success) {
        problems.error(file, fm.error.issues.map((i) => `${i.path.join('.') || 'frontmatter'}: ${i.message}`).join('; '));
        continue;
      }
      if (versions.length === 0) ({ title, description } = fm.data);
      versions.push({ effective, url: `/legal/${id}/${effective}`, html: await render(fill(body, file), join(pageDir, name), pageDir) });
    }
    legal.push({ id, title, description, url: `/legal/${id}`, versions });
  }
  let accessibility: SiteContent['accessibility'] = null;
  const a11yFile = join(dir, 'accessibility.md');
  if (existsSync(a11yFile)) {
    const split = splitFrontmatter(readFileSync(a11yFile, 'utf8'));
    const fm = accessibilityFrontmatter.safeParse(split?.data);
    if (fm.success && split) accessibility = { ...fm.data, html: await render(fill(split.body, 'legal/accessibility.md'), a11yFile, dir) };
    else problems.error('legal/accessibility.md', (fm.error?.issues ?? []).map((i) => `${i.path.join('.') || 'frontmatter'}: ${i.message}`).join('; ') || 'missing frontmatter');
  }
  const sellerLine = sellerParsed.success ? { legalName: sellerParsed.data.legalName, tradingAs: sellerParsed.data.tradingAs, city: sellerParsed.data.city } : null;
  return { legal, accessibility, placeholders, seller: sellerLine };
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

  // ---- Labs ----
  const labs = new Map<string, LoadedLab>();
  for (const root of roots) {
    for (const labSlug of listDirs(join(root, 'labs'))) {
      const dir = join(root, 'labs', labSlug);
      const file = join(dir, 'lab.md');
      if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(labSlug)) problems.error(rel(dir), 'folder name must be lowercase words joined by hyphens');
      if (!existsSync(file)) {
        problems.error(rel(dir), 'missing lab.md');
        continue;
      }
      if (labs.has(labSlug)) {
        problems.error(rel(file), `a Lab named "${labSlug}" already exists`);
        continue;
      }
      const loaded = readValidated(file, rel(file), labFrontmatter, problems);
      if (!loaded) continue;
      const { fm } = loaded;
      if (!includeDrafts && fm.status === 'draft') continue;

      const board = BOARDS[fm.board];
      if (!board) problems.error(rel(file), `board "${fm.board}" is not a known Board (${Object.keys(BOARDS).join(', ')})`);
      for (const tool of fm.tools) {
        if (!TOOLS[tool]) problems.error(rel(file), `tool "${tool}" is not a known Tool`);
        else if (board && !board.tools.includes(tool)) problems.error(rel(file), `the ${board.name} can't attach the "${tool}" Tool`);
      }
      const firmware = join(dir, fm.firmware);
      if (!firmware.startsWith(dir + '/') || !existsSync(firmware)) {
        problems.error(rel(file), `firmware ${fm.firmware} does not exist in the Lab folder`);
      } else {
        checkFlagPlaceholder(fm, firmware, rel(file), problems);
      }
      checkNoRealFlags(dir, rel, problems);
      if (!existsSync(join(dir, 'checks.ts'))) problems.error(rel(dir), 'missing checks.ts');

      const steps: LoadedLab['steps'] = [];
      const stepDir = join(dir, 'steps');
      const stepFiles = existsSync(stepDir) ? readdirSync(stepDir).filter((n) => n.endsWith('.md')).sort() : [];
      for (const name of stepFiles) {
        const m = /^(\d{2})-([a-z0-9]+(?:-[a-z0-9]+)*)\.md$/.exec(name);
        const stepFile = join(stepDir, name);
        if (!m) {
          problems.error(rel(stepFile), 'Step files are named NN-<slug>.md');
          continue;
        }
        const step = readValidated(stepFile, rel(stepFile), stepFrontmatter, problems);
        if (!step) continue;
        if (steps.some((s) => s.slug === m[2])) problems.error(rel(stepFile), `Step slug "${m[2]}" is used twice`);
        steps.push({ slug: m[2] ?? '', file: stepFile, title: step.fm.title, hints: step.fm.hints, body: step.body });
      }
      if (steps.length === 0) problems.error(rel(dir), 'a Lab needs at least one Step in steps/');
      labs.set(labSlug, { slug: labSlug, dir, file, ...loaded, steps });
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
    // A Draft Path isn't part of a production build, so it can't break one.
    if (!visible(path.fm.status)) continue;
    const f = rel(path.file);
    const listed = new Map<string, number>();
    const moduleSlugs = new Set<string>();
    let publishedRequired = 0;
    for (const mod of path.fm.modules) {
      if (moduleSlugs.has(mod.slug)) problems.error(f, `module slug "${mod.slug}" is used twice`);
      moduleSlugs.add(mod.slug);
      for (const item of mod.items) {
        if ('lab' in item) {
          const lab = labs.get(item.lab);
          if (!lab) {
            const exists = roots.some((r) => existsSync(join(r, 'labs', item.lab, 'lab.md')));
            problems.error(f, exists ? `Lab "${item.lab}" is a Draft` : `Lab "${item.lab}" does not exist`);
            continue;
          }
          if (lab.fm.status === 'retired') problems.error(f, `Lab "${item.lab}" is Retired and must be removed from its Module`);
          else if (lab.fm.status === 'draft' && path.fm.status === 'published') problems.error(f, `a Published Path may not include the Draft Lab "${item.lab}"`);
          if (lab.fm.status === 'published' && !item.optional) publishedRequired++;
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
    if (scheme === 'lab') {
      const lab = labs.get(target);
      if (!lab) return { error: `Lab "${target}" does not exist` };
      if (isDraft(lab.fm.status) && !isDraft(sourceStatus)) return { error: `Lab "${target}" is a Draft` };
      return { url: labUrl(target) };
    }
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
      items: mod.items.flatMap((item): ItemSummary[] => {
        if ('lab' in item) {
          const lab = labs.get(item.lab);
          if (!lab || !visible(lab.fm.status) || lab.fm.status === 'retired') return [];
          return [
            {
              kind: 'lab',
              slug: lab.slug,
              title: lab.fm.title,
              minutes: lab.fm.minutes,
              status: lab.fm.status,
              optional: item.optional,
              url: labUrl(lab.slug),
              access: lab.fm.access,
            },
          ];
        }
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
      updatedAt: gitUpdated(path.dir),
    });

    for (const lesson of path.lessons.values()) {
      if (!visible(lesson.fm.status)) continue;
      const refs = new Set<string>();
      const html = await render(lesson.body, lesson.file, lesson.dir, lesson.fm.status, refs);
      checkUnreferencedMedia(lesson.dir, refs);
      const checkpoint = loadCheckpoint(lesson.dir, rel(join(lesson.dir, 'checkpoint.yaml')), problems);
      if (checkpoint) checkpoints[lessonKey(path.slug, lesson.slug)] = { questions: checkpoint.graded };
      manifestLessons.push({ path: path.slug, lesson: lesson.slug, status: lesson.fm.status, hasCheckpoint: checkpoint !== null });
      const position = ordered.findIndex((o) => o.item.kind === 'lesson' && o.item.slug === lesson.slug);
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
        level: path.fm.level,
        updatedAt: gitUpdated(lesson.dir),
        readingMinutes: readingMinutes(html),
      });
    }
  }

  const labPages: LabPage[] = [];
  const manifestLabs: ServerManifest['labs'] = [];
  for (const lab of labs.values()) {
    const refs = new Set<string>();
    const introHtml = await render(lab.body, lab.file, lab.dir, lab.fm.status, refs);
    const board = BOARDS[lab.fm.board];
    labPages.push({
      slug: lab.slug,
      title: lab.fm.title,
      summary: lab.fm.summary,
      minutes: lab.fm.minutes,
      status: lab.fm.status,
      access: lab.fm.access,
      url: labUrl(lab.slug),
      benchUrl: benchUrl(lab.slug),
      board: { id: lab.fm.board, name: board?.name ?? lab.fm.board, mcu: board?.mcu ?? '' },
      tools: lab.fm.tools,
      learn: lab.fm.learn,
      introHtml,
      steps: lab.steps.map((s) => ({ slug: s.slug, title: s.title })),
      updatedAt: gitUpdated(lab.dir),
    });
    const steps: ServerManifest['labs'][number]['steps'] = [];
    for (const step of lab.steps) {
      steps.push({ slug: step.slug, title: step.title, hints: step.hints, html: await render(step.body, step.file, lab.dir, lab.fm.status, refs) });
    }
    const checksJs = await bundleChecks(lab, rel, problems);
    manifestLabs.push({
      slug: lab.slug,
      title: lab.fm.title,
      status: lab.fm.status,
      access: lab.fm.access,
      board: lab.fm.board,
      firmware: relative(contentDir, join(lab.dir, lab.fm.firmware)),
      flag: lab.fm.flag,
      steps,
      checksJs,
    });
  }

  // ---- pricing ----
  let pricing: Pricing = { placeholder: true, plans: [] };
  const pricingFile = join(contentDir, 'pricing.yaml');
  if (existsSync(pricingFile)) {
    const parsed = pricingSchema.safeParse(parse(readFileSync(pricingFile, 'utf8')) ?? {});
    if (!parsed.success) {
      for (const issue of parsed.error.issues) problems.error('pricing.yaml', `${issue.path.join('.')}: ${issue.message}`);
    } else {
      const { plans, prices } = parsed.data;
      for (const plan of plans) {
        for (const cur of ['INR', 'USD'] as const) {
          if (!prices[cur][plan.id]) problems.error('pricing.yaml', `no ${cur} price for plan "${plan.id}"`);
        }
      }
      pricing = {
        placeholder: parsed.data.placeholder,
        plans: plans.map((p) => ({ id: p.id, months: p.months, prices: { INR: prices.INR[p.id] ?? 0, USD: prices.USD[p.id] ?? 0 } })),
      };
    }
  }

  // ---- legal pages ----
  const { legal, accessibility, placeholders, seller } = await buildLegal(contentDir, problems, (body, file, dir) =>
    renderMarkdown(body, { file: rel(file), dir, media, resolveLink: resolverFor('published'), error: (m) => problems.error(rel(file), m), warn: (m) => problems.warn(rel(file), m), referencedMedia: new Set(), sitePaths: LEGAL_SITE_PATHS }),
  );
  // Placeholders must be filled before launch; the lawyer review (#21) checks them.
  for (const p of placeholders) problems.warn(p.split(':')[0] ?? 'legal', `still has a placeholder to fill in before launch: ${p.split(': ').slice(1).join(': ')}`);

  // ---- URLs: redirects, and nothing from the last Release may disappear (ADR 0005) ----
  const urls = [...pathPages.map((p) => p.url), ...lessonPages.map((l) => l.url), ...labPages.map((l) => l.url)].sort();
  const redirects = loadRedirects(contentDir, new Set(urls), problems);
  if (contentSet === 'production') {
    const live = new Set([...urls, ...redirects.map((r) => r.from)]);
    for (const url of readPublishedUrls(contentDir)) {
      if (!live.has(url)) {
        problems.error('published-urls.txt', `${url} was Published in the last Release but is gone: Retire it instead, or add a redirect to content/redirects.yaml`);
      }
    }
  }

  if (problems.errors.length > 0) throw new ContentBuildError(problems.list);

  const summaries = new Map(pathPages.map((p): [string, PathSummary] => [p.slug, summaryOf(p)]));
  const content: SiteContent = {
    contentSet,
    legal,
    accessibility,
    seller,
    catalogue: LEVELS.map((level) => ({
      level,
      paths: catalogue[level].flatMap((slug) => {
        const s = summaries.get(slug);
        return s && s.status !== 'retired' ? [s] : [];
      }),
    })),
    paths: pathPages,
    lessons: lessonPages,
    labs: labPages,
    pricing,
  };
  const manifest: ServerManifest = {
    contentSet,
    urls,
    termsVersion: legal.find((l) => l.id === 'terms')?.versions[0]?.effective ?? null,
    redirects,
    paths: pathPages.map((p) => ({
      slug: p.slug,
      title: p.title,
      status: p.status,
      items: p.modules.flatMap((m) => m.items.map((i) => ({ kind: i.kind, slug: i.slug, title: i.title, optional: i.optional }))),
    })),
    lessons: manifestLessons,
    labs: manifestLabs,
    pricing,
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
