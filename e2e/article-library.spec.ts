import { expect, test, type Page } from '@playwright/test';

const article = '/articles/reading-uart-banners';
const card = (page: Page) => page.locator('[data-article-card]').filter({ has: page.locator(`a[href="${article}"]`) });
const link = (page: Page) => card(page).getByRole('link', { name: /Reading UART boot banners/ });
const bookmark = 'button[data-save-article="reading-uart-banners"]';

test('author search, topic and sort survive reloading and returning from an article', async ({ page }) => {
  await page.goto('/articles');
  const search = page.locator('input[data-article-search]');
  const sort = page.locator('select[data-article-sort]');
  const topic = page.locator('[data-topic-filter="general"]');
  await search.fill('fixture author');
  await topic.click();
  await sort.selectOption('shortest');
  await expect.poll(() => Object.fromEntries(new URL(page.url()).searchParams)).toEqual({
    q: 'fixture author', topic: 'general', sort: 'shortest',
  });
  const filtered = page.url();
  const expectResults = async () => {
    await expect(page).toHaveURL(filtered);
    await expect(search).toHaveValue('fixture author');
    await expect(topic).toHaveAttribute('aria-pressed', 'true');
    await expect(sort).toHaveValue('shortest');
    await expect(link(page)).toBeVisible();
    await expect(page.locator('[data-article-empty]')).toBeHidden();
  };
  await page.reload();
  await expectResults();
  await link(page).click();
  await expect(page).toHaveURL(article);
  await page.goBack();
  await expectResults();
});

test('a search with no results can be cleared along with every filter in the URL', async ({ page }) => {
  await page.goto('/articles?q=no-such-title&topic=general&sort=shortest');
  const search = page.locator('input[data-article-search]');
  const empty = page.locator('[data-article-empty]');
  await expect(search).toHaveValue('no-such-title');
  await expect(empty).toBeVisible();
  await expect(page.locator('[data-article-card]:visible')).toHaveCount(0);
  await page.locator('button[data-saved-filter]').click();
  await expect(page).toHaveURL(/[?&]saved=1(?:&|$)/);
  await empty.locator('[data-article-reset]').click();
  await expect(page).toHaveURL('/articles');
  await expect(search).toHaveValue('');
  await expect(page.locator('select[data-article-sort]')).toHaveValue('newest');
  await expect(page.locator('[data-topic-filter=""]')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('button[data-saved-filter]')).toHaveAttribute('aria-pressed', 'false');
  await expect(empty).toBeHidden();
  await expect(link(page)).toBeVisible();
});

test.describe('phone article library', () => {
  test.use({ viewport: { width: 360, height: 800 }, hasTouch: true });

  test('a visitor can save a card, open it from Saved and remove it in the reader', async ({ page }) => {
    await page.goto('/articles');
    const save = card(page).locator(bookmark);
    const saved = page.locator('button[data-saved-filter]');
    await expect(save).toHaveAttribute('aria-pressed', 'false');
    await save.tap();
    await expect(save).toHaveAttribute('aria-pressed', 'true');
    await expect(page).toHaveURL('/articles');
    await saved.tap();
    await expect(page).toHaveURL(/[?&]saved=1(?:&|$)/);
    await page.reload();
    await expect(saved).toHaveAttribute('aria-pressed', 'true');
    await expect(save).toHaveAttribute('aria-pressed', 'true');
    await expect(link(page)).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);

    await link(page).tap();
    await expect(page).toHaveURL(article);
    const readerSave = page.locator(bookmark);
    await expect(readerSave).toHaveAttribute('aria-pressed', 'true');
    await readerSave.tap();
    await expect(readerSave).toHaveAttribute('aria-pressed', 'false');
    await page.goBack();
    await expect(saved).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('[data-article-empty]')).toBeVisible();
    await expect(card(page)).toBeHidden();
    await saved.tap();
    await page.reload();
    await expect(save).toHaveAttribute('aria-pressed', 'false');
    await expect(link(page)).toBeVisible();
  });
});

test.describe('articles without JavaScript', () => {
  test.use({ javaScriptEnabled: false });

  test('the article link works and controls that require scripts stay hidden', async ({ page }) => {
    await page.goto('/articles');
    await expect(link(page)).toBeVisible();
    await expect(page.locator('input[data-article-search]')).toBeHidden();
    await expect(page.locator('select[data-article-sort]')).toBeHidden();
    await expect(page.locator('[data-topic-filter]:visible')).toHaveCount(0);
    await expect(page.locator('button[data-saved-filter]')).toBeHidden();
    await expect(page.locator(`${bookmark}:visible`)).toHaveCount(0);
    await link(page).click();
    await expect(page).toHaveURL(article);
    await expect(page.getByRole('heading', { level: 1, name: 'Reading UART boot banners' })).toBeVisible();
    await expect(page.locator(bookmark)).toBeHidden();
  });
});
