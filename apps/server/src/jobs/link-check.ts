/**
 * Weekly external link check (every environment, #159), run by a systemd timer. Checks the links
 * to other sites in Published content, politely, and lists failures in Search & links.
 * Pings Healthchecks.io (HEALTHCHECKS_LINK_CHECK_URL) on start, success and failure.
 */
import { systemClock } from '@hwdojo/shared';
import { loadConfig } from '../config.ts';
import { LinkChecker } from '../content/link-check.ts';
import { createDatabase } from '../db.ts';
import { pingHealthcheck } from '../passes/reminders.ts';

const config = loadConfig();
const hc = process.env.HEALTHCHECKS_LINK_CHECK_URL;
const database = createDatabase(config.databaseUrl);
await pingHealthcheck(hc, 'start');
try {
  const result = await new LinkChecker(database.db, systemClock).run();
  console.log(JSON.stringify({ msg: 'link check', ...result }));
  await pingHealthcheck(hc, 'success', JSON.stringify(result));
} catch (error) {
  console.error(JSON.stringify({ msg: 'link check crashed', error: String(error) }));
  await pingHealthcheck(hc, 'fail', String(error));
  process.exitCode = 1;
} finally {
  await database.close();
}
