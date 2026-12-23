import { expect, test } from '@playwright/test';

test('the footer links to the Terms, which say when they took effect', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('navigation', { name: 'Legal and help' }).getByRole('link', { name: 'Terms' }).click();
  await expect(page).toHaveURL(/\/legal\/terms$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Terms of Service' })).toBeVisible();
  await expect(page.getByText('In effect from 1 Dec 2026')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Acceptable use' })).toBeVisible();
  // The dated version is readable for good, and isn't indexed.
  await page.goto('/legal/terms/2026-12-01');
  await expect(page.getByText('This is the version in effect.')).toBeVisible();
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', 'noindex');
});

test('every page links to the policies, and the sign-in page links resolve', async ({ page, request }) => {
  await page.goto('/labs');
  const legal = page.getByRole('contentinfo').getByRole('navigation', { name: 'Legal and help' });
  for (const name of ['Terms', 'Privacy', 'Refunds', 'Accessibility', 'Contact', 'Open-source notices']) await expect(legal.getByRole('link', { name })).toBeVisible();
  const notices = await (await request.get('/third-party-notices.txt')).text();
  expect(notices).toContain('mufplib');
  expect(notices).toContain('rp2040js');
  for (const path of ['/legal/terms', '/legal/privacy', '/legal/refunds', '/accessibility']) expect((await request.get(path)).status(), path).toBe(200);
});

test('security.txt points to security@, and the policies are in the sitemap', async ({ request }) => {
  const res = await request.get('/.well-known/security.txt');
  expect(res.status()).toBe(200);
  expect(res.headers()['content-type']).toMatch(/^text\/plain/);
  const body = await res.text();
  expect(body).toContain('Contact: mailto:security@hwdojo.com');
  expect(new Date(/Expires: (\S+)/.exec(body)?.[1] ?? '').getTime()).toBeGreaterThan(Date.now());
  const sitemap = await (await request.get('/sitemap.xml')).text();
  for (const path of ['/legal/terms', '/legal/privacy', '/legal/refunds', '/accessibility']) expect(sitemap).toContain(`<loc>https://hwdojo.com${path}</loc>`);
});

test('the open-source notices are cards, searchable by name and licence, each opening its licence in full', async ({ page }) => {
  await page.goto('/open-source');
  await expect(page.getByRole('heading', { level: 1, name: 'Open-source notices' })).toBeVisible();
  const cards = page.locator('[data-notices] li:not([hidden])');
  await expect(cards).toHaveCount(48);
  await page.getByPlaceholder('Search components').fill('rp2040');
  await expect(cards.filter({ hasText: 'rp2040js' })).toHaveCount(1);
  await expect(cards.filter({ hasText: 'RP2040 boot ROM' })).toHaveCount(1);
  await cards.filter({ hasText: 'RP2040 boot ROM' }).getByRole('link').click();
  const dialog = page.getByRole('dialog', { name: 'RP2040 boot ROM' });
  await expect(dialog).toContainText('mufplib');
  await expect(dialog).toContainText('Redistribution and use in source and binary forms');
  await dialog.getByRole('button', { name: 'Close' }).click();
  await page.getByPlaceholder('Search components').fill('');
  await page.getByText('OFL-1.1', { exact: false }).first().click();
  await expect(cards).toHaveCount(3);
});

test('no policy scrolls sideways on a small phone', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 700 });
  for (const path of ['/legal/terms', '/legal/privacy', '/legal/refunds', '/accessibility']) {
    await page.goto(path);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), path).toBeLessThanOrEqual(0);
  }
});
