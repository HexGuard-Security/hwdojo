import { expect, test } from '@playwright/test';

test('the home page is served by the server', async ({ page }) => {
  const response = await page.goto('/');
  expect(response?.status()).toBe(200);
  await expect(page).toHaveTitle(/hwdojo/);
  await expect(page.getByRole('heading', { level: 1, name: 'hwdojo' })).toBeVisible();
});

test('unknown URLs get the 404 page', async ({ page }) => {
  const response = await page.goto('/no/such/page');
  expect(response?.status()).toBe(404);
  await expect(page.getByRole('heading', { level: 1, name: 'Page not found' })).toBeVisible();
});
