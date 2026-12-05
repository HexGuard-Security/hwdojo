import { expect, test } from '@playwright/test';
import { makeAdmin, needsDatabase, signIn } from './helpers.ts';

// Long admin lists page 25 rows at a time (admin-pager.ts).
test.skip(needsDatabase, 'needs the dev/test Postgres cluster (TEST_DATABASE_URL)');

test('the content list shows 25 rows a page with Previous and Next; filtering starts again at page 1', async ({ page }) => {
  const email = await signIn(page, '/');
  makeAdmin(email);
  await signIn(page, '/admin/content', email);
  const items = page.locator('[data-items]');
  await expect(items).toHaveAttribute('aria-busy', 'false');
  const visible = items.locator('tr:not([hidden])');
  const pager = page.getByRole('navigation', { name: /^Pages of / }).first();
  await expect(pager).toBeVisible();
  await expect(visible).toHaveCount(25);
  await expect(pager.getByText(/^Page 1 of \d+ · 1–25 of \d+$/)).toBeVisible();
  await expect(pager.getByRole('button', { name: 'Previous' })).toBeDisabled();

  const firstRow = await visible.first().textContent();
  await pager.getByRole('button', { name: 'Next' }).click();
  await expect(pager.getByText(/^Page 2 of \d+ · 26–/)).toBeVisible();
  await expect(visible.first()).not.toHaveText(firstRow ?? '');
  await pager.getByRole('button', { name: 'Previous' }).click();
  await expect(pager.getByText(/^Page 1 of /)).toBeVisible();

  // A filter re-renders the rows: few enough for one page, so the pager goes.
  await pager.getByRole('button', { name: 'Next' }).click();
  await page.getByPlaceholder('Filter by title').fill('multimeter');
  await expect(visible.first()).toBeVisible();
  await expect(pager).toBeHidden();
});
