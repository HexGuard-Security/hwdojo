/**
 * Daily Search Console import (spec #139, ticket #160), run by hwdojo-<env>-search-console.timer.
 * Without GSC_CREDENTIALS_FILE it says so and exits cleanly: the owner sets the credential up.
 */
import { systemClock } from '@hwdojo/shared';
import { loadConfig } from '../config.ts';
import { createDatabase } from '../db.ts';
import { SearchConsole } from '../search-console/service.ts';

const config = loadConfig();
const database = createDatabase(config.databaseUrl);
try {
  const result = await new SearchConsole(database.db, systemClock, config.searchConsole ?? null).importDaily();
  console.log(JSON.stringify(result === 'NOT_CONFIGURED' ? { msg: 'search console not configured: set GSC_CREDENTIALS_FILE' } : { msg: 'search console import', ...result }));
} finally {
  await database.close();
}
