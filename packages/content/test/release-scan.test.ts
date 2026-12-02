import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { scanRelease, unpublishedUrls } from '../src/release-scan.ts';
import { build, lessonMd, pathMd, oneModule, tree, validTree } from './tree.ts';

function out(files: Record<string, string>) {
  const dir = mkdtempSync(join(tmpdir(), 'hwdojo-dist-'));
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(join(dir, name, '..'), { recursive: true });
    writeFileSync(join(dir, name), text);
  }
  return dir;
}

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
