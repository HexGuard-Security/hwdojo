/**
 * Content build CLI, run before the site build:
 *   node packages/content/src/cli.ts --set production|staging|test
 * Writes the public model for the site, optimised media, and the server-only manifest
 * (outside the static output).
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { buildContent } from './build.ts';
import type { ContentSet } from './model.ts';
import { ContentBuildError } from './problems.ts';

const repo = resolve(import.meta.dirname, '../../..');
const { values } = parseArgs({ options: { set: { type: 'string' }, 'record-urls': { type: 'boolean' } } });
const set = (values.set ?? process.env.CONTENT_SET ?? 'test') as ContentSet;
if (!['production', 'staging', 'test'].includes(set)) {
  console.error(`Unknown content set "${set}" (production | staging | test)`);
  process.exit(2);
}

const outputs = {
  model: resolve(repo, 'apps/site/src/generated/content.json'),
  media: resolve(repo, 'apps/site/public/media'),
  manifest: resolve(repo, 'build/server-manifest.json'),
};

try {
  const result = await buildContent({
    contentDir: resolve(repo, 'content'),
    contentSet: set,
    media: { dir: outputs.media, urlPrefix: '/media' },
  });
  for (const w of result.warnings) console.warn(`warning ${w.file}: ${w.message}`);
  for (const [file, data] of [
    [outputs.model, result.content],
    [outputs.manifest, result.manifest],
  ] as const) {
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, JSON.stringify(data, null, 1));
  }
  if (values['record-urls']) {
    // Run before tagging a Release: what this build Publishes becomes the list later builds must keep (or redirect).
    if (set !== 'production') throw new Error('--record-urls only records the production content set');
    const file = resolve(repo, 'content/published-urls.txt');
    const header = readFileSync(file, 'utf8')
      .split('\n')
      .filter((l) => l.startsWith('#'))
      .join('\n');
    writeFileSync(file, `${header}\n${result.manifest.urls.join('\n')}\n`);
    console.log(`recorded ${result.manifest.urls.length} Published URLs in content/published-urls.txt`);
  }
  console.log(
    `content (${set}): ${result.content.paths.length} Paths, ${result.content.lessons.length} Lessons, ${result.content.labs.length} Labs, ${result.warnings.length} warning(s)`,
  );
} catch (error) {
  if (error instanceof ContentBuildError) {
    console.error(error.message);
    process.exit(1);
  }
  throw error;
}
