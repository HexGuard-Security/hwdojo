import type { ServerManifest } from '@hwdojo/content';
import { describe, expect, it } from 'vitest';
import { Browser, authApp } from './auth-harness.ts';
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
