/**
 * Content build CLI, run before the site build, from the content files:
 *   node packages/content/src/cli.ts --set production|staging|test [--record-urls]
 * (The Postgres source has its own CLI on the server: apps/server/src/content/build-cli.ts.)
 */
import { parseArgs } from 'node:util';
import type { ContentSet } from './model.ts';
import { runContentBuild } from './run.ts';

const { values } = parseArgs({ options: { set: { type: 'string' }, 'record-urls': { type: 'boolean' } } });
const set = (values.set ?? process.env.CONTENT_SET ?? 'test') as ContentSet;
if (!['production', 'staging', 'test'].includes(set)) {
  console.error(`Unknown content set "${set}" (production | staging | test)`);
  process.exit(2);
}
process.exit(await runContentBuild({ set, recordUrls: values['record-urls'] === true }));
