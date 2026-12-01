/**
 * Deletes test-domain Accounts older than 7 days (left behind by smoke runs that
 * failed before cleaning up). Staging and test only. Run by a systemd timer.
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
const cutoff = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);
const deleted = await database.db
  .delete(users)
  .where(and(like(users.email, `%@${TEST_EMAIL_DOMAIN}`), lt(users.createdAt, cutoff)))
  .returning({ id: users.id });
console.log(JSON.stringify({ msg: 'test accounts cleaned up', deleted: deleted.length, olderThan: cutoff.toISOString() }));
await database.close();
