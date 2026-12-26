import { expect, test } from '@playwright/test';
import { makeAdmin, needsDatabase, signIn, contentRow } from './helpers.ts';

// Glossary terms (spec #139, ticket #156).
test('the Glossary lists terms A to Z by letter; a term shows its definition, other names, Used in and Related', async ({ page, request }) => {
  await page.goto('/glossary');
  await expect(page.getByRole('heading', { level: 1, name: 'Glossary' })).toBeVisible();
  const letters = page.getByRole('navigation', { name: 'Jump to a letter' });
  await expect(letters.getByRole('link')).toHaveText(['S', 'U']);
  await expect(page.getByRole('region', { name: 'S' }).getByRole('link', { name: /SPI flash/ })).toBeVisible();
  await expect(page.getByText('Zz draft term')).toHaveCount(0);
  await letters.getByRole('link', { name: 'U' }).click();
  await expect(page).toHaveURL(/#u$/);

  await page.getByRole('region', { name: 'U' }).getByRole('link', { name: /UART/ }).click();
  await expect(page).toHaveURL('/glossary/fixture-uart');
  await expect(page.getByRole('heading', { level: 1, name: 'UART' })).toBeVisible();
  await expect(page.getByText('Also known as serial console, TTL serial')).toBeVisible();
  await expect(page.getByText('A two-wire asynchronous serial link', { exact: false }).first()).toBeVisible();
  await expect(page.getByRole('region', { name: 'Used in' }).getByRole('link')).toHaveText([/Reading UART boot banners/]);
  await expect(page.getByRole('region', { name: 'Related' }).getByRole('link', { name: /SPI flash/ })).toHaveAttribute('href', '/glossary/fixture-spi-flash');
  await expect(page.locator('meta[name="description"]')).toHaveAttribute('content', /^A two-wire asynchronous serial link/);
  const data = (await page.locator('script[type="application/ld+json"]').allTextContents()).map((t) => JSON.parse(t) as Record<string, unknown>);
  expect(data.find((d) => d['@type'] === 'DefinedTerm')).toMatchObject({ name: 'UART', alternateName: ['serial console', 'TTL serial'], inDefinedTermSet: { '@type': 'DefinedTermSet' } });
  expect((await request.get('/og/glossary/fixture-uart.png')).headers()['content-type']).toBe('image/png');

  // The Lesson's link goes to the term.
  await page.goto('/paths/fixture-firmware/where-firmware-lives');
  await expect(page.locator('main').getByRole('link', { name: 'SPI flash', exact: true })).toHaveAttribute('href', '/glossary/fixture-spi-flash');

  const sitemap = await (await request.get('/sitemap.xml')).text();
  expect(sitemap).toContain('<loc>https://hwdojo.com/glossary/fixture-uart</loc>');
  expect(sitemap).not.toContain('draft-term');
  await page.goto('/');
  await expect(page.getByRole('contentinfo').getByRole('link', { name: 'Glossary' })).toHaveAttribute('href', '/glossary');
});

test('glossary search includes other names and definitions and keeps the letter index in sync', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 780 });
  await page.goto('/glossary');
  const input = page.getByRole('searchbox', { name: 'Search terms and definitions' });
  const letters = page.getByRole('navigation', { name: 'Jump to a letter' });
  for (const query of ['I²C', 'I2C']) {
    await input.fill(query);
    await expect(input).toHaveValue(query);
    await expect(page.locator('[data-glossary-group] li:visible .name')).toHaveText([/^UART\b/]);
  }
  await input.fill('TTL asynchronous');
  await expect(letters.getByRole('link')).toHaveText(['U']);
  await expect(page.getByRole('region', { name: 'U' })).toContainText('UART');
  await expect(page.getByRole('region', { name: 'S' })).toBeHidden();
  await input.fill('zz draft term');
  await expect(letters).toBeHidden();
  await expect(page.getByText('No matching terms')).toBeVisible();
  await page.getByRole('button', { name: 'Show all terms' }).click();
  await expect(input).toHaveValue('');
  await expect(input).toBeFocused();
  await expect(letters.getByRole('link')).toHaveText(['S', 'U']);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
});

test.describe('in the admin', () => {
  test.skip(needsDatabase, 'needs the dev/test Postgres cluster (TEST_DATABASE_URL)');
  test.describe.configure({ timeout: 120_000 });

  test('an Editor starts a term with a definition and other names, and the preview shows them', async ({ page }) => {
    const email = await signIn(page, '/');
    makeAdmin(email);
    await signIn(page, '/admin/content', email);
    await expect(page.locator('[data-items]')).toHaveAttribute('aria-busy', 'false');
    await page.getByRole('button', { name: 'New…' }).click();
    const dialog = page.getByRole('dialog', { name: 'New Draft' });
    await dialog.getByLabel('Kind').selectOption({ label: 'Glossary term' });
    const title = `Logic analyzer ${Date.now().toString(36)}`;
    await dialog.getByLabel('Title').fill(title);
    await dialog.getByRole('button', { name: 'Create Draft' }).click();
    const row = await contentRow(page, title);
    await expect(row).toContainText('Glossary term');
    await row.getByRole('link', { name: 'Edit' }).click();
    await expect(page.locator('.hw-doc')).toHaveAttribute('contenteditable', 'true');
    const id = Number(new URL(page.url()).searchParams.get('id'));

    await expect(page.getByLabel('Summary')).toBeHidden();
    await expect(page.getByRole('group', { name: 'Cover image (optional)' })).toBeHidden();
    await page.getByLabel('Definition').fill('A tool that records many digital signals at once, so you can read a bus.');
    await page.getByLabel('Also known as (optional)').fill('LA, logic probe');
    await expect
      .poll(async () => ((await (await page.request.get(`/api/admin/content/items/${id}`)).json()) as { fields: { aka: string[]; definition: string } }).fields, { timeout: 15_000 })
      .toMatchObject({ aka: ['LA', 'logic probe'], definition: 'A tool that records many digital signals at once, so you can read a bus.' });

    await page.getByRole('link', { name: 'Preview' }).click();
    await expect(page.locator('[data-heading]')).toHaveText(`Preview: ${title}`, { timeout: 60_000 });
    const frame = page.frameLocator('[data-frame="page"]');
    await expect(frame.getByText('Also known as LA, logic probe')).toBeVisible();
    await expect(frame.getByText('A tool that records many digital signals at once, so you can read a bus.')).toBeVisible();

    await page.goto('/admin/content');
    expect(await page.evaluate(async (p) => (await fetch(p, { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: '{}' })).status, `/api/admin/content/items/${id}/delete`)).toBe(200);
  });
});
