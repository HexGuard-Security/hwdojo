import { createVerify, generateKeyPairSync } from 'node:crypto';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fixedClock } from '@hwdojo/shared';
import { sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { FIRST_IMPORT_DAYS, INSPECT_PER_DAY, SearchConsole } from '../src/search-console/service.ts';
import { dailyCounters, searchAnalytics } from '../src/schema.ts';
import { useTestDatabase } from './test-database.ts';

// Search Console report (spec #139, ticket #160), against a pretend Google.
const database = useTestDatabase();
const NOW = new Date('2026-12-10T06:10:00Z');

beforeEach(async () => {
  const db = database.current.db;
  await db.execute(sql`truncate search_analytics, url_inspections`);
  await db.execute(sql`delete from app_meta where key like 'gsc:%'`);
  await db.execute(sql`delete from daily_counters where metric = 'gsc_inspect'`);
});

function google(opts: { quotaOn?: string } = {}) {
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const file = join(mkdtempSync(join(tmpdir(), 'hwdojo-gsc-')), 'key.json');
  writeFileSync(file, JSON.stringify({ client_email: 'report@hwdojo.iam.gserviceaccount.com', private_key: privateKey.export({ type: 'pkcs8', format: 'pem' }), token_uri: 'https://oauth2.googleapis.com/token' }));
  const days: string[] = [];
  const doFetch = (async (url: string, init: RequestInit) => {
    if (url === 'https://oauth2.googleapis.com/token') {
      const assertion = new URLSearchParams(String(init.body)).get('assertion')!;
      const [h, p, s] = assertion.split('.');
      const valid = createVerify('RSA-SHA256').update(`${h}.${p}`).verify(publicKey, Buffer.from(s!, 'base64url'));
      const claims = JSON.parse(Buffer.from(p!, 'base64url').toString()) as { scope: string; iss: string };
      if (!valid || claims.scope !== 'https://www.googleapis.com/auth/webmasters.readonly') return new Response('{}', { status: 400 });
      return Response.json({ access_token: 'ya29.fake', expires_in: 3600 });
    }
    expect((init.headers as Record<string, string>).authorization).toBe('Bearer ya29.fake');
    const body = JSON.parse(String(init.body)) as { startDate?: string; inspectionUrl?: string };
    if (url.includes('/searchAnalytics/query')) {
      expect(url).toContain(encodeURIComponent('sc-domain:hwdojo.com'));
      const day = body.startDate!;
      if (day === opts.quotaOn) return new Response('{"error":{"status":"RESOURCE_EXHAUSTED"}}', { status: 429 });
      days.push(day);
      return Response.json({
        rows: [
          { keys: ['uart baud rate', 'https://hwdojo.com/paths/wired-interfaces/uart-consoles'], clicks: 3, impressions: 40, position: 4 },
          { keys: ['hardware hacking course', 'https://hwdojo.com/'], clicks: 1, impressions: 10, position: 12 },
        ],
      });
    }
    if (url.includes('urlInspection')) return Response.json({ inspectionResult: { indexStatusResult: { verdict: 'PASS', coverageState: 'Submitted and indexed', lastCrawlTime: '2026-12-08T10:00:00Z' }, inspectionResultLink: `https://search.google.com/x?url=${body.inspectionUrl}` } });
    return new Response('{}', { status: 404 });
  }) as unknown as typeof fetch;
  return { settings: { credentialsFile: file, site: 'sc-domain:hwdojo.com' }, doFetch, days };
}

describe('Search Console', { timeout: 60_000 }, () => {
  it('with no credential, says what’s missing instead of failing', async () => {
    const gsc = new SearchConsole(database.current.db, fixedClock(NOW), null);
    expect(await gsc.report()).toEqual({ configured: false, missing: [expect.stringContaining('GSC_CREDENTIALS_FILE')] });
    expect(await gsc.importDaily()).toBe('NOT_CONFIGURED');
    expect(await gsc.inspect('https://hwdojo.com/', true)).toBe('NOT_CONFIGURED');
  });

  it('imports 90 days the first time, then the last few days again for Google’s delay, never twice over', async () => {
    const g = google();
    const clock = fixedClock(NOW);
    const gsc = new SearchConsole(database.current.db, clock, g.settings, g.doFetch);
    expect(await gsc.importDaily()).toEqual({ days: FIRST_IMPORT_DAYS, rows: FIRST_IMPORT_DAYS * 2, stopped: null });
    expect(g.days[0]).toBe('2026-09-11');
    expect(g.days.at(-1)).toBe('2026-12-09');

    clock.advance(86_400_000);
    g.days.length = 0;
    expect(await gsc.importDaily()).toMatchObject({ stopped: null });
    // The days not yet final (the last three) come again, plus the new one.
    expect(g.days).toEqual(['2026-12-08', '2026-12-09', '2026-12-10']);
    const n = ((await database.current.db.execute(sql`select count(*)::int as n from search_analytics`)).rows[0] as { n: number }).n;
    expect(n).toBe((FIRST_IMPORT_DAYS + 1) * 2);
  });

  it('stops on Google’s quota and carries on from there the next day', async () => {
    const g = google({ quotaOn: '2026-12-01' });
    const clock = fixedClock(NOW);
    const gsc = new SearchConsole(database.current.db, clock, g.settings, g.doFetch);
    const first = await gsc.importDaily();
    expect(first).toMatchObject({ stopped: expect.stringContaining('quota') });
    expect(g.days.at(-1)).toBe('2026-11-30');
    const report = await gsc.report(7);
    expect(report).toMatchObject({ configured: true, problem: expect.stringContaining('quota') });

    const g2 = google();
    clock.advance(86_400_000);
    const again = new SearchConsole(database.current.db, clock, g2.settings, g2.doFetch);
    expect(await again.importDaily()).toMatchObject({ stopped: null });
    expect(g2.days[0]).toBe('2026-12-01');
    expect(await again.report(7)).toMatchObject({ problem: null });
  });

  it('reports top queries and pages for a period, with CTR and impression-weighted position', async () => {
    const db = database.current.db;
    await db.insert(searchAnalytics).values([
      { day: '2026-12-07', query: 'uart', page: 'https://hwdojo.com/a', clicks: 2, impressions: 10, position: 2 },
      { day: '2026-12-08', query: 'uart', page: 'https://hwdojo.com/a', clicks: 4, impressions: 30, position: 6 },
      { day: '2026-12-08', query: 'jtag', page: 'https://hwdojo.com/b', clicks: 1, impressions: 50, position: 9 },
      { day: '2026-11-01', query: 'old', page: 'https://hwdojo.com/c', clicks: 99, impressions: 100, position: 1 },
    ]);
    const report = await new SearchConsole(db, fixedClock(NOW), google().settings).report(7);
    if (!report.configured) throw new Error('not configured');
    expect(report).toMatchObject({ from: '2026-12-02', to: '2026-12-08' });
    expect(report.queries).toEqual([
      { query: 'uart', page: '', clicks: 6, impressions: 40, ctr: 0.15, position: 5 },
      { query: 'jtag', page: '', clicks: 1, impressions: 50, ctr: 0.02, position: 9 },
    ]);
    expect(report.pages.map((p) => p.page)).toEqual(['https://hwdojo.com/a', 'https://hwdojo.com/b']);
  });

  it('inspects a page on request within the daily cap, and keeps the answer', async () => {
    const g = google();
    const db = database.current.db;
    const gsc = new SearchConsole(db, fixedClock(NOW), g.settings, g.doFetch);
    expect(await gsc.inspect('https://hwdojo.com/paths', false)).toBe('NEVER');
    const fresh = await gsc.inspect('https://hwdojo.com/paths', true);
    expect(fresh).toMatchObject({ result: { indexStatusResult: { verdict: 'PASS' } }, inspectedAt: NOW.toISOString() });
    expect(await gsc.inspect('https://hwdojo.com/paths', false)).toEqual(fresh);
    await db.update(dailyCounters).set({ count: INSPECT_PER_DAY }).where(sql`metric = 'gsc_inspect'`);
    expect(await gsc.inspect('https://hwdojo.com/labs', true)).toBe('QUOTA');
  });
});
