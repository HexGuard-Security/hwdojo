/**
 * Does Postgres hold everything the content files do (issue #3)? Read-only; run before removing any:
 *   DATABASE_URL=… node apps/server/src/content/retire-check-cli.ts --set production|staging
 * Prints addresses and counts only. Exits 0 when nothing is missing, 1 when something is, and 2 when
 * the check couldn't be done in full: wrong usage, unreadable content files, no private Labs, or no
 * answer from the database.
 */
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { createDatabase } from '../db.ts';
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
  console.error('usage: DATABASE_URL=… retire-check-cli.ts --set production|staging');
  process.exit(2);
}
const database = createDatabase(process.env.DATABASE_URL);
try {
  const report = await retireCheck(database.db, resolve(import.meta.dirname, '../../../../content'), set);
  console.log(describeReport(report));
  process.exitCode = exitCodeOf(report);
} catch (e) {
  // A database error can name the host, the user or a query's values: say only that it failed.
  console.error(e instanceof UnreadableFiles ? `content files can't be read:\n${e.message}` : 'the database could not be read: check DATABASE_URL and that its migrations are applied');
  process.exitCode = 2;
} finally {
  await database.close();
}
