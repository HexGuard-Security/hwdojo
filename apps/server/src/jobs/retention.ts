/**
 * Daily retention job (every environment): deletes contact messages older than 12 months,
 * discarded content drafts older than 90 days (#149) and missing-page counts older than 90 days
 * (#159); and sweeps the media library: images no Revision uses are marked Unused and deleted
 * after 30 days (#153). Forum images uploaded but never posted go after a day (plan 3b). Run by a systemd timer.
 */
import { systemClock } from '@hwdojo/shared';
import { ForumImages } from '../community/images.ts';
import { loadConfig } from '../config.ts';
import { deleteOldContactMessages } from '../contact/service.ts';
import { ContentHistory } from '../content/history.ts';
import { MediaStore } from '../content/media.ts';
import { deleteOldEmailRecords } from '../email/record.ts';
import { createDatabase } from '../db.ts';
import { Counting } from '../metrics/counting.ts';

const config = loadConfig();
const database = createDatabase(config.databaseUrl);
const contactMessages = await deleteOldContactMessages(database.db, new Date());
const discardedDrafts = await new ContentHistory(database.db, systemClock).deleteOldDiscarded();
const missingCounts = await new Counting(database.db, systemClock, config.baseUrl).deleteOldMissing();
// After discarded drafts go, so images only they used start their 30 days.
const media = await new MediaStore(database.db, systemClock, config.mediaDir).sweep();
const forumImages = await new ForumImages(database.db, systemClock).sweep();
const emailRecords = await deleteOldEmailRecords(database.db, new Date());
console.log(JSON.stringify({ msg: 'retention', emailRecordsDeleted: emailRecords, contactMessagesDeleted: contactMessages, discardedDraftsDeleted: discardedDrafts, missingPageCountsDeleted: missingCounts, mediaMarkedUnused: media.marked, mediaUsedAgain: media.cleared, mediaDeleted: media.deleted, unpostedForumImagesDeleted: forumImages }));
await database.close();
