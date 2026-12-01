import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import pg from 'pg';

/** Applies committed migrations using the owner role (never the app role). */
export async function runMigrations(connectionString: string): Promise<void> {
  const client = new pg.Client({ connectionString });
  await client.connect();
  try {
    await migrate(drizzle(client), { migrationsFolder: new URL('../drizzle', import.meta.url).pathname });
  } finally {
    await client.end();
  }
}

if (import.meta.main) {
  const url = process.env.MIGRATION_DATABASE_URL;
  if (!url) throw new Error('Missing required environment variable MIGRATION_DATABASE_URL');
  await runMigrations(url);
  console.log(JSON.stringify({ msg: 'migrations applied' }));
}
