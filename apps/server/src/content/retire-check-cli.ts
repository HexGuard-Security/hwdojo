/**
 * Does Postgres hold everything the content files do (issue #3)? Read-only; run before removing any:
 *   DATABASE_URL=… MEDIA_DIR=… node apps/server/src/content/retire-check-cli.ts --set production|staging
 * Images are read from the media library's folder (mediaDirFor). Prints addresses and counts only.
 * Exits 0 when nothing is missing, 1 when something is missing or an image is damaged, and 2 when the
 * check couldn't be done in full: wrong usage, unreadable content or image files, no private Labs, or
 * no answer from the database.
 */
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { createDatabase } from '../db.ts';
import { mediaDirFor, UnreadableMedia } from './media.ts';
import { describeReport, exitCodeOf, retireCheck, UnreadableFiles } from './retire-check.ts';

const setFrom = () => {
  try {
    return parseArgs({ options: { set: { type: 'string' } } }).values.set;
  } catch {
    return undefined;
  }
};
const set = setFrom();
if ((set !== 'production' && set !== 'staging') || !process.env.DATABASE_URL) {
  console.error('usage: DATABASE_URL=… [MEDIA_DIR=…] retire-check-cli.ts --set production|staging');
  process.exit(2);
}
const database = createDatabase(process.env.DATABASE_URL);
try {
  const report = await retireCheck(database.db, resolve(import.meta.dirname, '../../../../content'), set, mediaDirFor(process.env));
  console.log(describeReport(report));
  process.exitCode = exitCodeOf(report);
} catch (e) {
  // A database error can name the host, the user or a query's values: say only that it failed.
  if (e instanceof UnreadableFiles) console.error(`content files can't be read:\n${e.message}`);
  else if (e instanceof UnreadableMedia) console.error(`${e.message}: check MEDIA_DIR and that this user can read it`);
  else console.error('the database could not be read: check DATABASE_URL and that its migrations are applied');
  process.exitCode = 2;
} finally {
  await database.close();
}
