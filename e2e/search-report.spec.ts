import { expect, test } from '@playwright/test';
import { makeAdmin, needsDatabase, signIn } from './helpers.ts';

// Search Console report (spec #139, ticket #160). The e2e server has no Search Console credential,
// so the report says what's missing instead of failing.
test.skip(needsDatabase, 'needs the dev/test Postgres cluster (TEST_DATABASE_URL)');

test('without a credential the search report explains what’s missing, and page checks say why they can’t run', async ({ page }) => {
  const email = await signIn(page, '/');
  makeAdmin(email);
  await signIn(page, '/admin/search', email);
  const report = page.getByRole('region', { name: 'Search report' });
  await expect(report.getByText(/^The search report isn’t set up yet\. Missing: GSC_CREDENTIALS_FILE/)).toBeVisible();
  await expect(report.getByRole('button', { name: 'Ask Google now' })).toBeDisabled();
  await report.getByLabel('Page address').fill('https://hwdojo.com/paths');
  await report.getByRole('button', { name: 'Show last check' }).click();
  await expect(report.getByRole('status')).toHaveText('Not checked yet: ask Google now.');
  // Only hwdojo.com pages can be checked.
  expect((await page.request.get('/api/admin/search/inspect?url=https%3A%2F%2Fexample.com%2F')).status()).toBe(400);
});
