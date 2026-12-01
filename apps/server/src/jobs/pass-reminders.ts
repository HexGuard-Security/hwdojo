/**
 * Daily Pass-expiry reminders (every environment), run by a systemd timer.
 * Pings Healthchecks.io (HEALTHCHECKS_PASS_REMINDERS_URL) on start, success and failure.
 */
import { systemClock } from '@hwdojo/shared';
import { loadConfig } from '../config.ts';
import { createDatabase } from '../db.ts';
import { suppressUndeliverable } from '../email/deliverability.ts';
import { createMailer } from '../email/index.ts';
import { Passes } from '../passes/service.ts';
import { PassReminders, pingHealthcheck } from '../passes/reminders.ts';

const config = loadConfig();
const hc = process.env.HEALTHCHECKS_PASS_REMINDERS_URL;
if (!hc) console.log(JSON.stringify({ msg: 'HEALTHCHECKS_PASS_REMINDERS_URL not set: not pinging Healthchecks.io' }));
const database = createDatabase(config.databaseUrl);
await pingHealthcheck(hc, 'start');
try {
  const mailer = suppressUndeliverable(await createMailer(config, database.db), database.db);
  const result = await new PassReminders({ db: database.db, passes: new Passes(database.db, systemClock), mailer, clock: systemClock, baseUrl: config.baseUrl }).run();
  console.log(JSON.stringify({ msg: 'pass reminders', ...result }));
  await pingHealthcheck(hc, result.failed > 0 ? 'fail' : 'success', JSON.stringify(result));
  if (result.failed > 0) process.exitCode = 1;
} catch (error) {
  console.error(JSON.stringify({ msg: 'pass reminders crashed', error: String(error) }));
  await pingHealthcheck(hc, 'fail', String(error));
  process.exitCode = 1;
} finally {
  await database.close();
}
