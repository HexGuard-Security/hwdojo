import type { ServerManifest } from '@hwdojo/content';
import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { benchOpens, itemProgress, passEntries, stepProgress } from '../src/schema.ts';
import { Browser, NOW, authApp } from './auth-harness.ts';
import { useTestDatabase } from './test-database.ts';

const database = useTestDatabase();

const manifest: ServerManifest = {
  contentSet: 'test',
  urls: [], paths: [], redirects: [], termsVersion: null,
  lessons: [],
  checkpoints: {},
  pricing: { placeholder: true, checkoutOpen: false, plans: [] },
  labs: [
    {
      slug: 'blink-serial',
      status: 'published',
      access: 'free',
      board: 'arduino-uno',
      firmware: 'labs/blink-serial/firmware/blink_serial.hex',
      flag: { word: 'blink', length: 30, encoding: 'xor8:0x5A', version: 1 },
      steps: [
        { slug: 'watch-the-led', title: 'Watch the LED', html: '<p>Watch it blink.</p>', hints: ['Pin 13.'] },
        { slug: 'read-the-serial-console', title: 'Read the serial console', html: '<p>Open the console.</p>', hints: [] },
      ],
      checksJs: "export default { 'watch-the-led': () => true, 'read-the-serial-console': () => true };",
    },
  ],
};

describe('Bench load', () => {
  it('needs a signed-in Learner', async () => {
    const { app } = await authApp(database.current, { manifest });
    const res = await new Browser(app).fetch('/api/labs/blink-serial/bench');
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ code: 'SIGN_IN_REQUIRED' });
    expect(res.headers.get('cache-control')).toBe('no-store');
  });

  it('returns the Board and the firmware image, never cached', async () => {
    const { app } = await authApp(database.current, { manifest });
    const learner = new Browser(app, '203.0.113.201');
    await learner.signInWithCode(database.current, `bench-${Date.now()}@test.hwdojo.com`);
    const res = await learner.fetch('/api/labs/blink-serial/bench');
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('no-store');
    const body = (await res.json()) as { lab: string; board: string; complete: boolean; firmware: { format: string; data: string } };
    expect(body.lab).toBe('blink-serial');
    expect(body.board).toBe('arduino-uno');
    expect(body.complete).toBe(false);
    expect(body.firmware.format).toBe('bin');
    expect(Buffer.from(body.firmware.data, 'base64').length).toBe(0x8000);
  });

  it('serves Step bodies and hints, and the Checks module, only to signed-in Learners', async () => {
    const { app } = await authApp(database.current, { manifest });
    const visitor = new Browser(app);
    expect((await visitor.fetch('/api/labs/blink-serial/steps')).status).toBe(401);
    expect((await visitor.fetch('/api/labs/blink-serial/checks.js')).status).toBe(401);

    const learner = new Browser(app, '203.0.113.202');
    await learner.signInWithCode(database.current, `steps-${Date.now()}@test.hwdojo.com`);
    const steps = (await (await learner.fetch('/api/labs/blink-serial/steps')).json()) as { steps: { slug: string; hints: string[] }[]; met: string[] };
    expect(steps.steps.map((s) => [s.slug, s.hints])).toEqual([
      ['watch-the-led', ['Pin 13.']],
      ['read-the-serial-console', []],
    ]);
    expect(steps.met).toEqual([]);
    const checks = await learner.fetch('/api/labs/blink-serial/checks.js');
    expect(checks.headers.get('content-type')).toContain('text/javascript');
    expect(checks.headers.get('cache-control')).toBe('no-store');
    expect(await checks.text()).toContain('watch-the-led');
  });

  it('records met Steps unverified, keeps them, and ignores repeats and unknown Steps', async () => {
    const { app } = await authApp(database.current, { manifest });
    const learner = new Browser(app, '203.0.113.203');
    await learner.signInWithCode(database.current, `met-${Date.now()}@test.hwdojo.com`);
    const met = (step: string) => learner.fetch(`/api/labs/blink-serial/steps/${step}/met`, { method: 'POST', json: {} });
    expect((await met('watch-the-led')).status).toBe(200);
    expect((await met('watch-the-led')).status).toBe(200);
    expect((await met('no-such-step')).status).toBe(404);
    const crossSite = await learner.fetch('/api/labs/blink-serial/steps/read-the-serial-console/met', {
      method: 'POST',
      headers: { origin: 'https://evil.example' },
    });
    expect(crossSite.status).toBe(403);
    const steps = (await (await learner.fetch('/api/labs/blink-serial/steps')).json()) as { met: string[] };
    expect(steps.met).toEqual(['watch-the-led']);
  });

  it('is a 404 for a Lab that is not in this build', async () => {
    const { app } = await authApp(database.current, { manifest });
    expect((await new Browser(app).fetch('/api/labs/nope/bench')).status).toBe(404);
  });
});

describe('Lab progress', () => {
  const url = '/api/learning/labs';
  const lab = manifest.labs[0]!;
  const catalog: ServerManifest = {
    ...manifest,
    labs: [lab, { ...lab, slug: 'other' }, { ...lab, slug: 'paid', access: 'paid' }, { ...lab, slug: 'old', status: 'retired' }],
  };
  let n = 0;
  async function learner() {
    const { app, clock } = await authApp(database.current, { manifest: catalog });
    const browser = new Browser(app, `203.0.113.${210 + ++n}`);
    await browser.signInWithCode(database.current, `lab-progress-${n}-${Date.now()}@test.hwdojo.com`);
    const userId = (await browser.session())!.user.id as string;
    return { app, clock, browser, userId };
  }
  const summary = async (browser: Browser) => {
    const response = await browser.fetch(url);
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('no-store');
    return response.json();
  };
  const started = { slug: lab.slug, state: 'in-progress', met: [], accessible: true };

  it('requires a session, isolates learners and never starts a Lab by reading Steps or a summary', async () => {
    const { app, browser, userId } = await learner();
    const visitor = await new Browser(app).fetch(url);
    expect(visitor.status).toBe(401);
    expect(visitor.headers.get('cache-control')).toBe('no-store');
    expect((await browser.fetch('/api/labs/blink-serial/steps')).status).toBe(200);
    expect(await summary(browser)).toEqual({ items: [] });
    expect((await browser.fetch('/api/labs/blink-serial/bench')).status).toBe(200);
    expect(await summary(browser)).toEqual({ items: [started] });
    const other = await learner();
    expect(await (await other.browser.fetch(`${url}?userId=${userId}`)).json()).toEqual({ items: [] });
    expect(await (await browser.fetch('/api/learning/progress?path=any')).json()).toEqual({
      items: [{ kind: 'lab', slug: lab.slug, state: 'in-progress' }],
    });
  });

  it('orders historical opens and current ticks, ignoring retired Labs, removed Steps and unrelated Lessons', async () => {
    const { browser, userId, clock } = await learner();
    const db = database.current.db;
    await db.insert(benchOpens).values(['other', 'old', 'removed'].map((lab) => ({ userId, lab, firstOpenedAt: NOW })));
    await db.insert(itemProgress).values({ userId, kind: 'lesson', path: 'test', item: lab.slug, state: 'complete', updatedAt: NOW });
    await db.insert(stepProgress).values({ userId, lab: lab.slug, step: 'removed', metAt: new Date(NOW.getTime() + 60_000) });
    const other = { ...started, slug: 'other' };
    expect(await summary(browser)).toEqual({ items: [other] });

    // All ticks, out of order, are still not a completed Lab. The Bench is the only source of hints.
    clock.advance(1000);
    for (const step of ['read-the-serial-console', 'watch-the-led']) {
      expect((await browser.fetch(`/api/labs/blink-serial/steps/${step}/met`, { method: 'POST' })).status).toBe(200);
    }
    const ticks = { ...started, met: ['watch-the-led', 'read-the-serial-console'] };
    expect(await summary(browser)).toEqual({ items: [ticks, other] });
    clock.advance(1000);
    expect((await browser.fetch('/api/labs/other/bench')).status).toBe(200);
    expect(await summary(browser)).toEqual({ items: [other, ticks] });
    expect((await db.select().from(benchOpens).where(eq(benchOpens.userId, userId))).find((row) => row.lab === 'other')?.firstOpenedAt).toEqual(NOW);
  });

  it('breaks ties by slug and preserves completion and its original date on reopening', async () => {
    const { browser, userId, clock } = await learner();
    const db = database.current.db;
    await db.insert(itemProgress).values({ userId, kind: 'lab', path: '', item: 'other', state: 'complete', completedAt: NOW, updatedAt: NOW });
    expect((await browser.fetch('/api/labs/blink-serial/bench')).status).toBe(200);
    const done = { ...started, slug: 'other', state: 'complete' };
    expect(await summary(browser)).toEqual({ items: [started, done] });
    clock.advance(1000);
    expect(await (await browser.fetch('/api/labs/other/bench')).json()).toMatchObject({ complete: true });
    expect(await summary(browser)).toEqual({ items: [done, started] });
    const rows = await db.select().from(itemProgress).where(eq(itemProgress.userId, userId));
    expect(rows.find((row) => row.item === 'other')).toMatchObject({ state: 'complete', completedAt: NOW, updatedAt: clock.now() });
  });

  it('keeps paid progress when access expires without disclosing Bench material or recording denied opens', async () => {
    const { browser, userId, clock } = await learner();
    expect((await browser.fetch('/api/labs/paid/bench')).status).toBe(403);
    expect(await summary(browser)).toEqual({ items: [] });
    await database.current.db.insert(passEntries).values({ userId, source: 'grant', days: 1, acquiredAt: NOW });
    expect((await browser.fetch('/api/labs/paid/bench')).status).toBe(200);
    expect((await browser.fetch('/api/labs/paid/steps/watch-the-led/met', { method: 'POST' })).status).toBe(200);
    const paid = { ...started, slug: 'paid', met: ['watch-the-led'] };
    expect(await summary(browser)).toEqual({ items: [paid] });
    clock.advance(86_400_000);
    expect((await browser.fetch('/api/labs/paid/steps')).status).toBe(403);
    expect(await summary(browser)).toEqual({ items: [{ ...paid, accessible: false }] });
  });
});
