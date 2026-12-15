import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';

// hw101.me (ADR 0009) on the same server: the e2e server answers for hw101.localhost too
// (HW101_BASE_URL in playwright.config.ts). Chromium resolves *.localhost to this machine.
const port = Number(process.env.E2E_PORT ?? 4190);
const hw101 = (path: string) => `http://hw101.localhost:${port}${path}`;

test.describe('hw101.me', () => {
  for (const path of ['/', '/villages', '/villages/seasides-2026', '/villages/seasides-2025', '/news', '/talks', '/crew', '/invite', '/code-of-conduct', '/privacy', '/no-such-page']) {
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
