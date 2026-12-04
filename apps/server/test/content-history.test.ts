import { fixedClock } from '@hwdojo/shared';
import { eq, sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { ContentAdmin } from '../src/content/admin.ts';
import { compareVersions, ContentHistory, DISCARDED_KEEP_MS } from '../src/content/history.ts';
import { QUIET_MS as RELEASE_QUIET, Releases } from '../src/content/releases.ts';
import { importContent } from '../src/content/store.ts';
import { contentItems, contentRevisions, users } from '../src/schema.ts';
import { tree, validTree } from './content-tree.ts';
import { useTestDatabase } from './test-database.ts';

// History, compare and restore (spec #139, ticket #149).
const database = useTestDatabase();
const NOW = new Date('2026-12-04T09:00:00Z');
const NO_LABS = { contentSet: 'test', urls: [], paths: [], redirects: [], termsVersion: null, lessons: [], labs: [], pricing: { placeholder: true, checkoutOpen: false, plans: [] }, checkpoints: {} } as never;

beforeEach(async () => {
  const db = database.current.db;
  await db.execute(sql`truncate content_items, content_revisions, content_media, media, redirects, published_urls, content_moves, releases, release_items, content_locks restart identity cascade`);
  await db.execute(sql`delete from users where id in ('priya', 'sam')`);
  await db.insert(users).values([
    { id: 'priya', name: 'Priya', email: 'priya@test.hwdojo.com' },
    { id: 'sam', name: 'Sam', email: 'sam@test.hwdojo.com' },
  ]);
});

async function setup() {
  const dir = tree(validTree());
  await importContent(database.current.db, dir, 'test', NOW);
  const clock = fixedClock(NOW);
  const db = database.current.db;
  const id = Number((await db.execute(sql`select id from content_items where slug = 'a'`)).rows[0]!.id);
  const content = new ContentAdmin(db, clock, dir, NO_LABS);
  const releases = new Releases(db, clock);
  const history = new ContentHistory(db, clock);
  /** Edits, Publishes with a note, and lets the Release go live. */
  const publish = async (body: string, by: string, note?: string) => {
    clock.advance(60_000);
    await content.save(id, { body }, by);
    await releases.publish(id, by, note);
    clock.advance(RELEASE_QUIET + 1);
    await releases.runDue({ build: async () => ({ ok: true, releaseDir: '/x' }), rollback: async () => ({ ok: true }) });
  };
  return { id, clock, content, releases, history, publish };
}

describe('history', () => {
  it('lists every Published version with who, when, the "What changed" note and its Release; the live one marked', async () => {
    const { id, history, publish, content } = await setup();
    await publish('Second.\n', 'priya', 'Fixed a typo');
    await publish('Third.\n', 'sam', 'Rewrote the intro');
    await content.save(id, { body: 'Not yet published.\n' }, 'priya');
    const entries = (await history.list(id))!;
    expect(entries.map((e) => [e.kind, e.by, e.note])).toEqual([
      ['working', 'Priya', null],
      ['live', 'Sam', 'Rewrote the intro'],
      ['published', 'Priya', 'Fixed a typo'],
      ['published', 'Imported', 'Imported from the content files'],
    ]);
    expect(entries[1]!.release).toMatchObject({ status: 'live' });
    expect(entries[2]!.release).toMatchObject({ status: 'replaced' });
  });

  it('shows a deleted author as "Deleted Account"', async () => {
    const { id, history, publish } = await setup();
    await publish('By someone who leaves.\n', 'sam');
    await database.current.db.delete(users).where(eq(users.id, 'sam'));
    expect((await history.list(id))![0]).toMatchObject({ kind: 'live', by: 'Deleted Account' });
  });
});

describe('compare', () => {
  it('highlights added and removed words in the rendered text, and lists field and Checkpoint changes', () => {
    const before = { fields: { title: 'UART', summary: 'Old summary', minutes: 5 }, body: '## Pins\n\nFind **ground** first.\n\nA paragraph that goes.\n', checkpoint: 'questions:\n  - id: q1\n    kind: short\n    prompt: Baud?\n    accepted: [9600]\n    explanation: E\n' };
    const after = {
      fields: { title: 'UART consoles', summary: 'Old summary', minutes: 5, searchTitle: 'Find a UART console' },
      body: '## Pins\n\nFind ground and TX first.\n\nA new closing line.\n',
      checkpoint: 'questions:\n  - id: q1\n    kind: short\n    prompt: Baud?\n    accepted: [115200]\n    explanation: E\n  - id: q2\n    kind: short\n    prompt: GND?\n    accepted: [ground]\n    explanation: E\n',
    };
    const c = compareVersions(before, after);
    expect(c.fields).toEqual([
      { field: 'Title', before: 'UART', after: 'UART consoles' },
      { field: 'Search title', before: '', after: 'Find a UART console' },
      { field: 'Checkpoint question 1, accepted answers', before: '[9600]', after: '[115200]' },
      { field: 'Checkpoint question 2 (new)', before: '', after: 'GND?' },
    ]);
    expect(c.blocks[0]).toMatchObject({ kind: 'heading2', change: 'same' });
    const changed = c.blocks[1]!;
    expect(changed.change).toBe('changed');
    expect(changed.after!.filter((s) => s.change === 'added').map((s) => s.text.trim())).toContain('and TX');
    expect(changed.before!.map((s) => s.text).join('')).toBe('Find ground first.');
    expect(c.blocks[2]).toMatchObject({ change: 'changed' });
  });

  it('compares any two versions, or one with the live page', async () => {
    const { id, history, publish } = await setup();
    await publish('Version two.\n', 'priya');
    const entries = (await history.list(id))!;
    const first = entries.find((e) => e.by === 'Imported')!;
    const c = (await history.compare(id, first.id, 'live'))!;
    expect(c.blocks.some((b) => b.change !== 'same')).toBe(true);
    expect(await history.compare(id, 999_999, 'live')).toBeNull();
  });
});

describe('restore', () => {
  it('copies an old version into a new working draft, keeps replaced changes as a Discarded draft, and never rewrites history', async () => {
    const { id, history, publish, content } = await setup();
    await publish('Version two.\n', 'priya', 'Two');
    await content.save(id, { body: 'Unpublished work in progress.\n' }, 'sam');
    const before = await database.current.db.select().from(contentRevisions).where(eq(contentRevisions.itemId, id));
    const imported = (await history.list(id))!.find((e) => e.by === 'Imported')!;

    const result = await history.restore(id, imported.id, 'priya');
    expect(result).toMatchObject({ revisionId: expect.any(Number), discarded: expect.any(Number) });
    const after = await database.current.db.select().from(contentRevisions).where(eq(contentRevisions.itemId, id));
    // Every earlier Revision is still there, unchanged apart from the replaced draft's status.
    for (const r of before) {
      const now = after.find((x) => x.id === r.id)!;
      expect({ ...now, status: r.status, discardedAt: null }).toEqual({ ...r, discardedAt: null });
    }
    const entries = (await history.list(id))!;
    // Newest first: the draft discarded just now sits above the older Published version.
    expect(entries.map((e) => e.kind)).toEqual(['working', 'live', 'discarded', 'published']);
    expect(entries[0]).toMatchObject({ by: 'Priya', note: expect.stringMatching(/^Restored from the version of /) });
    expect((await content.get(id))?.body).toBe((await database.current.db.select().from(contentRevisions).where(eq(contentRevisions.id, imported.id)))[0]!.body);
    const item = (await database.current.db.select().from(contentItems).where(eq(contentItems.id, id)))[0]!;
    expect(item.publishedRevisionId).toBe(entries[1]!.id);
    // A discarded draft can itself be restored.
    expect(await history.restore(id, entries[2]!.id, 'sam')).toMatchObject({ revisionId: expect.any(Number) });
    expect((await content.get(id))?.body).toBe('Unpublished work in progress.\n');
  });

  it('publishing a restored draft is an ordinary Publish', async () => {
    const { id, history, publish, releases, clock } = await setup();
    await publish('Version two.\n', 'priya');
    const imported = (await history.list(id))!.find((e) => e.by === 'Imported')!;
    await history.restore(id, imported.id, 'priya');
    expect(await releases.publish(id, 'priya', 'Back to the original')).toMatchObject({ releaseId: expect.any(Number) });
    clock.advance(RELEASE_QUIET + 1);
    await releases.runDue({ build: async () => ({ ok: true, releaseDir: '/x' }), rollback: async () => ({ ok: true }) });
    expect((await history.list(id))![0]).toMatchObject({ kind: 'live', note: 'Back to the original' });
  });

  it('is refused while the item is publishing, and for something that isn’t one of its versions', async () => {
    const { id, history, content, releases } = await setup();
    expect(await history.restore(id, 999_999, 'priya')).toBe('NOT_A_VERSION');
    await content.save(id, { body: 'x\n' }, 'priya');
    await releases.publish(id, 'priya');
    const imported = (await history.list(id))!.find((e) => e.by === 'Imported')!;
    expect(await history.restore(id, imported.id, 'priya')).toBe('PUBLISHING');
  });
});

describe('retention', () => {
  it('deletes discarded drafts after 90 days; Published versions are kept forever', async () => {
    const { id, history, publish, content, clock } = await setup();
    await publish('Version two.\n', 'priya');
    await content.save(id, { body: 'Will be discarded.\n' }, 'sam');
    const imported = (await history.list(id))!.find((e) => e.by === 'Imported')!;
    await history.restore(id, imported.id, 'priya');
    clock.advance(DISCARDED_KEEP_MS - 60_000);
    expect(await history.deleteOldDiscarded()).toBe(0);
    clock.advance(120_000 + 10 * 365 * 24 * 60 * 60 * 1000);
    expect(await history.deleteOldDiscarded()).toBe(1);
    expect((await history.list(id))!.map((e) => e.kind)).toEqual(['working', 'live', 'published']);
  });
});
