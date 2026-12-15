import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, test } from '@playwright/test';
import { codeFor, needsDatabase } from './helpers.ts';

// hw101.me (ADR 0009) on the same server: the e2e server answers for hw101.localhost too
// (HW101_BASE_URL in playwright.config.ts). Chromium resolves *.localhost to this machine.
const port = Number(process.env.E2E_PORT ?? 4190);
const hw101 = (path: string) => `http://hw101.localhost:${port}${path}`;

test.describe('hw101.me', () => {
  for (const path of ['/', '/villages', '/villages/seasides-2026', '/villages/seasides-2025', '/news', '/talks', '/crew', '/invite', '/code-of-conduct', '/privacy', '/sign-in', '/no-such-page']) {
    test(`${path} renders and passes axe (WCAG 2.2 AA)`, async ({ page }) => {
      const res = await page.goto(hw101(path));
      expect(res?.status()).toBe(path === '/no-such-page' ? 404 : 200);
      await expect(page).toHaveTitle(/· HW101$/);
      const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).exclude('.cf-turnstile').analyze();
      expect(results.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`)).toEqual([]);
    });
  }

  test('keyboard focus is visible on every link in the header', async ({ page }) => {
    await page.goto(hw101('/'));
    const links = page.locator('.site-header a');
    const count = await links.count();
    expect(count).toBeGreaterThan(5);
    for (let i = 0; i < count; i += 1) {
      await links.nth(i).focus();
      const outline = await links.nth(i).evaluate((el) => getComputedStyle(el).outlineStyle);
      expect(outline, await links.nth(i).innerText()).not.toBe('none');
    }
  });

  test('old URLs land on their new pages', async ({ page }) => {
    await page.goto(hw101('/2025/team.html'));
    await expect(page).toHaveURL(hw101('/crew'));
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(/people who run the villages/i);
  });

  test('hwdojo stays hwdojo on its own host', async ({ page }) => {
    await page.goto('/');
    await expect(page).not.toHaveTitle(/HW101/);
  });
});

// Accounts on hw101.me (plan 2): sign in, join, a profile, settings, leaving, and HWDOJO's Terms step.
const axe = async (page: Page) => {
  const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).exclude('.cf-turnstile').analyze();
  expect(results.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`)).toEqual([]);
};

test.describe('accounts on hw101.me', () => {
  test.skip(needsDatabase, 'needs the dev/test Postgres cluster (TEST_DATABASE_URL)');

  test('a person signs in with an email code, joins, edits their profile and leaves; hwdojo.com then asks for its Terms', async ({ page }) => {
    const n = `${Date.now() % 1_000_000}${Math.floor(Math.random() * 100)}`;
    const email = `e2e-hw101-${n}@test.hwdojo.com`;
    const handle = `e2e-${n}`;
    // Each run its own client IP, as Cloudflare would give.
    await page.setExtraHTTPHeaders({ 'cf-connecting-ip': `198.51.100.${Number(n) % 250}` });

    await page.goto(hw101('/villages'));
    await page.locator('[data-account]').getByRole('link', { name: 'Sign in' }).click();
    await expect(page).toHaveURL(/\/sign-in\?next=%2Fvillages/);
    await expect(page.getByText('You must be 18 or over to join HW101.')).toBeVisible();
    // One step at a time, and no provider buttons when the server offers none.
    await expect(page.getByLabel('Sign-in code')).toBeHidden();
    await expect(page.getByLabel('Code from your app, or a backup code')).toBeHidden();
    await expect(page.getByRole('button', { name: 'Continue with GitHub' })).toBeHidden();
    await axe(page);

    await page.getByLabel('Email').fill(email);
    await page.getByRole('button', { name: 'Email me a code' }).click();
    await expect(page.getByText(`We sent a 6-digit code to ${email}`)).toBeVisible();
    await expect(page.getByLabel('Email')).toBeHidden();
    await page.getByLabel('Sign-in code').fill(await codeFor(page, email, 'hw101-sign-in-code'));
    await page.getByRole('button', { name: 'Sign in' }).click();

    // Not a Member yet: choose a handle.
    await expect(page).toHaveURL(/\/join\?next=%2Fvillages/);
    await expect(page.locator('[data-account]').getByRole('link', { name: 'Join' })).toBeVisible();
    await axe(page);
    await page.getByLabel('Handle').fill(handle);
    await page.getByLabel('Display name').fill('E2E Member');
    await page.getByLabel("I'm 18 or over.").check();
    await page.getByLabel('I accept the Code of Conduct.').check();
    await page.getByRole('button', { name: 'Join HW101' }).click();
    await expect(page).toHaveURL(hw101('/villages'));
    await expect(page.locator('[data-account]').getByRole('link', { name: `@${handle}` })).toBeVisible();

    // The profile, rendered by the server into the site's shell.
    await page.goto(hw101(`/u/${handle}`));
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('E2E Member');
    await expect(page).toHaveTitle(`E2E Member (@${handle}) · HW101`);
    await expect(page.locator('main')).not.toContainText(email);
    await axe(page);

    // Settings: a bio and a link show on the profile.
    await page.locator('[data-account]').getByRole('link', { name: 'Settings' }).click();
    await expect(page.getByLabel('Display name')).toHaveValue('E2E Member');
    await axe(page);
    await page.getByLabel(/About you/).fill('Glitching things for fun.');
    await page.getByLabel(/Links/).fill('https://example.org/e2e');
    await page.getByRole('button', { name: 'Save' }).click();
    await expect(page.getByRole('status')).toHaveText(/Saved/);
    await page.goto(hw101(`/u/${handle}`));
    await expect(page.getByText('Glitching things for fun.')).toBeVisible();
    await expect(page.getByRole('link', { name: 'example.org/e2e' })).toHaveAttribute('rel', 'nofollow ugc noopener');

    // Leaving keeps the account; the profile is gone.
    await page.goto(hw101('/settings'));
    await page.getByLabel('Type your handle to confirm').fill(handle);
    await page.getByRole('button', { name: 'Leave HW101' }).click();
    await expect(page).toHaveURL(hw101('/'));
    expect((await page.goto(hw101(`/u/${handle}`)))?.status()).toBe(404);

    // hwdojo.com: the same account, made on hw101.me, accepts HWDOJO's Terms before anything else.
    await page.goto('/sign-in?next=%2Fpaths');
    await page.getByLabel('Email address').fill(email);
    await page.getByRole('button', { name: 'Email Me a Code' }).click();
    await page.getByLabel('Sign-in code').fill(await codeFor(page, email));
    await page.getByRole('button', { name: 'Sign In' }).click();
    await expect(page.getByText(/You made your Account on hw101.me/)).toBeVisible();
    await axe(page);
    expect((await page.request.get('/api/account/settings')).status()).toBe(401);
    await page.getByRole('button', { name: 'Accept and Continue' }).click();
    await expect(page).toHaveURL(/\/paths$/);
    expect((await page.request.get('/api/account/settings')).status()).toBe(200);
  });

  test('an account made on hw101.me can read HWDOJO\'s Terms, and delete itself instead of accepting', async ({ page }) => {
    const n = `${Date.now() % 1_000_000}${Math.floor(Math.random() * 100)}`;
    const email = `e2e-hw101-del-${n}@test.hwdojo.com`;
    await page.setExtraHTTPHeaders({ 'cf-connecting-ip': `198.51.100.${(Number(n) % 250) + 1}` });
    await page.goto(hw101('/sign-in'));
    await page.getByLabel('Email').fill(email);
    await page.getByRole('button', { name: 'Email me a code' }).click();
    await page.getByLabel('Sign-in code').fill(await codeFor(page, email, 'hw101-sign-in-code'));
    await page.getByRole('button', { name: 'Sign in' }).click();
    await expect(page).toHaveURL(/\/join/);

    await page.goto('/sign-in');
    await page.getByLabel('Email address').fill(email);
    await page.getByRole('button', { name: 'Email Me a Code' }).click();
    await page.getByLabel('Sign-in code').fill(await codeFor(page, email));
    await page.getByRole('button', { name: 'Sign In' }).click();
    await expect(page.getByText(/You made your Account on hw101.me/)).toBeVisible();

    // The Terms open, and stay open.
    await page.goto('/legal/terms');
    await page.waitForLoadState('networkidle');
    await expect(page).toHaveURL(/\/legal\/terms$/);
    // Any other page sends it back to the Terms step.
    await page.goto('/paths');
    await expect(page).toHaveURL(/\/sign-in\?step=terms&next=%2Fpaths/);
    await expect(page.getByText(/You made your Account on hw101.me/)).toBeVisible();

    await page.getByLabel('Type DELETE to confirm').fill('DELETE');
    await page.getByRole('button', { name: 'Delete My Account' }).click();
    await expect(page).toHaveURL(/\/account-deleted$/);
  });
});

