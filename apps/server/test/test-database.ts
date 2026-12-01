import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { afterAll, beforeAll } from 'vitest';
import { createDatabase, type Database } from '../src/db.ts';
import { TEMPLATE_DB, adminUrl, withDatabase } from './db-urls.ts';

async function admin<T>(fn: (client: pg.Client) => Promise<T>): Promise<T> {
  const client = new pg.Client({ connectionString: adminUrl() });
  await client.connect();
  try {
    return await fn(client);
  } finally {
    await client.end();
  }
}

/**
 * Gives the calling test file its own fresh, migrated database, cloned from
 * the template, and drops it afterwards. Read `.current` inside tests.
 */
export function useTestDatabase(): { readonly current: Database } {
  const name = `hwdojo_test_${randomUUID().replaceAll('-', '')}`;
  let database: Database | undefined;

  beforeAll(async () => {
    await admin((c) => c.query(`CREATE DATABASE ${name} TEMPLATE ${TEMPLATE_DB}`));
    database = createDatabase(withDatabase(name));
  });

  afterAll(async () => {
    await database?.close();
    await admin((c) => c.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`));
  });

  return {
    get current() {
      if (!database) throw new Error('useTestDatabase: database is only available inside tests');
      return database;
    },
  };
}
