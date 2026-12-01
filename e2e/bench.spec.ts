import { expect, test } from '@playwright/test';
import { needsDatabase, signIn } from './helpers.ts';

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

test.describe('narrow screens', () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test('get a read-only view and never start the Bench', async ({ page }) => {
    const requests: string[] = [];
    page.on('request', (r) => requests.push(r.url()));
    await page.goto(BENCH);
    await expect(page.getByText('The Bench needs a larger screen.')).toBeVisible();
    await expect(page.getByRole('region', { name: 'Steps' })).toBeVisible();
    expect(requests.some((u) => u.includes('/api/labs/'))).toBe(false);
  });
});

test.describe('signed in', () => {
  test.skip(needsDatabase, 'needs the dev/test Postgres cluster (TEST_DATABASE_URL)');
  test.use({ viewport: { width: 1440, height: 900 } });

  test('real firmware boots in the browser: serial output, a blinking LED, and Reset', async ({ page }) => {
    await signIn(page, BENCH);
    const terminal = page.getByRole('tabpanel', { name: 'USB serial' }).locator('[data-terminal]');
    await expect(terminal).toContainText('hwdojo blink-serial v2');
    await expect(terminal).toContainText('flag: @@HWDOJO_FLAG_PLACEHOLDER_@@@@');
    await expect(terminal).toContainText('hello from hwdojo');
    await expect(page.getByRole('complementary', { name: 'Inspector' }).getByText(/LED L: blinking, about 1 per second/)).toBeVisible({
      timeout: 10_000,
    });

    await page.getByRole('button', { name: 'Reset Bench' }).click();
    const dialog = page.getByRole('dialog', { name: 'Reset the Bench?' });
    await expect(dialog).toContainText('Your Step progress is kept.');
    await dialog.getByRole('button', { name: 'Reset Bench' }).click();
    // Cleared, then booted fresh: the banner appears exactly once again.
    await expect.poll(async () => ((await terminal.textContent()) ?? '').split('hwdojo blink-serial v2').length - 1).toBe(1);
    await expect(terminal).toContainText('flag: @@HWDOJO_FLAG_PLACEHOLDER_@@@@');
  });

  test('a signed-out Visitor is asked to sign in, and no firmware is sent', async ({ browser }) => {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await context.newPage();
    await page.goto(BENCH);
    await expect(page.getByText('Sign in to open the Bench.')).toBeVisible();
    await expect(page.locator('[data-terminal] div')).toHaveCount(0);
    await context.close();
  });
});
