import { expect, test } from '@playwright/test';
import { codeFor, deleteAccount, downloadExport, emailText, needsDatabase, signIn } from './helpers.ts';

test.skip(needsDatabase, 'needs the dev/test Postgres cluster (TEST_DATABASE_URL)');

test('a Learner renames themself, turns Pass reminders off, and changes their email with a code', async ({ page }) => {
  const email = await signIn(page, '/account');
  await expect(page.getByRole('heading', { level: 2, name: 'Settings' })).toBeVisible();

  await page.getByLabel('Display name').fill('Ada Lovelace');
  await page.getByRole('button', { name: 'Save Name' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Saved.' })).toBeVisible();
  const avatar = page.getByRole('button', { name: /^Account: Ada Lovelace/ });
  await expect(avatar).toHaveText('AL');
  await expect(page.locator('[data-avatar]')).toHaveText('AL');
  await avatar.click();
  await expect(page.locator('[data-menu-name]')).toHaveText('Ada Lovelace');
  await page.keyboard.press('Escape');

  await page.getByLabel('Full name').fill('Augusta Ada King');
  await page.getByRole('button', { name: 'Save Full Name' }).click();
  await expect(page.locator('[data-fullname-status]')).toHaveText('Saved.');

  const reminders = page.getByRole('switch', { name: 'Pass reminders' });
  await expect(reminders).toBeChecked();
  await reminders.uncheck();
  await expect(page.getByRole('status').filter({ hasText: 'Pass reminders are off.' })).toBeVisible();
  await page.reload();
  await expect(page.getByLabel('Display name')).toHaveValue('Ada Lovelace');
  await expect(page.getByLabel('Full name')).toHaveValue('Augusta Ada King');
  await expect(page.getByRole('switch', { name: 'Pass reminders' })).not.toBeChecked();

  const next = `moved-${Date.now()}@test.hwdojo.com`;
  await page.getByLabel('New email address').fill(next);
  await page.getByRole('button', { name: 'Send Code' }).click();
  await expect(page.getByLabel('Code from the new address')).toBeFocused();
  await page.getByLabel('Code from the new address').fill(await codeFor(page, next, 'email-change-code'));
  await page.getByRole('button', { name: 'Switch Email Address' }).click();
  await expect(page.getByText(`Done. Your Account now uses ${next}.`)).toBeVisible();
  await avatar.click();
  await expect(page.locator('[data-menu-email]')).toHaveText(next);
  expect(await emailText(page, email, 'email-changed')).toContain(`now uses ${next}`);
});

test('a Learner downloads their data, then deletes their Account', async ({ page }) => {
  const email = await signIn(page, '/account');
  await expect(page.getByRole('heading', { level: 2, name: 'Your data' })).toBeVisible();
  const data = await downloadExport(page);
  expect(data.account).toMatchObject({ email, passReminders: true });

  await deleteAccount(page);
  expect(await emailText(page, email, 'account-deleted')).toContain('have been deleted');
  await page.goto('/account');
  await expect(page).toHaveURL(/\/sign-in/);
});
