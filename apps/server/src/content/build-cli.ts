/**
 * The content build from Postgres (ticket #142): pages, Labs' text, redirects and pricing from
 * Postgres; Lab packages, the legal pages and published-urls.txt from git. Writes the same outputs
 * as the files CLI.
 *   DATABASE_URL=… node apps/server/src/content/build-cli.ts --set production|staging|test
 * Any build is refused, before it writes anything, if Postgres has no Published prices.
 * A production build is refused if any Draft content made it in, Draft-only images included.
 */
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { type ContentSet, runContentBuild } from '@hwdojo/content';
import { createDatabase } from '../db.ts';
import { draftLeaks, missingPricing, postgresSource } from './store.ts';

const { values } = parseArgs({ options: { set: { type: 'string' } } });
const set = (values.set ?? '') as ContentSet;
if (!['production', 'staging', 'test'].includes(set) || !process.env.DATABASE_URL) {
  console.error('usage: DATABASE_URL=… build-cli.ts --set production|staging|test');
  process.exit(2);
}
const database = createDatabase(process.env.DATABASE_URL);
const code = await (async () => {
  try {
    const source = await postgresSource(database.db, resolve(import.meta.dirname, '../../../../content'), set);
    const refused = missingPricing(source);
    if (refused) {
      console.error(refused);
      return 1;
    }
    return await runContentBuild({ set, source, check: (result, outputs) => (set === 'production' ? draftLeaks(database.db, result, outputs.media) : []) });
  } finally {
    await database.close();
  }
})();
process.exit(code);
