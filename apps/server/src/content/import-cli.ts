/**
 * One-time import of Paths and Lessons from the content files into Postgres (ticket #142):
 *   DATABASE_URL=… node apps/server/src/content/import-cli.ts --set production|staging|test
 * Fixtures come along for staging and test. Items already in the database are left alone.
 */
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import type { ContentSet } from '@hwdojo/content';
import { createDatabase } from '../db.ts';
import { importContent } from './store.ts';

const { values } = parseArgs({ options: { set: { type: 'string' } } });
const set = (values.set ?? '') as ContentSet;
if (!['production', 'staging', 'test'].includes(set) || !process.env.DATABASE_URL) {
  console.error('usage: DATABASE_URL=… import-cli.ts --set production|staging|test');
  process.exit(2);
}
const database = createDatabase(process.env.DATABASE_URL);
try {
  const report = await importContent(database.db, resolve(import.meta.dirname, '../../../../content'), set, new Date());
  console.log(`imported ${report.imported} item(s); ${report.skipped} already in the database`);
} finally {
  await database.close();
}
