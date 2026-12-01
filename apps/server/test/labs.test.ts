import type { ServerManifest } from '@hwdojo/content';
import { describe, expect, it } from 'vitest';
import { Browser, authApp } from './auth-harness.ts';
import { useTestDatabase } from './test-database.ts';

const database = useTestDatabase();

const manifest: ServerManifest = {
  contentSet: 'test',
  urls: [],
  lessons: [],
  checkpoints: {},
  labs: [
    {
      slug: 'blink-serial',
      status: 'published',
      access: 'free',
      board: 'arduino-uno',
      firmware: 'labs/blink-serial/firmware/blink_serial.hex',
      flag: { length: 30, encoding: 'xor8:0x5A', version: 1 },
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
    const body = (await res.json()) as { lab: string; board: string; firmware: { format: string; data: string } };
    expect(body.lab).toBe('blink-serial');
    expect(body.board).toBe('arduino-uno');
    expect(body.firmware.format).toBe('hex');
    expect(body.firmware.data).toMatch(/^:[0-9A-F]{10}/);
  });

  it('is a 404 for a Lab that is not in this build', async () => {
    const { app } = await authApp(database.current, { manifest });
    expect((await new Browser(app).fetch('/api/labs/nope/bench')).status).toBe(404);
  });
});
