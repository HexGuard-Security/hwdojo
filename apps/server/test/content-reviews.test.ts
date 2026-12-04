import { fixedClock } from '@hwdojo/shared';
import { eq, sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { ContentAdmin } from '../src/content/admin.ts';
import { MAX_WAIT_MS, Releases } from '../src/content/releases.ts';
import { ContentReviews } from '../src/content/reviews.ts';
import { importContent } from '../src/content/store.ts';
import type { Email } from '../src/email/mailer.ts';
import { contentItems, users } from '../src/schema.ts';
import { tree, validTree } from './content-tree.ts';
import { useTestDatabase } from './test-database.ts';

// Ask for review and Reviewer comments (spec #139, ticket #151).
const database = useTestDatabase();
const NOW = new Date('2026-12-04T09:00:00Z');
const NO_LABS = { contentSet: 'test', urls: [], paths: [], redirects: [], termsVersion: null, lessons: [], labs: [], pricing: { placeholder: true, checkoutOpen: false, plans: [] }, checkpoints: {} } as never;
const ok = { build: async () => ({ ok: true as const, releaseDir: '/x' }), rollback: async () => ({ ok: true as const }) };
const PEOPLE = [
  { id: 'editor-1', name: 'Eve', email: 'eve@test.hwdojo.com', role: 'editor' },
  { id: 'reviewer-1', name: 'Ravi', email: 'ravi@test.hwdojo.com', role: 'reviewer' },
  { id: 'admin-1', name: 'Asha', email: 'asha@test.hwdojo.com', role: 'admin' },
  { id: 'admin-2', name: 'Off', email: 'off@test.hwdojo.com', role: 'admin', banned: true },
  { id: 'learner-1', name: 'Lee', email: 'lee@test.hwdojo.com', role: null },
];

beforeEach(async () => {
  const db = database.current.db;
  await db.execute(sql`truncate content_items, content_revisions, content_media, media, releases, release_items, redirects, published_urls, content_moves, broken_links, content_comments restart identity cascade`);
  await db.execute(sql`delete from users where id in ${sql.raw(`(${PEOPLE.map((p) => `'${p.id}'`).join(',')})`)}`);
  await db.insert(users).values(PEOPLE);
});

async function setup() {
  const dir = tree(validTree());
  const db = database.current.db;
  await importContent(db, dir, 'test', NOW);
  const clock = fixedClock(NOW);
  const sent: Email[] = [];
  const reviews = new ContentReviews(db, clock, { send: async (e) => void sent.push(e) }, 'https://hwdojo.com');
  const content = new ContentAdmin(db, clock, dir, NO_LABS);
  const releases = new Releases(db, clock);
  const idOf = async (slug: string) => (await db.select().from(contentItems).where(eq(contentItems.slug, slug)))[0]!.id;
  const row = async (viewer: string, id: number) => (await content.list(viewer)).find((i) => i.id === id)!;
  return { db, clock, sent, reviews, content, releases, idOf, row };
}

describe('ask for review', { timeout: 60_000 }, () => {
  it('marks the unpublished changes, keeps the note as a comment, and emails Reviewers and Admins only', async () => {
    const { sent, reviews, content, idOf, row } = await setup();
    const a = await idOf('a');
    // Nothing unpublished yet: nothing to review.
    expect(await reviews.ask(a, 'editor-1', null)).toBe('NOTHING_TO_REVIEW');
    await content.save(a, { body: 'New words.' }, 'editor-1');

    expect(await reviews.ask(a, 'editor-1', '  Is the table right?  ')).toEqual({ notified: 2 });
    expect(sent.map((e) => e.to).sort()).toEqual(['asha@test.hwdojo.com', 'ravi@test.hwdojo.com']);
    expect(sent[0]).toMatchObject({ kind: 'review-asked', subject: expect.stringContaining('Review asked:') });
    expect(sent[0]!.text).toContain('Eve asked for a review');
    expect(sent[0]!.text).toContain(`https://hwdojo.com/admin/content/edit?id=${a}`);
    expect(sent[0]!.text).toContain('Is the table right?');
    expect(await reviews.ask(a, 'editor-1', null)).toBe('ALREADY_ASKED');

    const thread = await reviews.thread(a);
    expect(thread).toEqual({ review: { askedAt: NOW.toISOString(), askedBy: 'Eve' }, comments: [expect.objectContaining({ author: 'Eve', body: 'Is the table right?' })] });
    expect(await row('editor-1', a)).toMatchObject({ reviewAsked: true, reviewAskedBy: 'Eve', reviewedByViewer: true });
    expect(await row('reviewer-1', a)).toMatchObject({ reviewAsked: true, reviewedByViewer: false });
  });

  it('a Reviewer’s comment answers it for them; Publish ends the request and keeps the comments', async () => {
    const { clock, reviews, content, releases, idOf, row } = await setup();
    const a = await idOf('a');
    await content.save(a, { body: 'New words.' }, 'editor-1');
    await reviews.ask(a, 'editor-1', null);
    clock.advance(60_000);
    expect(await reviews.comment(a, 'reviewer-1', '   ')).toBe('EMPTY');
    expect(await reviews.comment(a, 'reviewer-1', 'x'.repeat(4001))).toBe('TOO_LONG');
    expect(await reviews.comment(a, 'reviewer-1', 'Second paragraph reads oddly.')).toMatchObject({ author: 'Ravi', body: 'Second paragraph reads oddly.' });
    expect(await row('reviewer-1', a)).toMatchObject({ reviewAsked: true, reviewedByViewer: true });
    expect(await row('admin-1', a)).toMatchObject({ reviewAsked: true, reviewedByViewer: false });

    // Not a gate: Publish works while review is asked, and the request ends with it.
    expect(await releases.publishMany([a], 'editor-1', 'Fixed')).toMatchObject({ releaseId: expect.any(Number) });
    clock.advance(MAX_WAIT_MS + 1);
    while ((await releases.runDue(ok)) !== 'idle');
    expect(await row('admin-1', a)).toMatchObject({ reviewAsked: false });
    expect((await reviews.thread(a))!.comments.map((c) => c.author)).toEqual(['Ravi']);

    // The next change can be put to review again.
    await content.save(a, { body: 'Newer words.' }, 'editor-1');
    expect(await reviews.ask(a, 'editor-1', null)).toEqual({ notified: 2 });
  });

  it('a Draft can be put to review; comments on a missing item are refused', async () => {
    const { reviews, content } = await setup();
    const draft = (await content.createDraft({ kind: 'lesson', title: 'Brand new', pathSlug: 'p' }, 'editor-1')) as { id: number };
    expect(await reviews.ask(draft.id, 'editor-1', null)).toEqual({ notified: 2 });
    expect(await reviews.comment(99_999, 'reviewer-1', 'Hello')).toBe('NOT_FOUND');
  });
});
