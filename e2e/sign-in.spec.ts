import { expect, test, type Page } from '@playwright/test';
import { codeFor, needsDatabase, signIn } from './helpers.ts';

test.skip(needsDatabase, 'needs the dev/test Postgres cluster (TEST_DATABASE_URL)');

async function submitEmailCode(page: Page) {
  const email = `e2e-${Date.now()}@test.hwdojo.com`;
  await page.getByLabel('Email address').fill(email);
  await page.getByRole('button', { name: 'Email Me a Code' }).click();
  await expect(page.getByText(`We sent a 6-digit code to ${email}`)).toBeVisible();
  await expect(page.getByLabel('Sign-in code')).toBeFocused();

  await page.getByLabel('Sign-in code').fill(await codeFor(page, email));
  await page.getByRole('button', { name: 'Sign In' }).click();
  return email;
}

test('a Visitor signs in with an email code and signs out everywhere', async ({ page }) => {
  await page.goto('/paths');
  await page.getByRole('link', { name: 'Sign In' }).click();
  await expect(page).toHaveURL(/\/sign-in\?next=%2Fpaths/);
  await expect(page.getByText(/By continuing you agree to the Terms and Privacy Policy/)).toBeVisible();

  const email = await submitEmailCode(page);
  await expect(page).toHaveURL(/\/paths$/);

  const avatar = page.getByRole('button', { name: `Account: ${email.split('@')[0]}` });
  await expect(avatar).toBeVisible();
  await avatar.click();
  await page.getByRole('banner').getByRole('link', { name: 'My account' }).click();
  await expect(page).toHaveURL('/account');
  await expect(page.getByRole('main').getByText(email, { exact: true })).toBeVisible();

  await page.getByRole('button', { name: 'Sign Out Everywhere' }).click();
  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByRole('link', { name: 'Sign In' })).toBeVisible();
});

test('direct sign-in opens My Dojo and updates the phone Home tab', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/sign-in');
  const tabs = page.locator('.tabbar');
  await expect(tabs.getByRole('link', { name: 'Home' })).toHaveAttribute('href', '/');
  await submitEmailCode(page);
  await expect(page).toHaveURL('/my-dojo');
  const dojo = tabs.getByRole('link', { name: 'My Dojo' });
  await expect(dojo).toHaveAttribute('href', '/my-dojo');
  await expect(dojo).toHaveAttribute('aria-current', 'page');

  await page.goto('/');
  await expect(dojo).toBeVisible();
  await expect(dojo).not.toHaveAttribute('aria-current', 'page');
  await expect(page).toHaveURL('/');
  await page.goto('/labs');
  await expect(dojo).toBeVisible();
  await expect(tabs.locator('[aria-current="page"]')).toHaveText('Labs');
});

test('an explicit return to the public homepage is respected', async ({ page }) => {
  await signIn(page, '/');
  await expect(page).toHaveURL('/');
});

test('the header preserves deep links and a failed provider return', async ({ page }) => {
  const signInLink = page.getByRole('banner').getByRole('link', { name: 'Sign In' });
  const deepLink = '/silicon-breach?page=78#reader';
  const target = `/sign-in?next=${encodeURIComponent(deepLink)}`;
  await page.goto(deepLink);
  await expect(signInLink).toHaveAttribute('href', target);
  await page.goto(`${target}&error=access_denied`);
  await expect(page.getByRole('status')).toHaveText(/Signing in with that provider didn’t work/);
  await expect(signInLink).toHaveAttribute('href', `${target}&error=access_denied`);
});

test('sign-in offers GitHub and an email code, not Google', async ({ page }) => {
  await page.goto('/sign-in');
  await expect(page.getByRole('button', { name: 'Continue with GitHub' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Email Me a Code' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Continue with Google' })).toHaveCount(0);
});

test('a wrong code is refused with a message', async ({ page }) => {
  const email = `e2e-wrong-${Date.now()}@test.hwdojo.com`;
  await page.goto('/sign-in');
  await page.getByLabel('Email address').fill(email);
  await page.getByRole('button', { name: 'Email Me a Code' }).click();
  await page.getByLabel('Sign-in code').fill('000000');
  await page.getByRole('button', { name: 'Sign In' }).click();
  await expect(page.getByRole('status')).toHaveText(/That code didn’t work/);
});
