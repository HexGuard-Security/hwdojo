import { execFileSync } from 'node:child_process';
import { createHmac } from 'node:crypto';
import { expect, test, type Route } from '@playwright/test';
import { codeFor, downloadExport, needsDatabase, signIn, tabTo } from './helpers.ts';

// Marketing consent and Unsubscribe (spec #139, ticket #169).
test.skip(needsDatabase, 'needs the dev/test Postgres cluster (TEST_DATABASE_URL)');

const MARKETING = '**/api/account/marketing';
const DEV_SECRET = 'development-only-secret-not-for-deploys-000';
/** The link a Campaign carries, signed as the server signs it (the e2e server uses the development secret). */
const unsubscribeQuery = (userId: string) => {
  const key = createHmac('sha256', DEV_SECRET).update('hwdojo-unsubscribe-v1').digest('hex');
  return `u=${encodeURIComponent(userId)}&s=${createHmac('sha256', key).update(`unsubscribe:${userId}`).digest('base64url').slice(0, 32)}`;
};
const userIdOf = (email: string) => {
  const url = new URL(process.env.TEST_DATABASE_URL ?? '');
  url.pathname = `/${process.env.E2E_DB ?? 'hwdojo_e2e'}`;
  return execFileSync('psql', [url.toString(), '-Atc', `select id from users where email = '${email.replace(/'/g, "''")}'`]).toString().trim();
};

test('asked once after the first sign-in, never pre-ticked; Account settings change it; every change is in the export', async ({ page }) => {
  const email = await signIn(page, '/paths');
  const ask = page.getByRole('complementary', { name: 'Product news and new Labs?' });
  await expect(ask).toBeVisible();
  await ask.getByRole('button', { name: 'No thanks' }).click();
  await expect(ask.getByText('No problem. You can change this in your Account.')).toBeVisible();
  await page.goto('/labs');
  await expect(page.getByRole('complementary', { name: 'Product news and new Labs?' })).toHaveCount(0);

  await page.goto('/account');
  const toggle = page.getByRole('switch', { name: 'Product news and new Labs' });
  await expect(toggle).not.toBeChecked();
  await expect(toggle).toBeEnabled();
  await toggle.check();
  await expect(page.locator('[data-notifications-status]')).toHaveText('You’ll get product news and new Labs.');

  const data = (await downloadExport(page)) as unknown as { marketing: { subscribed: boolean; history: { granted: boolean; method: string; wording: string }[] } };
  expect(data.marketing.subscribed).toBe(true);
  expect(data.marketing.history.map((h) => [h.granted, h.method])).toEqual([
    [false, 'question'],
    [true, 'settings'],
  ]);
  expect(email).toBeTruthy();
});

for (const [name, fail] of [
  ['a server error', (route: Route) => route.fulfill({ status: 500, body: '{}' })],
  ['a dropped connection', (route: Route) => route.abort('internetdisconnected')],
] as const) {
  test(`${name} while answering says so, keeps keyboard focus and lets the Learner try again`, async ({ page }) => {
    await signIn(page, '/paths');
    const ask = page.getByRole('complementary', { name: 'Product news and new Labs?' });
    const yes = ask.getByRole('button', { name: 'Yes, email me' });
    const no = ask.getByRole('button', { name: 'No thanks' });
    await expect(ask.getByRole('status')).toBeEmpty();
    let release = () => {};
    const held = new Promise<void>((r) => (release = r));
    await page.route(MARKETING, async (route) => {
      if (route.request().method() !== 'POST') return route.continue();
      await held;
      return fail(route);
    });

    await tabTo(page, yes);
    await page.keyboard.press('Enter');
    await expect(yes).toBeDisabled();
    release();
    await expect(ask.getByRole('status')).toHaveText('That didn’t go through. Try again.');
    await expect(yes).toBeEnabled();
    await expect(no).toBeEnabled();
    await expect(yes).toBeFocused();
    expect(await page.evaluate(() => localStorage.getItem('hwdojo.consentAsked'))).toBeNull();

    await page.unroute(MARKETING);
    await page.keyboard.press('Enter');
    await expect(ask.getByText('Thanks. You can change this in your Account.')).toBeVisible();
    await expect(ask.getByText('That didn’t go through. Try again.')).toHaveCount(0);
    await page.goto('/account');
    const data = (await downloadExport(page)) as unknown as { marketing: { history: { granted: boolean; method: string }[] } };
    expect(data.marketing.history.map((h) => [h.granted, h.method])).toEqual([[true, 'question']]);
  });
}

test('an ended session while answering links to sign-in and back, and the card fits a 320 px screen', async ({ page, context }) => {
  await page.setViewportSize({ width: 320, height: 568 });
  const email = await signIn(page, '/paths');
  const ask = page.getByRole('complementary', { name: 'Product news and new Labs?' });
  const status = ask.getByRole('status');
  const fits = async () => {
    const box = await ask.boundingBox();
    expect(box?.x).toBeGreaterThanOrEqual(0);
    expect(box?.y).toBeGreaterThanOrEqual(0);
    expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual(320);
    expect((box?.y ?? 0) + (box?.height ?? 0)).toBeLessThanOrEqual(568);
    expect(await ask.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
    for (const button of await ask.getByRole('button').all()) await expect(button).toBeInViewport({ ratio: 1 });
    await expect(status).toBeInViewport({ ratio: 1 });
  };

  let code = 500;
  await page.route(MARKETING, (route) => (route.request().method() === 'POST' ? route.fulfill({ status: code, body: '{}' }) : route.continue()));
  await ask.getByRole('button', { name: 'No thanks' }).click();
  await expect(status).toHaveText('That didn’t go through. Try again.');
  await fits();
  code = 401;
  await ask.getByRole('button', { name: 'No thanks' }).click();
  await expect(status).toHaveText('Your session ended. Sign in again');
  await fits();
  for (const button of await ask.getByRole('button').all()) await expect(button).toBeEnabled();
  expect(await page.evaluate(() => localStorage.getItem('hwdojo.consentAsked'))).toBeNull();
  const link = status.getByRole('link', { name: 'Sign in again' });
  await expect(link).toHaveAttribute('href', '/sign-in?next=%2Fpaths');

  // Through sign-in and back: the question is still open and can be answered.
  await page.unroute(MARKETING);
  await context.clearCookies();
  await link.click();
  await page.getByLabel('Email address').fill(email);
  await page.getByRole('button', { name: 'Email Me a Code' }).click();
  await expect(page.getByLabel('Sign-in code')).toBeFocused();
  await page.getByLabel('Sign-in code').fill(await codeFor(page, email));
  await page.getByRole('button', { name: 'Sign In' }).click();
  await page.waitForURL((url) => url.pathname === '/paths');
  await ask.getByRole('button', { name: 'No thanks' }).click();
  await expect(ask.getByText('No problem. You can change this in your Account.')).toBeVisible();
});

test('an Unsubscribe link works without signing in, offers Resubscribe, and a forged link is refused', async ({ page, browser }) => {
  const email = await signIn(page, '/');
  await page.getByRole('complementary', { name: 'Product news and new Labs?' }).getByRole('button', { name: 'Yes, email me' }).click();
  await expect(page.getByText('Thanks. You can change this in your Account.')).toBeVisible();
  const id = userIdOf(email);

  const stranger = await (await browser.newContext()).newPage();
  await stranger.goto(`/unsubscribe?${unsubscribeQuery(id)}`);
  await expect(stranger.getByText(/^You’re unsubscribed from product news and new Labs\./)).toBeVisible();
  await stranger.getByRole('button', { name: 'Resubscribe' }).click();
  await expect(stranger.getByText('You’re subscribed again.')).toBeVisible();

  // Mail clients' one-click unsubscribe (RFC 8058): a POST with the link's query.
  const oneClick = await stranger.request.post(`/api/marketing/unsubscribe?${unsubscribeQuery(id)}`, { form: { 'List-Unsubscribe': 'One-Click' } });
  expect(oneClick.status()).toBe(200);
  expect(await oneClick.json()).toEqual({ subscribed: false });

  // Altered: the signature for someone else, or a guessed one.
  await stranger.goto(`/unsubscribe?u=${encodeURIComponent(id)}&s=${'A'.repeat(32)}`);
  await expect(stranger.getByText(/^This unsubscribe link isn’t valid\./)).toBeVisible();
  expect((await stranger.request.post(`/api/marketing/unsubscribe?u=${encodeURIComponent(id)}x&${unsubscribeQuery(id).split('&')[1]}`)).status()).toBe(400);
});
