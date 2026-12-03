import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

// Minimal content trees for the content-store tests (the same shapes as packages/content/test/tree.ts).

/** Writes a content tree into a fresh temp directory. */
export function tree(files: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), 'hwdojo-content-'));
  for (const [path, data] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), data);
  }
  return root;
}

export const pathMd = (fields: { title?: string; status?: string; modules: string }) =>
  `---\ntitle: ${fields.title ?? 'A Path'}\nlevel: CHH\nsummary: A summary.\nstatus: ${fields.status ?? 'published'}\nmodules:\n${fields.modules}\n---\nIntro.\n`;

export const lessonMd = (body = 'Body.', fields: { title?: string; status?: string } = {}) =>
  `---\ntitle: ${fields.title ?? 'A Lesson'}\nsummary: A lesson summary.\nminutes: 5\nstatus: ${fields.status ?? 'published'}\n---\n${body}\n`;

export const oneModule = (...lessons: string[]) => `  - slug: basics\n    title: Basics\n    items:\n${lessons.map((l) => `      - lesson: ${l}`).join('\n')}`;

/** One Published CHH Path "p" with Lessons "a" and "b". */
export const validTree = (extra: Record<string, string> = {}) => ({
  'catalogue.yaml': 'CHH:\n  - p\n',
  'paths/p/path.md': pathMd({ modules: oneModule('a', 'b') }),
  'paths/p/lessons/a/index.md': lessonMd('First.', { title: 'Lesson A' }),
  'paths/p/lessons/b/index.md': lessonMd('Second.', { title: 'Lesson B' }),
  ...extra,
});
