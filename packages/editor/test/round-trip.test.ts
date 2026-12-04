// @vitest-environment jsdom
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { editorViewCtx } from '@milkdown/kit/core';
import { hwdojoEditor, toMarkdown } from '../src/markdown.ts';

// Every Published and Fixture Lesson and Path page goes through the editor's parse-and-save path
// unchanged, byte for byte (ticket #145; the guard from #137).
const CONTENT = resolve(import.meta.dirname, '../../../content');
const pages = (dir: string): string[] =>
  readdirSync(dir).flatMap((name) => {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) return pages(full);
    return name === 'path.md' || (name === 'index.md' && full.includes('/lessons/')) ? [full] : [];
  });

async function roundTrip(markdown: string) {
  const root = document.createElement('div');
  const editor = await hwdojoEditor(root, markdown).create();
  try {
    return toMarkdown(editor);
  } finally {
    await editor.destroy();
  }
}

const files = [...pages(join(CONTENT, 'paths')), ...pages(join(CONTENT, 'fixtures/paths'))];

describe('the editor round-trips every Lesson and Path page byte-exact', () => {
  it('finds the pages', () => expect(files.length).toBeGreaterThan(10));
  for (const file of files) {
    it(relative(CONTENT, file), async () => {
      // The body after the frontmatter, split the way the build splits it.
      const body = /^---\r?\n[\s\S]*?\r?\n---\r?\n?([\s\S]*)$/.exec(readFileSync(file, 'utf8'))?.[1] ?? '';
      expect(await roundTrip(body)).toBe(body);
    });
  }
});

describe('what the editor can edit opens as blocks, not raw text', () => {
  it('every figure in today’s pages is an editable figure', async () => {
    let figures = 0;
    let raw = 0;
    for (const file of files) {
      const body = readFileSync(file, 'utf8');
      const editor = await hwdojoEditor(document.createElement('div'), body).create();
      editor.action((ctx) =>
        ctx.get(editorViewCtx).state.doc.descendants((node) => {
          if (node.type.name === 'figure') figures++;
          if (node.type.name === 'raw_block') raw++;
        }),
      );
      await editor.destroy();
    }
    expect(figures).toBeGreaterThanOrEqual(13);
    expect(raw).toBe(0);
  });

  it('a figure with #id or .class shorthand is kept raw', async () => {
    const md = '::figure[Cap]{#x src="./a.png" alt="A"}\n';
    const editor = await hwdojoEditor(document.createElement('div'), md).create();
    expect(editor.action((ctx) => ctx.get(editorViewCtx).state.doc.firstChild?.type.name)).toBe('raw_block');
    await editor.destroy();
  });
});

describe('what the editor cannot edit is kept exactly', () => {
  it.each([
    ['an unknown block directive', 'Before.\n\n:::danger\nBoom.\n:::\n\nAfter.\n'],
    ['an unknown leaf directive', 'Before.\n\n::video{src="x.mp4"}\n\nAfter.\n'],
    ['an unknown text directive and times', 'At 10:30 see note:this and :abbr[HW].\n'],
    ['figure attributes in another order, and kbd', '::figure[A *board*]{alt="The board" src="./b.png"}\n\nPress :kbd[Ctrl+C].\n'],
    ['links of every kind', 'See [one](lesson:p/a), [two](path:p), [three](lab:x), [four](article:y) and [five](https://hwdojo.com).\n'],
    ['nested callouts and lists', ':::warning\nCareful:\n\n- one\n- two\n:::\n'],
  ])('%s', async (_name, md) => {
    expect(await roundTrip(md)).toBe(md);
  });
});
