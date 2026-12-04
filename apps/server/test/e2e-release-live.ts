/**
 * e2e only: lets content Releases go live as the worker would after a successful build (no site
 * rebuild happens in e2e). Run by e2e/helpers.ts → releaseContent().
 */
import { fixedClock } from '@hwdojo/shared';
import { createDatabase } from '../src/db.ts';
import { MAX_WAIT_MS, Releases } from '../src/content/releases.ts';

const url = process.env.DATABASE_URL;
if (!url) throw new Error('DATABASE_URL is required');
const database = createDatabase(url);
// A clock past every wait, so pending Releases are due now.
const releases = new Releases(database.db, fixedClock(new Date(Date.now() + MAX_WAIT_MS + 1000)));
while ((await releases.runDue({ build: async () => ({ ok: true, releaseDir: '/srv/hwdojo/e2e/content' }), rollback: async () => ({ ok: true }) })) !== 'idle');
await database.close();
