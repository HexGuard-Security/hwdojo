import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildContent, noticeActive } from '@hwdojo/content';
import { fixedClock } from '@hwdojo/shared';
import { eq, sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.ts';
import { MAX_WAIT_MS, Releases } from '../src/content/releases.ts';
import { importContent, postgresSource } from '../src/content/store.ts';
import { adminActions, users } from '../src/schema.ts';
import { SiteNoticeAdmin } from '../src/settings/notice.ts';
import { tree, validTree } from './content-tree.ts';
import { useTestDatabase } from './test-database.ts';

// The Site notice (spec #139, ticket #165).
const database = useTestDatabase();
const NOW = new Date('2026-12-05T09:00:00Z');
const ok = { build: async () => ({ ok: true as const, releaseDir: '/x' }), rollback: async () => ({ ok: true as const }) };

beforeEach(async () => {
  const db = database.current.db;
  await db.execute(sql`truncate content_items, content_revisions, content_media, media, releases, release_items, redirects, published_urls, content_moves restart identity cascade`);
  await db.execute(sql`delete from users where id = 'admin-1'`);
  await db.insert(users).values({ id: 'admin-1', name: 'Asha', email: 'asha@test.hwdojo.com', role: 'admin' });
});

describe('the Site notice', { timeout: 60_000 }, () => {
  it('is set and cleared by an Admin with a reason, through a content Release, into the build', async () => {
    const db = database.current.db;
    const dir = tree(validTree());
    await importContent(db, dir, 'production', NOW);
    const clock = fixedClock(NOW);
    const releases = new Releases(db, clock);
    const notice = new SiteNoticeAdmin(db, clock, releases);
    const goLive = async () => {
      clock.advance(MAX_WAIT_MS + 1);
      while ((await releases.runDue(ok)) !== 'idle');
    };
    const build = async () => {
      const out = mkdtempSync(join(tmpdir(), 'hwdojo-notice-build-'));
      try {
        return (await buildContent({ contentDir: dir, contentSet: 'production', media: { dir: out, urlPrefix: '/media' }, source: await postgresSource(db, dir, 'production') })).manifest.siteNotice;
      } finally {
        rmSync(out, { recursive: true, force: true });
      }
    };
    expect(await build()).toBeUndefined();
    const window = { text: 'Labs are down for maintenance on Saturday 10:00–11:00 UTC.', startsAt: '2026-12-06T10:00:00.000Z', endsAt: '2026-12-06T11:00:00.000Z' };
    expect(await notice.set({ ...window, startsAt: window.endsAt, endsAt: window.startsAt }, { actorId: 'admin-1', reason: 'Backwards' })).toBe('ENDS_BEFORE_START');
    expect(await notice.set({ ...window, text: 'x'.repeat(281) }, { actorId: 'admin-1', reason: 'Long' })).toBe('TOO_LONG');
    expect(await notice.set(window, { actorId: 'admin-1', reason: 'Planned maintenance' })).toMatchObject({ releaseId: expect.any(Number) });
    expect(await notice.set(window, { actorId: 'admin-1', reason: 'Again' })).toBe('PUBLISHING');
    await goLive();
    expect(await build()).toEqual(window);
    expect(await notice.set(window, { actorId: 'admin-1', reason: 'Same' })).toBe('NO_CHANGE');

    expect(await notice.set({ text: '', startsAt: null, endsAt: null }, { actorId: 'admin-1', reason: 'Done' })).toMatchObject({ releaseId: expect.any(Number) });
    await goLive();
    expect(await build()).toBeUndefined();
    expect((await db.select({ action: adminActions.action }).from(adminActions).where(eq(adminActions.actorId, 'admin-1'))).map((a) => a.action)).toEqual(['settings-site-notice', 'settings-site-notice-clear']);
  });

  it('shows on every page only between its times, as a status region in the slot, with no stale copies', async () => {
    const staticDir = mkdtempSync(join(tmpdir(), 'hwdojo-notice-site-'));
    mkdirSync(join(staticDir, 'paths'));
    const page = '<!doctype html><html><body><a class="skip-link" href="#main-content">Skip</a><div id="site-notice" hidden></div><main id="main-content">Hello</main></body></html>';
    writeFileSync(join(staticDir, 'index.html'), page);
    writeFileSync(join(staticDir, 'paths', 'index.html'), page);
    for (const f of ['404.html', '500.html']) writeFileSync(join(staticDir, f), '<!doctype html><title>x</title>');
    const n = { text: 'Maintenance <Saturday> & Sunday', startsAt: '2026-12-06T10:00:00.000Z', endsAt: '2026-12-06T11:00:00.000Z' };
    const clock = fixedClock(new Date('2026-12-06T09:59:00Z'));
    const app = createApp({ database: database.current, staticDir, clock, siteNotice: () => (noticeActive(n, clock.now()) ? n.text : null) });

    const before = await app.request('/');
    expect(await before.text()).toBe(page);
    expect(before.headers.get('etag')).toBeNull();
    expect(before.headers.get('last-modified')).toBeNull();

    clock.advance(2 * 60_000);
    for (const path of ['/', '/paths']) {
      const html = await (await app.request(path)).text();
      expect(html).toContain('<div id="site-notice" class="site-notice" role="status"><p>Maintenance &lt;Saturday&gt; &amp; Sunday</p></div>');
      expect(html.indexOf('site-notice')).toBeGreaterThan(html.indexOf('skip-link'));
    }
    clock.advance(60 * 60_000);
    expect(await (await app.request('/')).text()).toBe(page);
  });
});
