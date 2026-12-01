import { expect, test } from '@playwright/test';

test.describe('desktop', () => {
  test.use({ viewport: { width: 1280, height: 800 } });

  test('the sidebar shows the sections and marks the current one', async ({ page }) => {
    await page.goto('/paths');
    const nav = page.getByRole('navigation', { name: 'Main' });
    await expect(nav).toBeVisible();
    await expect(nav.getByRole('link', { name: 'Paths' })).toHaveAttribute('aria-current', 'page');
    await expect(nav.getByRole('link', { name: 'Labs' })).not.toHaveAttribute('aria-current', 'page');
    await expect(page.getByRole('navigation', { name: 'Breadcrumbs' })).toContainText('Paths');
  });

  test('the skip link moves focus to the content', async ({ page }) => {
    await page.goto('/labs');
    await page.keyboard.press('Tab');
    const skip = page.getByRole('link', { name: 'Skip to content' });
    await expect(skip).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page.locator('main#main-content')).toBeFocused();
  });
});

test.describe('phone', () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test('the sections move to a bottom tab bar', async ({ page }) => {
    await page.goto('/labs');
    const navs = page.getByRole('navigation', { name: 'Main' });
    // Only one Main navigation is visible at a time: the tab bar on phones.
    await expect(navs.filter({ visible: true })).toHaveCount(1);
    const tabbar = navs.filter({ visible: true });
    await expect(tabbar.getByRole('link', { name: 'Labs' })).toHaveAttribute('aria-current', 'page');
    const box = await tabbar.boundingBox();
    expect(box && box.y + box.height).toBeGreaterThan(800);
  });

  test('pages do not scroll sideways', async ({ page }) => {
    for (const path of ['/', '/paths', '/labs']) {
      await page.goto(path);
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      expect(overflow, path).toBeLessThanOrEqual(0);
    }
  });
});

test('the sign-in screen starts at the email step', async ({ page }) => {
  await page.goto('/sign-in');
  await expect(page.getByLabel('Email address')).toBeVisible();
  await expect(page.getByLabel('Sign-in code')).toBeHidden();
  await expect(page.getByRole('button', { name: 'Sign In' })).toBeHidden();
});
