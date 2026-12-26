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

/** Asks for a code, then enters `text(code)` as a paste does: unlike `fill`, insertText respects maxlength. */
async function pasteCode(page: Page, text: (code: string) => string) {
  const email = `e2e-paste-${Date.now()}-${Math.floor(Math.random() * 1e6)}@test.hwdojo.com`;
  // Its own client IP, as in signIn(), so these tests don't use up the suite's shared sign-in rate limit.
  const octet = () => 1 + Math.floor(Math.random() * 254);
  await page.setExtraHTTPHeaders({ 'cf-connecting-ip': `10.${octet()}.${octet()}.${octet()}` });
  await page.goto('/sign-in?next=%2Fpaths');
  await page.getByLabel('Email address').fill(email);
  await page.getByRole('button', { name: 'Email Me a Code' }).click();
  const input = page.getByLabel('Sign-in code');
  await expect(input).toBeFocused();
  const pasted = text(await codeFor(page, email));
  await page.keyboard.insertText(pasted);
  await expect(input).toHaveValue(pasted);
}

for (const [where, text] of [
  ['before it', (code: string) => ` ${code}`],
  ['in the middle', (code: string) => `${code.slice(0, 3)} ${code.slice(3)}`],
] as const) {
  test(`a code pasted with a space ${where} signs in`, async ({ page }) => {
    await pasteCode(page, text);
    await page.getByRole('button', { name: 'Sign In' }).click();
    await expect(page).toHaveURL(/\/paths$/);
    await expect(page.getByRole('button', { name: /^Account:/ })).toBeVisible();
  });
}

test('seven pasted digits are refused without trying the first six', async ({ page }) => {
  let calls = 0;
  await page.route('**/api/auth/sign-in/email-otp', (route) => {
    calls += 1;
    return route.continue();
  });
  await pasteCode(page, (code) => `${code}7`);
  await page.getByRole('button', { name: 'Sign In' }).click();
  await expect(page.getByRole('status')).toHaveText(/That code didn’t work/);
  expect(calls).toBe(0);
  await expect(page).toHaveURL(/\/sign-in\?next=%2Fpaths$/);
});

test('a dropped connection while asking for a code can be retried', async ({ page }) => {
  const email = `e2e-retry-${Date.now()}@test.hwdojo.com`;
  await page.route('**/api/auth/email-otp/send-verification-otp', (route) => route.abort('internetdisconnected'), { times: 1 });
  await page.goto('/sign-in');
  await page.getByLabel('Email address').fill(email);
  const send = page.getByRole('button', { name: 'Email Me a Code' });
  await send.click();
  await expect(page.getByRole('status')).toHaveText('Something went wrong. Please try again.');
  await expect(send).toBeEnabled();
  await expect(page.getByLabel('Email address')).toHaveValue(email);

  await send.click();
  await expect(page.getByText(`We sent a 6-digit code to ${email}`)).toBeVisible();
  await expect(page.getByLabel('Sign-in code')).toBeFocused();
});

test('a dropped connection or server failure keeps the code and does not call it wrong', async ({ page }) => {
  const email = `e2e-retry-code-${Date.now()}@test.hwdojo.com`;
  let calls = 0;
  await page.route('**/api/auth/sign-in/email-otp', (route) => {
    calls += 1;
    if (calls === 1) return route.abort('internetdisconnected');
    if (calls === 2) return route.fulfill({ status: 500, json: { message: 'Internal Server Error' } });
    return route.continue();
  });
  await page.goto('/sign-in?next=%2Fpaths');
  await page.getByLabel('Email address').fill(email);
  await page.getByRole('button', { name: 'Email Me a Code' }).click();
  const code = await codeFor(page, email);
  await page.getByLabel('Sign-in code').fill(code);
  const submit = page.getByRole('button', { name: 'Sign In' });
  for (const attempt of [1, 2]) {
    await submit.click();
    await expect.poll(() => calls).toBe(attempt);
    await expect(page.getByRole('status')).toHaveText('Something went wrong. Please try again.');
    await expect(submit).toBeEnabled();
    await expect(page.getByLabel('Sign-in code')).toHaveValue(code);
  }

  await submit.click();
  await expect(page).toHaveURL(/\/paths$/);
});

test('a provider button works again after a dropped connection', async ({ page }) => {
  await page.route('**/api/auth/sign-in/social', (route) => route.abort('internetdisconnected'));
  await page.goto('/sign-in');
  const github = page.getByRole('button', { name: 'Continue with GitHub' });
  await github.click();
  await expect(page.getByRole('status')).toHaveText(/Signing in with that provider didn’t work/);
  await expect(github).toBeEnabled();
});
