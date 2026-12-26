import { cpSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { buildContent } from '../src/build.ts';
import { knownUrls, scanRelease, unpublishedUrls } from '../src/release-scan.ts';
import { build, labFiles, lessonMd, pathMd, oneModule, tree, validTree } from './tree.ts';

function out(files: Record<string, string>) {
  const dir = mkdtempSync(join(tmpdir(), 'hwdojo-dist-'));
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(join(dir, name, '..'), { recursive: true });
    writeFileSync(join(dir, name), text);
  }
  return dir;
}

describe('knownUrls', () => {
  const fixtures = Object.fromEntries(Object.entries(validTree(labFiles('fixture-only'))).map(([name, data]) => [`fixtures/${name}`, data]));

  it('keeps Fixture and Lab addresses after the root catalogue and Paths move', async () => {
    const dir = tree({ ...fixtures, ...labFiles('remaining') });
    cpSync(new URL('../../../content/legal', import.meta.url), join(dir, 'legal'), { recursive: true });
    const urls = await knownUrls(dir, join(dir, '.media'));
    expect(urls.sort()).toEqual(['/labs/fixture-only', '/labs/remaining', '/paths/p', '/paths/p/a', '/paths/p/b']);
    const dist = out({ 'index.html': '<a href="/paths/p/a">Fixture</a>', 'app.js': 'fetch("/api/test/emails")' });
    expect(scanRelease(dist, unpublishedUrls(urls, ['/labs/remaining'])).sort()).toEqual([
      'app.js refers to the test mail sink (/api/test/)',
      'index.html refers to /paths/p, which is not Published',
      'index.html refers to /paths/p/a, which is not Published',
    ]);
  });

  it('rejects either half of a move', async () => {
    const dir = tree(fixtures);
    mkdirSync(join(dir, 'paths'));
    await expect(knownUrls(dir, join(dir, '.media'))).rejects.toThrow(/catalogue.yaml/);
    const other = tree({ ...fixtures, 'catalogue.yaml': 'CHH: []' });
    await expect(knownUrls(other, join(other, '.media'))).rejects.toThrow(/paths/);
  });

  it('still validates Fixtures after the move', async () => {
    const dir = tree({ ...fixtures, 'fixtures/catalogue.yaml': 'CHH: [missing]' });
    await expect(knownUrls(dir, join(dir, '.media'))).rejects.toThrow(/Path "missing" does not exist/);
  });

  // "p" is Published, "d" is a Draft, and "fixture-f" with its Lab exists only in fixtures/.
  const root = tree(
    validTree({
      'catalogue.yaml': 'CHH:\n  - p\n  - d\n',
      'paths/d/path.md': pathMd({ status: 'draft', modules: oneModule('x') }),
      'paths/d/lessons/x/index.md': lessonMd('Draft.'),
      'fixtures/catalogue.yaml': 'CHH:\n  - fixture-f\n',
      'fixtures/paths/fixture-f/path.md': pathMd({ modules: oneModule('y') }),
      'fixtures/paths/fixture-f/lessons/y/index.md': lessonMd('Fixture.'),
      ...Object.fromEntries(Object.entries(labFiles('fixture-lab')).map(([name, data]) => [`fixtures/${name}`, data])),
    }),
  );
  const known = () => knownUrls(root, mkdtempSync(join(tmpdir(), 'hwdojo-scan-media-')));

  const contentDir = resolve(import.meta.dirname, '../../../content');
  it.runIf(existsSync(join(contentDir, 'catalogue.yaml')))('matches both builds of the repository files before retirement', { timeout: 180_000 }, async () => {
    const dir = mkdtempSync(join(tmpdir(), 'hwdojo-scan-media-'));
    try {
      const expected = new Set<string>();
      for (const contentSet of ['staging', 'test'] as const) {
        const { manifest } = await buildContent({ contentDir, contentSet, media: { dir: join(dir, contentSet), urlPrefix: '/media' } });
        for (const url of manifest.urls) expected.add(url);
      }
      expect(await knownUrls(contentDir, join(dir, 'scan'))).toEqual([...expected]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('matches the original staging and test union in order', async () => {
    const staging = await build(root, 'staging');
    const test = await build(root, 'test');
    expect(await known()).toEqual([...new Set([...staging.manifest.urls, ...test.manifest.urls])]);
  });

  it('holds Published, Draft and Fixture pages, each once', async () => {
    expect((await known()).sort()).toEqual(['/labs/fixture-lab', '/paths/d', '/paths/d/x', '/paths/fixture-f', '/paths/fixture-f/y', '/paths/p', '/paths/p/a', '/paths/p/b']);
  });

  it('lets the scan catch links to Drafts and Fixtures, and never to a Published page', async () => {
    const unpublished = unpublishedUrls(await known(), (await build(root, 'production')).manifest.urls);
    expect(unpublished).toEqual(['/labs/fixture-lab', '/paths/d', '/paths/d/x', '/paths/fixture-f', '/paths/fixture-f/y']);
    const dir = out({ 'index.html': '<a href="/paths/p">P</a>', 'draft.html': '<a href="/paths/d">D</a>', 'fixture.html': '<a href="/labs/fixture-lab">F</a>' });
    expect(scanRelease(dir, unpublished).sort()).toEqual(['draft.html refers to /paths/d, which is not Published', 'fixture.html refers to /labs/fixture-lab, which is not Published']);
  });

  it('does not report a Fixture address this build publishes', async () => {
    const unpublished = unpublishedUrls(await known(), ['/paths/p', '/paths/fixture-f', '/paths/fixture-f/y']);
    expect(scanRelease(out({ 'index.html': '<a href="/paths/fixture-f/y">F</a>' }), unpublished)).toEqual([]);
  });
});

describe('unpublishedUrls', () => {
  it('lists what staging has and production does not', () => {
    expect(unpublishedUrls(['/paths/p', '/paths/d', '/labs/x'], ['/paths/p'])).toEqual(['/labs/x', '/paths/d']);
  });

  it('finds a Draft Path and its Lessons from real content', async () => {
    const root = tree(
      validTree({
        'catalogue.yaml': 'CHH:\n  - p\n  - d\n',
        'paths/d/path.md': pathMd({ status: 'draft', modules: oneModule('x') }),
        'paths/d/lessons/x/index.md': lessonMd('Draft.'),
      }),
    );
    const staging = await build(root, 'staging');
    const production = await build(root, 'production');
    expect(unpublishedUrls(staging.manifest.urls, production.manifest.urls)).toEqual(['/paths/d', '/paths/d/x']);
  });
});

describe('scanRelease', () => {
  it('passes a build with only Published links', () => {
    const dir = out({ 'index.html': '<a href="/paths/p">P</a>', 'sitemap.xml': '<loc>https://hwdojo.com/paths/p</loc>' });
    expect(scanRelease(dir, ['/paths/d'])).toEqual([]);
  });

  it('finds a link to a Draft or Fixture page, in any form', () => {
    const dir = out({
      'index.html': '<a href="/paths/d">D</a>',
      'sitemap.xml': '<loc>https://hwdojo.com/paths/d/x</loc>',
      '_astro/a.js': 'go("/labs/fixture-lab#steps")',
    });
    expect(scanRelease(dir, ['/labs/fixture-lab', '/paths/d', '/paths/d/x']).sort()).toEqual([
      '_astro/a.js refers to /labs/fixture-lab, which is not Published',
      'index.html refers to /paths/d, which is not Published',
      'sitemap.xml refers to /paths/d, which is not Published',
      'sitemap.xml refers to /paths/d/x, which is not Published',
    ]);
  });

  it('does not mistake a longer Published slug for an unpublished one', () => {
    const dir = out({ 'index.html': '<a href="/paths/d-two">D2</a> <a href="/paths/d_x">x</a>' });
    expect(scanRelease(dir, ['/paths/d'])).toEqual([]);
  });

  it('finds the test mail sink', () => {
    const dir = out({ '_astro/b.js': 'fetch("/api/test/emails/latest")' });
    expect(scanRelease(dir, [])).toEqual(['_astro/b.js refers to the test mail sink (/api/test/)']);
  });
});
