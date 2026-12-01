import { sql } from 'drizzle-orm';
import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import * as schema from './schema.ts';

export type Db = NodePgDatabase<typeof schema>;

export interface Database {
  db: Db;
  /** True when the database answers a trivial query within `timeoutMs`. */
  ping(timeoutMs?: number): Promise<boolean>;
  close(): Promise<void>;
}

export function createDatabase(connectionString: string): Database {
  const pool = new pg.Pool({ connectionString, max: 10, connectionTimeoutMillis: 2_000 });
  // A broken idle connection must not crash the process; /healthz reports it instead.
  pool.on('error', () => {});
  const db = drizzle(pool, { schema });
  return {
    db,
    async ping(timeoutMs = 2_000) {
      const timeout = new Promise<false>((resolve) => setTimeout(() => resolve(false), timeoutMs).unref());
      const query = db.execute(sql`select 1`).then(
        () => true,
        () => false,
      );
      return Promise.race([query, timeout]);
    },
    close: () => pool.end(),
  };
}
