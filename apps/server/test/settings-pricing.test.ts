import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildContent } from '@hwdojo/content';
import { fixedClock } from '@hwdojo/shared';
import { eq, sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { publishCheck } from '../src/content/admin.ts';
import { MAX_WAIT_MS, Releases } from '../src/content/releases.ts';
import { Schedules } from '../src/content/schedules.ts';
import { importContent, postgresSource } from '../src/content/store.ts';
import { adminActions, users } from '../src/schema.ts';
import { PricingSettingsAdmin } from '../src/settings/pricing.ts';
import { tree, validTree } from './content-tree.ts';
import { useTestDatabase } from './test-database.ts';

// Pass prices and Checkout in Settings (spec #139, ticket #164).
const database = useTestDatabase();
const NOW = new Date('2026-12-05T09:00:00Z');
const ok = { build: async () => ({ ok: true as const, releaseDir: '/x' }), rollback: async () => ({ ok: true as const }) };
const PRICING = 'placeholder: true\ncheckoutOpen: false\nplans:\n  - id: 3m\n    months: 3\n  - id: 12m\n    months: 12\nprices:\n  INR:\n    3m: 149900\n    12m: 399900\n  USD:\n    3m: 1900\n    12m: 4900\n';

beforeEach(async () => {
  const db = database.current.db;
  await db.execute(sql`truncate content_items, content_revisions, content_media, media, releases, release_items, redirects, published_urls, content_moves restart identity cascade`);
  await db.execute(sql`delete from users where id = 'admin-1'`);
  await db.insert(users).values({ id: 'admin-1', name: 'Asha', email: 'asha@test.hwdojo.com', role: 'admin' });
});

async function setup() {
  const db = database.current.db;
  const dir = tree(validTree({ 'pricing.yaml': PRICING }));
  await importContent(db, dir, 'production', NOW);
  const clock = fixedClock(NOW);
  const releases = new Releases(db, clock);
  const schedules = new Schedules(db, clock);
  const settings = new PricingSettingsAdmin(db, clock, { releases, schedules, contentDir: dir, set: 'production' });
  const goLive = async () => {
    clock.advance(MAX_WAIT_MS + 1);
    while ((await releases.runDue(ok)) !== 'idle');
  };
  const built = async () => {
    const out = mkdtempSync(join(tmpdir(), 'hwdojo-pricing-build-'));
    try {
      return await buildContent({ contentDir: dir, contentSet: 'production', media: { dir: out, urlPrefix: '/media' }, source: await postgresSource(db, dir, 'production') });
    } finally {
      rmSync(out, { recursive: true, force: true });
    }
  };
  return { db, dir, clock, releases, schedules, settings, goLive, built };
}

const launchPrices = (checkoutOpen = true) => ({
  placeholder: false,
  checkoutOpen,
  plans: [
    { id: '3m', months: 3, prices: { INR: 199900, USD: 2400 } },
    { id: '12m', months: 12, prices: { INR: 499900, USD: 5900 } },
  ],
});

describe('Pass prices in Settings', { timeout: 60_000 }, () => {
  it('imported once from the pricing file, then changed by an Admin with a reason; the page and checkout get the same prices', async () => {
    const { db, dir, settings, goLive, built } = await setup();
    expect(await settings.get()).toMatchObject({ live: { placeholder: true, checkoutOpen: false, plans: [{ id: '3m', prices: { INR: 149900, USD: 1900 } }, expect.anything()] }, pending: null });
    expect((await importContent(db, dir, 'production', NOW)).imported).toBe(0);

    expect(await settings.change(launchPrices(), { actorId: 'admin-1', reason: 'Launch prices' })).toMatchObject({ releaseId: expect.any(Number) });
    await goLive();
    const { content, manifest } = await built();
    expect(content.pricing).toEqual({ placeholder: false, checkoutOpen: true, plans: launchPrices().plans });
    // The server charges what the page shows: both come from the same build.
    expect(manifest.pricing).toEqual(content.pricing);
    const [action] = await db.select().from(adminActions).where(eq(adminActions.action, 'settings-pricing'));
    expect(action).toMatchObject({ actorId: 'admin-1', reason: 'Launch prices', details: { to: launchPrices() } });
  });

  it('refuses no change, zero prices and different plans; a change waits while one is going live', async () => {
    const { settings } = await setup();
    const live = await settings.get();
    if (live === 'NOT_SET_UP') throw new Error('not set up');
    expect(await settings.change(live.live, { actorId: 'admin-1', reason: 'Same again' })).toBe('NO_CHANGE');
    expect(await settings.change({ ...launchPrices(), plans: [{ id: '3m', months: 3, prices: { INR: 0, USD: 10 } }, launchPrices().plans[1]!] }, { actorId: 'admin-1', reason: 'Free?' })).toBe('BAD_PLANS');
    expect(await settings.change({ ...launchPrices(), plans: [launchPrices().plans[0]!] }, { actorId: 'admin-1', reason: 'One plan' })).toBe('BAD_PLANS');
    await settings.change(launchPrices(), { actorId: 'admin-1', reason: 'Launch' });
    expect(await settings.change(launchPrices(false), { actorId: 'admin-1', reason: 'Close again' })).toBe('PUBLISHING');
  });

  it('a scheduled change takes effect at its time', async () => {
    const { db, dir, clock, releases, schedules, settings, goLive, built } = await setup();
    const at = new Date(NOW.getTime() + 3 * 86_400_000);
    expect(await settings.change(launchPrices(), { actorId: 'admin-1', reason: 'Launch on Tuesday', at })).toEqual({ releaseId: null, publishAt: at.toISOString() });
    expect(await settings.get()).toMatchObject({ scheduledAt: at.toISOString(), pending: { checkoutOpen: true } });
    await schedules.runDue(releases, (ids) => publishCheck(db, dir, ids));
    expect((await built()).content.pricing.checkoutOpen).toBe(false);
    clock.advance(3 * 86_400_000 + 1);
    await schedules.runDue(releases, (ids) => publishCheck(db, dir, ids));
    await goLive();
    expect((await built()).content.pricing).toMatchObject({ checkoutOpen: true, plans: [{ prices: { INR: 199900 } }, expect.anything()] });
  });
});
