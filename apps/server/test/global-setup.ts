import pg from 'pg';
import { runMigrations } from '../src/migrate.ts';
import { TEMPLATE_DB, adminUrl, withDatabase } from './db-urls.ts';

/**
 * Builds a migrated template database once per run. Each test file then
 * clones it (CREATE DATABASE … TEMPLATE), which takes milliseconds.
 */
export default async function setup(): Promise<void> {
  const admin = new pg.Client({ connectionString: adminUrl() });
  await admin.connect();
  try {
    await admin.query(`DROP DATABASE IF EXISTS ${TEMPLATE_DB} WITH (FORCE)`);
    await admin.query(`CREATE DATABASE ${TEMPLATE_DB}`);
  } finally {
    await admin.end();
  }
  await runMigrations(withDatabase(TEMPLATE_DB));
}
