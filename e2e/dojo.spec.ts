import { expect, test, type Page } from '@playwright/test';
import { needsDatabase, signIn } from './helpers.ts';

const dojo = '/my-dojo';
const snapshot = '**/api/learning/dojo';
const first = '/paths/getting-started/what-is-hardware-hacking';
const reading = '/paths/getting-started/legal-and-ethics';
const resume = '/labs/blink-serial/bench#resume';

async function returningLearner(page: Page) {
  await page.route('**/api/auth/get-session', (route) => route.fulfill({ json: {
    user: { id: 'ada', name: 'Ada Lovelace', email: 'ada@example.com', termsVersion: '2026-01-01' },
  } }));
  const daysAgo = (n: number) => new Date(Date.now() - n * 86400000).toISOString();
  const lesson = daysAgo(9);
  const lab = daysAgo(5);
  const current = daysAgo(2);
  const oldest = daysAgo(120);
  await page.route(snapshot, (route) => route.fulfill({ json: {
    hasPass: false,
    cohort: { rank: 2, total: 9 },
    events: [oldest, lesson, lab, lab, current],
    items: [
      { kind: 'lab', path: '', slug: 'swd-dump', accessible: false, met: [],
        state: 'in-progress', updatedAt: daysAgo(1), completedAt: null },
      { kind: 'lesson', path: 'getting-started', slug: 'legal-and-ethics', accessible: true, met: [],
        state: 'in-progress', updatedAt: current, completedAt: null },
      { kind: 'lab', path: '', slug: 'uart-console', accessible: true, met: [],
        state: 'complete', updatedAt: lab, completedAt: lab },
      { kind: 'lesson', path: 'getting-started', slug: 'what-is-hardware-hacking', accessible: true, met: [],
        state: 'complete', updatedAt: lesson, completedAt: lesson },
    ],
  } }));
}

test('visitors return through sign-in without fetching a private snapshot', async ({ page }) => {
  let requests = 0;
  await page.route(snapshot, (route) => {
    requests++;
    return route.fulfill({ status: 401 });
  });
  await page.goto(dojo);
  await expect(page).toHaveURL('/sign-in?next=%2Fmy-dojo');
  expect(requests).toBe(0);
});

test('returning to a tab after signing out conceals the previous dashboard', async ({ page }) => {
  await returningLearner(page);
  await page.goto(dojo);
  await expect(page.locator('[data-dashboard]')).toBeVisible();
  await page.route('**/api/auth/get-session', (route) => route.fulfill({ body: 'null', contentType: 'application/json' }));
  await page.evaluate(() => {
    Object.defineProperty(document, 'hidden', { value: true, configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await expect(page.locator('[data-dashboard]')).toBeHidden();
  await page.evaluate(() => {
    Object.defineProperty(document, 'hidden', { value: false, configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await expect(page).toHaveURL('/sign-in?next=%2Fmy-dojo');
});

test('the last reading section survives navigation back to My Dojo', async ({ page }) => {
  test.skip(needsDatabase, 'needs the dev/test Postgres cluster (TEST_DATABASE_URL)');
  await signIn(page, dojo);
  const opened = page.waitForResponse((response) => response.url().endsWith('/what-is-hardware-hacking/open'));
  await page.locator('[data-continue]').click();
  expect((await opened).ok()).toBe(true);
  const section = page.locator('[data-toc]:visible a').nth(1);
  await section.click();
  await expect(section).toHaveAttribute('aria-current', 'true');
  const fragment = await section.evaluate((a) => (a as HTMLAnchorElement).hash);
  expect(fragment).toMatch(/^#.+/);
  await page.goto(dojo);
  await expect(page.locator('[data-continue]')).toHaveAttribute('href', first + fragment);
});

test('a new learner starts at the first lesson and can return to a saved bench step', async ({ page }) => {
  test.skip(needsDatabase, 'needs the dev/test Postgres cluster (TEST_DATABASE_URL)');
  await signIn(page, dojo);
  const board = page.locator('[data-dashboard]');
  await expect(board).toBeVisible();
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', /noindex/);
  await expect(board.locator('[data-plan]')).toHaveText('Free account');
  await expect(board.locator('[data-continue]')).toHaveAttribute('href', first);
  await expect(board.locator('[data-active-days]')).toHaveText('0 active days');
  await expect(board.locator('[data-rank]')).toBeEmpty();
  await board.locator('[data-mode]').selectOption('review');
  await expect(board.locator('[data-empty]')).toBeVisible();
  await expect(board.locator('[data-picks] li')).toHaveCount(0);

  const saved = await page.request.post('/api/labs/blink-serial/steps/watch-the-led/met', {
    headers: { origin: new URL(page.url()).origin }, data: {},
  });
  expect(saved.ok()).toBe(true);
  await page.reload();
  await expect(board.locator('[data-continue]')).toHaveAttribute('href', resume);
  await expect(board.locator('[data-bench-action]')).toHaveAttribute('href', resume);
  await expect(board.locator('[data-step-title]')).toHaveText('Read the serial console');
  await expect(board.locator('[data-percent]')).toHaveText('0%');
  await expect(board.locator('[data-no-awards]')).toBeVisible();
  await board.locator('[data-continue]').click();
  await expect(page).toHaveURL(resume);
  await expect(page.locator('[data-step][aria-current="step"]')).toHaveAttribute('data-step', 'read-the-serial-console');
});

test('the dashboard resumes an accessible lesson and filters skills, suggestions and benches', async ({ page }) => {
  await returningLearner(page);
  await page.addInitScript((url) => localStorage.setItem('hwdojo.section.v1:ada:' + url, '#permission'), reading);
  await page.goto(dojo);
  const board = page.locator('[data-dashboard]');
  await expect(board).toBeVisible();
  await expect(board.locator('[data-welcome]')).toHaveText('Welcome back, Ada');
  await expect(board.locator('[data-continue]')).toHaveAttribute('href', reading + '#permission');
  await expect(board.locator('[data-required]')).toHaveText(/^2 of \d+ required items$/);
  await expect(board.locator('[data-earned] li span')).toHaveText(['First verified lab', 'First lesson']);
  await expect(board.locator('[data-rank]')).toHaveText('#2 of 9');
  await expect(board.locator('[data-area="basics"]')).toHaveAttribute('aria-pressed', 'true');
  const interfaces = board.locator('[data-area="interfaces"]');
  await interfaces.click();
  await expect(interfaces).toHaveAttribute('aria-pressed', 'true');
  await expect(board.locator('[data-axis="interfaces"]')).toHaveClass(/selected/);
  await expect(board.locator('[data-skill-link]')).toHaveAttribute('href', '/paths/wired-interfaces/uart-consoles');

  const mode = board.locator('[data-mode]');
  const picks = board.locator('[data-picks] a');
  await expect(board.locator('[data-picks] a[href*="legal-and-ethics"]')).toHaveCount(0);
  await mode.selectOption('short');
  await expect(picks.first()).toHaveAttribute('href', reading + '#permission');
  for (const row of await picks.all()) await expect(row).toContainText(/ · (?:[1-9]|1[0-5]) min/);
  await mode.selectOption('practice');
  await expect(picks).toHaveCount(1);
  await expect(picks).toHaveAttribute('href', '/labs/blink-serial');
  await mode.selectOption('review');
  await expect(picks).toHaveCount(2);
  await expect(picks.first()).toHaveAttribute('href', '/labs/uart-console');
  await expect(picks.last()).toHaveAttribute('href', first);
  const picker = board.locator('[data-bench-picker]');
  await expect(picker.locator('option[value="swd-dump"]')).toHaveCount(0);
  await picker.selectOption('uart-console');
  await expect(board.locator('[data-bench-action]')).toHaveAttribute('href', '/labs/uart-console/bench');
  await expect(board.locator('[data-dojo-workbench]')).toHaveAttribute('data-complete', '');
});

test('a failed snapshot shows a retry, never an empty learner profile', async ({ page }) => {
  await returningLearner(page);
  await page.route(snapshot, (route) => route.fulfill({ status: 503 }), { times: 1 });
  await page.goto(dojo);
  const error = page.locator('[data-dojo] [data-error]');
  await expect(error).toBeVisible();
  await expect(page.locator('[data-dashboard]')).toBeHidden();
  await error.locator('[data-retry]').click();
  await expect(page.locator('[data-dashboard]')).toBeVisible();
  await expect(error).toBeHidden();
  await expect(page.locator('[data-rank]')).toHaveText('#2 of 9');
});

test.describe('phone dashboard', () => {
  test.use({ viewport: { width: 360, height: 800 }, hasTouch: true });

  test('activity dates are inspectable and the reading list follows other tabs', async ({ page }) => {
    await returningLearner(page);
    await page.addInitScript(() => localStorage.setItem('hwdojo.articles.saved.v1',
      JSON.stringify(['reading-uart-banners', 'draft-article', 'missing'])));
    await page.goto(dojo);
    const board = page.locator('[data-dashboard]');
    await expect(board).toBeVisible();
    await expect(board.locator('[data-active-days]')).toHaveText('3 active days');
    const days = board.locator('[data-activity-weeks] button');
    const visited = board.locator('[data-activity-weeks] button[data-count="1"]');
    await expect(visited).toHaveCount(3);
    await visited.first().tap();
    await expect(visited.first()).toHaveAttribute('aria-pressed', 'true');
    await expect(board.locator('[data-activity-count]')).toHaveText('1 saved update');
    await visited.first().press('Home');
    await expect(days.first()).toBeFocused();
    await page.keyboard.press('End');
    await expect(days.last()).toBeFocused();
    await expect(board.locator('[data-activity-date]')).toHaveText('Today');
    await expect(board.locator('[data-saved-list] li:visible a')).toHaveAttribute('href', '/articles/reading-uart-banners');
    await expect(board.locator('[data-view-saved]')).toHaveAttribute('href', '/articles?saved=1');
    await expect(board.locator('a[href="/silicon-breach?page=78"]')).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
    const library = await page.context().newPage();
    await library.goto('/articles');
    await library.evaluate(() => localStorage.removeItem('hwdojo.articles.saved.v1'));
    await expect(board.locator('[data-empty-shelf]')).toBeVisible();
    await expect(board.locator('[data-view-saved]')).toBeHidden();
  });
});
