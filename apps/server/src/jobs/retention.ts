/**
 * Daily retention job (every environment): deletes contact messages older than 12 months, and
 * discarded content drafts older than 90 days (#149). Run by a systemd timer.
 */
import { systemClock } from '@hwdojo/shared';
import { loadConfig } from '../config.ts';
import { deleteOldContactMessages } from '../contact/service.ts';
import { ContentHistory } from '../content/history.ts';
import { createDatabase } from '../db.ts';

const config = loadConfig();
const database = createDatabase(config.databaseUrl);
const contactMessages = await deleteOldContactMessages(database.db, new Date());
const discardedDrafts = await new ContentHistory(database.db, systemClock).deleteOldDiscarded();
console.log(JSON.stringify({ msg: 'retention', contactMessagesDeleted: contactMessages, discardedDraftsDeleted: discardedDrafts }));
await database.close();
