/**
 * The weekly HW101 forum digest (plan 3b), run on Mondays by a systemd timer. Safe to run again: each
 * Member gets at most one a week. Pings Healthchecks.io when HEALTHCHECKS_FORUM_DIGEST_URL is set.
 */
import { systemClock } from '@hwdojo/shared';
import { Digest } from '../community/digest.ts';
import { EmailLinks } from '../community/email-links.ts';
import { loadConfig } from '../config.ts';
import { createDatabase } from '../db.ts';
import { suppressUndeliverable } from '../email/deliverability.ts';
import { createMailer } from '../email/index.ts';
import { recordEmails } from '../email/record.ts';
import { pingHealthcheck } from '../passes/reminders.ts';

const config = loadConfig();
const hc = process.env.HEALTHCHECKS_FORUM_DIGEST_URL;
const database = createDatabase(config.databaseUrl);
await pingHealthcheck(hc, 'start');
try {
  const mailer = recordEmails(suppressUndeliverable(await createMailer(config, database.db), database.db), database.db, systemClock);
  const result = await new Digest({ db: database.db, mailer, clock: systemClock, origin: config.hw101.baseUrl, links: new EmailLinks(config.authSecret, config.hw101.baseUrl) }).run();
  console.log(JSON.stringify({ msg: 'forum digest', ...result }));
  await pingHealthcheck(hc, result.failed > 0 ? 'fail' : 'success', JSON.stringify(result));
  if (result.failed > 0) process.exitCode = 1;
} catch (error) {
  console.error(JSON.stringify({ msg: 'forum digest crashed', error: String(error) }));
  await pingHealthcheck(hc, 'fail', String(error));
  process.exitCode = 1;
} finally {
  await database.close();
}
