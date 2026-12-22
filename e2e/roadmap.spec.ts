import { expect, test, type Page } from '@playwright/test';
import { needsDatabase, signIn, tabTo } from './helpers.ts';

const firstLesson = '/paths/getting-started/what-is-hardware-hacking';
const progress = '/api/learning/roadmap';
const roadmap = (page: Page) => page.locator('[data-roadmap]');
const start = (page: Page) => page.locator('[data-roadmap-path="getting-started"]');
const resume = (page: Page) => page.locator('a[data-resume]');

function learningRequests(page: Page) {
  const requests: string[] = [];
  page.on('request', (request) => {
    const { pathname } = new URL(request.url());
    if (pathname.startsWith('/api/learning/')) requests.push(pathname);
  });
  return requests;
}

test.describe('phone without JavaScript', () => {
  test.use({ viewport: { width: 360, height: 800 }, hasTouch: true, javaScriptEnabled: false });

  test('a visitor can follow the suggested lesson, browse a path or open a lab directly', async ({ page }) => {
    await page.goto('/paths');
    await expect(page.locator('[data-expand]')).toBeHidden();
    await expect(page.locator('[data-path-search]')).toBeHidden();
    await expect(resume(page)).toHaveAttribute('href', firstLesson);
    await expect(start(page).getByRole('heading', { level: 2 }).getByRole('link')).toHaveAttribute('href', '/paths/getting-started');
    const module = start(page).locator('[data-roadmap-module="first-lab"]');
    await module.locator('summary').tap();
    await expect(module.getByRole('link', { name: /How hwdojo Labs work/ })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
    await module.locator('a[href="/labs/blink-serial"]').tap();
    await expect(page).toHaveURL('/labs/blink-serial');
  });
});

test('visitors can navigate modules by keyboard without requesting personal progress', async ({ page }) => {
  const requests = learningRequests(page);
  await page.goto('/paths');
  await expect(roadmap(page)).toHaveAttribute('data-state', 'visitor');
  await expect(page.locator('[data-roadmap-total]')).toBeEmpty();
  const module = start(page).locator('[data-roadmap-module="your-bench"]');
  const summary = module.locator('summary');
  const lesson = module.locator('a[href="/paths/getting-started/building-a-safe-lab"]');
  await expect(lesson).toBeHidden();
  await tabTo(page, summary);
  await page.keyboard.press('Enter');
  await expect(lesson).toBeVisible();
  await page.keyboard.press('Tab');
  await expect(lesson).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await page.keyboard.press('Space');
  await expect(lesson).toBeHidden();
  const expand = page.getByRole('button', { name: 'Expand all' });
  await expand.click();
  await expect(lesson).toBeVisible();
  await expect(page.locator('[data-roadmap-module]:not([open])')).toHaveCount(0);
  await page.getByRole('button', { name: 'Collapse all' }).click();
  await expect(page.locator('[data-roadmap-module][open]')).toHaveCount(0);
  await expect(expand).toBeVisible();
  expect(requests).toEqual([]);
});

test('search finds module and lesson titles inside collapsed paths and clears an empty result', async ({ page }) => {
  await page.goto('/paths');
  const search = page.locator('[data-path-search]');
  const visible = page.locator('[data-roadmap-path]:visible');
  const total = await visible.count();
  await search.fill('setting up your bench');
  await expect(visible).toHaveCount(1);
  await expect(start(page)).toBeVisible();
  await search.fill('SPI flash basics');
  await expect(visible).toHaveCount(1);
  await expect(visible).toHaveAttribute('data-roadmap-path', 'fixture-firmware');
  await search.fill('no-such-module');
  await expect(visible).toHaveCount(0);
  await page.locator('[data-search-clear]').click();
  await expect(search).toHaveValue('');
  await expect(visible).toHaveCount(total);
});

test.describe('signed-in roadmap', () => {
  test.skip(needsDatabase, 'needs the dev/test Postgres cluster (TEST_DATABASE_URL)');

  test('marking a lesson done advances the next lesson and the required count', async ({ page }) => {
    await signIn(page, firstLesson);
    await page.getByRole('button', { name: 'Mark as Done' }).click();
    await expect(page.getByText('✓ Done')).toBeVisible();
    const requests = learningRequests(page);
    await page.goto('/paths');
    await expect(roadmap(page)).toHaveAttribute('data-state', 'ready');
    expect(requests).toEqual([progress]);
    await expect(start(page)).toHaveAttribute('data-state', 'in-progress');
    await expect(start(page).locator('progress')).toHaveJSProperty('max', 8);
    await expect(start(page).locator('progress')).toHaveJSProperty('value', 1);
    const welcome = start(page).locator('[data-roadmap-module="welcome"]');
    await expect(welcome).toHaveAttribute('data-state', 'in-progress');
    await expect(page.locator('[data-roadmap-module][data-next]')).toHaveAttribute('data-roadmap-module', 'welcome');
    await expect(welcome.locator('[data-roadmap-item="lesson:what-is-hardware-hacking"]')).toHaveAttribute('data-state', 'complete');
    await expect(page.locator('[data-roadmap-item][data-next]')).toHaveAttribute('href', '/paths/getting-started/legal-and-ethics');
    await expect(page.locator('[data-resume-title]')).toHaveText('Legal and ethical ground rules');
    await resume(page).click();
    await expect(page).toHaveURL('/paths/getting-started/legal-and-ethics');
  });

  test('the most recent lesson breaks a tie between active paths', async ({ page }) => {
    await signIn(page, '/legal/terms');
    const requests = learningRequests(page);
    await page.route(progress, (route) => route.fulfill({ json: { recent: 'wired-interfaces', items: [
      { kind: 'lesson', path: 'getting-started', slug: 'what-is-hardware-hacking', state: 'in-progress' },
      { kind: 'lesson', path: 'wired-interfaces', slug: 'uart-consoles', state: 'in-progress' },
    ] } }));
    await page.goto('/paths');
    await expect(roadmap(page)).toHaveAttribute('data-state', 'ready');
    expect(requests).toEqual([progress]);
    await expect(resume(page)).toHaveAttribute('href', '/paths/wired-interfaces/uart-consoles');
    await expect(page.locator('[data-roadmap-module][data-next]')).toHaveAttribute('data-roadmap-module', 'uart');
  });

  test('finishing the required work advances to the next path even with an optional lesson left', async ({ page }) => {
    await signIn(page);
    const lessons = ['what-is-hardware-hacking', 'legal-and-ethics', 'building-a-safe-lab', 'essential-tools',
      'measuring-with-a-multimeter', 'logic-analyzers-and-adapters', 'how-labs-work'];
    await page.route(progress, (route) => route.fulfill({ json: { recent: 'getting-started', items: [
      ...lessons.map((slug) => ({ kind: 'lesson', path: 'getting-started', slug, state: 'complete' })),
      { kind: 'lab', path: '', slug: 'blink-serial', state: 'complete' },
    ] } }));
    await page.goto('/paths');
    await expect(start(page)).toHaveAttribute('data-state', 'complete');
    await expect(start(page).locator('[data-roadmap-module="your-bench"]')).toHaveAttribute('data-state', 'complete');
    await expect(start(page).locator('[data-roadmap-item="lesson:soldering-basics"]')).toHaveAttribute('data-state', 'not-started');
    const review = start(page).locator('a[data-path-next]');
    await expect(review).toHaveAttribute('href', '/paths/getting-started');
    await expect(review).toContainText('Review');
    await expect(page.locator('[data-roadmap-total]')).toHaveText(/1 of \d+ paths complete/);
    await expect(resume(page)).toHaveAttribute('href', '/paths/wired-interfaces/uart-consoles');
  });

  test('a failed request keeps public links usable and retry resumes the actual active path', async ({ page }) => {
    await signIn(page);
    // A lab record is shared across paths, but only paths containing that lab have started.
    await page.route(progress, (route) => route.fulfill({ json: { recent: null, items: [
      { kind: 'lab', path: '', slug: 'uart-console', state: 'in-progress' },
    ] } }));
    await page.route(progress, (route) => route.fulfill({ status: 503, body: '{}' }), { times: 1 });
    await page.goto('/paths');
    await expect(roadmap(page)).toHaveAttribute('data-state', 'failed');
    await expect(page.locator('[data-roadmap-total]')).toBeEmpty();
    await expect(start(page).locator('[data-tally]')).toBeEmpty();
    await expect(start(page).getByRole('heading', { level: 2 }).getByRole('link')).toBeVisible();
    const retry = page.locator('[data-roadmap-retry]');
    await retry.click();
    await expect(retry).toBeHidden();
    await expect(roadmap(page)).toHaveAttribute('data-state', 'ready');
    await expect(start(page)).toHaveAttribute('data-state', 'not-started');
    await expect(page.locator('[data-roadmap-path="wired-interfaces"]')).toHaveAttribute('data-state', 'in-progress');
    await expect(resume(page)).toHaveAttribute('href', '/paths/wired-interfaces/uart-consoles');
  });
});
