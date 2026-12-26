import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { buildContent, type BuildResult } from './build.ts';
import type { ContentSet } from './model.ts';
import { ContentBuildError } from './problems.ts';
import type { ContentSource } from './source.ts';

const repo = resolve(import.meta.dirname, '../../..');

/**
 * Runs the content build and writes its outputs: the public model for the site, optimised
 * media, and the server-only manifest (outside the static output). Shared by the files CLI and
 * the Postgres one: each says which `source` it builds from, and there is no default. `check` runs
 * on the result before anything is written.
 */
export async function runContentBuild(opts: { set: ContentSet; source: ContentSource; recordUrls?: boolean; check?: (result: BuildResult, outputs: { media: string }) => string[] | Promise<string[]> }): Promise<number> {
  // Untyped callers too: buildContent's own default source would build real Drafts.
  if (!opts.source) throw new Error('runContentBuild needs a source: there is no default');
  const outputs = {
    model: resolve(repo, 'apps/site/src/generated/content.json'),
    media: resolve(repo, 'apps/site/public/media'),
    manifest: resolve(repo, 'build/server-manifest.json'),
  };
  try {
    const result = await buildContent({
      contentDir: resolve(repo, 'content'),
      contentSet: opts.set,
      media: { dir: outputs.media, urlPrefix: '/media' },
      source: opts.source,
    });
    const refused = (await opts.check?.(result, { media: outputs.media })) ?? [];
    if (refused.length) {
      console.error(refused.join('\n'));
      return 1;
    }
    for (const w of result.warnings) console.warn(`warning ${w.file}: ${w.message}`);
    for (const [file, data] of [
      [outputs.model, result.content],
      [outputs.manifest, result.manifest],
    ] as const) {
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, JSON.stringify(data, null, 1));
    }
    if (opts.recordUrls) {
      // Run before tagging a Release: what this build Publishes becomes the list later builds must keep (or redirect).
      if (opts.set !== 'production') throw new Error('--record-urls only records the production content set');
      const file = resolve(repo, 'content/published-urls.txt');
      const header = readFileSync(file, 'utf8')
        .split('\n')
        .filter((l) => l.startsWith('#'))
        .join('\n');
      writeFileSync(file, `${header}\n${result.manifest.urls.join('\n')}\n`);
      console.log(`recorded ${result.manifest.urls.length} Published URLs in content/published-urls.txt`);
    }
    console.log(
      `content (${opts.set}): ${result.content.paths.length} Paths, ${result.content.lessons.length} Lessons, ${result.content.labs.length} Labs, ${result.warnings.length} warning(s)`,
    );
    return 0;
  } catch (error) {
    if (error instanceof ContentBuildError) {
      console.error(error.message);
      return 1;
    }
    throw error;
  }
}
