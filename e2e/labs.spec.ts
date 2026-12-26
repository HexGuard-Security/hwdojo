import { expect, test } from '@playwright/test';

test('the catalog lists free Labs first and filters by access', async ({ page }) => {
  await page.goto('/labs');
  const main = page.getByRole('main');
  const all = main.getByRole('button', { name: 'All labs', exact: true });
  const free = main.getByRole('button', { name: 'Free', exact: true });
  const pass = main.getByRole('button', { name: 'Pass', exact: true });
  const freeLabs = main.locator('li[data-lab][data-access="free"]');
  const paidLabs = main.locator('li[data-lab][data-access="paid"]');
  await expect(all).toHaveAttribute('aria-pressed', 'true');
  await expect(freeLabs.first()).toBeVisible();
  await expect(paidLabs.first()).toBeVisible();
  await expect(main.locator('li[data-lab][data-access="paid"] ~ li[data-lab][data-access="free"]')).toHaveCount(0);

  await free.click();
  await expect(free).toHaveAttribute('aria-pressed', 'true');
  await expect(all).toHaveAttribute('aria-pressed', 'false');
  await expect(paidLabs.filter({ visible: true })).toHaveCount(0);
  await expect(freeLabs.first()).toBeVisible();

  await pass.click();
  await expect(pass).toHaveAttribute('aria-pressed', 'true');
  await expect(free).toHaveAttribute('aria-pressed', 'false');
  await expect(freeLabs.filter({ visible: true })).toHaveCount(0);
  await expect(paidLabs.first()).toBeVisible();
  await expect(page).toHaveURL(/\baccess=paid\b/);

  await all.click();
  await expect(page).toHaveURL('/labs');
  await expect(freeLabs.first()).toBeVisible();
  await expect(paidLabs.first()).toBeVisible();
});

test('combined filters survive a reload and returning from a Lab overview', async ({ page }) => {
  await page.goto('/labs');
  const main = page.getByRole('main');
  const free = main.getByRole('button', { name: 'Free', exact: true });
  const device = main.getByRole('combobox', { name: 'Device' });
  const duration = main.getByRole('combobox', { name: 'Duration' });
  const search = main.getByRole('searchbox', { name: 'Search labs' });
  const blink = main.locator('[data-lab] a[href="/labs/blink-serial"]');
  const uartCard = main.locator('[data-lab]:has(a[href="/labs/uart-console"])');
  const uart = uartCard.locator('a[href="/labs/uart-console"]');
  const board = await uartCard.getAttribute('data-board');
  if (!board) throw new Error('The UART Lab needs a device ID');

  await free.click();
  await duration.selectOption('15');
  await expect(blink).toBeVisible();
  await expect(uart).toBeHidden();
  await duration.selectOption('30');
  await expect(blink).toBeVisible();
  await expect(uart).toBeVisible();
  await device.selectOption(board);
  await expect(blink).toBeHidden();
  await expect(uart).toBeVisible();
  await search.fill('console');
  await expect.poll(() => Object.fromEntries(new URL(page.url()).searchParams)).toMatchObject({
    q: 'console', device: board, time: '30', access: 'free',
  });
  const filteredUrl = page.url();
  const expectFilters = async () => {
    await expect(page).toHaveURL(filteredUrl);
    await expect(search).toHaveValue('console');
    await expect(device).toHaveValue(board);
    await expect(duration).toHaveValue('30');
    await expect(free).toHaveAttribute('aria-pressed', 'true');
    await expect(uart).toBeVisible();
    await expect(blink).toBeHidden();
  };
  await page.reload();
  await expectFilters();
  await uart.click();
  await expect(page).toHaveURL('/labs/uart-console');
  await page.goBack();
  await expectFilters();
});

test('clearing an empty search restores the entire catalog and resets the URL', async ({ page }) => {
  await page.goto('/labs');
  const main = page.getByRole('main');
  const labs = main.locator('li[data-lab]').filter({ visible: true });
  const search = main.getByRole('searchbox', { name: 'Search labs' });
  const duration = main.getByRole('combobox', { name: 'Duration' });
  await expect(search).toBeVisible();
  const total = await labs.count();
  await main.getByRole('button', { name: 'Pass', exact: true }).click();
  await duration.selectOption('45');
  await search.fill('no-lab-matches-this-query');
  await expect(labs).toHaveCount(0);
  await expect(main.locator('[data-empty]')).toBeVisible();
  await main.getByRole('button', { name: 'Clear filters' }).click();
  await expect(search).toHaveValue('');
  await expect(duration).toHaveValue('');
  await expect(main.getByRole('button', { name: 'All labs', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(labs).toHaveCount(total);
  await expect(main.locator('[data-empty]')).toBeHidden();
  await expect(page).toHaveURL('/labs');
});

test.describe('without JavaScript', () => {
  test.use({ javaScriptEnabled: false });

  test('the first Lab and catalog links still open public overviews, with no inactive filters', async ({ page }) => {
    await page.goto('/labs');
    const main = page.getByRole('main');
    await expect(main.getByRole('searchbox', { name: 'Search labs' })).toHaveCount(0);
    await expect(main.getByRole('combobox', { name: /Device|Duration/ })).toHaveCount(0);
    await expect(main.getByRole('button', { name: 'All labs' })).toHaveCount(0);
    await expect(main.locator('a[href="/labs/blink-serial"]:not([data-lab] a)')).toBeVisible();
    await expect(main.locator('[data-lab] a[href="/labs/blink-serial"]')).toBeVisible();
    await main.locator('[data-lab] a[href="/labs/swd-dump"]').click();
    await expect(page).toHaveURL('/labs/swd-dump');
  });
});

test('every Lab has its own cover, and the title still names the link', async ({ page }) => {
  await page.goto('/labs');
  // The fixture Lab has no cover, as a new Lab won't: it shows its board instead.
  await expect(page.locator('[data-lab="fixture-paid-lab"] .model use')).toHaveAttribute('href', '#preview-hwdojo-cam');
  const cards = page.locator('li[data-lab]:not([data-lab="fixture-paid-lab"])');
  const sources = await cards.evaluateAll((items) => items.map((item) => item.querySelector('img.cover')?.getAttribute('src')));
  expect(sources.length).toBeGreaterThan(0);
  expect(sources).not.toContain(undefined);
  expect(new Set(sources).size).toBe(sources.length);
  // A cover is decoration: the link's name is the Lab's title and nothing else.
  await expect(page.getByRole('link', { name: 'Find and talk to a UART console', exact: true })).toBeVisible();
  for (const card of await cards.all()) {
    await card.scrollIntoViewIfNeeded();
    await expect.poll(() => card.locator('img.cover').evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0);
  }
});

for (const width of [320, 390, 768, 1024, 1440]) {
  test(`cover text stays inside its card at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.goto('/labs');
    await page.evaluate(() => document.fonts.ready);
    await expect(page.locator('li[data-lab]').first()).toBeVisible();
    const spills = await page.locator('li[data-lab]').evaluateAll((items) => items.filter((item) => {
      const card = item.getBoundingClientRect(), top = item.querySelector('.labels')!.getBoundingClientRect();
      const info = item.querySelector('.info')!, box = info.getBoundingClientRect();
      return box.top < top.bottom || box.bottom > card.bottom + 1 || info.scrollWidth > info.clientWidth + 1;
    }).map((item) => (item as HTMLElement).dataset.lab));
    expect(spills).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  });
}

test('the page credits the photographers', async ({ page }) => {
  await page.goto('/labs');
  await page.getByText('Photo credits', { exact: true }).click();
  await expect(page.getByRole('link', { name: 'Daniel Andrade' })).toHaveAttribute('href', /unsplash\.com\/photos\//);
});
