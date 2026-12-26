import { expect, test } from '@playwright/test';
import { codeFor, deleteAccount, downloadExport, emailText, needsDatabase, signIn, tabTo } from './helpers.ts';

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

for (const { name, api, checked, message } of [
  { name: 'Pass reminders', api: '**/api/account/settings', checked: true, message: 'Pass reminders are off.' },
  { name: 'Product news and new Labs', api: '**/api/account/marketing', checked: false, message: 'You’ll get product news and new Labs.' },
]) {
  test(`${name}: the switch keeps keyboard focus while it saves, sends one request, and goes back after a failure`, async ({ page }) => {
    await signIn(page, '/account');
    const toggle = page.getByRole('switch', { name });
    const status = page.locator('[data-notifications-status]');
    await expect(toggle).toHaveJSProperty('disabled', false);
    await expect(toggle).toBeChecked({ checked });

    let sent = 0;
    let fail = true;
    let release = () => {};
    let held = new Promise<void>((r) => (release = r));
    await page.route(api, async (route) => {
      if (route.request().method() !== 'POST') return route.continue();
      sent++;
      await held;
      return fail ? route.fulfill({ status: 500, body: '{}' }) : route.continue();
    });
    /** While the save is held: focus stays, and neither Space, the switch nor its label changes anything. */
    const staysPut = async () => {
      await expect(toggle).toHaveAttribute('aria-disabled', 'true');
      await expect(toggle).toHaveCSS('opacity', '0.55');
      await expect(toggle).toBeFocused();
      await page.keyboard.press('Space');
      await toggle.click({ force: true });
      await page.getByText(name, { exact: true }).click({ force: true });
      await expect(toggle).toBeChecked({ checked: !checked });
      await expect(toggle).toBeFocused();
    };

    await tabTo(page, toggle);
    await page.keyboard.press('Space');
    await staysPut();
    release();
    await expect(status).toHaveText('That didn’t go through. Try again.');
    await expect(toggle).not.toHaveAttribute('aria-disabled');
    await expect(toggle).toBeChecked({ checked });
    await expect(toggle).toBeFocused();
    expect(sent).toBe(1);

    fail = false;
    held = new Promise<void>((r) => (release = r));
    await page.keyboard.press('Space');
    await staysPut();
    release();
    await expect(status).toHaveText(message);
    await expect(toggle).not.toHaveAttribute('aria-disabled');
    await expect(toggle).toBeFocused();
    expect(sent).toBe(2);
    await page.reload();
    await expect(toggle).toHaveJSProperty('disabled', false);
    await expect(toggle).toBeChecked({ checked: !checked });
  });
}
