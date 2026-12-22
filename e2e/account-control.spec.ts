import { expect, test, type Page } from '@playwright/test';
import { signIn } from './helpers.ts';

// The honest Account control (spec #95, ticket #99): never a wrong state while the session is unknown.
const SESSION = '**/api/auth/get-session';
const signInLink = (page: Page) => page.getByRole('banner').getByRole('link', { name: 'Sign In' });
const avatar = (page: Page) => page.getByRole('banner').getByRole('button', { name: /^Account:/ });
const menu = (page: Page) => page.locator('[data-account-menu]');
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
  await expect(avatar(page)).toHaveCount(0);
  await expect(menu(page)).toBeHidden();
});

test('the avatar opens account shortcuts in place and closes on a second click or an outside click', async ({ page }) => {
  const email = await signIn(page, '/paths');
  const button = avatar(page);
  const panel = menu(page);
  await expect(button).toHaveAttribute('aria-expanded', 'false');
  await button.click();
  await expect(page).toHaveURL('/paths');
  await expect(button).toHaveAttribute('aria-expanded', 'true');
  await expect(panel).toBeVisible();
  await expect(panel).toContainText(email);
  for (const [name, href] of [
    ['My Dojo', '/my-dojo'],
    ['My account', '/account'],
    ['Your learning', '/account#learning'],
    ['Your Pass', '/account#pass'],
    ['Profile settings', '/account#profile'],
    ['Security', '/account#security'],
    ['Help & support', '/contact'],
  ] as const) {
    await expect(panel.getByRole('link', { name, exact: true })).toHaveAttribute('href', href);
  }
  await button.click();
  await expect(panel).toBeHidden();
  await button.click();
  await expect(panel).toBeVisible();
  await page.getByRole('heading', { level: 1 }).click();
  await expect(button).toHaveAttribute('aria-expanded', 'false');
  await expect(panel).toBeHidden();
  await expect(page).toHaveURL('/paths');
});

test('keyboard users can open the shortcuts and return focus to the avatar with Escape', async ({ page }) => {
  await signIn(page, '/labs');
  const button = avatar(page);
  await button.press('ArrowDown');
  await expect(menu(page).getByRole('link', { name: 'My Dojo' })).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(menu(page).getByRole('link', { name: 'My account' })).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(menu(page).getByRole('link', { name: 'Your learning' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(button).toBeFocused();
  await expect(button).toHaveAttribute('aria-expanded', 'false');
  await expect(menu(page)).toBeHidden();
  await expect(page).toHaveURL('/labs');
});

test('Sign Out in the menu ends only this device’s session', async ({ page, browser }) => {
  const email = await signIn(page, '/paths');
  const device = await browser.newContext({ baseURL: new URL(page.url()).origin });
  try {
    const other = await device.newPage();
    await signIn(other, '/labs', email);
    await avatar(page).click();
    await menu(page).getByRole('button', { name: 'Sign Out', exact: true }).click();
    await expect(page).toHaveURL('/');
    await expect(signInLink(page)).toBeVisible();
    await other.reload();
    await expect(avatar(other)).toBeVisible();
  } finally {
    await device.close();
  }
});

test('a failed sign-out leaves the menu open for a retry', async ({ page }) => {
  await signIn(page, '/paths');
  await page.route('**/api/auth/sign-out', (route) => route.fulfill({ status: 503, json: { message: 'Service unavailable' } }));
  await avatar(page).click();
  const button = menu(page).getByRole('button', { name: 'Sign Out', exact: true });
  await button.click();
  await expect(menu(page).getByRole('alert')).toBeVisible();
  await expect(button).toBeEnabled();
  await expect(page).toHaveURL('/paths');
  await page.unroute('**/api/auth/sign-out');
  await button.click();
  await expect(signInLink(page)).toBeVisible();
});

test('a signed-out Account link preserves the requested section through sign-in', async ({ page }) => {
  await page.goto('/account#security');
  await expect(page).toHaveURL('/sign-in?next=%2Faccount%23security');
});

test.describe('phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

  test('a tap reaches the selected section from another page and within Account', async ({ page }) => {
    await signIn(page, '/labs');
    for (const [label, id] of [['Profile settings', 'profile'], ['Security', 'security']] as const) {
      await avatar(page).tap();
      await expect(menu(page)).toBeInViewport({ ratio: 1 });
      await menu(page).getByRole('link', { name: label, exact: true }).tap();
      await expect(page).toHaveURL(`/account#${id}`);
      await expect(menu(page)).toBeHidden();
      await expect(page.locator(`#${id}`)).toBeInViewport();
    }
  });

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
