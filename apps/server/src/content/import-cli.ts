/**
 * One-time import of Paths and Lessons from the content files into Postgres (ticket #142):
 *   DATABASE_URL=… node apps/server/src/content/import-cli.ts --set production|staging|test
 * Fixtures come along for staging and test, and are synced from their files on every run. Other
 * items already in the database are left alone; any whose files differ are listed as a warning.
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
  console.log(`imported ${report.imported} item(s); ${report.skipped} already in the database; ${report.fixturesSynced} Fixture item(s) synced from their files; ${report.redirects} redirect(s)${report.fixturesRemoved ? `; removed ${report.fixturesRemoved} Fixture item(s), which only the test suites use` : ''}`);
  if (report.differs.length) {
    console.warn(
      `warning: ${report.differs.length} item(s) differ from the content files and were left as they are in Postgres (edit content in the admin now):\n${report.differs.map((u) => `  ${u}`).join('\n')}`,
    );
  }
} finally {
  await database.close();
}
