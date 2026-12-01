import { expect, type Page, test } from '@playwright/test';
import { E2E_SINK_TOKEN } from '../playwright.config.ts';

test.skip(!process.env.TEST_DATABASE_URL, 'needs the dev/test Postgres cluster (TEST_DATABASE_URL)');

async function codeFor(page: Page, email: string): Promise<string> {
  const res = await page.request.get(`/api/test/emails/latest?to=${encodeURIComponent(email)}&kind=sign-in-code`, {
    headers: { 'x-test-sink-token': E2E_SINK_TOKEN },
  });
  expect(res.ok()).toBe(true);
  const { text } = (await res.json()) as { text: string };
  const code = /\b(\d{6})\b/.exec(text)?.[1];
  expect(code).toBeTruthy();
  return code ?? '';
}

test('a Visitor signs in with an email code and signs out everywhere', async ({ page }) => {
  const email = `e2e-${Date.now()}@test.hwdojo.com`;

  await page.goto('/paths');
  await page.getByRole('link', { name: 'Sign In' }).click();
  await expect(page).toHaveURL(/\/sign-in\?next=%2Fpaths/);
  await expect(page.getByText(/By continuing you agree to the Terms and Privacy Policy/)).toBeVisible();

  await page.getByLabel('Email address').fill(email);
  await page.getByRole('button', { name: 'Email Me a Code' }).click();
  await expect(page.getByText(`We sent a 6-digit code to ${email}`)).toBeVisible();
  await expect(page.getByLabel('Sign-in code')).toBeFocused();

  await page.getByLabel('Sign-in code').fill(await codeFor(page, email));
  await page.getByRole('button', { name: 'Sign In' }).click();
  await expect(page).toHaveURL(/\/paths$/);

  const avatar = page.getByRole('link', { name: `Account: ${email.split('@')[0]}` });
  await expect(avatar).toBeVisible();
  await avatar.click();
  await expect(page.getByText(email)).toBeVisible();

  await page.getByRole('button', { name: 'Sign Out Everywhere' }).click();
  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByRole('link', { name: 'Sign In' })).toBeVisible();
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
