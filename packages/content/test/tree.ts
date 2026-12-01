import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { encodedPlaceholder, encodingFor } from '@hwdojo/shared/flags';
import { buildContent } from '../src/build.ts';
import type { ContentSet } from '../src/model.ts';

/** Writes a content tree into a fresh temp directory. */
export function tree(files: Record<string, string | Buffer>): string {
  const root = mkdtempSync(join(tmpdir(), 'hwdojo-content-'));
  for (const [path, data] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), data);
  }
  return root;
}

export function build(root: string, contentSet: ContentSet = 'test') {
  return buildContent({ contentDir: root, contentSet, media: { dir: join(root, '.out-media'), urlPrefix: '/media' } });
}

export const pathMd = (fields: { title?: string; level?: string; status?: string; modules: string }, body = 'Intro.') =>
  `---\ntitle: ${fields.title ?? 'A Path'}\nlevel: ${fields.level ?? 'CHH'}\nsummary: A summary.\nstatus: ${fields.status ?? 'published'}\nmodules:\n${fields.modules}\n---\n${body}\n`;

export const lessonMd = (body = 'Body.', fields: { title?: string; status?: string; minutes?: number } = {}) =>
  `---\ntitle: ${fields.title ?? 'A Lesson'}\nsummary: A lesson summary.\nminutes: ${fields.minutes ?? 5}\nstatus: ${fields.status ?? 'published'}\n---\n${body}\n`;

/** One module listing the given lessons. */
export const oneModule = (...lessons: string[]) =>
  `  - slug: basics\n    title: Basics\n    items:\n${lessons.map((l) => `      - lesson: ${l}`).join('\n')}`;

/** A minimal valid tree: one Published CHH Path "p" with Lessons "a" and "b". */
export function validTree(extra: Record<string, string | Buffer> = {}): Record<string, string | Buffer> {
  return {
    'catalogue.yaml': 'CHH:\n  - p\n',
    'paths/p/path.md': pathMd({ modules: oneModule('a', 'b') }),
    'paths/p/lessons/a/index.md': lessonMd('First.', { title: 'Lesson A' }),
    'paths/p/lessons/b/index.md': lessonMd('Second.', { title: 'Lesson B' }),
    ...extra,
  };
}

/** A firmware image carrying the xor8:0x5A placeholder `copies` times. */
export const imageWithPlaceholder = (copies = 1, length = 30) => {
  const ph = Buffer.from(encodedPlaceholder(length, encodingFor('xor8:0x5A')!));
  return Buffer.concat([Buffer.from([0x0c, 0x94]), ...Array.from({ length: copies }, () => ph), Buffer.from([0x00])]);
};

/** A minimal valid Lab folder. */
export const labFiles = (
  slug: string,
  fields: { status?: string; board?: string; encoding?: string; firmware?: string; image?: Buffer; length?: number } = {},
): Record<string, string | Buffer> => ({
  [`labs/${slug}/lab.md`]: `---\ntitle: Lab ${slug}\nsummary: A Lab.\nminutes: 15\nstatus: ${fields.status ?? 'published'}\naccess: free\nboard: ${fields.board ?? 'arduino-uno'}\ntools: []\nfirmware: ${fields.firmware ?? 'firmware/image.bin'}\nflag:\n  word: blink\n  length: ${fields.length ?? 30}\n  encoding: ${fields.encoding ?? 'xor8:0x5A'}\n  version: 1\nlearn:\n  - Something\n---\nLab intro.\n`,
  [`labs/${slug}/firmware/image.bin`]: fields.image ?? imageWithPlaceholder(),
  [`labs/${slug}/checks.ts`]: "export default { 'first-step': () => true, 'second-step': (b) => b.resets > 0 };\n",
  [`labs/${slug}/steps/01-first-step.md`]: '---\ntitle: First step\nhints:\n  - A hint.\n---\nDo the thing.\n',
  [`labs/${slug}/steps/02-second-step.md`]: '---\ntitle: Second step\n---\nDo the next thing.\n',
});
