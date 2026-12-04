import type { ServerManifest } from '@hwdojo/content';
import { fixedClock } from '@hwdojo/shared';
import { encodedPlaceholder, encodingFor, findAll } from '@hwdojo/shared/flags';
import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { Flags } from '../src/flags/service.ts';
import { flagAttempts, sharingEvents, users } from '../src/schema.ts';
import { Browser, NOW, authApp } from './auth-harness.ts';
import { useTestDatabase } from './test-database.ts';

const database = useTestDatabase();
const DEV_KEY = 'development-only-flag-key-not-for-deploys';

const lab = {
  slug: 'blink-serial',
  status: 'published' as const,
  access: 'free' as const,
  board: 'arduino-uno',
  firmware: 'labs/blink-serial/firmware/blink_serial.hex',
  flag: { word: 'blink', length: 30, encoding: 'xor8:0x5A', version: 1 },
  steps: [{ slug: 'watch-the-led', title: 'Watch the LED', html: '<p>x</p>', hints: [] }],
  checksJs: "export default { 'watch-the-led': () => true };",
};
const manifest: ServerManifest = { contentSet: 'test', urls: [], paths: [], redirects: [], termsVersion: null, lessons: [], checkpoints: {}, labs: [lab], pricing: { placeholder: true, checkoutOpen: false, plans: [] } };

let n = 0;
async function learner(m: ServerManifest = manifest) {
  n += 1;
  const { app } = await authApp(database.current, { manifest: m });
  const browser = new Browser(app, `198.51.100.${150 + n}`);
  const email = `flags-${n}-${Date.now()}@test.hwdojo.com`;
  await browser.signInWithCode(database.current, email);
  const [row] = await database.current.db.select({ id: users.id }).from(users).where(eq(users.email, email));
  return { browser, id: row?.id ?? '', email };
}
const flags = () => new Flags(database.current.db, DEV_KEY, fixedClock(NOW));
const submit = (b: Browser, flag: string) => b.fetch('/api/labs/blink-serial/flag', { method: 'POST', json: { flag } });
const openBench = async (b: Browser) => (await (await b.fetch('/api/labs/blink-serial/bench')).json()) as { firmware: { data: string }; complete: boolean };

describe('per-Learner Flags', () => {
  it('derives a well-formed Flag that differs per Account and per Flag version', () => {
    const f = flags();
    const a = f.flagFor('user-a', lab);
    expect(a).toMatch(/^hwdojo\{blink_[0-9a-f]{16}\}$/);
    expect(a).toHaveLength(30);
    expect(f.flagFor('user-b', lab)).not.toBe(a);
    expect(f.flagFor('user-a', { ...lab, flag: { ...lab.flag, version: 2 } })).not.toBe(a);
  });

  it("the Bench gets firmware with the Learner's own Flag encoded in, and no plain Flag anywhere", async () => {
    const { browser, id } = await learner();
    const image = Buffer.from((await openBench(browser)).firmware.data, 'base64');
    const enc = encodingFor('xor8:0x5A')!;
    expect(findAll(image, encodedPlaceholder(30, enc))).toEqual([]);
    expect(image.toString('latin1')).not.toMatch(/hwdojo\{/);
    const decoded = Buffer.from(enc.encode(new Uint8Array(image))).toString('latin1');
    expect(decoded).toContain(flags().flagFor(id, lab));
  });

  it('accepts the right Flag whatever the case, whitespace or wrapper, and completes the Lab', async () => {
    const { browser, id } = await learner();
    await openBench(browser);
    const body = flags().flagBody(id, lab);
    expect(await (await submit(browser, '  HWDOJO{' + body.toUpperCase() + '}  ')).json()).toEqual({ correct: true });
    expect(await (await submit(browser, body)).json()).toEqual({ correct: true });
    expect((await openBench(browser)).complete).toBe(true);
    const progress = (await (await browser.fetch('/api/learning/progress?path=any')).json()) as { items: unknown[] };
    expect(progress.items).toContainEqual({ kind: 'lab', slug: 'blink-serial', state: 'complete' });
  });

  it('rejects a wrong Flag without recording what was guessed', async () => {
    const { browser } = await learner();
    expect(await (await submit(browser, 'hwdojo{blink_0000000000000000}')).json()).toEqual({ correct: false });
    expect((await openBench(browser)).complete).toBe(false);
  });

  it("another Learner's Flag is rejected like a wrong one, and recorded as a Sharing event", async () => {
    const source = await learner();
    await openBench(source.browser);
    const submitter = await learner();
    expect(await (await submit(submitter.browser, flags().flagFor(source.id, lab))).json()).toEqual({ correct: false });
    const events = await database.current.db.select().from(sharingEvents).where(eq(sharingEvents.submitterId, submitter.id));
    expect(events.map((e) => [e.sourceId, e.lab])).toEqual([[source.id, 'blink-serial']]);
  });

  it('records each submission\'s outcome (correct, wrong, sharing) and never the text', async () => {
    const source = await learner();
    await openBench(source.browser);
    const me = await learner();
    await submit(me.browser, 'hwdojo{blink_0000000000000000}');
    await submit(me.browser, flags().flagFor(source.id, lab));
    await submit(me.browser, flags().flagFor(me.id, lab));
    const rows = await database.current.db.select().from(flagAttempts).where(eq(flagAttempts.userId, me.id)).orderBy(flagAttempts.id);
    expect(rows.map((r) => r.outcome)).toEqual(['wrong', 'sharing', 'correct']);
    expect(Object.keys(rows[0] ?? {}).sort()).toEqual(['attemptedAt', 'id', 'lab', 'outcome', 'userId']);
  });

  it('only Accounts that opened the Bench count as a source', async () => {
    const never = await learner();
    const submitter = await learner();
    await submit(submitter.browser, flags().flagFor(never.id, lab));
    expect(await database.current.db.select().from(sharingEvents).where(eq(sharingEvents.submitterId, submitter.id))).toEqual([]);
  });

  it('limits submissions per Lab and says when to retry, without locking the Account', async () => {
    const { browser, id } = await learner();
    for (let i = 0; i < 10; i++) expect((await submit(browser, `wrong-${i}`)).status).toBe(200);
    const limited = await submit(browser, flags().flagBody(id, lab));
    expect(limited.status).toBe(429);
    expect(limited.headers.get('retry-after')).toBe('60');
    expect(await limited.json()).toEqual({ code: 'TOO_MANY_ATTEMPTS', retryAfterSeconds: 60 });
  });

  it('a Flag version bump changes future Flags only: completion stays', async () => {
    const { browser, id } = await learner();
    await submit(browser, flags().flagBody(id, lab));
    const bumped: ServerManifest = { ...manifest, labs: [{ ...lab, flag: { ...lab.flag, version: 2 } }] };
    const { app } = await authApp(database.current, { manifest: bumped });
    const after = new Browser(app);
    after.cookies = browser.cookies;
    expect(await (await submit(after, flags().flagBody(id, lab))).json()).toEqual({ correct: false });
    expect((await openBench(after)).complete).toBe(true);
  });

  it("deleting Accounts removes the submitter's Sharing events and anonymises the source", async () => {
    const source = await learner();
    await openBench(source.browser);
    const submitter = await learner();
    await submit(submitter.browser, flags().flagFor(source.id, lab));
    await database.current.db.delete(users).where(eq(users.id, source.id));
    const [event] = await database.current.db.select().from(sharingEvents).where(eq(sharingEvents.submitterId, submitter.id));
    expect(event?.sourceId).toBeNull();
    await database.current.db.delete(users).where(eq(users.id, submitter.id));
    expect(await database.current.db.select().from(sharingEvents).where(eq(sharingEvents.submitterId, submitter.id))).toEqual([]);
  });
});
