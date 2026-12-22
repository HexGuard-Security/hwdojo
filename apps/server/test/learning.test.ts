import type { ServerManifest } from '@hwdojo/content';
import { describe, expect, it } from 'vitest';
import { itemProgress } from '../src/schema.ts';
import { Browser, NOW, authApp } from './auth-harness.ts';
import { useTestDatabase } from './test-database.ts';

const database = useTestDatabase();

const manifest: ServerManifest = {
  contentSet: 'test',
  urls: [], paths: [], redirects: [], termsVersion: null,
  labs: [],
  pricing: { placeholder: true, checkoutOpen: false, plans: [] },
  lessons: [
    { path: 'p', lesson: 'intro', status: 'published', hasCheckpoint: false },
    { path: 'p', lesson: 'uart', status: 'published', hasCheckpoint: true },
    { path: 'q', lesson: 'start', status: 'published', hasCheckpoint: false },
  ],
  checkpoints: {
    'p/uart': {
      questions: [
        { id: 'baud', kind: 'short', accepted: ['115200'], explanation: 'Readable only at 115200.' },
        { id: 'ground', kind: 'single', answer: 'gnd', explanation: 'Ground first.' },
        { id: 'signals', kind: 'multiple', answer: ['tx', 'rx'], explanation: 'TX and RX carry data.' },
      ],
    },
  },
};

let n = 0;
async function learner(content = manifest) {
  n += 1;
  const { app } = await authApp(database.current, { manifest: content });
  const browser = new Browser(app, `203.0.113.${100 + n}`);
  await browser.signInWithCode(database.current, `learning-${n}-${Date.now()}@test.hwdojo.com`);
  return browser;
}

const post = (b: Browser, path: string, json: unknown = {}) => b.fetch(`/api/learning${path}`, { method: 'POST', json });
const progress = async (b: Browser) =>
  ((await (await b.fetch('/api/learning/progress?path=p')).json()) as { items: { slug: string; state: string }[] }).items;

describe('Progress', () => {
  it('needs a signed-in Learner', async () => {
    const { app } = await authApp(database.current, { manifest });
    const visitor = new Browser(app);
    expect((await visitor.fetch('/api/learning/progress?path=p')).status).toBe(401);
    expect((await post(visitor, '/lessons/p/intro/done')).status).toBe(401);
  });

  it('opening a Lesson marks it in progress; marking it done completes it', async () => {
    const b = await learner();
    expect(await progress(b)).toEqual([]);
    expect((await post(b, '/lessons/p/intro/open')).status).toBe(200);
    expect(await progress(b)).toEqual([{ kind: 'lesson', slug: 'intro', state: 'in-progress' }]);
    expect((await post(b, '/lessons/p/intro/done')).status).toBe(200);
    expect(await progress(b)).toEqual([{ kind: 'lesson', slug: 'intro', state: 'complete' }]);
  });

  it('never moves a complete Item back to in progress', async () => {
    const b = await learner();
    await post(b, '/lessons/p/intro/done');
    await post(b, '/lessons/p/intro/open');
    expect(await progress(b)).toEqual([{ kind: 'lesson', slug: 'intro', state: 'complete' }]);
  });

  it('a Lesson with a Checkpoint completes only by passing it', async () => {
    const b = await learner();
    const res = await post(b, '/lessons/p/uart/done');
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ code: 'CHECKPOINT_REQUIRED' });
  });

  it('refuses unknown Lessons and cross-origin requests', async () => {
    const b = await learner();
    expect((await post(b, '/lessons/p/nope/done')).status).toBe(404);
    const crossSite = await b.fetch('/api/learning/lessons/p/intro/done', { method: 'POST', headers: { origin: 'https://evil.example' } });
    expect(crossSite.status).toBe(403);
  });
});

describe('Learning roadmap', () => {
  const url = '/api/learning/roadmap';
  const shared = { kind: 'lab', slug: 'shared', title: 'Shared lab', optional: false } as const;
  const catalogue: ServerManifest = {
    ...manifest,
    paths: [
      { slug: 'p', title: 'First', status: 'published', items: [{ kind: 'lesson', slug: 'intro', title: 'Intro', optional: false }, shared] },
      { slug: 'q', title: 'Second', status: 'published', items: [{ kind: 'lesson', slug: 'start', title: 'Start', optional: false }, shared] },
    ],
    labs: [{
      slug: shared.slug, status: 'published', access: 'free', board: 'test', firmware: '', steps: [], checksJs: '',
      flag: { word: 'test', length: 4, encoding: 'test', version: 1 },
    }],
  };

  it('requires sign-in and never caches a response', async () => {
    const { app } = await authApp(database.current, { manifest: catalogue });
    const response = await new Browser(app).fetch(url);
    expect(response.status).toBe(401);
    expect(response.headers.get('cache-control')).toBe('no-store');
  });

  it('isolates learners and counts a shared Lab once without changing the most recent published Lesson path', async () => {
    const b = await learner(catalogue);
    const userId = (await b.session())!.user.id as string;
    await post(b, '/lessons/p/intro/done');
    const later = (ms: number) => new Date(NOW.getTime() + ms);
    await database.current.db.insert(itemProgress).values([
      { userId, kind: 'lesson', path: 'q', item: 'start', state: 'in_progress', updatedAt: later(1000) },
      { userId, kind: 'lab', path: '', item: shared.slug, state: 'complete', updatedAt: later(2000) },
      // This published Lesson was removed from the Path. Older records can also outlive a Lab.
      { userId, kind: 'lesson', path: 'p', item: 'uart', state: 'in_progress', updatedAt: later(3000) },
      { userId, kind: 'lab', path: '', item: 'old', state: 'complete', updatedAt: later(4000) },
    ]);
    const response = await b.fetch(url);
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(await response.json()).toEqual({
      recent: 'q',
      items: [
        { kind: 'lab', path: '', slug: shared.slug, state: 'complete' },
        { kind: 'lesson', path: 'q', slug: 'start', state: 'in-progress' },
        { kind: 'lesson', path: 'p', slug: 'intro', state: 'complete' },
      ],
    });
    const other = await learner(catalogue);
    expect(await (await other.fetch(url)).json()).toEqual({ items: [], recent: null });
  });
});

describe('Checkpoints', () => {
  it('grades on the server, returns every explanation, and keeps the latest answers', async () => {
    const b = await learner();
    const first = await post(b, '/checkpoints/p/uart', { answers: { baud: '9600', ground: 'gnd' } });
    expect(first.status).toBe(200);
    expect(await first.json()).toEqual({
      passed: false,
      results: [
        { id: 'baud', correct: false, explanation: 'Readable only at 115200.' },
        { id: 'ground', correct: true, explanation: 'Ground first.' },
        { id: 'signals', correct: false, explanation: 'TX and RX carry data.' },
      ],
    });
    expect(await progress(b)).toEqual([{ kind: 'lesson', slug: 'uart', state: 'in-progress' }]);

    await post(b, '/checkpoints/p/uart', { answers: { baud: ' 115200 ', ground: 'gnd', signals: ['rx'] } });
    const saved = (await (await b.fetch('/api/learning/checkpoints/p/uart')).json()) as { answers: unknown; complete: boolean };
    expect(saved).toEqual({ answers: { baud: ' 115200 ', ground: 'gnd', signals: ['rx'] }, complete: false });
  });

  it('passing in one submission completes the Lesson, and a later wrong attempt never revokes it', async () => {
    const b = await learner();
    const pass = (await (await post(b, '/checkpoints/p/uart', { answers: { baud: '115200', ground: 'gnd', signals: ['tx', 'rx'] } })).json()) as {
      passed: boolean;
    };
    expect(pass.passed).toBe(true);
    expect(await progress(b)).toEqual([{ kind: 'lesson', slug: 'uart', state: 'complete' }]);

    await post(b, '/checkpoints/p/uart', { answers: { baud: 'wrong' } });
    expect(await progress(b)).toEqual([{ kind: 'lesson', slug: 'uart', state: 'complete' }]);
  });

  it('rejects malformed submissions', async () => {
    const b = await learner();
    expect((await post(b, '/checkpoints/p/uart', { answers: 'nope' })).status).toBe(400);
    expect((await post(b, '/checkpoints/p/intro', { answers: {} })).status).toBe(404);
  });
});

describe('content edits', () => {
  it('never revoke Progress: a Lesson completed by "done" stays complete after it gains a Checkpoint', async () => {
    const b = await learner();
    await post(b, '/lessons/p/intro/done');
    const edited: ServerManifest = {
      ...manifest,
      lessons: manifest.lessons.map((l) => (l.lesson === 'intro' ? { ...l, hasCheckpoint: true } : l)),
      checkpoints: { ...manifest.checkpoints, 'p/intro': { questions: [{ id: 'q', kind: 'short', accepted: ['x'], explanation: 'E' }] } },
    };
    const { app } = await authApp(database.current, { manifest: edited });
    const afterRelease = new Browser(app);
    afterRelease.cookies = b.cookies;
    expect(await progress(afterRelease)).toEqual([{ kind: 'lesson', slug: 'intro', state: 'complete' }]);
  });
});

describe('Checkpoint edits (#147)', () => {
  it('keep a Learner’s Progress: completion stays, and saved answers show only where they still fit', async () => {
    const b = await learner();
    await post(b, '/checkpoints/p/uart', { answers: { baud: '115200', ground: 'gnd', signals: ['tx', 'rx'] } });
    // Published edit: "ground" removed, "signals" became a short-answer question (so it got a new id), "baud" reworded, one added.
    const edited: ServerManifest = {
      ...manifest,
      checkpoints: {
        'p/uart': {
          questions: [
            { id: 'baud', kind: 'short', accepted: ['115200', '115,200'], explanation: 'Reworded.' },
            { id: 'q-signal-count', kind: 'short', accepted: ['2'], explanation: 'Two data lines.' },
            { id: 'new-one', kind: 'single', answer: 'a', explanation: 'New.' },
          ],
        },
      },
    };
    const { app } = await authApp(database.current, { manifest: edited });
    const after = new Browser(app);
    after.cookies = b.cookies;
    expect(await progress(after)).toEqual([{ kind: 'lesson', slug: 'uart', state: 'complete' }]);
    const saved = (await (await after.fetch('/api/learning/checkpoints/p/uart')).json()) as { answers: unknown; complete: boolean };
    expect(saved).toEqual({ answers: { baud: '115200' }, complete: true });
    // A question that keeps its id but changes shape doesn't get the old answer either.
    const reshaped: ServerManifest = { ...manifest, checkpoints: { 'p/uart': { questions: [{ id: 'signals', kind: 'short', accepted: ['tx'], explanation: 'E' }] } } };
    const third = new Browser((await authApp(database.current, { manifest: reshaped })).app);
    third.cookies = b.cookies;
    expect(((await (await third.fetch('/api/learning/checkpoints/p/uart')).json()) as { answers: unknown }).answers).toEqual({});
  });
});

describe('Where a Learner left off', () => {
  const recent = async (b: Browser) => ((await (await b.fetch('/api/learning/recent')).json()) as { path: string | null }).path;

  it('is null for a new Learner, and needs a signed-in Learner', async () => {
    const { app } = await authApp(database.current, { manifest });
    expect((await new Browser(app).fetch('/api/learning/recent')).status).toBe(401);
    expect(await recent(await learner())).toBeNull();
  });

  it('is the Path of the Lesson touched most recently', async () => {
    const { app, clock } = await authApp(database.current, { manifest });
    const b = new Browser(app, '203.0.113.240');
    await b.signInWithCode(database.current, `recent-${Date.now()}@test.hwdojo.com`);
    await post(b, '/lessons/p/intro/open');
    expect(await recent(b)).toBe('p');
    clock.advance(60_000);
    await post(b, '/lessons/q/start/open');
    expect(await recent(b)).toBe('q');
    clock.advance(60_000);
    await post(b, '/lessons/p/intro/done');
    expect(await recent(b)).toBe('p');
  });
});
