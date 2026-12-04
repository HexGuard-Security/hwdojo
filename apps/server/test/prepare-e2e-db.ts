/**
 * Gives the e2e server a fresh, migrated database on the dev/test cluster.
 * Run by the Playwright webServer command when TEST_DATABASE_URL is set.
 */
import { resolve } from 'node:path';
import pg from 'pg';
import { importContent } from '../src/content/store.ts';
import { createDatabase } from '../src/db.ts';
import { runMigrations } from '../src/migrate.ts';

const admin = process.env.TEST_DATABASE_URL;
const target = process.env.DATABASE_URL;
if (admin && target) {
  const name = new URL(target).pathname.slice(1);
  const client = new pg.Client({ connectionString: admin });
  await client.connect();
  await client.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
  await client.query(`CREATE DATABASE ${name}`);
  await client.end();
  await runMigrations(target);
  // The test content set in Postgres too, so the admin's Content list has items (#144).
  const database = createDatabase(target);
  await importContent(database.db, resolve(import.meta.dirname, '../../../content'), 'test', new Date());
  await database.close();
}
