/**
 * Daily retention job (every environment): deletes contact messages older than
 * 12 months. Run by a systemd timer.
 */
import { loadConfig } from '../config.ts';
import { deleteOldContactMessages } from '../contact/service.ts';
import { createDatabase } from '../db.ts';

const config = loadConfig();
const database = createDatabase(config.databaseUrl);
const contactMessages = await deleteOldContactMessages(database.db, new Date());
console.log(JSON.stringify({ msg: 'retention', contactMessagesDeleted: contactMessages }));
await database.close();
