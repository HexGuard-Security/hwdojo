import { describe, expect, it } from 'vitest';
import { ContentBuildError } from '../src/problems.ts';
import { build, lessonMd, oneModule, pathMd, tree, validTree } from './tree.ts';

// Glossary terms (spec #139, ticket #156).
const termMd = (fields: Record<string, string> = {}, body = '') =>
  `---\n${Object.entries({ title: 'UART', definition: 'A two-wire serial link most boards use for their console.', status: 'published', ...fields })
    .map(([k, v]) => `${k}: ${v}`)
    .join('\n')}\n---\n${body}\n`;
const articleMd = (body: string, status = 'published') => `---\ntitle: An Article\nsummary: An Article summary that is long enough.\nstatus: ${status}\n---\n${body}\n`;

async function errorsOf(files: Record<string, string | Buffer>, set: 'production' | 'test' = 'test'): Promise<string[]> {
  try {
    await build(tree(files), set);
    return [];
  } catch (e) {
    if (!(e instanceof ContentBuildError)) throw e;
    return e.problems.filter((p) => p.severity === 'error').map((p) => `${p.file}: ${p.message}`);
  }
}

describe('Glossary terms', () => {
  it('build to /glossary/<slug>, A to Z, with other names, a body, Related, and the definition as search description', async () => {
    const { content, manifest } = await build(
      tree(
        validTree({
          'glossary/uart/index.md': termMd({ aka: '\n  - serial console', related: '\n  - term:jtag\n  - lesson:p/a' }, 'Usually **115200** baud.'),
          'glossary/jtag/index.md': termMd({ title: 'JTAG', definition: 'A test and debug port found on most chips.' }),
          'glossary/bus-pirate/index.md': termMd({ title: 'bus pirate', definition: 'A small tool that speaks many buses.' }),
        }),
      ),
    );
    expect(content.terms.map((t) => t.title)).toEqual(['bus pirate', 'JTAG', 'UART']);
    const uart = content.terms.find((t) => t.slug === 'uart')!;
    expect(uart).toMatchObject({ url: '/glossary/uart', aka: ['serial console'], related: [{ kind: 'term', title: 'JTAG', url: '/glossary/jtag' }, { kind: 'lesson', title: 'Lesson A', url: '/paths/p/a' }] });
    expect(uart.html).toContain('<strong>115200</strong>');
    expect(uart.search).toEqual({ title: 'UART · hwdojo', description: 'A two-wire serial link most boards use for their console.', hidden: false });
    expect(content.terms.find((t) => t.slug === 'jtag')!.html).toBe('');
    expect(manifest.urls).toEqual(expect.arrayContaining(['/glossary/uart', '/glossary/jtag']));
  });

  it('Used in lists exactly the Published Lessons and Articles that link to the term', async () => {
    const { content } = await build(
      tree(
        validTree({
          'paths/p/path.md': pathMd({ modules: oneModule('a', 'b', 'd') }),
          'paths/p/lessons/a/index.md': lessonMd('On [UART](term:uart) and [UART again](term:uart).', { title: 'Lesson A' }),
          'paths/p/lessons/d/index.md': lessonMd('A Draft linking [UART](term:uart).', { title: 'Lesson D', status: 'draft' }),
          'articles/x/index.md': articleMd('See [UART](term:uart).'),
          'articles/y/index.md': articleMd('Draft on [UART](term:uart).', 'draft'),
          'glossary/uart/index.md': termMd(),
          'glossary/jtag/index.md': termMd({ title: 'JTAG', related: '\n  - term:uart' }, 'Unlike [UART](term:uart).'),
        }),
      ),
    );
    const uart = content.terms.find((t) => t.slug === 'uart')!;
    // Once each, Drafts left out; other terms' links and Related lists don't count.
    expect(uart.usedIn).toEqual([
      { kind: 'article', title: 'An Article', url: '/articles/x' },
      { kind: 'lesson', title: 'Lesson A', url: '/paths/p/a' },
    ]);
    expect(content.lessons.find((l) => l.slug === 'a')!.html).toContain('href="/glossary/uart"');
  });

  it('Drafts stay out of production, and Published pages can’t link to one', async () => {
    const files = validTree({ 'glossary/soon/index.md': termMd({ status: 'draft' }) });
    const { content } = await build(tree(files), 'production');
    expect(content.terms).toEqual([]);
    // A Published page linking to it builds; the link is plain text until the term is published.
    const linked = await build(tree({ ...files, 'paths/p/lessons/a/index.md': lessonMd('[soon](term:soon)') }), 'production');
    expect(linked.content.lessons.find((l) => l.slug === 'a')?.html).toContain('<span>soon</span>');
    expect(linked.warnings.map((w) => w.message)).toContainEqual(expect.stringContaining('Glossary term "soon" is a Draft'));
  });

  it.each([
    ['a link to a term that doesn’t exist', { 'paths/p/lessons/a/index.md': lessonMd('[x](term:nope)') }, 'Glossary term "nope" does not exist'],
    ['a term without a definition', { 'glossary/x/index.md': '---\ntitle: X\nstatus: published\n---\n' }, 'definition'],
    ['a definition over 320 characters', { 'glossary/x/index.md': termMd({ definition: 'x'.repeat(321) }) }, 'definition'],
    ['a term related to itself', { 'glossary/uart/index.md': termMd({ related: '\n  - term:uart' }) }, 'related: a page can’t be related to itself'],
  ])('fails on %s', async (_name, files, message) => {
    expect((await errorsOf(validTree(files))).join('\n')).toContain(message);
  });

  it('a Published term may link a Lesson in a Draft Path: in production it shows as plain text and is left out of Related', async () => {
    const files = validTree({
      'catalogue.yaml': 'CHH:\n  - p\n  - wip\n',
      'paths/wip/path.md': pathMd({ status: 'draft', modules: oneModule('x') }),
      'paths/wip/lessons/x/index.md': lessonMd('X', { status: 'draft' }),
      'glossary/uart/index.md': termMd({ related: '\n  - lesson:wip/x\n  - path:wip' }, 'See [the Lesson](lesson:wip/x).'),
    });
    const { content, warnings } = await build(tree(files), 'production');
    const uart = content.terms.find((t) => t.slug === 'uart');
    expect(uart?.related).toEqual([]);
    expect(uart?.html).toContain('<span>the Lesson</span>');
    expect(warnings.map((w) => w.message)).toEqual(expect.arrayContaining([expect.stringContaining('Lesson "wip/x" is a Draft'), expect.stringContaining('Path "wip" is a Draft')]));
    // A Lesson in no Path at all is still an error.
    expect(await errorsOf({ ...files, 'glossary/uart/index.md': termMd({ related: '\n  - lesson:nowhere/x' }) }, 'production')).toContainEqual(expect.stringContaining('does not exist'));
  });
});
