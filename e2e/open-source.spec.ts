import { expect, test } from '@playwright/test';

test('a late licence cannot replace the licence in the next dialog', async ({ page }) => {
  await page.goto('/open-source');
  const cards = page.locator('[data-notice-open]');
  const first = cards.nth(0);
  const second = cards.nth(1);
  const firstUrl = await first.evaluate((a: HTMLAnchorElement) => a.href);
  const secondUrl = await second.evaluate((a: HTMLAnchorElement) => a.href);
  const name = await second.getAttribute('data-title');
  if (!name) throw new Error('Missing component title');

  // Wait for the page to consume the late response before checking the dialog.
  await page.evaluate((url) => {
    const read = Response.prototype.text;
    Response.prototype.text = async function () {
      const body = await read.call(this);
      if (this.url === url) document.documentElement.dataset.firstRead = 'yes';
      return body;
    };
  }, firstUrl);
  const release = Promise.withResolvers<void>();
  await page.route(firstUrl, async (route) => {
    await release.promise;
    await route.fulfill({ body: 'First synthetic licence' });
  });
  await page.route(secondUrl, (route) => route.fulfill({ body: 'Second synthetic licence' }));

  const started = page.waitForRequest(firstUrl);
  await first.click();
  await started;
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('button', { name: 'Close' }).click();
  await second.click();
  await expect(dialog).toContainText('Second synthetic licence');
  release.resolve();
  await expect(page.locator('html')).toHaveAttribute('data-first-read', 'yes');
  await expect(dialog).toHaveAccessibleName(name);
  await expect(dialog.locator('[data-notice-text]')).toHaveText('Second synthetic licence');
});

for (const failure of ['request', 'body']) {
  test(`a failed licence ${failure} shows the fallback message`, async ({ page }) => {
    await page.goto('/open-source');
    const card = page.locator('[data-notice-open]').first();
    const url = await card.evaluate((a: HTMLAnchorElement) => a.href);
    if (failure === 'request') {
      await page.route(url, (route) => route.abort());
    } else {
      await page.route(url, (route) => route.fulfill({ body: 'Synthetic licence' }));
      await page.evaluate((url) => {
        const read = Response.prototype.text;
        Response.prototype.text = function () {
          return this.url === url ? Promise.reject(new TypeError('Body interrupted')) : read.call(this);
        };
      }, url);
    }
    await card.click();
    await expect(page.getByRole('dialog')).toContainText('Couldn’t load the licence. Open it as text instead.');
  });
}
