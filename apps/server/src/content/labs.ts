import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { type SourceLab, splitFrontmatter } from '@hwdojo/content';
import { stringify } from 'yaml';

/**
 * Labs in the admin (spec #139, ticket #152). A Lab is two halves:
 * - its **Lab package** in git: Board, tools, firmware, Flag settings, Checks, solution and which
 *   Steps exist, in order (their file names give the slugs). Code review covers all of it.
 * - its **text** in Postgres, in Revisions like any page: title, summary, minutes, what you'll
 *   learn, free or paid, the introduction, and each Step's title, body and hints.
 * The build puts them back together into the same documents the files hold, so pages and the
 * Bench come out exactly as before.
 */

/** Text fields an Editor changes. `access` (free or paid) is an Admin action with a reason. */
export const LAB_TEXT = ['title', 'summary', 'minutes', 'learn'] as const;

export interface LabStepText {
  slug: string;
  title: string;
  hints: string[];
  body: string;
}
export type Fields = Record<string, unknown>;

const STEP_FILE = /^(\d{2})-([a-z0-9]+(?:-[a-z0-9]+)*)\.md$/;

/** The Steps a Lab package defines, in order. */
export const packageSteps = (lab: SourceLab): { slug: string; fileName: string }[] =>
  lab.steps.flatMap((s) => {
    const m = STEP_FILE.exec(s.fileName);
    return m ? [{ slug: m[2]!, fileName: s.fileName }] : [];
  });

/** A Lab's text as the files have it: what the one-time import stores in a Revision. */
export function labTextOf(lab: SourceLab): { status: string; fields: Fields; body: string } | null {
  const split = splitFrontmatter(lab.doc.text);
  if (!split) return null;
  const fm = split.data as Fields;
  const steps: LabStepText[] = [];
  for (const s of lab.steps) {
    const m = STEP_FILE.exec(s.fileName);
    const step = splitFrontmatter(s.doc.text);
    if (!m || !step) continue;
    const sfm = step.data as Fields;
    steps.push({ slug: m[2]!, title: String(sfm.title ?? ''), hints: Array.isArray(sfm.hints) ? sfm.hints.map(String) : [], body: step.body });
  }
  const fields: Fields = { steps };
  for (const k of [...LAB_TEXT, 'access']) if (fm[k] !== undefined) fields[k] = fm[k];
  return { status: String(fm.status ?? 'draft'), fields, body: split.body };
}

/**
 * The Lab as the build reads it: the package's own settings from git, with the text, state and
 * access from a Revision. Steps keep the package's set and order; a Step the Revision doesn't have
 * yet (newly added to the package) keeps the package's text until someone edits it.
 */
export function labWithText(lab: SourceLab, state: string, fields: Fields, body: string): SourceLab {
  const split = splitFrontmatter(lab.doc.text);
  if (!split) return lab;
  const fm: Fields = { ...(split.data as Fields) };
  for (const k of [...LAB_TEXT, 'access']) if (fields[k] !== undefined) fm[k] = fields[k];
  fm.status = state;
  const texts = new Map(((fields.steps as LabStepText[] | undefined) ?? []).map((s) => [s.slug, s]));
  return {
    ...lab,
    doc: { ...lab.doc, text: `---\n${stringify(fm)}---\n${body}` },
    steps: lab.steps.map((s) => {
      const text = texts.get(STEP_FILE.exec(s.fileName)?.[2] ?? '');
      if (!text) return s;
      const sfm: Fields = { title: text.title, ...(text.hints.length ? { hints: text.hints } : {}) };
      return { ...s, doc: { ...s.doc, text: `---\n${stringify(sfm)}---\n${text.body}` } };
    }),
  };
}

/** Is this Lab's package in the code that's running (content/labs or, outside production, content/fixtures/labs)? */
export const hasPackage = (contentDir: string, slug: string) => existsSync(join(contentDir, 'labs', slug, 'lab.md')) || existsSync(join(contentDir, 'fixtures', 'labs', slug, 'lab.md'));
