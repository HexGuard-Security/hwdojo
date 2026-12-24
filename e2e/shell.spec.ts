import { expect, test, type Page } from '@playwright/test';

// The one adaptive shell (spec #95, ticket #97).
const templates = ['/', '/paths', '/paths/getting-started', '/paths/getting-started/measuring-with-a-multimeter', '/labs', '/labs/swd-dump', '/arsenal', '/arsenal/shuriken-mk1', '/silicon-breach', '/pricing', '/sign-in', '/contact', '/legal/terms', '/accessibility', '/no/such/page'];

const topBar = (page: Page) => page.getByRole('banner');

test.describe('desktop', () => {
  test.use({ viewport: { width: 1280, height: 800 } });

  test('every page has the one top bar with Paths, Labs, Articles, Arsenal and Pricing, and one footer with the legal links', async ({ page }) => {
    for (const path of templates) {
      await page.goto(path);
      await expect(topBar(page), path).toHaveCount(1);
      const sections = topBar(page).getByRole('navigation', { name: 'Main' });
      for (const name of ['Paths', 'Labs', 'Articles', 'Magazine', 'Arsenal', 'Pricing']) await expect(sections.getByRole('link', { name }), `${path} ${name}`).toBeVisible();
      await expect(topBar(page).getByRole('link', { name: 'hwdojo' })).toHaveAttribute('href', '/');
      // Legal links live only in the footer.
      await expect(page.getByRole('navigation', { name: 'Legal and help' }), path).toHaveCount(1);
      await expect(page.getByRole('contentinfo').getByRole('navigation', { name: 'Legal and help' }), path).toBeVisible();
    }
  });

  test('the current section is marked in the bar', async ({ page }) => {
    for (const [path, current] of [['/paths/getting-started', 'Paths'], ['/labs/swd-dump', 'Labs'], ['/silicon-breach', 'Magazine'], ['/arsenal/shuriken-mk1', 'Arsenal'], ['/pricing', 'Pricing']] as const) {
      await page.goto(path);
      const sections = topBar(page).getByRole('navigation', { name: 'Main' });
      await expect(sections.getByRole('link', { name: current }), path).toHaveAttribute('aria-current', 'page');
      for (const other of ['Paths', 'Labs', 'Articles', 'Magazine', 'Arsenal', 'Pricing'].filter((n) => n !== current)) {
        await expect(sections.getByRole('link', { name: other }), path).not.toHaveAttribute('aria-current', 'page');
      }
    }
  });

  test('the page action sits in the bar', async ({ page }) => {
    await page.goto('/labs/swd-dump');
    await expect(topBar(page).getByRole('link', { name: 'Open the Bench' })).toBeVisible();
  });

  test('the outline sidebar appears on Lessons only', async ({ page }) => {
    await page.goto('/paths/getting-started/measuring-with-a-multimeter');
    const outline = page.getByRole('complementary').getByRole('navigation');
    await expect(outline).toBeVisible();
    await expect(outline.getByRole('link', { name: 'Measuring with a multimeter' })).toHaveAttribute('aria-current', 'page');
    for (const path of ['/paths', '/paths/getting-started', '/labs/swd-dump', '/pricing']) {
      await page.goto(path);
      await expect(page.getByRole('complementary'), path).toHaveCount(0);
    }
  });

  test('breadcrumbs sit above the title, only below the top level', async ({ page }) => {
    await page.goto('/paths/getting-started/measuring-with-a-multimeter');
    const crumbs = page.getByRole('navigation', { name: 'Breadcrumbs' });
    await expect(crumbs.getByRole('link')).toHaveText(['Paths', 'Getting started']);
    const crumbsBox = await crumbs.boundingBox();
    const titleBox = await page.getByRole('heading', { level: 1 }).boundingBox();
    expect(crumbsBox!.y).toBeLessThan(titleBox!.y);
    await expect(topBar(page).getByRole('navigation', { name: 'Breadcrumbs' })).toHaveCount(0);
    for (const path of ['/paths', '/labs', '/pricing']) {
      await page.goto(path);
      await expect(page.getByRole('navigation', { name: 'Breadcrumbs' }), path).toHaveCount(0);
    }
  });

  test('the footer sits at the bottom of the window on a short page', async ({ page }) => {
    for (const path of ['/pricing', '/no/such/page']) {
      await page.goto(path);
      const box = await page.getByRole('contentinfo').boundingBox();
      expect(box!.y + box!.height, path).toBeGreaterThanOrEqual(799);
    }
  });

  test('the skip link moves focus to the content', async ({ page }) => {
    await page.goto('/labs');
    await page.keyboard.press('Tab');
    const skip = page.getByRole('link', { name: 'Skip to content' });
    await expect(skip).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page.locator('main#main-content')).toBeFocused();
  });

  test('keyboard order runs skip link, logo, sections, then the page', async ({ page }) => {
    await page.goto('/paths');
    const order: string[] = [];
    for (let i = 0; i < 8; i++) {
      await page.keyboard.press('Tab');
      order.push(await page.evaluate(() => (document.activeElement as HTMLElement | null)?.textContent?.trim() ?? ''));
    }
    expect(order.slice(0, 8)).toEqual(['Skip to content', 'HWDOJO', 'Paths', 'Labs', 'Articles', 'Magazine', 'Arsenal', 'Pricing']);
  });
});

test.describe('phone', () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test('the tab bar carries Home, Paths, Labs and Account', async ({ page }) => {
    await page.goto('/labs');
    const navs = page.getByRole('navigation', { name: 'Main' });
    // Only one Main navigation is visible at a time: the tab bar on phones.
    await expect(navs.filter({ visible: true })).toHaveCount(1);
    const tabbar = navs.filter({ visible: true });
    await expect(tabbar.getByRole('link')).toHaveText(['Home', 'Paths', 'Labs', 'Account']);
    await expect(tabbar.getByRole('link', { name: 'Labs' })).toHaveAttribute('aria-current', 'page');
    const box = await tabbar.boundingBox();
    expect(box && box.y + box.height).toBeGreaterThan(800);
  });

  test('the phone masthead keeps the logo, Explore and Account on one row', async ({ page }) => {
    for (const path of templates) {
      await page.goto(path);
      const bar = await topBar(page).boundingBox();
      expect(bar!.height, path).toBeLessThanOrEqual(60);
      await expect(topBar(page).getByRole('navigation', { name: 'Main' }), path).toBeHidden();
    }
  });

  test('the phone masthead opens secondary sections and closes with Escape', async ({ page }) => {
    await page.goto('/silicon-breach');
    const explore = page.getByRole('button', { name: 'Explore hwdojo' });
    const links = page.getByRole('navigation', { name: 'Explore hwdojo' });
    await explore.click();
    await expect(links.getByRole('link')).toHaveText(['Articles', 'Magazine', 'Arsenal', 'Pricing', 'Glossary']);
    await expect(links.getByRole('link', { name: 'Magazine' })).toHaveAttribute('aria-current', 'page');
    await page.keyboard.press('Escape');
    await expect(links).toBeHidden();
    await explore.click();
    await links.getByRole('link', { name: 'Pricing' }).click();
    await expect(page).toHaveURL('/pricing');
  });

  test('policies keep section links on phones', async ({ page }) => {
    await page.goto('/legal/privacy');
    const jump = page.locator('details').filter({ hasText: 'On this page' });
    await jump.locator('summary').click();
    const link = jump.getByRole('link').last();
    const target = await link.getAttribute('href');
    await link.click();
    await expect(page.locator(target!)).toBeInViewport();
  });

  test('the page action moves under the breadcrumbs', async ({ page }) => {
    await page.goto('/labs/swd-dump');
    await expect(topBar(page).getByRole('link', { name: 'Open the Bench' })).toBeHidden();
    const action = page.getByRole('main').getByRole('link', { name: 'Open the Bench' }).first();
    await expect(action).toBeVisible();
    const crumbs = await page.getByRole('navigation', { name: 'Breadcrumbs' }).boundingBox();
    expect((await action.boundingBox())!.y).toBeGreaterThan(crumbs!.y);
  });

  test("a Lesson's outline is a Contents disclosure", async ({ page }) => {
    await page.goto('/paths/getting-started/measuring-with-a-multimeter');
    await expect(page.getByRole('complementary')).toBeHidden();
    const contents = page.getByText('Contents: Getting started');
    await expect(contents).toBeVisible();
    await contents.click();
    await expect(page.getByRole('main').getByRole('link', { name: 'Soldering basics' })).toBeVisible();
    await expect(page.getByRole('main').getByRole('link', { name: 'Measuring with a multimeter' })).toHaveAttribute('aria-current', 'page');
  });

  test('pages do not scroll sideways', async ({ page }) => {
    for (const path of templates) {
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
