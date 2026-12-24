import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { gitUpdated, readingMinutes } from '../src/build.ts';
import { ContentBuildError } from '../src/problems.ts';
import { build, lessonMd, oneModule, pathMd, tree, validTree } from './tree.ts';

async function errorsOf(files: Record<string, string | Buffer>, set: 'production' | 'test' = 'production'): Promise<string[]> {
  try {
    await build(tree(files), set);
  } catch (e) {
    if (e instanceof ContentBuildError) return e.problems.filter((p) => p.severity === 'error').map((p) => `${p.file}: ${p.message}`);
    throw e;
  }
  return [];
}

describe('redirects', () => {
  it('serves content/redirects.yaml entries through the manifest', async () => {
    const { manifest } = await build(tree(validTree({ 'redirects.yaml': '- from: /paths/p/old-a\n  to: /paths/p/a\n- from: /paths/gone\n  to: /paths\n' })));
    expect(manifest.redirects).toEqual([
      { from: '/paths/p/old-a', to: '/paths/p/a' },
      { from: '/paths/gone', to: '/paths' },
    ]);
  });

  it('includes redirects to Arsenal, SHURIKEN Mk.I and Silicon Breach in the manifest', async () => {
    const yaml = [
      '- from: /hardware\n  to: /arsenal',
      '- from: /shuriken\n  to: /arsenal/shuriken-mk1',
      '- from: /breach\n  to: /silicon-breach',
    ].join('\n');
    const { manifest } = await build(tree(validTree({ 'redirects.yaml': yaml })));
    expect(manifest.redirects).toEqual([
      { from: '/hardware', to: '/arsenal' },
      { from: '/shuriken', to: '/arsenal/shuriken-mk1' },
      { from: '/breach', to: '/silicon-breach' },
    ]);
  });

  it('refuses bad shapes, live sources, missing targets, duplicates and chains', async () => {
    const yaml = [
      '- from: /Paths/Old\n  to: /paths/p/a',
      '- from: /paths/x/\n  to: /paths/p/a',
      '- from: /paths/p/a\n  to: /paths/p/b',
      '- from: /paths/y\n  to: /paths/nowhere',
      '- from: /paths/z\n  to: /paths/p/a',
      '- from: /paths/z\n  to: /paths/p/b',
      '- from: /paths/w\n  to: /paths/z',
    ].join('\n');
    const errors = await errorsOf(validTree({ 'redirects.yaml': yaml }), 'test');
    expect(errors).toEqual(
      expect.arrayContaining([
        expect.stringContaining('from "/Paths/Old" must be a lowercase, hyphenated path'),
        expect.stringContaining('from "/paths/x/" must be a lowercase, hyphenated path'),
        expect.stringContaining("/paths/p/a still exists, so it can't be redirected"),
        expect.stringContaining('/paths/nowhere is not a page in this build'),
        expect.stringContaining('/paths/z is redirected twice'),
        expect.stringContaining('/paths/w → /paths/z chains into another redirect'),
      ]),
    );
  });
});

describe("the last Release's Published URLs", () => {
  it('fails the production build when one disappears without a redirect', async () => {
    const renamed = { ...validTree(), 'published-urls.txt': '# last Release\n/paths/p\n/paths/p/a\n/paths/p/old-b\n' };
    expect(await errorsOf(renamed)).toEqual([
      'published-urls.txt: /paths/p/old-b was Published in the last Release but is gone: Retire it instead, or add a redirect to content/redirects.yaml',
    ]);
    expect(await errorsOf({ ...renamed, 'redirects.yaml': '- from: /paths/p/old-b\n  to: /paths/p/b\n' })).toEqual([]);
  });

  it('a Retired page keeps its URL, so it still counts', async () => {
    const files = validTree({
      'paths/p/lessons/b/index.md': lessonMd('Old body.', { status: 'retired' }),
      'paths/p/path.md': pathMd({ modules: oneModule('a') }),
      'published-urls.txt': '/paths/p/b\n',
    });
    expect(await errorsOf(files)).toEqual([]);
  });
});

describe('dates and reading time', () => {
  it('reading time is about 200 words a minute, at least 1, ignoring code blocks', () => {
    expect(readingMinutes('<p>short</p>')).toBe(1);
    expect(readingMinutes(`<p>${'word '.repeat(1000)}</p><pre>${'code '.repeat(5000)}</pre>`)).toBe(5);
  });

  it('"Updated" comes from the last git commit touching the folder', () => {
    const dir = tree({ 'paths/p/lessons/a/index.md': 'x' });
    const git = (...args: string[]) => execFileSync('git', args, { cwd: dir, stdio: 'ignore', env: { ...process.env, GIT_COMMITTER_DATE: '2026-11-20T09:00:00Z', GIT_AUTHOR_DATE: '2026-11-20T09:00:00Z' } });
    expect(gitUpdated(join(dir, 'paths/p/lessons/a'))).toBeNull();
    git('init', '-q');
    git('-c', 'user.email=t@example.com', '-c', 'user.name=t', 'add', '.');
    git('-c', 'user.email=t@example.com', '-c', 'user.name=t', 'commit', '-q', '-m', 'x');
    expect(gitUpdated(join(dir, 'paths/p/lessons/a'))).toBe('2026-11-20T09:00:00.000Z');
  });

  it('Lessons carry their Level, reading time and update date', async () => {
    const { content } = await build(tree(validTree()));
    expect(content.lessons[0]).toMatchObject({ level: 'CHH', readingMinutes: 1, updatedAt: null });
  });
});

describe('search and sharing fields (#157)', () => {
  it('a page uses its overrides, else its title and summary; hidden pages are noindex material', async () => {
    const lesson = '---\ntitle: Lesson A\nsummary: A lesson summary.\nminutes: 5\nstatus: published\nsearchTitle: Find the console\nsearchDescription: Ground, TX and RX, found in five minutes.\nhideFromSearch: true\n---\nFirst.\n';
    const { content } = await build(tree(validTree({ 'paths/p/lessons/a/index.md': lesson })));
    expect(content.lessons.find((l) => l.slug === 'a')!.search).toEqual({ title: 'Find the console', description: 'Ground, TX and RX, found in five minutes.', hidden: true });
    expect(content.lessons.find((l) => l.slug === 'b')!.search).toEqual({ title: 'Lesson B · A Path · hwdojo', description: 'A lesson summary.', hidden: false });
    expect(content.paths[0]!.search).toEqual({ title: 'A Path · hwdojo', description: 'A summary.', hidden: false });
  });

  it('reads the site pages’ overrides from site-pages.yaml, and refuses unknown pages', async () => {
    const { content } = await build(tree(validTree({ 'site-pages.yaml': 'paths:\n  title: Hardware hacking Paths · hwdojo\n' })));
    expect(content.sitePages).toEqual({ paths: { title: 'Hardware hacking Paths · hwdojo' } });
    expect((await build(tree(validTree()))).content.sitePages).toEqual({});
    expect(await errorsOf(validTree({ 'site-pages.yaml': 'blog:\n  title: Blog\n' }), 'test')).toEqual([expect.stringContaining('site-pages.yaml')]);
  });
});
