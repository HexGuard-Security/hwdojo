/**
 * Deletes test-domain Accounts (smoke runs' and e2e runs' throwaway Learners), so the admin's
 * Account list holds real people. Staging and test only. The daily timer removes any older than
 * 7 days; ops/smoke.sh runs it right after the staging smoke suite with CLEANUP_OLDER_THAN_MINUTES=0.
 */
import { and, like, lt } from 'drizzle-orm';
import { loadConfig } from '../config.ts';
import { createDatabase } from '../db.ts';
import { TEST_EMAIL_DOMAIN } from '../email/mailer.ts';
import { users } from '../schema.ts';

const config = loadConfig();
if (config.appEnv === 'production') {
  console.error('refusing to run in production');
  process.exit(1);
}
const database = createDatabase(config.databaseUrl);
const minutes = Number(process.env.CLEANUP_OLDER_THAN_MINUTES ?? 7 * 24 * 60);
const cutoff = new Date(Date.now() - (Number.isFinite(minutes) && minutes >= 0 ? minutes : 7 * 24 * 60) * 60 * 1000);
const deleted = await database.db
  .delete(users)
  .where(and(like(users.email, `%@${TEST_EMAIL_DOMAIN}`), lt(users.createdAt, cutoff)))
  .returning({ id: users.id });
console.log(JSON.stringify({ msg: 'test accounts cleaned up', deleted: deleted.length, olderThan: cutoff.toISOString() }));
await database.close();
