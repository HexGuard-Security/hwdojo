import { expect, test } from '@playwright/test';

// These run against the `test` content set, which includes the Fixture content.

test.describe('Paths catalogue', () => {
  test('shows every Path as a card, with no Level filter', async ({ page }) => {
    await page.goto('/paths');
    await expect(page.getByRole('heading', { level: 1, name: 'Paths' })).toBeVisible();
    await expect(page.getByRole('link', { name: /Fixture Firmware Extraction/ })).toHaveAttribute('href', '/paths/fixture-firmware');
    await expect(page.getByRole('link', { name: /Fixture Fault Injection/ })).toBeVisible();
    await expect(page.getByRole('navigation', { name: 'Filter by Level' })).toHaveCount(0);
    await expect(page.getByRole('heading', { level: 2, name: /Fixture Fault Injection/ })).toBeVisible();
  });
});

test.describe('Path page', () => {
  test('lists each Module with its Items, marking optional and Draft Items', async ({ page }) => {
    await page.goto('/paths/fixture-firmware');
    await expect(page.getByRole('heading', { level: 1 })).toContainText('Fixture Firmware Extraction');
    const finding = page.getByRole('region', { name: 'Module 1: Finding firmware' });
    await expect(finding.getByRole('link')).toHaveText([/Where firmware lives/, /Reading a datasheet/, /Draft notes.*Draft/]);
    const dumping = page.getByRole('region', { name: 'Module 2: Dumping' });
    await expect(dumping.getByRole('link', { name: /Soldering \(optional\)/ })).toContainText('Optional');
    await expect(page.getByRole('link', { name: /Old tools/ })).toHaveCount(0);
  });
});

test.describe('Lesson page', () => {
  test.use({ viewport: { width: 1280, height: 900 } });

  test('shows the Path outline, rendered content and previous/next', async ({ page }) => {
    await page.goto('/paths/fixture-firmware/where-firmware-lives');
    const outline = page.getByRole('navigation', { name: 'Fixture Firmware Extraction' });
    await expect(outline.getByRole('link', { name: /Where firmware lives/ })).toHaveAttribute('aria-current', 'page');
    await expect(outline.getByRole('link', { name: /SPI flash basics/ })).toBeVisible();

    const article = page.getByRole('article');
    await expect(article.getByRole('note').first()).toContainText('Always identify the chip');
    await expect(article.locator('kbd')).toHaveText('Ctrl+F');
    await expect(article.getByRole('img', { name: /8-pin chip outline/ })).toBeVisible();
    await expect(article.getByRole('link', { name: 'the datasheet Lesson' })).toHaveAttribute('href', '/paths/fixture-firmware/reading-a-datasheet');

    const pager = page.getByRole('navigation', { name: 'Lessons in this Path' });
    await expect(pager.getByRole('link', { name: /^Next\s*Reading a datasheet$/ })).toBeVisible();
  });

  test('serves optimised images with immutable caching', async ({ page }) => {
    const media: { url: string; cache: string | null; status: number }[] = [];
    page.on('response', (r) => {
      if (r.url().includes('/media/')) media.push({ url: r.url(), cache: r.headers()['cache-control'] ?? null, status: r.status() });
    });
    await page.goto('/paths/fixture-firmware/where-firmware-lives');
    const photo = page.getByRole('img', { name: /green rectangle/ });
    await photo.scrollIntoViewIfNeeded();
    await expect(photo).toHaveJSProperty('complete', true);
    expect(await photo.evaluate((img: HTMLImageElement) => img.currentSrc)).toMatch(/\/media\/\w{12}-\d+\.avif$/);
    expect(media.length).toBeGreaterThan(0);
    for (const m of media) {
      expect(m.status, m.url).toBe(200);
      expect(m.cache, m.url).toBe('public, max-age=31536000, immutable');
    }
  });

  test('a Retired Lesson is still readable, with a banner', async ({ page }) => {
    const response = await page.goto('/paths/fixture-firmware/old-tools');
    expect(response?.status()).toBe(200);
    await expect(page.getByRole('note')).toContainText('This Lesson is retired');
  });

  test('an unknown Lesson is a 404', async ({ page }) => {
    const response = await page.goto('/paths/fixture-firmware/no-such-lesson');
    expect(response?.status()).toBe(404);
  });
});

for (const width of [320, 768, 1440]) {
  test(`Path and Lesson covers keep their words inside at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    for (const path of ['/paths', '/paths/getting-started', '/paths/fixture-firmware', '/paths/getting-started/measuring-with-a-multimeter']) {
      await page.goto(path);
      await page.evaluate(() => document.fonts.ready);
      const title = page.getByRole('heading', { level: 1 });
      expect(await title.evaluate((h1) => h1.scrollWidth - h1.clientWidth), path).toBeLessThanOrEqual(1);
      const tag = (await page.locator('main .mag-tag').first().boundingBox())!;
      expect((await title.boundingBox())!.y, path).toBeGreaterThanOrEqual(tag.y + tag.height);
      expect(await page.evaluate(() => document.documentElement.scrollWidth), path).toBeLessThanOrEqual(width);
    }
  });
}
