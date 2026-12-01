import { expect, test } from '@playwright/test';

test('the landing page is served by the server', async ({ page }) => {
  const response = await page.goto('/');
  expect(response?.status()).toBe(200);
  await expect(page).toHaveTitle(/hwdojo/);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(
    'Open a real board in your browser, and learn to take it apart.',
  );
  await expect(page.getByRole('link', { name: 'Browse Paths' })).toHaveAttribute('href', '/paths');
  await expect(page.getByRole('link', { name: 'Sign In' })).toHaveAttribute('href', '/sign-in?next=%2F');
});

test('unknown URLs get the 404 page', async ({ page }) => {
  const response = await page.goto('/no/such/page');
  expect(response?.status()).toBe(404);
  await expect(page.getByRole('heading', { level: 1, name: 'Page not found' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Go to the Home Page' })).toBeVisible();
});
