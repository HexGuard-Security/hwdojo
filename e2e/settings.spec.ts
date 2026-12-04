import { expect, test } from '@playwright/test';
import { giveRole, makeAdmin, needsDatabase, releaseContent, signIn } from './helpers.ts';

// Pass prices and Checkout in Settings (spec #139, ticket #164).
test.skip(needsDatabase, 'needs the dev/test Postgres cluster (TEST_DATABASE_URL)');
test.describe.configure({ timeout: 120_000 });

test('an Admin changes Pass prices with a reason; seller and server settings are read-only; Editors have no Settings', async ({ browser }) => {
  const page = await (await browser.newContext()).newPage();
  const email = await signIn(page, '/');
  makeAdmin(email);
  await signIn(page, '/admin/settings', email);
  const prices = page.getByRole('region', { name: 'Pass prices and checkout' });
  await expect(prices.getByText(/^Live now: 3 months ₹1499\.00 or \$19\.00; 12 months ₹3999\.00 or \$49\.00\. checkout open/)).toBeVisible();
  await expect(page.getByRole('region', { name: 'Server settings' }).getByText('Environment', { exact: true })).toBeVisible();
  await expect(page.getByText(/content\/legal\/seller\.yaml in git/)).toBeVisible();

  const plan = prices.getByRole('group', { name: '3-month Pass' });
  await plan.getByLabel('Price in INR (₹)').fill('1599');
  await prices.getByRole('button', { name: 'Save prices' }).click();
  await expect(prices.getByRole('alert')).toHaveText('Give a reason of at least 3 characters.');
  await prices.getByLabel('Reason (kept in the audit log)').fill('Test price');
  await prices.getByRole('button', { name: 'Save prices' }).click();
  await expect(prices.getByRole('status')).toContainText('Going live in the next content Release: 3 months ₹1599.00', { timeout: 60_000 });

  // And back, once that's live, so other tests see the fixture prices.
  releaseContent();
  await page.reload();
  await expect(prices.getByText(/^Live now: 3 months ₹1599\.00/)).toBeVisible();
  await plan.getByLabel('Price in INR (₹)').fill('1499');
  await prices.getByLabel('Reason (kept in the audit log)').fill('Back to the fixture price');
  await prices.getByRole('button', { name: 'Save prices' }).click();
  await expect(prices.getByRole('status')).toContainText('Going live in the next content Release', { timeout: 60_000 });
  releaseContent();

  const editor = await (await browser.newContext()).newPage();
  const editorEmail = await signIn(editor, '/');
  await giveRole(page, editorEmail, 'editor');
  await signIn(editor, '/admin/settings', editorEmail);
  await expect(editor.getByText('You need the Admin role to use this page.')).toBeVisible();
});

test('an Admin sets a Site notice with a reason and clears it again', async ({ page }) => {
  const email = await signIn(page, '/');
  makeAdmin(email);
  await signIn(page, '/admin/settings', email);
  const notice = page.getByRole('region', { name: 'Site notice' });
  await expect(notice.getByText('No notice is set.')).toBeVisible();
  await notice.getByLabel('Message').fill('Labs are down for maintenance on Saturday.');
  await notice.getByRole('button', { name: 'Set notice' }).click();
  await expect(notice.getByRole('alert')).toHaveText('Give a reason of at least 3 characters.');
  await notice.getByLabel('Reason (kept in the audit log)').fill('Planned maintenance');
  await notice.getByRole('button', { name: 'Set notice' }).click();
  await expect(notice.getByText('A notice change is going live in the next content Release.')).toBeVisible({ timeout: 60_000 });
  releaseContent();
  await page.reload();
  await expect(notice.getByText('Set: “Labs are down for maintenance on Saturday.”, from when it goes live until it’s cleared.')).toBeVisible();

  await notice.getByLabel('Reason (kept in the audit log)').fill('Maintenance done');
  await notice.getByRole('button', { name: 'Clear notice' }).click();
  await expect(notice.getByText('A notice change is going live in the next content Release.')).toBeVisible({ timeout: 60_000 });
  releaseContent();
  await page.reload();
  await expect(notice.getByText('No notice is set.')).toBeVisible();
});
