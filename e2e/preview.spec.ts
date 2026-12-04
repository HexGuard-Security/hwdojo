import { expect, test, type Page } from '@playwright/test';
import { makeAdmin, needsDatabase, signIn } from './helpers.ts';

// Exact preview (spec #139, ticket #146).
test.skip(needsDatabase, 'needs the dev/test Postgres cluster (TEST_DATABASE_URL)');
test.describe.configure({ timeout: 120_000 });

async function admin(page: Page) {
  const email = await signIn(page, '/');
  makeAdmin(email);
  await signIn(page, '/admin/content', email);
  await expect(page.locator('[data-items]')).toHaveAttribute('aria-busy', 'false');
}
const idOf = (page: Page, slug: string) =>
  page.evaluate(async (s) => ((await (await fetch('/api/admin/content/items')).json()) as { items: { id: number; slug: string }[] }).items.find((i) => i.slug === s)!.id, slug);
const LONG = 'The essential toolkit for taking apart, probing and reading real boards';

test('Preview shows unpublished changes with the real page, a phone, the search result and the shared-link card', async ({ page }) => {
  await admin(page);
  const id = await idOf(page, 'essential-tools');
  const live = await (await page.request.get('/paths/getting-started/essential-tools')).text();

  await page.goto(`/admin/content/edit?id=${id}`);
  await page.getByLabel('Title', { exact: true }).fill(LONG);
  await page.locator('.hw-doc p').first().click();
  await page.keyboard.press('Control+Home');
  await page.keyboard.type('Previewed words. ');
  await page.getByRole('link', { name: 'Preview' }).click();
  // Preview saves first, then opens; its first build of the site takes a few seconds.
  await expect(page).toHaveURL(`/admin/content/preview?id=${id}`, { timeout: 30_000 });
  await expect(page.locator('[data-heading]')).toHaveText(`Preview: ${LONG}`, { timeout: 60_000 });
  await expect(page.locator('[data-status]')).toBeHidden();

  // The page, with the site's own layout and components, and the change in it.
  const frame = page.frameLocator('[data-frame="page"]');
  await expect(frame.getByRole('heading', { level: 1, name: LONG })).toBeVisible();
  await expect(frame.getByText('Previewed words.')).toBeVisible();
  await expect(frame.getByRole('navigation', { name: 'Breadcrumbs' })).toContainText('Getting started');
  // The live page hasn't changed.
  expect(await (await page.request.get('/paths/getting-started/essential-tools')).text()).toBe(live);

  // A phone.
  await page.getByRole('tab', { name: 'Phone' }).click();
  const phone = page.locator('[data-frame="phone"]');
  await expect(phone).toBeVisible();
  expect((await phone.boundingBox())!.width).toBeLessThanOrEqual(390);
  await expect(page.frameLocator('[data-frame="phone"]').getByText('Previewed words.')).toBeVisible();

  // The search result: the page's own title, cut where Google would cut it.
  await page.getByRole('tab', { name: 'Search result' }).click();
  const title = page.locator('[data-serp-title]');
  await expect(title).toContainText(LONG.slice(0, 40));
  await expect(title.locator('.cut')).toBeVisible();
  await expect(page.locator('[data-serp-url]')).toHaveText('https://hwdojo.com › paths › getting-started › essential-tools');

  // The shared-link card, drawn from the working Revision.
  await page.getByRole('tab', { name: 'Shared link' }).click();
  await expect(page.locator('[data-share-title]')).toContainText(LONG);
  await expect.poll(() => page.locator('[data-share-image]').evaluate((img) => (img as HTMLImageElement).naturalWidth)).toBe(1200);
  // Keyboard: arrows move between views.
  await page.getByRole('tab', { name: 'Shared link' }).press('ArrowLeft');
  await expect(page.getByRole('tab', { name: 'Search result' })).toHaveAttribute('aria-selected', 'true');
});

test('preview addresses refuse anyone but staff, and are never indexed', async ({ page, browser }) => {
  await admin(page);
  const id = await idOf(page, 'essential-tools');
  const url = `/api/admin/content/items/${id}/preview`;
  const ok = await page.request.get(url);
  expect(ok.status()).toBe(200);
  expect(ok.headers()['x-robots-tag']).toBe('noindex, nofollow');
  expect(ok.headers()['cache-control']).toBe('no-store');
  expect(ok.headers()['content-security-policy']).toContain("frame-ancestors 'self'");
  expect(await ok.text()).toMatch(/<meta name="robots" content="noindex/);
  expect((await page.request.get(`${url}/og.png`)).headers()['content-type']).toBe('image/png');

  const visitor = await (await browser.newContext()).newPage();
  for (const u of [url, `${url}/og.png`]) {
    const res = await visitor.request.get(u);
    expect(res.status()).toBe(401);
    expect(res.headers()['x-robots-tag']).toBe('noindex, nofollow');
  }
  const learner = await (await browser.newContext()).newPage();
  await signIn(learner, '/');
  expect((await learner.request.get(url)).status()).toBe(403);
  // The route isn't reachable around the admin API either.
  expect((await visitor.request.get(`/admin/preview/${id}`)).status()).toBe(404);
});

test('a change that Publish would refuse shows why instead of a page', async ({ page }) => {
  await admin(page);
  const id = await idOf(page, 'soldering-basics');
  const res = await page.request.post(`/api/admin/content/items/${id}/save`, { data: { body: '::figure[No alt]{src="./missing.png"}\n' }, headers: { origin: new URL(page.url()).origin } });
  expect(res.ok()).toBe(true);
  await page.goto(`/admin/content/preview?id=${id}`);
  const problems = page.locator('[data-problems]');
  await expect(problems).toBeVisible({ timeout: 60_000 });
  await expect(problems).toContainText('needs a non-empty alt attribute');
});
