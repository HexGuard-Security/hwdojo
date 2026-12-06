import type { ServerManifest } from '@hwdojo/content';
import { fixedClock } from '@hwdojo/shared';
import { and, eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { Admin } from '../src/admin/service.ts';
import { type MetricsTable, toCsv } from '../src/metrics/report.ts';
import { dailyCounters, flagAttempts, itemProgress, pageViewsDaily, purchases, stepProgress, users } from '../src/schema.ts';
import { Browser, NOW, authApp } from './auth-harness.ts';
import { useTestDatabase } from './test-database.ts';

const database = useTestDatabase();
const CHROME = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36';
const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1';

const free = {
  slug: 'blink-serial',
  title: 'Blink and serial',
  status: 'published' as const,
  access: 'free' as const,
  board: 'arduino-uno',
  firmware: 'labs/blink-serial/firmware/blink_serial.hex',
  flag: { word: 'blink', length: 30, encoding: 'xor8:0x5A', version: 1 },
  steps: [
    { slug: 'watch-the-led', title: 'Watch the LED', html: '', hints: [] },
    { slug: 'read-serial', title: 'Read the serial port', html: '', hints: [] },
  ],
  checksJs: '',
};
const paid = { ...free, slug: 'fixture-paid-lab', title: 'Paid fixture', access: 'paid' as const, steps: [] };
const manifest: ServerManifest = {
  contentSet: 'test',
  urls: [],
  redirects: [],
  termsVersion: null,
  paths: [
    {
      slug: 'getting-started',
      title: 'Getting started',
      status: 'published',
      items: [
        { kind: 'lesson', slug: 'what-is-firmware', title: 'What is firmware?', optional: false },
        { kind: 'lab', slug: 'blink-serial', title: 'Blink and serial', optional: false },
        { kind: 'lesson', slug: 'extra-reading', title: 'Extra reading', optional: true },
      ],
    },
  ],
  lessons: [],
  labs: [free, paid],
  pricing: { placeholder: true, checkoutOpen: false, plans: [] },
  checkpoints: {},
};

let n = 0;
async function setup() {
  const ctx = await authApp(database.current, { manifest });
  const person = async (domain = 'test.hwdojo.com') => {
    n += 1;
    const email = `metrics-${n}-${Date.now()}@${domain}`;
    const browser = new Browser(ctx.app, `203.0.113.${(n % 200) + 20}`);
    await browser.signInWithCode(database.current, email);
    const [row] = await database.current.db.select({ id: users.id }).from(users).where(eq(users.email, email));
    return { browser, email, id: row?.id ?? '' };
  };
  const admin = await person();
  await new Admin(database.current.db, fixedClock(NOW)).bootstrapAdmin(admin.email);
  await admin.browser.signInWithCode(database.current, admin.email);
  return { ...ctx, admin, person };
}
const get = (app: Awaited<ReturnType<typeof setup>>['app'], path: string, headers: Record<string, string>) => app.request(path, { headers });
const views = async (where: ReturnType<typeof eq>) => database.current.db.select().from(pageViewsDaily).where(where);
const counter = async (metric: string, key: string) =>
  (await database.current.db.select().from(dailyCounters).where(and(eq(dailyCounters.metric, metric), eq(dailyCounters.key, key))))[0]?.count ?? 0;

describe('page views', () => {
  it('counts an HTML page into a daily aggregate row: path, referrer host, utm_source, country, device; nothing identifying', async () => {
    const { app } = await setup();
    const h = { 'user-agent': IPHONE, referer: 'https://news.ycombinator.com/item?id=1', 'cf-ipcountry': 'IN', 'cf-connecting-ip': '198.51.100.7' };
    await get(app, '/paths?utm_source=HN-launch', h);
    await get(app, '/paths', h);
    const rows = await views(eq(pageViewsDaily.utmSource, 'hn-launch'));
    expect(rows).toEqual([{ day: '2026-12-01', path: '/paths', referrerHost: 'news.ycombinator.com', utmSource: 'hn-launch', country: 'IN', device: 'phone', views: 1 }]);
    const columns = Object.keys(rows[0] ?? {}).sort();
    expect(columns).toEqual(['country', 'day', 'device', 'path', 'referrerHost', 'utmSource', 'views']);
  });

  it('treats our own pages as no referrer, and skips bots, prefetches, assets and missing pages', async () => {
    const { app } = await setup();
    await get(app, '/?utm_source=own', { 'user-agent': CHROME, referer: 'http://localhost:4199/paths' });
    expect((await views(eq(pageViewsDaily.utmSource, 'own'))).map((r) => [r.referrerHost, r.device])).toEqual([['', 'desktop']]);

    for (const [path, headers] of [
      ['/?utm_source=skip', { 'user-agent': 'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)' }],
      ['/?utm_source=skip', { 'user-agent': CHROME, 'sec-purpose': 'prefetch;prerender' }],
      ['/?utm_source=skip', {}],
      ['/_astro/app.abc123.js?utm_source=skip', { 'user-agent': CHROME }],
      ['/nope?utm_source=skip', { 'user-agent': CHROME }],
    ] as const) {
      await get(app, path, headers);
    }
    expect(await views(eq(pageViewsDaily.utmSource, 'skip'))).toEqual([]);
  });

  it('the pricing page is a Pass offer view', async () => {
    const { app } = await setup();
    const before = await counter('pass_offer_view', 'pricing');
    await get(app, '/pricing', { 'user-agent': CHROME });
    expect(await counter('pass_offer_view', 'pricing')).toBe(before + 1);
  });
});

describe('Bench counters', () => {
  it('counts a Bench open, and a Pass offer view when the Bench turns away a Learner without a Pass', async () => {
    const { person } = await setup();
    const learner = await person();
    const opens = await counter('bench_open', 'blink-serial');
    const offers = await counter('pass_offer_view', 'bench:fixture-paid-lab');
    expect((await learner.browser.fetch('/api/labs/blink-serial/bench')).status).toBe(200);
    expect((await learner.browser.fetch('/api/labs/fixture-paid-lab/bench')).status).toBe(403);
    // Other Paid-Lab requests (Steps, Checks) aren't extra offer views.
    await learner.browser.fetch('/api/labs/fixture-paid-lab/checks.js');
    expect(await counter('bench_open', 'blink-serial')).toBe(opens + 1);
    expect(await counter('pass_offer_view', 'bench:fixture-paid-lab')).toBe(offers + 1);
    const row = (await database.current.db.select().from(dailyCounters).where(eq(dailyCounters.metric, 'bench_open')))[0];
    expect(Object.keys(row ?? {}).sort()).toEqual(['count', 'day', 'key', 'metric']);
  });
});

describe('/api/admin/metrics', () => {
  const table = (tables: MetricsTable[], id: string) => tables.find((t) => t.id === id);

  it('answers the five questions as aggregate tables, excluding test Accounts', async () => {
    const { app, admin, person } = await setup();
    const db = database.current.db;
    const a = await person('example.com');
    const b = await person('example.com');
    // Sign-ups are stamped with the real time; pin them to the test clock's day.
    for (const p of [a, b]) await db.update(users).set({ createdAt: NOW }).where(eq(users.id, p.id));
    await db.insert(itemProgress).values([
      { userId: a.id, kind: 'lesson', path: 'getting-started', item: 'what-is-firmware', state: 'complete', completedAt: NOW, updatedAt: NOW },
      { userId: b.id, kind: 'lesson', path: 'getting-started', item: 'what-is-firmware', state: 'in_progress', updatedAt: NOW },
      { userId: a.id, kind: 'lab', path: '', item: 'blink-serial', state: 'complete', completedAt: NOW, updatedAt: NOW },
      // A test Account's progress never counts.
      { userId: admin.id, kind: 'lab', path: '', item: 'blink-serial', state: 'complete', completedAt: NOW, updatedAt: NOW },
    ]);
    await db.insert(stepProgress).values([{ userId: a.id, lab: 'blink-serial', step: 'watch-the-led', metAt: NOW }]);
    await db.insert(flagAttempts).values([
      { userId: a.id, lab: 'blink-serial', attemptedAt: NOW, outcome: 'wrong' },
      { userId: a.id, lab: 'blink-serial', attemptedAt: NOW, outcome: 'correct' },
    ]);
    await db.insert(purchases).values({ id: `m-${Date.now()}`, userId: b.id, plan: '3m', months: 3, currency: 'INR', amountMinor: 149900, provider: 'fake', status: 'paid', createdAt: NOW, paidAt: NOW });
    await app.request('/paths', { headers: { 'user-agent': CHROME, referer: 'https://github.com/x' } });

    const res = await admin.browser.fetch('/api/admin/metrics?days=7');
    expect(res.status).toBe(200);
    const { tables } = (await res.json()) as { tables: MetricsTable[] };
    expect(tables.map((t) => t.id)).toEqual(['sign-ups', 'path-drop-off', 'lab-health', 'lab-steps', 'pass-sales', 'pages', 'referrers', 'campaigns', 'countries', 'devices']);
    expect(table(tables, 'sign-ups')?.rows[0]).toEqual(['2026-12-01', 2]);
    expect(table(tables, 'path-drop-off')?.rows).toEqual([
      ['Getting started', 1, 'What is firmware?', 'Lesson', 2, 1],
      ['Getting started', 2, 'Blink and serial', 'Lab', 1, 1],
      ['Getting started', 3, 'Extra reading (optional)', 'Lesson', 0, 0],
    ]);
    expect(table(tables, 'lab-health')?.rows[0]).toEqual(['Blink and serial', 'Free', expect.any(Number), 1, 1, 0, 1]);
    expect(table(tables, 'lab-steps')?.rows).toEqual([
      ['Blink and serial', 1, 'Watch the LED', 1],
      ['Blink and serial', 2, 'Read the serial port', 0],
    ]);
    expect(table(tables, 'pass-sales')?.rows).toContainEqual(['Purchases', '3m · INR', 1, 'INR 1,499']);
    expect(table(tables, 'referrers')?.rows).toContainEqual(['github.com', 1]);
    // No table carries an email address or an Account id.
    const all = JSON.stringify(tables);
    for (const p of [a, b, admin]) {
      expect(all).not.toContain(p.email);
      expect(all).not.toContain(p.id);
    }
  });

  it('downloads each table as CSV, and only for Admins, in 7/30/90-day ranges', async () => {
    const { admin, person } = await setup();
    const csv = await admin.browser.fetch('/api/admin/metrics/lab-steps.csv?days=90');
    expect(csv.headers.get('content-type')).toMatch(/^text\/csv/);
    expect(csv.headers.get('content-disposition')).toBe('attachment; filename="hwdojo-lab-steps-90d-2026-12-01.csv"');
    expect((await csv.text()).split('\r\n')[0]).toBe('Lab,#,Step,Learners who met it');
    expect((await admin.browser.fetch('/api/admin/metrics?days=14')).status).toBe(400);
    expect((await admin.browser.fetch('/api/admin/metrics/nope.csv?days=7')).status).toBe(404);
    const learner = await person();
    expect((await learner.browser.fetch('/api/admin/metrics?days=7')).status).toBe(404);
  });

  it('neutralises spreadsheet formulas and quotes cells in CSV', () => {
    expect(toCsv({ id: 'x', title: 'x', question: '', columns: ['Page', 'Views'], rows: [['=HYPERLINK("x")', 3], ['a,b', 1]] })).toBe(
      'Page,Views\r\n"\'=HYPERLINK(""x"")",3\r\n"a,b",1\r\n',
    );
  });
});

describe('/api/admin/content', () => {
  it('shows the deployed Release and each Path and Lab with its state and Learner counts', async () => {
    const { admin, person } = await setup();
    type Content = {
      release: { contentSet: string };
      paths: { slug: string; status: string; inProgress: number; complete: number }[];
      labs: { slug: string; access: string; inProgress: number; complete: number }[];
    };
    const read = async () => (await (await admin.browser.fetch('/api/admin/content')).json()) as Content;
    // Earlier tests in this file leave Learners behind: compare against what was there before.
    const before = await read();
    const db = database.current.db;
    const a = await person('example.com');
    const b = await person('example.com');
    await db.insert(itemProgress).values([
      { userId: a.id, kind: 'lesson', path: 'getting-started', item: 'what-is-firmware', state: 'complete', completedAt: NOW, updatedAt: NOW },
      { userId: a.id, kind: 'lab', path: '', item: 'blink-serial', state: 'complete', completedAt: NOW, updatedAt: NOW },
      { userId: b.id, kind: 'lesson', path: 'getting-started', item: 'what-is-firmware', state: 'in_progress', updatedAt: NOW },
    ]);
    await b.browser.fetch('/api/labs/blink-serial/bench');
    const p0 = before.paths[0] ?? { inProgress: 0, complete: 0 };
    const l0 = before.labs[0] ?? { inProgress: 0, complete: 0 };
    const content = (await (await admin.browser.fetch('/api/admin/content')).json()) as {
      release: { contentSet: string };
      paths: { slug: string; status: string; inProgress: number; complete: number }[];
      labs: { slug: string; access: string; inProgress: number; complete: number }[];
    };
    expect(content.release.contentSet).toBe('test');
    expect(content.paths).toEqual([expect.objectContaining({ slug: 'getting-started', status: 'published', inProgress: p0.inProgress + 1, complete: p0.complete + 1 })]);
    expect(content.labs).toEqual([
      expect.objectContaining({ slug: 'blink-serial', access: 'free', inProgress: l0.inProgress + 1, complete: l0.complete + 1 }),
      expect.objectContaining({ slug: 'fixture-paid-lab', access: 'paid', inProgress: 0, complete: 0 }),
    ]);
  });
});
