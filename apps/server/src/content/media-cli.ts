/**
 * The media library's disk store (#153), by hand or from the deploy:
 *   DATABASE_URL=… MEDIA_DIR=… node apps/server/src/content/media-cli.ts move
 * moves originals still held in Postgres (content_media, before #153) to the disk store. Safe to rerun.
 */
import { systemClock } from '@hwdojo/shared';
import { createDatabase } from '../db.ts';
import { MediaStore, mediaDirFor } from './media.ts';

const command = process.argv[2];
if (command !== 'move' || !process.env.DATABASE_URL) {
  console.error('usage: DATABASE_URL=… [MEDIA_DIR=…] media-cli.ts move');
  process.exit(2);
}
const database = createDatabase(process.env.DATABASE_URL);
try {
  const store = new MediaStore(database.db, systemClock, mediaDirFor());
  const moved = await store.moveFromDatabase();
  console.log(JSON.stringify({ msg: 'media moved to disk', moved, dir: store.dir }));
} finally {
  await database.close();
}
