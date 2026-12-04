import { expect, test } from '@playwright/test';
import { makeAdmin, needsDatabase, signIn } from './helpers.ts';

// Articles (spec #139, ticket #155).
test('Articles are listed and read: byline, dates, cover, Related, structured data, card and sitemap; Drafts never appear', async ({ page, request }) => {
  await page.goto('/articles');
  await expect(page.getByRole('heading', { level: 1, name: 'Articles' })).toBeVisible();
  await expect(page.getByRole('link', { name: /Reading UART boot banners/ })).toBeVisible();
  await expect(page.getByText('Draft Article about logic analyzers')).toHaveCount(0);

  await page.getByRole('link', { name: /Reading UART boot banners/ }).click();
  await expect(page).toHaveURL('/articles/reading-uart-banners');
  await expect(page.getByRole('heading', { level: 1, name: 'Reading UART boot banners' })).toBeVisible();
  await expect(page.getByText('By Fixture Author')).toBeVisible();
  await expect(page.locator('time[datetime="2026-11-20T00:00:00.000Z"]')).toBeVisible();
  await expect(page.getByRole('img', { name: 'A serial console showing a bootloader banner and a kernel version line' })).toBeVisible();
  const related = page.getByRole('region', { name: 'Related' });
  await expect(related.getByRole('link', { name: /Where firmware lives/ })).toHaveAttribute('href', '/paths/fixture-firmware/where-firmware-lives');
  await expect(page.locator('main').getByRole('link', { name: 'where firmware lives', exact: true })).toHaveAttribute('href', '/paths/fixture-firmware/where-firmware-lives');

  await expect(page.locator('link[rel="canonical"]')).toHaveAttribute('href', 'https://hwdojo.com/articles/reading-uart-banners');
  await expect(page.locator('meta[property="og:image"]')).toHaveAttribute('content', 'https://hwdojo.com/og/articles/reading-uart-banners.png');
  const og = await request.get('/og/articles/reading-uart-banners.png');
  expect(og.headers()['content-type']).toBe('image/png');
  const data = (await page.locator('script[type="application/ld+json"]').allTextContents()).map((t) => JSON.parse(t) as Record<string, unknown>);
  expect(data.find((d) => d['@type'] === 'TechArticle')).toMatchObject({ headline: 'Reading UART boot banners', author: { '@type': 'Person', name: 'Fixture Author' }, datePublished: '2026-11-20T00:00:00.000Z' });

  const sitemap = await (await request.get('/sitemap.xml')).text();
  expect(sitemap).toContain('<loc>https://hwdojo.com/articles/reading-uart-banners</loc>');
  expect(sitemap).toContain('<loc>https://hwdojo.com/articles</loc>');
  expect(sitemap).not.toContain('draft-article');

  // Found from the landing page and the footer.
  await page.goto('/');
  await expect(page.getByRole('region', { name: 'Latest Articles' }).getByRole('link', { name: /Reading UART boot banners/ })).toBeVisible();
  await expect(page.getByRole('contentinfo').getByRole('link', { name: 'Articles' })).toHaveAttribute('href', '/articles');
});

test.describe('in the admin', () => {
  test.skip(needsDatabase, 'needs the dev/test Postgres cluster (TEST_DATABASE_URL)');
  test.describe.configure({ timeout: 120_000 });

  test('an Editor sets an author name, starts an Article, relates pages, and the preview shows the byline', async ({ page }) => {
    const email = await signIn(page, '/');
    makeAdmin(email);
    await signIn(page, '/admin', email);

    // The byline name: never an email.
    const author = page.getByRole('region', { name: 'Your author name' });
    await author.getByLabel('Author name').fill(email);
    await author.getByRole('button', { name: 'Save author name' }).click();
    await expect(author.getByRole('status')).toHaveText('An author name can’t be an email address');
    await author.getByLabel('Author name').fill('Asha Writer');
    await author.getByRole('button', { name: 'Save author name' }).click();
    await expect(author.getByRole('status')).toHaveText(/^Author name saved\./);

    await page.goto('/admin/content');
    await expect(page.locator('[data-items]')).toHaveAttribute('aria-busy', 'false');
    await page.getByRole('button', { name: 'Articles' }).click();
    await expect(page.locator('[data-items]')).toContainText('Reading UART boot banners');
    await page.getByRole('button', { name: 'New…' }).click();
    const dialog = page.getByRole('dialog', { name: 'New Draft' });
    await dialog.getByLabel('Kind').selectOption({ label: 'Article' });
    await expect(dialog.getByLabel('Path')).toBeHidden();
    const title = `Probing test pads ${Date.now().toString(36)}`;
    await dialog.getByLabel('Title').fill(title);
    await dialog.getByRole('button', { name: 'Create Draft' }).click();
    await expect(dialog).toBeHidden();
    const row = page.locator('[data-items] tr').filter({ hasText: title });
    await expect(row).toContainText('Article');
    await row.getByRole('link', { name: 'Edit' }).click();
    await expect(page.locator('.hw-doc')).toHaveAttribute('contenteditable', 'true');
    const id = Number(new URL(page.url()).searchParams.get('id'));

    await page.getByLabel('Summary').fill('How to find and probe the test pads on a board without lifting them.');
    const relatedSearch = page.getByLabel('Add a related page');
    // Real pages: a real Article is checked against the production build, which has no Fixtures.
    await relatedSearch.fill('multimeter');
    await page.getByRole('button', { name: 'Add: Measuring with a multimeter' }).click();
    await relatedSearch.fill('wired');
    await page.getByRole('button', { name: 'Add: Wired interfaces' }).click();
    const list = page.locator('[data-related-list]');
    await expect(list).toContainText('Measuring with a multimeter');
    await expect(list).toContainText('Wired interfaces');
    await expect
      .poll(async () => ((await (await page.request.get(`/api/admin/content/items/${id}`)).json()) as { fields: { related: string[] } }).fields.related, { timeout: 15_000 })
      .toEqual(['lesson:getting-started/measuring-with-a-multimeter', 'path:wired-interfaces']);

    // Preview: the Article as it would be built, signed with the author name.
    await page.getByRole('link', { name: 'Preview' }).click();
    await expect(page.locator('[data-heading]')).toHaveText(`Preview: ${title}`, { timeout: 60_000 });
    const frame = page.frameLocator('[data-frame="page"]');
    await expect(frame.getByRole('heading', { level: 1, name: title })).toBeVisible();
    await expect(frame.getByText('By Asha Writer')).toBeVisible();
    await expect(frame.getByRole('region', { name: 'Related' }).getByRole('link', { name: /Measuring with a multimeter/ })).toBeVisible();

    await page.goto('/admin/content');
    expect(await page.evaluate(async (p) => (await fetch(p, { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: '{}' })).status, `/api/admin/content/items/${id}/delete`)).toBe(200);
  });
});
