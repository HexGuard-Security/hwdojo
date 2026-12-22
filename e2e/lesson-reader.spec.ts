import { expect, test } from '@playwright/test';
import { needsDatabase, signIn, tabTo } from './helpers.ts';

const first = '/paths/getting-started/what-is-hardware-hacking';
const meter = '/paths/getting-started/measuring-with-a-multimeter';

test('the board tour connects its five labelled points to explanations and returns to the lesson', async ({ page }) => {
  await page.goto(first);
  const open = page.locator('[data-open-board]');
  await open.click();
  const tour = page.locator('[data-board-tour]');
  await expect(tour).toBeVisible();
  const points = tour.locator('[data-part]');
  await expect(points).toHaveCount(5);
  for (const point of await points.all()) {
    await point.click();
    await expect(tour.locator('[data-part][aria-pressed="true"]')).toHaveCount(1);
    await expect(tour.locator('[data-part-text]:visible')).toHaveAttribute('data-part-text', (await point.getAttribute('data-part'))!);
  }
  await page.keyboard.press('Escape');
  await expect(tour).toBeHidden();
  await expect(open).toBeFocused();
});

test('a keyboard reader can inspect a figure and leave focus mode one Escape at a time', async ({ page }) => {
  await page.goto(first);
  const focus = page.locator('button[data-focus-mode]');
  const sidebar = page.getByRole('complementary');
  const sections = page.locator('[data-toc]:visible');
  await expect(sidebar).toBeVisible();
  await expect(sections).toHaveCount(1);
  await tabTo(page, focus);
  await page.keyboard.press('Enter');
  await expect(focus).toHaveAttribute('aria-pressed', 'true');
  await expect(sidebar).toBeHidden();
  await expect(sections).toHaveCount(0);

  const figure = page.locator('[data-reader] figure').first();
  const trigger = figure.locator('button[data-zoom-figure]');
  const dialog = page.locator('dialog[data-figure-dialog]');
  const alt = await figure.locator('img').getAttribute('alt');
  await tabTo(page, trigger);
  await page.keyboard.press('Enter');
  await expect(dialog).toBeVisible();
  await expect(dialog.locator('img')).toHaveAttribute('alt', alt!);
  await dialog.locator('[data-zoom-in]').click();
  await expect(dialog.locator('img')).toHaveAttribute('data-enlarged', '');
  await dialog.locator('[data-zoom-fit]').click();
  await expect(dialog.locator('[data-zoom-out]')).toBeDisabled();
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(trigger).toBeFocused();
  await expect(focus).toHaveAttribute('aria-pressed', 'true');
  await page.keyboard.press('Escape');
  await expect(focus).toHaveAttribute('aria-pressed', 'false');
  await expect(sidebar).toBeVisible();
  await expect(sections).toHaveCount(1);
});

test('opening another figure replaces the image and restores focus to its own button', async ({ page }) => {
  await page.goto('/paths/fixture-firmware/where-firmware-lives');
  const dialog = page.locator('dialog[data-figure-dialog]');
  const figures = page.locator('[data-reader] figure');
  await expect(figures).toHaveCount(2);
  for (const figure of await figures.all()) {
    const trigger = figure.locator('button[data-zoom-figure]');
    const alt = await figure.locator('img').getAttribute('alt');
    await trigger.click();
    await expect(dialog.getByRole('img', { name: alt!, exact: true })).toBeVisible();
    await dialog.locator('[data-close-figure]').click();
    await expect(trigger).toBeFocused();
  }
});

test('scrolling through the lesson does not award completion', async ({ page }) => {
  test.skip(needsDatabase, 'needs the dev/test Postgres cluster (TEST_DATABASE_URL)');
  const completions: string[] = [];
  page.on('request', (request) => {
    if (request.url().endsWith('/done')) completions.push(request.url());
  });
  await signIn(page, first);
  const position = page.locator('[data-reading-progress]');
  const done = page.locator('[data-mark-done-button]');
  await expect(done).toBeVisible();
  await expect(position).toHaveJSProperty('max', 100);
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  await expect(position).toHaveJSProperty('value', 100);
  await expect(done).toBeVisible();
  await page.evaluate(() => window.scrollTo(0, 0));
  await expect(position).toHaveJSProperty('value', 0);
  expect(completions).toEqual([]);
});

test('the checkpoint counts answered questions once each, including restored answers', async ({ page }) => {
  test.skip(needsDatabase, 'needs the dev/test Postgres cluster (TEST_DATABASE_URL)');
  await signIn(page, '/paths/fixture-firmware/spi-flash-basics');
  const form = page.locator('[data-checkpoint-form]');
  const counter = page.locator('[data-answered]');
  await expect(form.locator('[data-checkpoint-submit]')).toBeEnabled();
  await form.getByRole('textbox').fill('   ');
  await expect(counter).toHaveText('0 of 3 answered');
  await form.getByRole('checkbox').nth(0).check();
  await form.getByRole('checkbox').nth(1).check();
  await expect(counter).toHaveText('1 of 3 answered');
  await form.getByRole('textbox').fill('attempt');
  await expect(counter).toHaveText('2 of 3 answered');
  await form.locator('[data-checkpoint-submit]').click();
  await expect(page.locator('[data-progress-status]')).toContainText('correct');

  // A slow restore must merge the saved checkboxes without clobbering a new answer.
  let release!: () => void;
  const held = new Promise<void>((resolve) => (release = resolve));
  await page.route('**/api/learning/checkpoints/**', async (route) => {
    await held;
    await route.continue();
  });
  await page.reload();
  await expect(page.locator('[data-progress-load]')).toHaveAttribute('data-state', 'loading');
  await form.getByRole('textbox').fill('revised');
  release();
  await expect(form.locator('[data-checkpoint-submit]')).toBeEnabled();
  await expect(form.getByRole('textbox')).toHaveValue('revised');
  await expect(counter).toHaveText('2 of 3 answered');
  await expect(page.locator('[data-answered-meter]')).toHaveJSProperty('value', 2);
});

test.describe('phone reader', () => {
  test.use({ viewport: { width: 360, height: 780 }, hasTouch: true });

  test('a section jump closes the menu and focuses the heading below the sticky header', async ({ page }) => {
    await page.goto(meter);
    const menu = page.locator('details[data-section-menu]');
    await menu.locator('summary').tap();
    await menu.locator('a[href="#measuring-voltage"]').tap();
    await expect(page).toHaveURL(meter + '#measuring-voltage');
    await expect(menu).toHaveJSProperty('open', false);
    const target = page.locator('#measuring-voltage');
    await expect(target).toBeFocused();
    await expect(target).toBeInViewport();
    const bar = (await page.getByRole('banner').boundingBox())!;
    expect((await target.boundingBox())!.y).toBeGreaterThanOrEqual(bar.y + bar.height);
  });

  test('changing the circuit updates the meter and a reset restores the original reading', async ({ page }) => {
    await page.goto(meter);
    await expect(page.locator('.lesson-hero svg text').filter({ hasText: 'DMM' })).toHaveText('DMM–01');
    const practice = page.locator('[data-lesson-meter]');
    const reading = practice.locator('[data-meter-reading]');
    await expect(reading).toHaveText('2.50 V');
    await practice.locator('[data-meter-guess]').filter({ hasText: '3.33 V' }).tap();
    await expect(practice.locator('[data-meter-feedback]')).toHaveAttribute('data-correct', 'true');
    await practice.locator('input[name="meter-r2"][value="2"]').check();
    await expect(reading).toHaveText('3.33 V');
    await practice.locator('input[name="meter-supply"][value="3.3"]').check();
    await expect(reading).toHaveText('2.20 V');
    await practice.locator('input[name="meter-probe"][value="GND"]').check();
    await expect(reading).toHaveText('0.00 V');
    await practice.locator('[data-meter-reset]').tap();
    await expect(reading).toHaveText('2.50 V');
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
  });
});

test.describe('reader without JavaScript', () => {
  test.use({ javaScriptEnabled: false, viewport: { width: 360, height: 780 } });

  test('the first lab remains reachable from the lesson and the original figures stay readable', async ({ page }) => {
    await page.goto('/paths/getting-started/how-labs-work');
    await expect(page.locator('[data-focus-mode]')).toBeHidden();
    await expect(page.locator('[data-reader] figure img').first()).toBeVisible();
    const lab = page.locator('a[data-related-lab]');
    await expect(lab).toHaveAttribute('href', '/labs/blink-serial');
    await lab.click();
    await expect(page).toHaveURL('/labs/blink-serial');
  });
});
