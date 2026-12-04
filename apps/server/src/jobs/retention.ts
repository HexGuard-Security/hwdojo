/**
 * Daily retention job (every environment): deletes contact messages older than 12 months,
 * discarded content drafts older than 90 days (#149) and missing-page counts older than 90 days
 * (#159). Run by a systemd timer.
 */
import { systemClock } from '@hwdojo/shared';
import { loadConfig } from '../config.ts';
import { deleteOldContactMessages } from '../contact/service.ts';
import { ContentHistory } from '../content/history.ts';
import { createDatabase } from '../db.ts';
import { Counting } from '../metrics/counting.ts';

const config = loadConfig();
const database = createDatabase(config.databaseUrl);
const contactMessages = await deleteOldContactMessages(database.db, new Date());
const discardedDrafts = await new ContentHistory(database.db, systemClock).deleteOldDiscarded();
const missingCounts = await new Counting(database.db, systemClock, config.baseUrl).deleteOldMissing();
console.log(JSON.stringify({ msg: 'retention', contactMessagesDeleted: contactMessages, discardedDraftsDeleted: discardedDrafts, missingPageCountsDeleted: missingCounts }));
await database.close();
