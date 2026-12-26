import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, symlinkSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import type { ContentSet, ServerManifest, SiteContent } from '../src/model.ts';
import type { runContentBuild } from '../src/run.ts';
import { lessonMd, oneModule, pathMd, tree, validTree } from './tree.ts';

// The CLI finds content/ and its outputs from its own location, so it runs from a copy beside a synthetic content/.
const pkg = resolve(import.meta.dirname, '..');
const files = validTree({
  'catalogue.yaml': 'CHH:\n  - p\n  - d\n',
  'paths/p/path.md': pathMd({ modules: `${oneModule('a', 'b')}\n  - slug: later\n    title: Later\n    items:\n      - lesson: c` }),
  'paths/p/lessons/c/index.md': lessonMd('Withheld Lesson words.', { status: 'draft' }),
  'paths/d/path.md': pathMd({ status: 'draft', modules: oneModule('x').replace('slug: basics', 'slug: d-basics') }),
  'paths/d/lessons/x/index.md': lessonMd('Withheld Path words.', { status: 'draft' }),
  'fixtures/catalogue.yaml': 'CHH:\n  - f\n',
  'fixtures/paths/f/path.md': pathMd({ status: 'draft', modules: oneModule('y') }),
  'fixtures/paths/f/lessons/y/index.md': lessonMd('Fixture words.', { status: 'draft' }),
  'published-urls.txt': '# Published URLs\n',
});
const roots: string[] = [];
afterAll(() => roots.forEach((root) => rmSync(root, { recursive: true, force: true })));

function copyRepo(extra: Record<string, string> = {}) {
  const root = tree(Object.fromEntries(Object.entries({ ...files, ...extra }).map(([name, data]) => [`content/${name}`, data])));
  roots.push(root);
  cpSync(join(pkg, 'src'), join(root, 'packages/content/src'), { recursive: true });
  cpSync(join(pkg, 'package.json'), join(root, 'packages/content/package.json'));
  cpSync(resolve(pkg, '../../content/legal'), join(root, 'content/legal'), { recursive: true });
  symlinkSync(join(pkg, 'node_modules'), join(root, 'packages/content/node_modules'));
  mkdirSync(join(root, 'elsewhere'));
  return { root, model: join(root, 'apps/site/src/generated/content.json'), manifest: join(root, 'build/server-manifest.json') };
}

function runCli(set: ContentSet, extra: Record<string, string> = {}, flag?: string, missing: string[] = []) {
  const copy = copyRepo(extra);
  for (const name of missing) rmSync(join(copy.root, 'content', name), { recursive: true });
  const args = flag ? [flag] : [];
  // Run from another folder: the source must not depend on the working directory.
  const run = spawnSync(process.execPath, [join(copy.root, 'packages/content/src/cli.ts'), '--set', set, ...args], { cwd: join(copy.root, 'elsewhere'), encoding: 'utf8' });
  return { ...copy, run };
}

describe('the files CLI', () => {
  it.each(['production', 'staging', 'test'] as const)('builds from the content files and withholds real Drafts (%s)', (set) => {
    const { run, model, manifest } = runCli(set);
    expect(run.status, run.stderr).toBe(0);
    const text = readFileSync(model, 'utf8');
    const content = JSON.parse(text) as SiteContent;
    const { contentSet, urls } = JSON.parse(readFileSync(manifest, 'utf8')) as ServerManifest;
    expect(contentSet).toBe(set);
    expect(content.paths.map((p) => p.slug).sort()).toEqual(set === 'test' ? ['f', 'p'] : ['p']);
    expect(urls).toEqual(expect.arrayContaining(['/paths/p', '/paths/p/a', '/paths/p/b']));
    expect(urls.filter((url) => url === '/paths/p/c' || url.startsWith('/paths/d'))).toEqual([]);
    expect(text).not.toContain('Withheld');
    expect(text.includes('Fixture words.')).toBe(set === 'test');
  });

  it('still records Published URLs, without the Drafts', () => {
    const { root, run } = runCli('production', {}, '--record-urls');
    expect(run.status, run.stderr).toBe(0);
    expect(readFileSync(join(root, 'content/published-urls.txt'), 'utf8')).toBe('# Published URLs\n/paths/p\n/paths/p/a\n/paths/p/b\n');
  });

  const retired = ['catalogue.yaml', 'paths'];
  const recorded = { 'published-urls.txt': '# Published URLs\r\n/paths/old\r\n' };

  it('leaves the list and build outputs alone after retirement', () => {
    const { root, run, model, manifest } = runCli('production', recorded, '--record-urls', retired);
    expect(run.status, run.stderr).toBe(0);
    expect(run.stdout).toBe('The Postgres production build now enforces the Published URL list.\n');
    expect(readFileSync(join(root, 'content/published-urls.txt'))).toEqual(Buffer.from(recorded['published-urls.txt']));
    expect([model, manifest, join(root, 'apps/site/public/media')].filter((file) => existsSync(file))).toEqual([]);
  });

  it.each(retired)('refuses to record when only %s is missing', (name) => {
    const { root, run } = runCli('production', recorded, '--record-urls', [name]);
    expect(run.status).toBe(1);
    expect(run.stderr).toContain(`Incomplete content retirement: content/${name}`);
    expect(readFileSync(join(root, 'content/published-urls.txt'), 'utf8')).toBe(recorded['published-urls.txt']);
  });

  it('builds Fixture Paths after retirement', () => {
    const { run, model } = runCli('test', {}, undefined, retired);
    expect(run.status, run.stderr).toBe(0);
    const content = JSON.parse(readFileSync(model, 'utf8')) as SiteContent;
    expect(content.paths.map((p) => p.slug)).toEqual(['f']);
  });

  it.each(retired)('refuses a test build when only %s is missing', (name) => {
    const { run } = runCli('test', {}, undefined, [name]);
    expect(run.status).toBe(1);
    expect(run.stderr).toContain(`${name} missing`);
  });

  it('still validates the Fixture catalogue after retirement', () => {
    const { run } = runCli('test', { 'fixtures/catalogue.yaml': 'CHH: [missing]' }, undefined, retired);
    expect(run.status).toBe(1);
    expect(run.stderr).toContain('Path "missing" does not exist');
  });

  it.each(['production', 'staging'] as const)('still requires the catalogue for a %s files build', (set) => {
    const { run } = runCli(set, {}, undefined, retired);
    expect(run.status).toBe(1);
    expect(run.stderr).toContain('catalogue.yaml');
  });

  it.each(['staging', 'test'] as const)('refuses to record %s', (set) => {
    const { run } = runCli(set, {}, '--record-urls');
    expect(run.status).toBe(1);
    expect(run.stderr).toContain('--record-urls only records the production content set');
  });

  it('reports a content problem and writes nothing', () => {
    const { run, model, manifest } = runCli('production', { 'catalogue.yaml': 'CHH:\n  - missing\n' });
    expect(run.status).toBe(1);
    expect(run.stderr).toContain('Path "missing" does not exist');
    expect([model, manifest].filter((file) => existsSync(file))).toEqual([]);
  });
});

describe('runContentBuild', () => {
  it('has no default source: leaving it out fails the type check', () => {
    // @ts-expect-error `source` is required.
    const opts: Parameters<typeof runContentBuild>[0] = { set: 'test' };
    expect(opts).not.toHaveProperty('source');
  });

  it.each(['production', 'staging', 'test'] as const)('refuses a missing source at run time and writes nothing (%s)', (set) => {
    const { root, model, manifest } = copyRepo();
    const script = `const { runContentBuild } = await import(${JSON.stringify(pathToFileURL(join(root, 'packages/content/src/run.ts')).href)});
      await runContentBuild({ set: ${JSON.stringify(set)} });`;
    const run = spawnSync(process.execPath, ['--input-type=module', '--eval', script], { cwd: join(root, 'elsewhere'), encoding: 'utf8' });
    expect(run.status).toBe(1);
    expect(run.stderr).toContain('runContentBuild needs a source');
    expect([model, manifest].filter((file) => existsSync(file))).toEqual([]);
  });
});
