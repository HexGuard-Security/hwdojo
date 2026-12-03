import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { buildContent } from '../src/build.ts';
import type { ContentSet } from '../src/model.ts';
import { type ContentSource, filesSource, type SourceText } from '../src/source.ts';
import { labFiles, lessonMd, oneModule, pathMd, tree, validTree } from './tree.ts';

// The content build reads authored content only through a ContentSource (spec #139, ticket #140).
const media = (root: string) => ({ dir: join(root, '.out-media'), urlPrefix: '/media' });
const buildWith = (root: string, source: ContentSource, contentSet: ContentSet = 'test') => buildContent({ contentDir: root, contentSet, media: media(root), source });

/** A source that hands the build exactly these documents, and nothing from disk. */
function memorySource(docs: { catalogue: string; path: string; lessons: Record<string, string>; redirects?: string; pricing?: string }): ContentSource {
  const doc = (name: string, text: string): SourceText => ({ name, text });
  const noMedia = { dir: '/nonexistent', files: [] };
  return {
    catalogues: () => [doc('catalogue', docs.catalogue)],
    paths: () => [
      {
        slug: 'p',
        doc: doc('db:path/p', docs.path),
        media: noMedia,
        updatedAt: '2026-12-01T00:00:00.000Z',
        lessons: Object.entries(docs.lessons).map(([slug, text]) => ({ slug, doc: doc(`db:lesson/p/${slug}`, text), checkpoint: null, media: noMedia, updatedAt: null })),
      },
    ],
    labs: () => [],
    pricing: () => (docs.pricing ? doc('pricing', docs.pricing) : null),
    redirects: () => (docs.redirects ? doc('redirects', docs.redirects) : null),
    publishedUrls: () => [],
  };
}

describe('the content source', () => {
  it('is the files by default: an explicit files source builds the same content and manifest', async () => {
    const root = tree(validTree(labFiles('blink')));
    for (const set of ['test', 'production'] as const) {
      const byDefault = await buildContent({ contentDir: root, contentSet: set, media: media(root) });
      const explicit = await buildWith(root, filesSource(root, set), set);
      expect(JSON.stringify(explicit.content)).toBe(JSON.stringify(byDefault.content));
      expect(JSON.stringify(explicit.manifest)).toBe(JSON.stringify(byDefault.manifest));
    }
  });

  it('is the only place Paths, Lessons, redirects and pricing come from', async () => {
    // The content directory on disk says something else entirely: it must be ignored.
    const root = tree(validTree({ 'paths/p/lessons/a/index.md': lessonMd('From disk.', { title: 'Disk title' }) }));
    const { content, manifest } = await buildWith(
      root,
      memorySource({
        catalogue: 'CHH:\n  - p\n',
        path: pathMd({ title: 'From the source', modules: oneModule('only') }),
        lessons: { only: lessonMd('Written in the **admin**.', { title: 'Source Lesson' }) },
        redirects: '- from: /paths/p/old\n  to: /paths/p/only\n',
        pricing: 'placeholder: false\nplans:\n  - id: 3m\n    months: 3\nprices:\n  INR:\n    3m: 100\n  USD:\n    3m: 2\n',
      }),
    );
    expect(content.paths.map((p) => p.title)).toEqual(['From the source']);
    expect(content.lessons.map((l) => [l.slug, l.title])).toEqual([['only', 'Source Lesson']]);
    expect(content.lessons[0]?.html).toContain('<strong>admin</strong>');
    expect(content.paths[0]?.updatedAt).toBe('2026-12-01T00:00:00.000Z');
    expect(manifest.redirects).toEqual([{ from: '/paths/p/old', to: '/paths/p/only' }]);
    expect(manifest.pricing).toMatchObject({ placeholder: false, plans: [{ id: '3m', prices: { INR: 100, USD: 2 } }] });
  });

  it('reports problems under the names the source gives its documents', async () => {
    const root = tree({});
    await expect(
      buildWith(root, memorySource({ catalogue: 'CHH:\n  - p\n', path: pathMd({ modules: oneModule('a') }), lessons: { a: 'no frontmatter' } })),
    ).rejects.toThrow(/db:lesson\/p\/a: missing --- frontmatter --- block/);
  });

  it('leaves the legal pages to the content directory, whatever the source', async () => {
    const repoContent = resolve(import.meta.dirname, '../../../content');
    const root = tree({});
    const { content } = await buildContent({
      contentDir: repoContent,
      contentSet: 'test',
      media: media(root),
      source: memorySource({ catalogue: 'CHH:\n  - p\n', path: pathMd({ modules: oneModule('a') }), lessons: { a: lessonMd() } }),
    });
    expect(content.legal.map((l) => l.id).sort()).toEqual(['privacy', 'refunds', 'terms']);
    expect(content.seller?.legalName).toBe(readFileSync(join(repoContent, 'legal/seller.yaml'), 'utf8').match(/legalName: '(.*)'/)?.[1]);
  });
});
