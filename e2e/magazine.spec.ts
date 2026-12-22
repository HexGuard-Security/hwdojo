import { expect, test } from '@playwright/test';
import { needsDatabase, signIn } from './helpers.ts';

const issue = '/silicon-breach';
const pdf = '/api/magazine/2027-01/issue.pdf';

test('the cover and story list are public, with a return to the chosen page after sign-in', async ({ page }) => {
  const requests: string[] = [];
  page.on('request', (request) => {
    if (request.url().includes('pdf.worker') || request.url().endsWith(pdf)) requests.push(request.url());
  });
  await page.goto('/');
  const promo = page.locator('[data-magazine-feature]');
  await promo.getByRole('link', { name: 'Explore the issue' }).last().click();
  await expect(page).toHaveURL(issue);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(/Silicon Breach/i);
  await expect(page.locator('[data-magazine-feature] img')).toHaveJSProperty('naturalWidth', 794);
  await expect(page.locator('[data-story]')).toHaveCount(7);
  await expect(page.locator('[data-member]:visible')).toHaveCount(0);
  await page.locator('[data-story="78"]').click();
  await expect(page).toHaveURL('/sign-in?next=%2Fsilicon-breach%3Fpage%3D78');
  expect(requests).toEqual([]);
});

test('a free account can turn pages and download separately, and loses access on expiry', async ({ page }) => {
  test.skip(needsDatabase, 'needs test Postgres');
  // A short print fixture exercises PDF.js without shipping a copy of the magazine.
  await page.setContent('<p>Cover</p><p style="break-before:page">Inside</p><p style="break-before:page">Page three</p><p style="break-before:page">Back cover</p>');
  const sample = await page.pdf();
  let expired = false;
  let reads = 0;
  await page.route('**' + pdf, async (route) => {
    const probe = route.request().method() === 'HEAD';
    if (!probe) ++reads;
    if (expired) return route.fulfill({ status: 401, body: '' });
    return route.fulfill({ status: 200, contentType: 'application/pdf', headers: {
      'content-disposition': 'attachment; filename="Silicon-Breach-2027-01.pdf"',
      'content-length': String(sample.byteLength), 'cache-control': 'private, no-store',
    }, body: probe ? '' : sample });
  });
  await signIn(page, issue);
  const read = page.getByRole('link', { name: 'Read online' });
  await expect(read).toBeVisible();
  expect(reads).toBe(0);
  await read.click();
  const reader = page.getByRole('dialog', { name: 'Silicon Breach reader' });
  await expect(reader.locator('canvas')).toHaveCount(1);
  await reader.getByRole('button', { name: 'Next page' }).click();
  await expect(reader.locator('canvas')).toHaveCount(2);
  await reader.getByLabel('Page layout').selectOption('1');
  await expect(reader.locator('canvas')).toHaveCount(1);
  await expect(reader.locator('[data-transcript]')).toContainText('Inside');
  await page.keyboard.press('Escape');
  await expect(reader).toBeHidden();
  await expect(read).toBeFocused();
  await expect(page.locator('#magazine-reader canvas')).toHaveCount(0);
  const download = page.waitForEvent('download');
  await page.getByRole('link', { name: 'Download PDF' }).click();
  expect((await download).suggestedFilename()).toBe('Silicon-Breach-2027-01.pdf');
  expired = true;
  await read.click();
  await expect(page.getByRole('link', { name: 'Sign in to read free' })).toBeVisible();
  await expect(reader).toBeHidden();
});

test.describe('a phone without JavaScript', () => {
  test.use({ javaScriptEnabled: false, viewport: { width: 320, height: 720 } });
  test('the cover, sign-in and direct download are available', async ({ page }) => {
    await page.goto(issue);
    await expect(page.locator('noscript a[download]')).toHaveAttribute('href', pdf);
    await expect(page.getByRole('link', { name: 'Sign in to read free' })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
  });
});
