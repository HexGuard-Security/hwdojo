import type { ServerManifest } from '@hwdojo/content';
import { eq } from 'drizzle-orm';
import { expect, it } from 'vitest';
import { benchOpens, checkpointAnswers, itemProgress, passEntries, stepProgress, users } from '../src/schema.ts';
import { Browser, NOW, authApp } from './auth-harness.ts';
import { useTestDatabase } from './test-database.ts';

const database = useTestDatabase();
const url = '/api/learning/dojo';
const lab: ServerManifest['labs'][number] = {
  slug: 'bench', status: 'published', access: 'free', board: 'test', firmware: 'private.bin', checksJs: 'private checks',
  flag: { word: 'private flag', length: 4, encoding: 'test', version: 1 },
  steps: ['a', 'b'].map((slug) => ({ slug, title: 'Private step', html: '<p>Private</p>', hints: ['Private hint'] })),
};
const manifest: ServerManifest = {
  contentSet: 'test', urls: [], redirects: [], termsVersion: null,
  pricing: { placeholder: true, checkoutOpen: false, plans: [] },
  paths: [{
    slug: 'start', title: 'Start', status: 'published', items: [
      { kind: 'lesson', slug: 'intro', title: 'Intro', optional: false },
      { kind: 'lesson', slug: 'draft', title: 'Draft', optional: false },
      { kind: 'lab', slug: lab.slug, title: 'Bench', optional: false },
    ],
  }],
  lessons: [
    { path: 'start', lesson: 'intro', status: 'published', hasCheckpoint: true },
    { path: 'start', lesson: 'draft', status: 'draft', hasCheckpoint: false },
    { path: 'start', lesson: 'removed', status: 'published', hasCheckpoint: false },
  ],
  checkpoints: { 'start/intro': { questions: [{ id: 'q', kind: 'short', accepted: ['secret'], explanation: 'Private' }] } },
  labs: [
    lab, { ...lab, slug: 'standalone' }, { ...lab, slug: 'paid', access: 'paid' },
    { ...lab, slug: 'old', status: 'retired' }, { ...lab, slug: 'hidden', status: 'draft' },
  ],
};
const ago = (days: number) => new Date(NOW.getTime() - days * 86_400_000);
let n = 0;
async function learner() {
  const { app } = await authApp(database.current, { manifest });
  const browser = new Browser(app, `192.0.2.${++n}`);
  await browser.signInWithCode(database.current, `dashboard-${n}@test.hwdojo.com`);
  const userId = (await browser.session())!.user.id as string;
  return { app, userId, browser };
}

it('only returns the signed-in learner’s activity and disables caching, including on a 401', async () => {
  const { app, userId } = await learner();
  const visitor = await new Browser(app).fetch(url);
  expect(visitor.status).toBe(401);
  expect(visitor.headers.get('cache-control')).toBe('no-store');
  await database.current.db.insert(benchOpens).values({ userId, lab: lab.slug, firstOpenedAt: NOW });
  const other = await learner();
  const response = await other.browser.fetch(`${url}?userId=${userId}`);
  expect(response.status).toBe(200);
  expect(response.headers.get('cache-control')).toBe('no-store');
  expect(await response.json()).toEqual({ hasPass: false, items: [], events: [], cohort: null });
});

it('combines the latest touches, retained completions and current Steps, omitting removed items and private content', async () => {
  const { userId, browser } = await learner();
  const db = database.current.db;
  await db.insert(itemProgress).values([
    { userId, kind: 'lesson', path: 'start', item: 'intro', state: 'complete', completedAt: ago(7), updatedAt: ago(2) },
    { userId, kind: 'lesson', path: 'start', item: 'draft', state: 'in_progress', updatedAt: ago(1) },
    { userId, kind: 'lesson', path: 'start', item: 'removed', state: 'in_progress', updatedAt: ago(1) },
    { userId, kind: 'lab', path: '', item: 'standalone', state: 'complete', completedAt: ago(90), updatedAt: ago(3) },
    { userId, kind: 'lab', path: '', item: 'old', state: 'complete', completedAt: ago(1), updatedAt: ago(1) },
    { userId, kind: 'lab', path: '', item: 'hidden', state: 'complete', completedAt: ago(1), updatedAt: ago(1) },
  ]);
  await db.insert(checkpointAnswers).values(['q', 'removed'].map((questionId) => ({
    userId, path: 'start', lesson: 'intro', questionId, correct: true, answer: { value: 'secret' }, answeredAt: ago(questionId === 'q' ? 5 : 1),
  })));
  await db.insert(benchOpens).values([
    { userId, lab: 'bench', firstOpenedAt: ago(6) },
    { userId, lab: 'paid', firstOpenedAt: ago(8) },
    { userId, lab: 'removed', firstOpenedAt: ago(1) },
  ]);
  await db.insert(stepProgress).values([
    { userId, lab: 'bench', step: 'b', metAt: ago(6) },
    { userId, lab: 'bench', step: 'a', metAt: NOW },
    { userId, lab: 'paid', step: 'removed', metAt: ago(1) },
  ]);

  const paid = { kind: 'lab', path: '', slug: 'paid', state: 'in-progress', accessible: false, met: [], updatedAt: ago(8).toISOString(), completedAt: null };
  const snapshot = await (await browser.fetch(url)).json();
  expect(snapshot).toEqual({
    hasPass: false,
    items: [
      { ...paid, slug: 'bench', accessible: true, met: ['a', 'b'], updatedAt: NOW.toISOString() },
      { kind: 'lesson', path: 'start', slug: 'intro', state: 'complete', accessible: true, met: [], updatedAt: ago(2).toISOString(), completedAt: ago(7).toISOString() },
      { ...paid, slug: 'standalone', accessible: true, state: 'complete', updatedAt: ago(3).toISOString(), completedAt: ago(90).toISOString() },
      paid,
    ],
    events: [8, 7, 6, 5, 3, 2, 0].map((days) => ago(days).toISOString()),
    cohort: null,
  });
  await db.insert(passEntries).values({ userId, source: 'grant', days: 1, acquiredAt: NOW });
  expect(await (await browser.fetch(url)).json()).toMatchObject({ hasPass: true, items: expect.arrayContaining([{ ...paid, accessible: true }]) });
});

it('returns only a private, tied rank after five learners have verified published Labs', async () => {
  const { userId, browser } = await learner();
  const db = database.current.db;
  // The test email domain is excluded from aggregates. Change the fixture email only after local sign-in.
  await db.update(users).set({ email: 'ranked@example.com' }).where(eq(users.id, userId));
  const peers = ['first', 'second', 'tie', 'fifth', 'disabled', 'smoke', 'unpublished', 'ticks'];
  await db.insert(users).values(peers.map((id) => ({
    id, name: id, email: id === 'smoke' ? 'smoke@test.hwdojo.com' : `${id}@example.com`, banned: id === 'disabled',
  })));
  const completed = (id: string, item: string) => ({ userId: id, kind: 'lab', path: '', item, state: 'complete', completedAt: NOW, updatedAt: NOW });
  await db.insert(itemProgress).values([
    ...[userId, 'first', 'second', 'tie', 'disabled', 'smoke'].map((id) => completed(id, 'bench')),
    completed('first', 'paid'), completed('first', 'standalone'), completed('second', 'paid'),
    completed('tie', 'old'), completed('unpublished', 'hidden'), { ...completed('fifth', 'paid'), path: 'invalid' },
  ]);
  await db.insert(stepProgress).values(['a', 'b'].map((step) => ({ userId: 'ticks', lab: 'bench', step, metAt: NOW })));
  const standing = async () => (await (await browser.fetch(url)).json() as { cohort: unknown }).cohort;
  expect(await standing()).toBeNull();
  await db.insert(itemProgress).values(completed('fifth', 'standalone'));
  expect(await standing()).toEqual({ rank: 3, total: 5 });
  await db.insert(itemProgress).values(completed(userId, 'paid'));
  expect(await standing()).toEqual({ rank: 2, total: 5 });
  const beginner = await learner();
  expect(await (await beginner.browser.fetch(url)).json()).toEqual({ hasPass: false, items: [], events: [], cohort: null });
});
