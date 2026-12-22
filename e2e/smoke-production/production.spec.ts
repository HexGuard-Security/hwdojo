import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, test } from '@playwright/test';

// Read-only production smoke (ADR 0007): no sign-in, no writes, no email.
// Runs right after a production deploy; a failure rolls the Release back.
// The page list is the live sitemap, cross-checked against the production build this checkout made.

const ORIGIN = 'https://hwdojo.com';
const manifest = JSON.parse(readFileSync(resolve(import.meta.dirname, '../../build/server-manifest.json'), 'utf8')) as {
  contentSet: string;
  urls: string[];
};
/** Pages that aren't content but are public and indexable. */
const SITE_PAGES = ['/', '/paths', '/labs', '/arsenal', '/arsenal/shuriken-mk1', '/silicon-breach', '/pricing', '/contact', '/legal/terms', '/legal/privacy', '/legal/refunds', '/accessibility'];
/** The Articles and Glossary indexes are pages once there's something Published in them. */
const INDEXES = (['/articles', '/glossary'] as const).filter((index) => manifest.urls.some((u) => u.startsWith(`${index}/`)));
const published = new Set([...SITE_PAGES, ...INDEXES, ...manifest.urls]);

test('this checkout built the production content set', () => {
  expect(manifest.contentSet).toBe('production');
});

test('health check reports the database', async ({ request }) => {
  const res = await request.get('/healthz');
  expect(res.status()).toBe(200);
  expect(await res.json()).toEqual({ status: 'ok', database: 'ok' });
});

test('robots.txt lets crawlers in and points at the sitemap', async ({ request }) => {
  const res = await request.get('/robots.txt');
  expect(res.status()).toBe(200);
  const text = await res.text();
  expect(text).not.toMatch(/^Disallow: \/\s*$/m);
  expect(text).toContain(`Sitemap: ${ORIGIN}/sitemap.xml`);
});

test('the sitemap lists exactly the Published pages', async ({ request }) => {
  const res = await request.get('/sitemap.xml');
  expect(res.status()).toBe(200);
  const locs = [...(await res.text()).matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]!.replace(ORIGIN, '') || '/');
  expect(locs.sort()).toEqual([...published].sort());
});

for (const path of [...published].sort()) {
  test(`${path} is Published, canonical and indexable`, async ({ request }) => {
    const res = await request.get(path, { maxRedirects: 0 });
    expect(res.status()).toBe(200);
    expect(res.headers()['x-robots-tag']).toBeUndefined();
    const html = await res.text();
    expect(html).toContain(`<link rel="canonical" href="${ORIGIN}${path === '/' ? '/' : path}">`);
    expect(html).not.toMatch(/<meta name="robots" content="[^"]*noindex/);
    // No Draft or Fixture content: every content link goes to a Published page (or its Bench).
    const links = [...html.matchAll(/href="(?:https:\/\/hwdojo\.com)?(\/(?:paths|labs)\/[^"#?]+)/g)].map((m) => m[1]!.replace(/\/bench$/, ''));
    expect(links.filter((l) => !published.has(l))).toEqual([]);
    expect(html).not.toContain('fixture-');
  });
}

test('the sign-in page works and is not indexed', async ({ request }) => {
  const res = await request.get('/sign-in');
  expect(res.status()).toBe(200);
  expect(await res.text()).toMatch(/<meta name="robots" content="noindex">/);
});

test('the Bench API refuses a Visitor', async ({ request }) => {
  const lab = manifest.urls.find((u) => u.startsWith('/labs/'))!.slice('/labs/'.length);
  const res = await request.get(`/api/labs/${lab}/bench`);
  expect(res.status()).toBe(401);
});

test('the January issue stays private on HWDOJO', async ({ request }) => {
  const res = await request.head('/api/magazine/2027-01/issue.pdf');
  // A withdrawn issue is unavailable even to members.
  expect([401, 404]).toContain(res.status());
  expect(res.headers()['cache-control']).toContain('no-store');
  expect(res.headers()['content-disposition']).toBeUndefined();
  expect((await request.head('/Silicon-Breach-2027-01.pdf')).status()).toBe(404);
});

test('the test mail sink does not exist', async ({ request }) => {
  const res = await request.get('/api/test/emails/latest?to=x@example.com');
  expect(res.status()).toBe(404);
});
