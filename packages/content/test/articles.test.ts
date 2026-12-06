import { describe, expect, it } from 'vitest';
import { ContentBuildError } from '../src/problems.ts';
import { build, lessonMd, tree, validTree } from './tree.ts';

// Articles (spec #139, ticket #155).
const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="20"><rect width="40" height="20"/></svg>';
const articleMd = (fields: Record<string, string> = {}, body = 'An Article body with [a Lesson](lesson:p/a).') =>
  `---\n${Object.entries({ title: 'Reading boot banners', summary: 'What a board prints at power-on.', status: 'published', ...fields })
    .map(([k, v]) => `${k}: ${v}`)
    .join('\n')}\n---\n${body}\n`;

async function errorsOf(files: Record<string, string | Buffer>, set: 'production' | 'test' = 'test'): Promise<string[]> {
  try {
    await build(tree(files), set);
    return [];
  } catch (e) {
    if (!(e instanceof ContentBuildError)) throw e;
    return e.problems.filter((p) => p.severity === 'error').map((p) => `${p.file}: ${p.message}`);
  }
}

describe('Articles', () => {
  it('build to /articles/<slug> with a cover, Related pages, byline, dates and reading time', async () => {
    const { content, manifest } = await build(
      tree(
        validTree({
          'articles/banners/index.md': articleMd({ cover: './cover.svg', coverAlt: 'A console', author: 'Asha K', published: '2026-11-20', related: '\n  - lesson:p/b\n  - path:p\n  - article:other' }),
          'articles/banners/cover.svg': svg,
          'articles/other/index.md': articleMd({ title: 'Another one', published: '2026-11-25' }, 'Back to [the banners](article:banners).'),
        }),
      ),
    );
    const a = content.articles.find((x) => x.slug === 'banners')!;
    expect(a).toMatchObject({ url: '/articles/banners', author: 'Asha K', publishedAt: '2026-11-20T00:00:00.000Z', readingMinutes: 1 });
    expect(a.coverHtml).toMatch(/^<img src="\/media\/[0-9a-f]{12}\.svg" alt="A console"/);
    expect(a.related).toEqual([
      { kind: 'lesson', title: 'Lesson B', url: '/paths/p/b' },
      { kind: 'path', title: 'A Path', url: '/paths/p' },
      { kind: 'article', title: 'Another one', url: '/articles/other' },
    ]);
    expect(a.html).toContain('href="/paths/p/a"');
    expect(a.search.title).toBe('Reading boot banners · hwdojo');
    // article: links resolve; newest first.
    expect(content.articles.find((x) => x.slug === 'other')!.html).toContain('href="/articles/banners"');
    expect(content.articles.map((x) => x.slug)).toEqual(['other', 'banners']);
    expect(manifest.urls).toEqual(expect.arrayContaining(['/articles/banners', '/articles/other']));
  });

  it('a Lesson’s article: link resolves; a byline is "hwdojo" when no author name is set', async () => {
    const { content } = await build(tree(validTree({ 'articles/x/index.md': articleMd(), 'paths/p/lessons/a/index.md': lessonMd('Read [this](article:x).') })));
    expect(content.lessons.find((l) => l.slug === 'a')!.html).toContain('href="/articles/x"');
    expect(content.articles[0]!.author).toBe('hwdojo');
  });

  it('Drafts are left out of production: their address isn’t built and a Published page can’t link to one', async () => {
    const files = validTree({ 'articles/soon/index.md': articleMd({ status: 'draft' }) });
    const { content, manifest } = await build(tree(files), 'production');
    expect(content.articles).toEqual([]);
    expect(manifest.urls).not.toContain('/articles/soon');
    // A Published page linking to it builds; the link is plain text until the Article is published.
    const linked = await build(tree({ ...files, 'paths/p/lessons/a/index.md': lessonMd('See [soon](article:soon).') }), 'production');
    expect(linked.content.lessons.find((l) => l.slug === 'a')?.html).toContain('<span>soon</span>');
    expect(linked.warnings.map((w) => w.message)).toContainEqual(expect.stringContaining('Article "soon" is a Draft'));
  });

  it.each([
    ['a cover without alt text', { 'articles/x/index.md': articleMd({ cover: './c.svg' }), 'articles/x/c.svg': svg }, 'coverAlt: a cover needs coverAlt'],
    ['a related page that doesn’t exist', { 'articles/x/index.md': articleMd({ related: '\n  - lesson:p/nope' }) }, 'related: Lesson "p/nope" does not exist'],
    ['a related reference in the wrong form', { 'articles/x/index.md': articleMd({ related: '\n  - /paths/p' }) }, 'must be lesson:<path>/<lesson>'],
    ['an Article related to itself', { 'articles/x/index.md': articleMd({ related: '\n  - article:x' }) }, 'an Article can’t be related to itself'],
    ['an Article without a summary', { 'articles/x/index.md': '---\ntitle: T\nstatus: published\n---\nBody.\n' }, 'summary'],
  ])('fails on %s', async (_name, files, message) => {
    expect((await errorsOf(validTree(files))).join('\n')).toContain(message);
  });
});
