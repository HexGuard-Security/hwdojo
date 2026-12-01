/**
 * One-off bootstrap: make an existing Account (it must have signed in once) an Admin.
 *   sudo -u hwdojo-<env> env $(cat /etc/hwdojo/<env>.env | xargs) node apps/server/src/admin/make-admin.ts you@example.com
 * After this, Admins assign roles in /admin. The action is in the audit log.
 */
import { systemClock } from '@hwdojo/shared';
import { loadConfig } from '../config.ts';
import { createDatabase } from '../db.ts';
import { Admin } from './service.ts';

const email = process.argv[2];
if (!email) {
  console.error('usage: make-admin.ts <email>');
  process.exit(2);
}
const config = loadConfig();
const database = createDatabase(config.databaseUrl);
const result = await new Admin(database.db, systemClock).bootstrapAdmin(email);
await database.close();
const messages = { OK: `${email} is now an Admin.`, ALREADY: `${email} is already an Admin.`, NOT_FOUND: `No Account for ${email}: sign in once first.` };
console.log(messages[result]);
process.exit(result === 'NOT_FOUND' ? 1 : 0);
