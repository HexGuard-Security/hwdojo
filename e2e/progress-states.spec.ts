import { expect, test, type Page } from '@playwright/test';
import { signIn } from './helpers.ts';

// Progress while loading and when it fails (spec #95, ticket #100).
const PATH = '/paths/getting-started';
const PROGRESS = '**/api/learning/progress**';
const meter = (page: Page) => page.locator('[data-path-meter]');

/** Records the meter's states and the layout shift on the page from the start. */
async function watch(page: Page) {
  await page.addInitScript(() => {
    const w = window as unknown as { __meterStates: string[]; __cls: number };
    w.__meterStates = [];
    w.__cls = 0;
    new PerformanceObserver((list) => {
      for (const e of list.getEntries() as (PerformanceEntry & { value: number; hadRecentInput: boolean })[]) if (!e.hadRecentInput) w.__cls += e.value;
    }).observe({ type: 'layout-shift', buffered: true });
    new MutationObserver(() => {
      const state = document.querySelector<HTMLElement>('[data-path-meter]')?.dataset.state;
      if (state && w.__meterStates.at(-1) !== state) w.__meterStates.push(state);
    }).observe(document, { subtree: true, attributes: true, attributeFilter: ['data-state'] });
  });
}
const states = (page: Page) => page.evaluate(() => (window as unknown as { __meterStates: string[] }).__meterStates);
const cls = (page: Page) => page.evaluate(() => (window as unknown as { __cls: number }).__cls);

test('slow Progress shows placeholders after 300 ms, then the meter, with nothing shifting', async ({ page }) => {
  await signIn(page, '/');
  await watch(page);
  let release!: () => void;
  const held = new Promise<void>((r) => (release = r));
  await page.route(PROGRESS, async (route) => {
    await held;
    await route.continue();
  });
  await page.goto(PATH);
  await expect(meter(page)).toHaveAttribute('data-state', 'loading');
  await expect(page.getByText(/required Items complete/)).toHaveCount(0);
  const before = await meter(page).boundingBox();
  release();
  await expect(page.getByText('0 of 8 required Items complete')).toBeVisible();
  expect(await meter(page).boundingBox()).toEqual(before);
  expect(await cls(page)).toBeLessThan(0.01);
});

test('fast Progress never flashes a placeholder', async ({ page }) => {
  await signIn(page, '/');
  await watch(page);
  await page.goto(PATH);
  await expect(page.getByText('0 of 8 required Items complete')).toBeVisible();
  expect(await states(page)).not.toContain('loading');
});

test('failed Progress says so with Try Again, keeps Items usable, and recovers', async ({ page }) => {
  await signIn(page, '/');
  await page.route(PROGRESS, (route) => route.fulfill({ status: 500, body: '{}' }));
  await page.goto(PATH);
  await expect(page.getByRole('alert')).toContainText('Couldn’t load your Progress.');
  await expect(page.getByText(/required Items complete/)).toHaveCount(0);
  await expect(page.getByRole('link', { name: /What hardware hacking is/ })).toHaveAttribute('href', '/paths/getting-started/what-is-hardware-hacking');

  await page.unroute(PROGRESS);
  await page.getByRole('button', { name: 'Try Again' }).click();
  await expect(page.getByText('0 of 8 required Items complete')).toBeVisible();
  await expect(page.getByRole('alert')).toBeHidden();
});

test('a Visitor sees a sign-in line in the meter and a Start action on the first Item', async ({ page }) => {
  await page.goto(PATH);
  await expect(meter(page)).toHaveAttribute('data-state', 'visitor');
  await expect(meter(page).getByRole('link', { name: 'Sign in to track your Progress.' })).toBeVisible();
  await expect(page.getByRole('main').getByRole('link', { name: 'Start', exact: true })).toHaveAttribute('href', '/paths/getting-started/what-is-hardware-hacking');
});

test('a Lesson whose saved answers fail to load still lets the Learner answer the Checkpoint', async ({ page }) => {
  await signIn(page, '/');
  await page.route('**/api/learning/checkpoints/**', (route) => (route.request().method() === 'GET' ? route.fulfill({ status: 500, body: '{}' }) : route.continue()));
  await page.goto('/paths/getting-started/legal-and-ethics');
  const checkpoint = page.getByRole('region', { name: 'Checkpoint' });
  await expect(checkpoint.getByRole('alert')).toContainText('Couldn’t load your Progress.');
  await expect(checkpoint.getByRole('button', { name: 'Check Answers' })).toBeEnabled();
});

test('a failed session check never tells a signed-in Learner to sign in, and Try Again recovers', async ({ page }) => {
  const SESSION = '**/api/auth/get-session';
  await signIn(page, '/');
  await page.route(SESSION, (route) => route.fulfill({ status: 500, body: '{}' }));
  await page.goto('/paths/getting-started/legal-and-ethics');
  const checkpoint = page.getByRole('region', { name: 'Checkpoint' });
  const check = checkpoint.getByRole('button', { name: 'Check Answers' });
  const prompt = checkpoint.getByText('Sign in to track your Progress and answer the Checkpoint.');
  // The page retries the check by itself after 3 seconds before it gives up.
  await expect(checkpoint.getByRole('alert')).toContainText('Couldn’t load your Progress.', { timeout: 10_000 });
  await expect(prompt).toBeHidden();
  await expect(check).toBeVisible();
  await expect(check).toBeDisabled();

  await page.unroute(SESSION);
  await checkpoint.getByRole('button', { name: 'Try Again' }).click();
  await expect(check).toBeEnabled();
  await expect(checkpoint.getByRole('alert')).toBeHidden();
  await expect(prompt).toBeHidden();
});
