import { execFileSync } from 'node:child_process';
import { expect, test } from '@playwright/test';
import { needsDatabase, signIn } from './helpers.ts';

test.skip(needsDatabase, 'needs the dev/test Postgres cluster (TEST_DATABASE_URL)');

/** The real first-Admin command, against the e2e server's database. */
function makeAdmin(email: string) {
  const url = new URL(process.env.TEST_DATABASE_URL ?? '');
  url.pathname = '/hwdojo_e2e';
  execFileSync('node', ['apps/server/src/admin/make-admin.ts', email], {
    env: { ...process.env, APP_ENV: 'test', DATABASE_URL: url.toString(), MAIL_TRANSPORT: 'sink' },
    stdio: 'pipe',
  });
}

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
