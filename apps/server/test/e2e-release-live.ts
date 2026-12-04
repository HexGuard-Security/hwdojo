/**
 * e2e only: lets content Releases go live as the worker would after a successful build (no site
 * rebuild happens in e2e). Run by e2e/helpers.ts → releaseContent(). With --schedules, scheduled
 * Publishes in the next day run first, as if their time had come (#150).
 */
import { resolve } from 'node:path';
import { fixedClock } from '@hwdojo/shared';
import { createDatabase } from '../src/db.ts';
import { publishCheck } from '../src/content/admin.ts';
import { MAX_WAIT_MS, Releases } from '../src/content/releases.ts';
import { Schedules } from '../src/content/schedules.ts';

const url = process.env.DATABASE_URL;
if (!url) throw new Error('DATABASE_URL is required');
const database = createDatabase(url);
// A clock past every wait, so pending Releases are due now; with --schedules, a day ahead.
const schedules = process.argv.includes('--schedules');
const clock = fixedClock(new Date(Date.now() + (schedules ? 24 * 60 * 60_000 : MAX_WAIT_MS + 1000)));
const releases = new Releases(database.db, clock);
if (schedules) {
  const contentDir = resolve(import.meta.dirname, '../../../content');
  await new Schedules(database.db, clock).runDue(releases, (ids) => publishCheck(database.db, contentDir, ids));
}
while ((await releases.runDue({ build: async () => ({ ok: true, releaseDir: '/srv/hwdojo/e2e/content' }), rollback: async () => ({ ok: true }) })) !== 'idle');
await database.close();
