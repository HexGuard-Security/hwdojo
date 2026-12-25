import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { buildContent, type ContentSet } from '@hwdojo/content';
import { fixedClock } from '@hwdojo/shared';
import { and, eq, sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { publishCheck } from '../src/content/admin.ts';
import { MAX_WAIT_MS, Releases } from '../src/content/releases.ts';
import { Schedules } from '../src/content/schedules.ts';
import { importContent, missingPricing, postgresSource } from '../src/content/store.ts';
import { adminActions, contentItems, users } from '../src/schema.ts';
import { PricingSettingsAdmin } from '../src/settings/pricing.ts';
import { tree, validTree } from './content-tree.ts';
import { withDatabase } from './db-urls.ts';
import { useTestDatabase } from './test-database.ts';

// Pass prices and Checkout in Settings (spec #139, ticket #164).
const database = useTestDatabase();
const NOW = new Date('2026-12-05T09:00:00Z');
const ok = { build: async () => ({ ok: true as const, releaseDir: '/x' }), rollback: async () => ({ ok: true as const }) };
const CLI = resolve(import.meta.dirname, '../src/content/build-cli.ts');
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

describe('The Postgres build takes prices only from Postgres (issue #3)', { timeout: 60_000 }, () => {
  const REFUSED = /No Published prices were found in Postgres.*import-cli\.ts/;
  const OTHER_PRICING = PRICING.replace('149900', '99900').replace('checkoutOpen: false', 'checkoutOpen: true');
  const thePricing = and(eq(contentItems.kind, 'setting'), eq(contentItems.slug, 'pricing'));
  const inrOf = async (dir: string, set: ContentSet) => {
    const doc = (await postgresSource(database.current.db, dir, set)).pricing();
    return doc && (parse(doc.text) as { prices: { INR: Record<string, number> } }).prices.INR['3m'];
  };

  it('keeps the imported prices after the pricing file is changed and then removed', async () => {
    const { db, dir, built } = await setup();
    const imported = { placeholder: true, checkoutOpen: false, plans: [{ id: '3m', months: 3, prices: { INR: 149900, USD: 1900 } }, { id: '12m', months: 12, prices: { INR: 399900, USD: 4900 } }] };
    expect(missingPricing(await postgresSource(db, dir, 'production'))).toBeNull();
    expect((await built()).content.pricing).toEqual(imported);

    writeFileSync(join(dir, 'pricing.yaml'), OTHER_PRICING);
    const after = await built();
    expect(after.content.pricing).toEqual(imported);
    expect(after.manifest.pricing).toEqual(imported);

    rmSync(join(dir, 'pricing.yaml'));
    const withoutFile = await built();
    expect(withoutFile.content.pricing).toEqual(imported);
    expect(withoutFile.manifest.pricing).toEqual(imported);

    await db.delete(contentItems).where(thePricing);
    expect(missingPricing(await postgresSource(db, dir, 'production'))).toMatch(REFUSED);
  });

  it('with no pricing setting, the pricing file is not used and the build is refused', async () => {
    const { db, dir } = await setup();
    await db.delete(contentItems).where(thePricing);
    for (const set of ['production', 'staging', 'test'] as const) {
      const source = await postgresSource(db, dir, set);
      expect(source.pricing(), set).toBeNull();
      expect(missingPricing(source), set).toMatch(REFUSED);
    }
  });

  it('with a pricing setting but no Published Revision, the same happens, and an import leaves it so', async () => {
    const { db, dir } = await setup();
    const [setting] = await db.select().from(contentItems).where(thePricing);
    // Its prices are only unpublished changes now.
    await db.update(contentItems).set({ publishedRevisionId: null, workingRevisionId: setting!.publishedRevisionId }).where(thePricing);
    await importContent(db, dir, 'production', NOW);
    const source = await postgresSource(db, dir, 'production');
    expect(source.pricing()).toBeNull();
    expect(missingPricing(source)).toMatch(REFUSED);
  });

  it('the test set prefers the Fixture prices, else the real ones; other sets never use a Fixture', async () => {
    const db = database.current.db;
    const both = tree(validTree({ 'pricing.yaml': PRICING, 'fixtures/pricing.yaml': OTHER_PRICING }));
    await importContent(db, both, 'test', NOW);
    expect(await inrOf(both, 'test')).toBe(99900);
    expect(await inrOf(both, 'production')).toBeNull();

    await db.delete(contentItems).where(thePricing);
    await importContent(db, both, 'production', NOW);
    expect(await inrOf(both, 'test')).toBe(149900);
  });

  it('the build command exits 1 and says why', async () => {
    const [row] = (await database.current.db.execute(sql`select current_database() as name`)).rows as { name: string }[];
    const run = spawnSync(process.execPath, [CLI, '--set', 'production'], { env: { ...process.env, DATABASE_URL: withDatabase(row!.name) }, encoding: 'utf8' });
    expect(run.stderr).toMatch(REFUSED);
    expect(run.status).toBe(1);
  });
});
