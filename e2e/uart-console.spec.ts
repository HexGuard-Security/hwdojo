import { expect, type Page, test } from '@playwright/test';
import { needsDatabase, signIn, tabTo } from './helpers.ts';

test.skip(needsDatabase, 'needs the dev/test Postgres cluster (TEST_DATABASE_URL)');
test.use({ viewport: { width: 1440, height: 900 } });

const BENCH = '/labs/uart-console/bench';

/** Picks an option in a closed native menu by keyboard: Tab to it, then arrow down `steps` times. */
async function chooseByKeyboard(page: Page, name: string, steps: number) {
  const menu = page.getByRole('complementary', { name: 'Inspector' }).getByRole('combobox', { name });
  await tabTo(page, menu);
  for (let i = 0; i < steps; i++) await page.keyboard.press('ArrowDown');
}

test('keyboard only: find ground and TX, measure the baud, log in and unlock uart-console', async ({ page }) => {
  await signIn(page, BENCH);
  const inspector = page.getByRole('complementary', { name: 'Inspector' });
  const steps = page.getByRole('region', { name: 'Steps' });
  const met = (slug: string) => expect(steps.locator(`[data-step="${slug}"]`)).toHaveAttribute('data-met', 'true', { timeout: 10_000 });
  await expect(page.getByRole('button', { name: 'Reset Bench' })).toBeEnabled();

  // The Probe segment: arrow keys move between UART / Probe / Flash.
  await tabTo(page, inspector.getByRole('tab', { name: 'UART' }));
  await page.keyboard.press('ArrowRight');
  await expect(inspector.getByRole('tab', { name: 'Probe' })).toHaveAttribute('aria-selected', 'true');

  // Multimeter: COM on P3, V on P4 → 3.30 V. (Options: Not connected, P1, P2, P3, P4.)
  await chooseByKeyboard(page, 'Multimeter COM', 3);
  await chooseByKeyboard(page, 'Multimeter V', 4);
  await expect(inspector.getByText('3.30 V')).toBeVisible();
  await met('find-ground');

  // Logic analyzer: GND on P3, CH0 on P2, then Capture: the boot burst on TX.
  await chooseByKeyboard(page, 'Logic analyzer GND', 3);
  await chooseByKeyboard(page, 'Logic analyzer CH0', 2);
  await tabTo(page, inspector.getByRole('button', { name: 'Capture' }));
  await page.keyboard.press('Enter');
  const table = inspector.getByRole('table', { name: 'Measurements' });
  await expect(table.getByRole('row', { name: /Likely baud rate/ })).toContainText('115200');
  await met('find-tx');
  await met('measure-the-baud');
  // Step edge by edge with the keyboard.
  await tabTo(page, inspector.getByRole('button', { name: 'Next Edge' }));
  await page.keyboard.press('Enter');
  await expect(inspector.getByText(/^Edge 1 of \d+: falling at/)).toBeVisible();

  // UART adapter at 115200: GND P3, RX on the device's TX (P2), TX on its RX (P1).
  await tabTo(page, inspector.getByRole('tab', { name: 'Probe' }));
  await page.keyboard.press('ArrowLeft');
  await chooseByKeyboard(page, 'Baud rate', 4);
  await chooseByKeyboard(page, 'UART adapter GND', 3);
  await chooseByKeyboard(page, 'UART adapter RX', 2);
  await chooseByKeyboard(page, 'UART adapter TX', 1);

  // The console: get a fresh prompt, log in with the defaults, try the hidden command.
  const input = page.getByRole('textbox', { name: 'Type into the UART adapter' });
  const terminal = page.locator('[data-terminal="uart-adapter"]');
  await tabTo(page, input);
  for (const line of ['', 'x']) {
    await page.keyboard.type(line);
    await page.keyboard.press('Enter');
  }
  await expect(terminal).toContainText('login:');
  await met('read-the-console');
  for (const line of ['root', 'root']) {
    await page.keyboard.type(line);
    await page.keyboard.press('Enter');
  }
  await expect(terminal).toContainText('Welcome to hwdojo-cam');
  await met('log-in');
  await page.keyboard.type('sys_unlock');
  await page.keyboard.press('Enter');
  await expect(terminal).toContainText(/maintenance unlock: hwdojo\{uart_[0-9a-f]{16}\}/);
  const flag = /maintenance unlock: (hwdojo\{uart_[0-9a-f]{16}\})/.exec((await terminal.textContent()) ?? '')?.[1] ?? '';

  await tabTo(page, inspector.getByRole('textbox', { name: 'Flag' }));
  await page.keyboard.type(flag);
  await page.keyboard.press('Enter');
  await expect(inspector.getByRole('alert')).toHaveText('Correct. This Lab is complete.');
  await met('find-the-hidden-command');
});

test('pads are one tab stop, arrow keys move between them, and labels name their connections', async ({ page }) => {
  await signIn(page, BENCH);
  const inspector = page.getByRole('complementary', { name: 'Inspector' });
  await expect(page.getByRole('button', { name: 'Reset Bench' })).toBeEnabled();
  await inspector.getByRole('combobox', { name: 'UART adapter GND' }).selectOption('P3');
  const pads = page.getByRole('group', { name: 'Test pads' });
  await tabTo(page, pads.getByRole('button', { name: /^P1,/ }));
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  await expect(pads.getByRole('button', { name: 'P3, pad, connected to UART adapter GND' })).toBeFocused();
  await expect(inspector.getByRole('list').filter({ hasText: 'UART adapter GND on P3' })).toBeVisible();
});
