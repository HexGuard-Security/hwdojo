/**
 * Content build CLI, run before the site build, from the content files:
 *   node packages/content/src/cli.ts --set production|staging|test [--record-urls]
 * (The Postgres source has its own CLI on the server: apps/server/src/content/build-cli.ts.)
 */
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import type { ContentSet } from './model.ts';
import { runContentBuild } from './run.ts';
import { filesSource, remainingFilesSource } from './source.ts';

const { values } = parseArgs({ options: { set: { type: 'string' }, 'record-urls': { type: 'boolean' } } });
const set = (values.set ?? process.env.CONTENT_SET ?? 'test') as ContentSet;
if (!['production', 'staging', 'test'].includes(set)) {
  console.error(`Unknown content set "${set}" (production | staging | test)`);
  process.exit(2);
}
const contentDir = resolve(import.meta.dirname, '../../../content');
if (set === 'production' && values['record-urls']) {
  const catalogue = existsSync(resolve(contentDir, 'catalogue.yaml'));
  const paths = existsSync(resolve(contentDir, 'paths'));
  if (catalogue !== paths) {
    console.error(`Incomplete content retirement: content/${catalogue ? 'paths/' : 'catalogue.yaml'} is missing. Both must be present or both absent.`);
    process.exit(1);
  }
  if (!catalogue) {
    console.log('The Postgres production build now enforces the Published URL list.');
    process.exit(0);
  }
}
// Built as the servers build from Postgres: real Drafts are reviewed in the admin, never built.
const opts = { withholdDrafts: true };
const source = set === 'test' ? remainingFilesSource(contentDir, set, opts) : filesSource(contentDir, set, opts);
process.exit(await runContentBuild({ set, source, recordUrls: values['record-urls'] === true }));
