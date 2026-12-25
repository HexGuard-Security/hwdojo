import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';

test('a Lesson has an absolute canonical URL, its own OG image, breadcrumbs and a LearningResource', async ({ page, request }) => {
  await page.goto('/paths/fixture-firmware/reading-a-datasheet');
  await expect(page.locator('link[rel="canonical"]')).toHaveAttribute('href', 'https://hwdojo.com/paths/fixture-firmware/reading-a-datasheet');
  await expect(page.locator('meta[property="og:image"]')).toHaveAttribute('content', 'https://hwdojo.com/og/paths/fixture-firmware/reading-a-datasheet.png');
  const types = (await page.locator('script[type="application/ld+json"]').allTextContents()).map((s) => (JSON.parse(s) as { '@type': string })['@type']);
  expect(types).toEqual(['BreadcrumbList', 'LearningResource']);
  await expect(page.getByText(/\d+ min read/)).toBeVisible();

  const og = await request.get('/og/paths/fixture-firmware/reading-a-datasheet.png');
  expect(og.headers()['content-type']).toBe('image/png');
  expect((await og.body()).subarray(1, 4).toString()).toBe('PNG');
});

test('a Path is a Course and the landing page names the Organization and WebSite', async ({ page }) => {
  await page.goto('/paths/fixture-firmware');
  const course = (await page.locator('script[type="application/ld+json"]').allTextContents()).map((s) => JSON.parse(s) as Record<string, unknown>).find((d) => d['@type'] === 'Course');
  expect(course).toMatchObject({ isAccessibleForFree: true, educationalLevel: 'Certified Hardware Hacker', url: 'https://hwdojo.com/paths/fixture-firmware' });
  await page.goto('/');
  const types = (await page.locator('script[type="application/ld+json"]').allTextContents()).map((s) => (JSON.parse(s) as { '@type': string })['@type']);
  expect(types).toEqual(['Organization', 'WebSite']);
});

for (const [slug, source, access] of [
  ['blink-serial', '../content/labs/blink-serial/lab.md', 'free'],
  ['fixture-paid-lab', '../content/fixtures/labs/fixture-paid-lab/lab.md', 'paid'],
] as const) {
  test(`the ${access} Lab ${slug} says whether it is free and what it teaches in its LearningResource`, async ({ page }) => {
    expect(readFileSync(new URL(source, import.meta.url), 'utf8')).toMatch(new RegExp(`^access: ${access}$`, 'm'));
    await page.goto(`/labs/${slug}`);
    const lab = (await page.locator('script[type="application/ld+json"]').allTextContents()).map((s) => JSON.parse(s) as Record<string, unknown>).find((d) => d['@type'] === 'LearningResource');
    expect(lab).toMatchObject({ learningResourceType: 'Lab', url: `https://hwdojo.com/labs/${slug}`, isAccessibleForFree: access === 'free' });
    // The same as a reader sees: the Free or Pass label, and the "what you'll learn" list.
    await expect(page.locator('.facts .access')).toHaveText(access === 'free' ? 'Free' : 'Pass');
    const outcomes = (await page.locator('.outcomes li').allTextContents()).map((s) => s.trim());
    expect(outcomes.length).toBeGreaterThan(0);
    expect(lab?.teaches).toEqual(outcomes);
  });
}

test('Retired pages are noindex and, like Drafts, stay out of the sitemap', async ({ page, request }) => {
  await page.goto('/paths/fixture-firmware/old-tools');
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', 'noindex');
  const sitemap = await (await request.get('/sitemap.xml')).text();
  expect(sitemap).toContain('<loc>https://hwdojo.com/paths/fixture-firmware/reading-a-datasheet</loc>');
  expect(sitemap).not.toContain('old-tools');
  expect(sitemap).not.toContain('draft-notes');
});

test('trailing slashes and capitals redirect to the one URL', async ({ request }) => {
  const res = await request.get('/Paths/Fixture-Firmware/', { maxRedirects: 0 });
  expect(res.status()).toBe(301);
  expect(res.headers().location).toBe('/paths/fixture-firmware');
});

for (const [page_, image] of [
  ['/', '/og/site.png'],
  ['/paths/fixture-firmware', '/og/paths/fixture-firmware.png'],
  ['/labs/blink-serial', '/og/labs/blink-serial.png'],
] as const) {
  test(`${page_} points its Open Graph and Twitter tags at its own 1200×630 Mat card`, async ({ page, request }) => {
    await page.goto(page_);
    await expect(page.locator('meta[property="og:image"]')).toHaveAttribute('content', `https://hwdojo.com${image}`);
    await expect(page.locator('meta[name="twitter:image"]')).toHaveAttribute('content', `https://hwdojo.com${image}`);
    await expect(page.locator('meta[name="twitter:card"]')).toHaveAttribute('content', 'summary_large_image');
    const png = await (await request.get(image)).body();
    expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([1200, 630]);
  });
}
