import { execFileSync } from 'node:child_process';
import { createHmac } from 'node:crypto';
import { expect, test } from '@playwright/test';
import { downloadExport, needsDatabase, signIn } from './helpers.ts';

// Marketing consent and Unsubscribe (spec #139, ticket #169).
test.skip(needsDatabase, 'needs the dev/test Postgres cluster (TEST_DATABASE_URL)');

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
