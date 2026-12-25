import { expect, test } from '@playwright/test';
import { needsDatabase, signIn, tabTo } from './helpers.ts';

const BENCH = '/labs/blink-serial/bench';

test('the public Lab page shows what you will learn, the Board and the Step titles only', async ({ page }) => {
  await page.goto('/labs/blink-serial');
  await expect(page.getByRole('heading', { level: 1 })).toContainText('Blink and serial');
  await expect(page.getByText('Arduino Uno (ATmega328P)')).toBeVisible();
  await expect(page.getByRole('region', { name: 'Steps' }).getByRole('listitem')).toHaveText([
    'Watch the LED',
    'Read the serial console',
    'Find the Flag in the boot banner',
  ]);
  const html = await page.content();
  expect(html).not.toContain('The LED labelled L sits next to pin 13'); // a hint
  await expect(page.getByRole('link', { name: 'Open the Bench' }).first()).toHaveAttribute('href', BENCH);
});

test.describe('signed in', () => {
  test.skip(needsDatabase, 'needs the dev/test Postgres cluster (TEST_DATABASE_URL)');
  test.use({ viewport: { width: 1440, height: 900 } });

  test('real firmware boots in the browser: serial output, a blinking LED, and Reset', async ({ page }) => {
    await signIn(page, BENCH);
    const terminal = page.getByRole('tabpanel', { name: 'USB serial' }).locator('[data-terminal]');
    await expect(terminal).toContainText('hwdojo blink-serial v2');
    await expect(terminal).toContainText(/flag: hwdojo\{blink_[0-9a-f]{16}\}/);
    await expect(terminal).toContainText('hello from hwdojo');
    await expect(page.getByRole('complementary', { name: 'Inspector' }).getByText(/LED L: blinking, about 1 per second/)).toBeVisible({
      timeout: 10_000,
    });

    // Checks run against the BenchView: watching the board meets the first two Steps.
    const stepsPane = page.getByRole('region', { name: 'Steps' });
    await expect(stepsPane.locator('[data-step="watch-the-led"]')).toHaveAttribute('data-met', 'true', { timeout: 10_000 });
    await expect(stepsPane.locator('[data-step="read-the-serial-console"]')).toHaveAttribute('data-met', 'true');
    await expect(stepsPane.locator('[data-step="find-the-boot-banner"]')).toHaveAttribute('data-met', 'false');
    await expect(page.getByRole('status').filter({ hasText: 'Saved' })).toBeVisible();

    await page.getByRole('button', { name: 'Reset Bench' }).click();
    const dialog = page.getByRole('dialog', { name: 'Reset the Bench?' });
    await expect(dialog).toContainText('Your Step progress is kept.');
    await dialog.getByRole('button', { name: 'Reset Bench' }).click();
    // Cleared, then booted fresh: the banner appears exactly once again.
    await expect.poll(async () => ((await terminal.textContent()) ?? '').split('hwdojo blink-serial v2').length - 1).toBe(1);
    await expect(terminal).toContainText(/flag: hwdojo\{blink_[0-9a-f]{16}\}/);
    // Reset keeps met Steps.
    await expect(stepsPane.locator('[data-step="watch-the-led"]')).toHaveAttribute('data-met', 'true');

    // Met Steps come back with the next Bench load.
    await page.reload();
    await expect(stepsPane.locator('[data-step="watch-the-led"]')).toHaveAttribute('data-met', 'true');
    await expect(stepsPane.locator('[data-step="read-the-serial-console"]')).toHaveAttribute('data-met', 'true');
  });

  test('after one reset, Escape and Cancel still leave the Bench alone, and confirming again still resets', async ({ page }) => {
    await signIn(page, BENCH);
    const terminal = page.getByRole('tabpanel', { name: 'USB serial' }).locator('[data-terminal]');
    const count = async (text: string) => ((await terminal.textContent()) ?? '').split(text).length - 1;
    const dialog = page.getByRole('dialog', { name: 'Reset the Bench?' });
    const open = async () => {
      await page.getByRole('button', { name: 'Reset Bench' }).click();
      await expect(dialog).toBeVisible();
    };
    // A reset removes every line, so the first line of a boot stays on the page only while that boot runs.
    const firstLine = async () => {
      await expect.poll(() => count('hello from hwdojo'), { timeout: 10_000 }).toBeGreaterThan(2);
      const line = await terminal.evaluateHandle((el) => el.firstElementChild);
      return () => line.evaluate((el) => el?.isConnected ?? false);
    };
    const moreLinesArrive = async () => {
      const before = await count('hello from hwdojo');
      await expect.poll(() => count('hello from hwdojo'), { timeout: 10_000 }).toBeGreaterThan(before);
    };

    const firstBoot = await firstLine();
    await open();
    await dialog.getByRole('button', { name: 'Reset Bench' }).click();
    await expect.poll(firstBoot).toBe(false);
    await expect(terminal).toContainText('hwdojo blink-serial v2');

    const secondBoot = await firstLine();
    await open();
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await moreLinesArrive();
    expect(await secondBoot()).toBe(true);

    await open();
    await dialog.getByRole('button', { name: 'Cancel' }).click();
    await expect(dialog).toBeHidden();
    await moreLinesArrive();
    expect(await secondBoot()).toBe(true);
    expect(await count('hwdojo blink-serial v2')).toBe(1);

    await open();
    await dialog.getByRole('button', { name: 'Reset Bench' }).click();
    await expect.poll(secondBoot).toBe(false);
    await expect.poll(() => count('hwdojo blink-serial v2')).toBe(1);
    await moreLinesArrive();
  });

  test('returning with the Back button loads a fresh, working Bench; a first load is left alone', async ({ page }) => {
    await signIn(page, BENCH);
    const terminal = page.getByRole('tabpanel', { name: 'USB serial' }).locator('[data-terminal]');
    const count = async (text: string) => ((await terminal.textContent()) ?? '').split(text).length - 1;
    const step = page.getByRole('region', { name: 'Steps' }).locator('[data-step="watch-the-led"]');
    await expect(terminal).toContainText('hello from hwdojo');
    await expect(step).toHaveAttribute('data-met', 'true', { timeout: 10_000 });
    await expect(page.getByRole('status').filter({ hasText: 'Saved' })).toBeVisible();

    let loads = 0;
    page.on('request', (r) => {
      if (r.isNavigationRequest() && r.frame() === page.mainFrame()) loads++;
    });

    // Not restored from the browser's cache: the same Bench keeps running.
    await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: false })));
    const before = await count('hello from hwdojo');
    await expect.poll(() => count('hello from hwdojo'), { timeout: 10_000 }).toBeGreaterThan(before);
    expect(loads).toBe(0);

    // Restored: the events are dispatched by hand, so this doesn't depend on the test browser's cache.
    const stepsLoaded = page.waitForResponse((r) => new URL(r.url()).pathname === '/api/labs/blink-serial/steps');
    const benchLoaded = page.waitForResponse((r) => new URL(r.url()).pathname === '/api/labs/blink-serial/bench');
    await page.evaluate(() => {
      window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true }));
      window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }));
    });
    // Access and saved Steps are asked for again.
    expect((await stepsLoaded).ok()).toBe(true);
    expect((await benchLoaded).ok()).toBe(true);
    await expect.poll(() => count('hwdojo blink-serial v2')).toBe(1);
    await expect.poll(() => count('hello from hwdojo'), { timeout: 10_000 }).toBeGreaterThan(1);
    await expect(step).toHaveAttribute('data-met', 'true');

    // The controls reach the new Worker, and the page loaded only once.
    const running = await count('hello from hwdojo');
    await page.getByRole('button', { name: 'Reset Bench' }).click();
    await page.getByRole('dialog', { name: 'Reset the Bench?' }).getByRole('button', { name: 'Reset Bench' }).click();
    await expect.poll(() => count('hello from hwdojo')).toBeLessThan(running);
    await expect.poll(() => count('hwdojo blink-serial v2')).toBe(1);
    expect(loads).toBe(1);
  });

  test('keyboard only: read the Flag from the console, submit it, and complete blink-serial', async ({ page }) => {
    await signIn(page, BENCH);
    const terminal = page.getByRole('region', { name: 'USB serial: Console' });
    await expect(terminal).toContainText(/flag: hwdojo\{blink_[0-9a-f]{16}\}/);
    const flag = /flag: (hwdojo\{blink_[0-9a-f]{16}\})/.exec((await terminal.textContent()) ?? '')?.[1] ?? '';

    const inspector = page.getByRole('complementary', { name: 'Inspector' });
    const lessons = page.getByRole('link', { name: 'Explore the Getting started lessons' });
    await expect(lessons).toBeHidden();
    const field = inspector.getByRole('textbox', { name: 'Flag' });
    await tabTo(page, field);
    await page.keyboard.type('hwdojo{blink_0000000000000000}');
    await page.keyboard.press('Enter');
    await expect(inspector.getByRole('alert')).toHaveText('That isn’t your Flag. Check it and try again.');
    await expect(field).toBeFocused();

    await page.keyboard.press('ControlOrMeta+A');
    await page.keyboard.type(flag);
    await page.keyboard.press('Enter');
    await expect(inspector.getByRole('alert')).toHaveText('Correct. This Lab is complete.');
    const stepsPane = page.getByRole('region', { name: 'Steps' });
    await expect(stepsPane.locator('[data-step="find-the-boot-banner"]')).toHaveAttribute('data-met', 'true');

    await expect(lessons).toHaveAttribute('href', '/paths/getting-started');
    await page.reload();
    await expect(inspector.getByText('You’ve completed this Lab.')).toBeVisible();
    await expect(lessons).toBeVisible();
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(lessons).toBeVisible();
    await tabTo(page, lessons);
    await page.keyboard.press('Enter');
    await expect(page.locator('[data-item-state="lab:blink-serial"]')).toHaveAttribute('data-state', 'complete');
    await expect(page.getByRole('link', { name: 'Continue' })).toHaveAttribute('href', '/paths/getting-started/what-is-hardware-hacking');
  });

  test('Step bodies and hints appear on the Bench; a revealed hint takes focus', async ({ page }) => {
    await signIn(page, BENCH);
    const step = page.getByRole('region', { name: 'Steps' }).locator('[data-step="watch-the-led"]');
    await expect(step).toContainText('The firmware toggles the on-board LED.');
    await step.getByRole('button', { name: 'Show Hint (1 of 2)' }).click();
    await expect(step.getByRole('listitem', { name: 'Hint 1' })).toBeFocused();
    await expect(step.getByRole('listitem', { name: 'Hint 1' })).toHaveText('The LED labelled L sits next to pin 13 on the board.');
    await step.getByRole('button', { name: 'Show Hint (2 of 2)' }).click();
    await expect(step.getByRole('listitem', { name: 'Hint 2' })).toBeFocused();
    await expect(step.getByRole('button', { name: /Show Hint/ })).toHaveCount(0);
  });

  test('a tablet opens the Steps in portrait and starts the Bench only once in landscape', async ({ page }) => {
    await signIn(page, '/labs');
    await page.setViewportSize({ width: 390, height: 844 });
    const requests: string[] = [];
    page.on('request', (r) => requests.push(new URL(r.url()).pathname));
    await page.goto(BENCH);
    await expect(page.getByText('The Bench needs a larger screen.')).toBeVisible();
    await expect(page.locator('[data-step="watch-the-led"]')).toContainText('The firmware toggles the on-board LED.');
    await expect(page.getByRole('textbox', { name: 'Flag' })).toBeVisible();
    expect(requests).not.toContain('/api/labs/blink-serial/bench');

    const landscape = { width: 1024, height: 768 };
    const terminal = page.locator('[data-terminal="usb"]');
    await page.setViewportSize(landscape);
    await expect(terminal).toContainText('hello from hwdojo');
    await expect(page.locator('#bench-steps > ol')).toHaveAttribute('tabindex', '0');
    await page.setViewportSize({ width: 768, height: 1024 });
    await expect(terminal).toBeHidden();
    await expect(page.locator('#bench-steps > ol')).not.toHaveAttribute('tabindex');
    await page.setViewportSize(landscape);
    await expect(terminal).toBeVisible();
    await expect(page.locator('#bench-steps > ol')).toHaveAttribute('tabindex', '0');
    expect(requests.filter((path) => path === '/api/labs/blink-serial/bench')).toHaveLength(1);
  });

  test('a signed-out Visitor never sees the Bench: they are sent to sign in, and back', async ({ browser }) => {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await context.newPage();
    const requests: string[] = [];
    page.on('request', (r) => requests.push(new URL(r.url()).pathname));
    await page.goto(BENCH);
    await expect(page).toHaveURL(`/sign-in?next=${encodeURIComponent(BENCH)}`);
    expect(requests.filter((p) => p.startsWith('/api/labs/'))).toEqual([]);
    await context.close();
  });
});
