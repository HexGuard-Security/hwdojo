import { fixedClock } from '@hwdojo/shared';
import { sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { ContentAdmin } from '../src/content/admin.ts';
import { ContentLocks, HEARTBEAT_MS, LAPSE_MS, QUIET_MS } from '../src/content/locks.ts';
import { importContent } from '../src/content/store.ts';
import { users } from '../src/schema.ts';
import { tree, validTree } from './content-tree.ts';
import { useTestDatabase } from './test-database.ts';

// Soft lock and Take over (spec #139, ticket #148).
const database = useTestDatabase();
const NOW = new Date('2026-12-04T09:00:00Z');
const NO_LABS = { contentSet: 'test', urls: [], paths: [], redirects: [], termsVersion: null, lessons: [], labs: [], pricing: { placeholder: true, checkoutOpen: false, plans: [] }, checkpoints: {} } as never;

let item = 0;
beforeEach(async () => {
  const db = database.current.db;
  await db.execute(sql`truncate content_items, content_revisions, content_media, media, redirects, published_urls, content_moves, releases, release_items, content_locks restart identity cascade`);
  await db.execute(sql`delete from users where id in ('priya', 'sam')`);
  await db.insert(users).values([
    { id: 'priya', name: 'Priya', email: 'priya@test.hwdojo.com' },
    { id: 'sam', name: 'Sam', email: 'sam@test.hwdojo.com' },
  ]);
  await importContent(db, tree(validTree()), 'test', NOW);
  item = Number((await db.execute(sql`select id from content_items where slug = 'a'`)).rows[0]!.id);
});

const setup = () => {
  const clock = fixedClock(NOW);
  return { clock, locks: new ContentLocks(database.current.db, clock) };
};

describe('soft locks', () => {
  it('the first editor acquires the lock; a second sees who is editing and when Take over opens', async () => {
    const { locks } = setup();
    expect(await locks.acquire(item, 'priya')).toEqual({ held: true });
    expect(await locks.acquire(item, 'sam')).toEqual({
      held: false,
      holder: { id: 'priya', name: 'Priya' },
      activeAt: NOW.toISOString(),
      takeOverAt: new Date(NOW.getTime() + QUIET_MS).toISOString(),
    });
    expect(await locks.state(item, 'priya')).toEqual({ held: true });
  });

  it('checking in keeps it, without counting as activity; saving counts', async () => {
    const { locks, clock } = setup();
    await locks.acquire(item, 'priya');
    for (let i = 0; i < 12; i++) {
      clock.advance(HEARTBEAT_MS);
      expect(await locks.acquire(item, 'priya')).toEqual({ held: true });
    }
    // Six minutes of check-ins and no saves: quiet, so Take over is open.
    expect(await locks.acquire(item, 'sam')).toMatchObject({ held: false, activeAt: NOW.toISOString() });
    expect(await locks.takeOver(item, 'sam')).toEqual({ held: true });
    expect(await locks.acquire(item, 'priya')).toMatchObject({ held: false, holder: { name: 'Sam' } });
  });

  it('Take over is refused while the holder is active, and allowed once they have gone quiet', async () => {
    const { locks, clock } = setup();
    await locks.acquire(item, 'priya');
    clock.advance(QUIET_MS - 1000);
    await locks.acquire(item, 'priya', { active: true });
    clock.advance(2000);
    expect(await locks.takeOver(item, 'sam')).toMatchObject({ held: false, holder: { name: 'Priya' } });
    clock.advance(QUIET_MS);
    await locks.acquire(item, 'priya'); // still checking in, but quiet
    expect(await locks.takeOver(item, 'sam')).toEqual({ held: true });
  });

  it('a lock whose editor stopped checking in lapses, and anyone may take it', async () => {
    const { locks, clock } = setup();
    await locks.acquire(item, 'priya', { active: true });
    clock.advance(LAPSE_MS - 1000);
    expect((await locks.acquire(item, 'sam')).held).toBe(false);
    clock.advance(2000);
    expect(await locks.acquire(item, 'sam')).toEqual({ held: true });
  });

  it('releasing frees it, but only the holder can release', async () => {
    const { locks } = setup();
    await locks.acquire(item, 'priya');
    await locks.release(item, 'sam');
    expect((await locks.acquire(item, 'sam')).held).toBe(false);
    await locks.release(item, 'priya');
    expect(await locks.acquire(item, 'sam')).toEqual({ held: true });
  });

  it('Take over keeps the first editor’s last save as the working Revision', async () => {
    const { locks, clock } = setup();
    const content = new ContentAdmin(database.current.db, clock, tree(validTree()), NO_LABS);
    await locks.acquire(item, 'priya', { active: true });
    await content.save(item, { body: 'Priya’s last save.\n' }, 'priya');
    clock.advance(QUIET_MS + 1000);
    expect(await locks.takeOver(item, 'sam')).toEqual({ held: true });
    expect((await content.get(item))?.body).toBe('Priya’s last save.\n');
  });
});
