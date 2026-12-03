import { expect, test, type Page } from '@playwright/test';
import { signIn } from './helpers.ts';

// The honest Account control (spec #95, ticket #99): never a wrong state while the session is unknown.
const SESSION = '**/api/auth/get-session';
const signInLink = (page: Page) => page.getByRole('banner').getByRole('link', { name: 'Sign In' });
const avatar = (page: Page) => page.getByRole('banner').getByRole('link', { name: /^Account:/ });
const slot = (page: Page) => page.getByRole('banner').locator('[data-account-slot]');

test('a signed-in Learner never sees Sign In while the session is pending', async ({ page }) => {
  await signIn(page, '/');
  let release!: () => void;
  const held = new Promise<void>((r) => (release = r));
  await page.route(SESSION, async (route) => {
    await held;
    await route.continue();
  });
  await page.goto('/paths');
  await page.waitForTimeout(800);
  await expect(signInLink(page)).toHaveCount(0);
  await expect(slot(page).locator('.placeholder')).toBeVisible();
  const before = await slot(page).boundingBox();
  release();
  await expect(avatar(page)).toBeVisible();
  const after = await slot(page).boundingBox();
  // The slot doesn't move or change size when it resolves.
  expect(after).toEqual(before);
});

for (const [name, fail] of [
  ['a server error', (route: Parameters<Parameters<Page['route']>[1]>[0]) => route.fulfill({ status: 503, body: '{}' })],
  ['being offline', (route: Parameters<Parameters<Page['route']>[1]>[0]) => route.abort('internetdisconnected')],
] as const) {
  test(`${name} keeps the placeholder after one retry, never Sign In`, async ({ page }) => {
    await signIn(page, '/');
    let calls = 0;
    await page.route(SESSION, (route) => {
      calls += 1;
      return fail(route);
    });
    await page.goto('/labs');
    // Initial lookup, then one retry after about 3 s.
    await expect.poll(() => calls, { timeout: 8_000 }).toBe(2);
    await page.waitForTimeout(1500);
    expect(calls).toBe(2);
    await expect(signInLink(page)).toHaveCount(0);
    await expect(slot(page).locator('.placeholder')).toBeVisible();
  });
}

test('the retry recovers a signed-in Learner when the server answers the second time', async ({ page }) => {
  await signIn(page, '/');
  let calls = 0;
  await page.route(SESSION, (route) => (++calls === 1 ? route.fulfill({ status: 503, body: '{}' }) : route.continue()));
  await page.goto('/labs');
  await expect(avatar(page)).toBeVisible({ timeout: 8_000 });
  await expect(signInLink(page)).toHaveCount(0);
});

test('a Visitor sees Sign In once the server says there is no session', async ({ page }) => {
  await page.goto('/labs');
  await expect(signInLink(page)).toHaveAttribute('href', '/sign-in?next=%2Flabs');
});

test.describe('phone', () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test('the Account tab leads a Visitor to sign in and back to Account', async ({ page }) => {
    await page.goto('/paths');
    const tab = page.getByRole('navigation', { name: 'Main' }).filter({ visible: true }).getByRole('link', { name: 'Account' });
    await expect(tab).toHaveAttribute('href', '/sign-in?next=%2Faccount');
  });

  test('the Account tab goes to Account when signed in', async ({ page }) => {
    await signIn(page, '/paths');
    const tab = page.getByRole('navigation', { name: 'Main' }).filter({ visible: true }).getByRole('link', { name: 'Account' });
    await expect(tab).toHaveAttribute('href', '/account');
  });
});
