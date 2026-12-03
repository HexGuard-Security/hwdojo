import { expect, test } from '@playwright/test';
import { makeAdmin, signIn } from './helpers.ts';

// Account and /admin while loading, and their empty states (spec #95, ticket #101).

test('Account draws its sections at once and fills values in without shifting', async ({ page }) => {
  await signIn(page, '/');
  await page.addInitScript(() => {
    const w = window as unknown as { __cls: number };
    w.__cls = 0;
    new PerformanceObserver((list) => {
      for (const e of list.getEntries() as (PerformanceEntry & { value: number; hadRecentInput: boolean })[]) if (!e.hadRecentInput) w.__cls += e.value;
    }).observe({ type: 'layout-shift', buffered: true });
  });
  let release!: () => void;
  const held = new Promise<void>((r) => (release = r));
  const hold = async (route: Parameters<Parameters<typeof page.route>[1]>[0]) => {
    await held;
    await route.continue();
  };
  await page.route('**/api/account/**', hold);
  await page.route('**/api/learning/recent', hold);
  await page.goto('/account');
  for (const name of ['Your learning', 'Your Pass', 'Settings']) await expect(page.getByRole('heading', { level: 2, name })).toBeVisible();
  await expect(page.getByText('Loading your Account…')).toHaveCount(0);
  const before = await page.getByRole('heading', { level: 2, name: 'Settings' }).boundingBox();
  release();
  await expect(page.getByText('Paid Labs need a Pass. Everything else is free.')).toBeVisible();
  await expect(page.getByRole('heading', { level: 2, name: 'Settings' })).toHaveJSProperty('isConnected', true);
  expect(await page.getByRole('heading', { level: 2, name: 'Settings' }).boundingBox()).toEqual(before);
  expect(await page.evaluate(() => (window as unknown as { __cls: number }).__cls)).toBeLessThan(0.02);
});

test('a new Learner is pointed to Getting started and to Pass options', async ({ page }) => {
  await signIn(page, '/account');
  await expect(page.getByText('You haven’t started a Path yet.')).toBeVisible();
  await expect(page.getByRole('link', { name: 'Start with Getting started' })).toHaveAttribute('href', '/paths/getting-started');
  await expect(page.getByText('Paid Labs need a Pass. Everything else is free.')).toBeVisible();
  await expect(page.getByRole('link', { name: 'See Pass Options' })).toHaveClass(/primary/);
});

test('after a Lesson, Account offers to continue that Path', async ({ page }) => {
  await signIn(page, '/paths/getting-started/what-is-hardware-hacking');
  await expect.poll(async () => ((await (await page.request.get('/api/learning/recent')).json()) as { path: string | null }).path).toBe('getting-started');
  await page.goto('/account');
  await expect(page.getByRole('link', { name: 'Continue Getting started' })).toHaveAttribute('href', '/paths/getting-started');
  await expect(page.getByText('Pick up where you left off.')).toBeVisible();
  await expect(page.getByText('You haven’t started a Path yet.')).toHaveCount(0);
});

test('an unknown session keeps Account in place instead of sending the Learner to sign in', async ({ page }) => {
  await signIn(page, '/');
  await page.route('**/api/auth/get-session', (route) => route.fulfill({ status: 503, body: '{}' }));
  await page.goto('/account');
  await page.waitForTimeout(4500);
  await expect(page).toHaveURL(/\/account$/);
  await expect(page.getByRole('heading', { level: 2, name: 'Your Pass' })).toBeVisible();
});

test('/admin/accounts draws its sections at once, and empty lists say so plainly', async ({ browser }) => {
  const learnerPage = await (await browser.newContext()).newPage();
  const learnerEmail = await signIn(learnerPage, '/');

  const page = await (await browser.newContext()).newPage();
  const adminEmail = await signIn(page, '/');
  makeAdmin(adminEmail);
  await signIn(page, '/', adminEmail);

  let release!: () => void;
  const held = new Promise<void>((r) => (release = r));
  await page.route('**/api/admin/sharing', async (route) => {
    await held;
    await route.continue();
  });
  await page.goto('/admin/accounts');
  await expect(page.getByRole('heading', { name: 'Find an Account' })).toBeVisible();
  await expect(page.locator('[data-sharing] .ph-row').first()).toBeAttached();
  release();
  await expect(page.locator('[data-sharing]')).toHaveAttribute('aria-busy', 'false');

  await page.getByLabel('Email contains').fill(learnerEmail);
  await page.getByRole('button', { name: 'Search' }).click();
  await page.getByRole('link', { name: learnerEmail }).click();
  await expect(page.getByText('No Flag submissions yet.')).toBeVisible();
  await expect(page.getByText('No Pass history.')).toBeVisible();
});
