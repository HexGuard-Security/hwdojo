/**
 * Staging gets production's content (#161). Run by ops/copy-prod-content.sh (as root, which reads
 * both environments' settings); safe to rerun.
 *   FROM_DATABASE_URL=… TO_DATABASE_URL=… FROM_MEDIA=… TO_MEDIA=… node apps/server/src/content/copy-content-cli.ts
 * Then asks staging for a content Release, so its site is rebuilt from the copy.
 */
import { systemClock } from '@hwdojo/shared';
import { sql } from 'drizzle-orm';
import { createDatabase } from '../db.ts';
import { copyContent, peopleIn } from './copy-content.ts';
import { Releases } from './releases.ts';

const { FROM_DATABASE_URL, TO_DATABASE_URL, FROM_MEDIA, TO_MEDIA } = process.env;
if (!FROM_DATABASE_URL || !TO_DATABASE_URL || !FROM_MEDIA || !TO_MEDIA) {
  console.error('usage: FROM_DATABASE_URL=… TO_DATABASE_URL=… FROM_MEDIA=… TO_MEDIA=… copy-content-cli.ts');
  process.exit(2);
}
if (FROM_DATABASE_URL === TO_DATABASE_URL) {
  console.error('the source and target databases are the same');
  process.exit(2);
}
const from = createDatabase(FROM_DATABASE_URL);
const to = createDatabase(TO_DATABASE_URL);
try {
  // Both databases must have the same tables: production is only behind between a staging deploy and the next Release.
  const applied = async (db: typeof from.db) => Number(((await db.execute(sql`select count(*) as n from drizzle.__drizzle_migrations`)).rows[0] as { n: string }).n);
  const [fromN, toN] = [await applied(from.db), await applied(to.db)];
  if (fromN !== toN) throw new Error(`production has ${fromN} migrations and staging ${toN}: copy once they're on the same Release`);
  const report = await copyContent(from.db, to.db, { fromMedia: FROM_MEDIA, toMedia: TO_MEDIA, now: systemClock.now() });
  const people = await peopleIn(to.db);
  if (people) throw new Error(`the copy names ${people} person reference(s); it should name none`);
  const release = await new Releases(to.db, systemClock).request(null);
  console.log(JSON.stringify({ msg: 'content copied', ...report, release }));
} finally {
  await from.close();
  await to.close();
}
