import { expect, test } from '@playwright/test';
import { grantThroughAdmin, makeAdmin, needsDatabase, signIn } from './helpers.ts';

test.skip(needsDatabase, 'needs the dev/test Postgres cluster (TEST_DATABASE_URL)');

test('a Learner without the Admin role is told so', async ({ page }) => {
  await signIn(page, '/admin');
  await expect(page.getByText('You need the Admin role to use this page.')).toBeVisible();
});

test('an Admin finds a Learner, disables them with a reason (ending their session), and makes them a Reviewer', async ({ browser }) => {
  const learnerContext = await browser.newContext();
  const learner = await learnerContext.newPage();
  const learnerEmail = await signIn(learner, '/account');

  const adminContext = await browser.newContext();
  const admin = await adminContext.newPage();
  const adminEmail = await signIn(admin, '/');
  makeAdmin(adminEmail);
  await signIn(admin, '/admin', adminEmail); // roles come with a fresh session
  await admin.goto('/admin');

  await admin.getByLabel('Email contains').fill(learnerEmail);
  await admin.getByRole('button', { name: 'Search' }).click();
  await admin.getByRole('link', { name: learnerEmail }).click();
  await expect(admin.getByRole('heading', { level: 2, name: learnerEmail })).toBeVisible();

  await admin.getByRole('button', { name: 'Disable Account' }).click();
  const dialog = admin.getByRole('dialog', { name: 'Disable Account' });
  await dialog.getByLabel('Reason (kept in the audit log)').fill('Shared Flags publicly');
  await dialog.getByRole('button', { name: 'Confirm' }).click();
  await expect(admin.getByRole('status').filter({ hasText: 'Done.' })).toBeVisible();
  await expect(admin.getByText('Disabled', { exact: true })).toBeVisible();
  await expect(admin.getByRole('region', { name: learnerEmail }).getByText(/Disable Account\. “Shared Flags publicly”/)).toBeVisible();

  // The Learner's session ended.
  await learner.reload();
  await expect(learner).toHaveURL(/\/sign-in/);

  await admin.getByRole('button', { name: 'Make Reviewer' }).click();
  await admin.getByRole('dialog', { name: 'Make Reviewer' }).getByLabel('Reason (kept in the audit log)').fill('Reviews Lessons');
  await admin.getByRole('dialog', { name: 'Make Reviewer' }).getByRole('button', { name: 'Confirm' }).click();
  await expect(admin.getByRole('button', { name: 'Remove Reviewer' })).toBeVisible();
  await expect(admin.getByRole('region', { name: 'Recent Admin actions' })).toContainText(`${adminEmail} → ${learnerEmail}: Make Reviewer. “Reviews Lessons”`);

  // Guard: an Admin can't remove their own Admin role (we're the only one here anyway).
  await learnerContext.close();
  await adminContext.close();
});

test('an Admin grants a month of Pass time, and the Learner\'s Paid Lab opens', async ({ browser }) => {
  const learnerContext = await browser.newContext();
  const learner = await learnerContext.newPage();
  const learnerEmail = await signIn(learner, '/labs/fixture-paid-lab/bench');
  await expect(learner.locator('[data-overlay]').getByText('This Lab needs a Pass. Reading about it is free.')).toBeVisible();

  const adminContext = await browser.newContext();
  const admin = await adminContext.newPage();
  const adminEmail = await signIn(admin, '/');
  makeAdmin(adminEmail);
  await signIn(admin, '/admin', adminEmail);
  await grantThroughAdmin(admin, learnerEmail, 'Workshop attendee');
  const history = admin.getByRole('region', { name: learnerEmail });
  await expect(history.getByRole('button', { name: 'Revoke Grant' })).toBeVisible();
  await expect(history).toContainText('Grant 1 month. “Workshop attendee”');

  await learner.reload();
  await expect(learner.getByRole('button', { name: 'Reset Bench' })).toBeEnabled();

  // Revoking takes it away again.
  await history.getByRole('button', { name: 'Revoke Grant' }).click();
  const dialog = admin.getByRole('dialog', { name: 'Revoke Grant: 1 month' });
  await dialog.getByLabel('Reason (kept in the audit log)').fill('Granted to the wrong Account');
  await dialog.getByRole('button', { name: 'Confirm' }).click();
  await expect(history.getByText(/Revoked /)).toBeVisible();
  await learner.reload();
  await expect(learner.locator('[data-overlay]').getByText('This Lab needs a Pass. Reading about it is free.')).toBeVisible();

  await learnerContext.close();
  await adminContext.close();
});
