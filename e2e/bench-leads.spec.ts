import { readFileSync } from 'node:fs';
import { expect, test, type Locator, type Page } from '@playwright/test';

test.use({ viewport: { width: 1440, height: 900 }, hasTouch: true });

// Exercise the built page and real firmware worker independently of sign-in, Pass and Step storage.
test.beforeEach(async ({ page }) => {
  const data = readFileSync('content/labs/uart-console/firmware/uart_console.hex', 'utf8');
  await page.route('**/labs/uart-console/bench', (route) =>
    route.request().isNavigationRequest()
      ? route.fulfill({ path: 'apps/site/dist/labs/uart-console/bench/index.html' })
      : route.fulfill({ json: { board: 'hwdojo-cam', firmware: { format: 'hex', data } } }),
  );
  await page.route('**/api/labs/uart-console/steps', (r) => r.fulfill({ json: { steps: [], met: [] } }));
  await page.route('**/api/labs/uart-console/checks.js', (r) => r.fulfill({ contentType: 'text/javascript', body: 'export default {}' }));
  await page.route('**/api/auth/get-session', (r) => r.fulfill({ body: 'null', contentType: 'application/json' }));
  await page.goto('/labs/uart-console/bench');
  await expect(page.locator('[data-reset]')).toBeEnabled();
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
});

const handle = (page: Page, key: string) => page.locator(`[data-lead-handle="${key}"]`);
const tip = (page: Page, key: string) => page.locator(`[data-wire-grip="${key}"]`);
const menu = (page: Page, key: string) => page.locator(`select[data-lead="${key}"]`);
const pad = (page: Page, id: string) => page.locator(`[data-pad="${id}"] .pad-copper`);
const mat = (page: Page) => page.locator('[data-board-area]');
async function freeMat(page: Page) {
  return mat(page).evaluate((desk) => {
    const r = desk.getBoundingClientRect();
    for (let y = 55; y < r.height - 25; y += 25) {
      for (let x = 65; x < r.width - 25; x += 25) {
        if (document.elementFromPoint(r.left + x, r.top + y) === desk) return { x, y };
      }
    }
    throw new Error('No free mat space');
  });
}
const centre = (el: Locator) => el.evaluate((node) => {
  const box = node.getBoundingClientRect();
  return { x: box.left + box.width / 2, y: box.top + box.height / 2 };
});

// An occupied pad has a probe on top, so move the captured pointer to its coordinates.
async function moveToPad(page: Page, id: string) {
  const { x, y } = await centre(pad(page, id));
  await page.mouse.move(x, y, { steps: 3 });
}

async function tipOffset(page: Page, key: string, id: string) {
  const a = await centre(page.locator(`[data-wire="${key}"] circle`));
  const b = await centre(pad(page, id));
  return Math.hypot(a.x - b.x, a.y - b.y);
}

test('move and remove one lead, then reconnect and disconnect via the inspector', async ({ page }) => {
  const voltage = 'multimeter:V';
  const probe = tip(page, voltage);
  const reading = page.locator('[data-instrument="multimeter"] [data-desk-meter]');
  const empty = { targetPosition: await freeMat(page) };
  await handle(page, voltage).dragTo(mat(page), empty);
  await expect(menu(page, voltage)).toHaveValue('');
  await handle(page, 'multimeter:COM').dragTo(pad(page, 'P3'));
  await handle(page, voltage).dragTo(pad(page, 'P2'));
  await expect(reading).toHaveText('3.30 V');
  await probe.dragTo(pad(page, 'P4'));
  await expect(menu(page, voltage)).toHaveValue('P4');
  await expect(page.locator('[data-pad="P2"]')).toHaveAttribute('data-connected', 'false');
  await probe.dragTo(mat(page), empty);
  await expect(reading).toHaveText('— V');
  await expect(menu(page, voltage)).toHaveValue('');
  await expect(menu(page, 'multimeter:COM')).toHaveValue('P3');
  await expect(handle(page, voltage)).toHaveAttribute('data-attached', 'false');
  await expect(page.locator('[data-status-wire="multimeter:V"]')).toHaveCount(0);
  await handle(page, voltage).dragTo(pad(page, 'P4'));
  await expect(reading).toHaveText('3.30 V');
  await page.locator('[data-inspect-tool="multimeter"]').click();
  await menu(page, voltage).selectOption('');
  await expect(probe).toBeHidden();
  await expect(reading).toHaveText('— V');
});

test('a click, same pad, invalid drop, control or Escape preserves the connection', async ({ page }) => {
  const key = 'uart-adapter:RX';
  const probe = tip(page, key);
  await handle(page, key).dragTo(pad(page, 'P2'));
  await probe.click();
  const start = await centre(probe);
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move(start.x + 3, start.y);
  await expect(page.locator('[data-wire][data-state="dragging"]')).toHaveCount(0);
  await page.mouse.up();
  await probe.hover();
  await page.mouse.down();
  await moveToPad(page, 'P1');
  await moveToPad(page, 'P2');
  await page.mouse.up();
  await probe.dragTo(page.locator('[data-disconnect-all="uart-adapter"]'));
  // Current boards allow every listed pad. Simulate an unavailable inspector option.
  await menu(page, key).locator('[value="P4"]').evaluate((o: HTMLOptionElement) => { o.disabled = true; });
  await probe.hover();
  await page.mouse.down();
  await moveToPad(page, 'P4');
  await expect(page.locator('[data-pad="P4"]')).toHaveAttribute('data-drop', 'invalid');
  await page.mouse.up();
  await probe.hover();
  await page.mouse.down();
  await moveToPad(page, 'P1');
  await page.keyboard.press('Escape');
  await page.mouse.up();
  await expect(menu(page, key)).toHaveValue('P2');
  await expect(probe).toBeVisible();
  expect(await tipOffset(page, key, 'P2')).toBeLessThan(1);
});

test('Disconnect All is per tool and preserves shared pads, layout and settings', async ({ page }) => {
  const button = page.getByRole('button', { name: 'Disconnect all pins on UART adapter' });
  const baud = page.locator('[data-model-baud]');
  await expect(page.locator('[data-disconnect-all]:visible:disabled')).toHaveCount(3);
  await baud.selectOption('115200');
  await handle(page, 'uart-adapter:RX').dragTo(pad(page, 'P2'));
  await expect(button).toBeEnabled();
  await handle(page, 'uart-adapter:GND').dragTo(pad(page, 'P3'));
  await handle(page, 'multimeter:COM').hover();
  await page.mouse.down();
  await moveToPad(page, 'P3');
  await page.mouse.up();
  await expect(tip(page, 'multimeter:COM')).toBeVisible();
  await page.setViewportSize({ width: 1024, height: 800 });
  await expect(tip(page, 'uart-adapter:RX')).toBeVisible();
  await expect.poll(() => tipOffset(page, 'uart-adapter:RX', 'P2')).toBeLessThan(1);
  const grip = page.locator('[data-instrument="uart-adapter"] [data-grip]');
  const from = await centre(grip);
  await grip.hover();
  await page.mouse.down();
  await page.mouse.move(from.x + 32, from.y - 12, { steps: 5 });
  await page.mouse.up();
  expect((await centre(grip)).x).toBeGreaterThan(from.x + 20);
  await expect.poll(() => tipOffset(page, 'uart-adapter:RX', 'P2')).toBeLessThan(1);
  const position = await button.boundingBox();
  // Pause the main-thread animation clock so even a slow runner can inspect the return.
  await page.clock.install();
  await page.clock.pauseAt(new Date(Date.now() + 1000));
  await button.press('Enter');
  await expect(button).toBeDisabled();
  const returning = page.locator('[data-wire][data-state="returning"]');
  await expect(returning).toHaveCount(2);
  const before = await tipOffset(page, 'uart-adapter:RX', 'P2');
  await page.clock.runFor(100);
  expect(await tipOffset(page, 'uart-adapter:RX', 'P2')).toBeGreaterThan(before + 10);
  await page.clock.runFor(200);
  await expect(returning).toHaveCount(0);
  await page.clock.resume();
  await expect(menu(page, 'uart-adapter:GND')).toHaveValue('');
  await expect(menu(page, 'uart-adapter:RX')).toHaveValue('');
  await expect(baud).toHaveValue('115200');
  await expect(page.locator('[data-pad="P3"]')).toHaveAttribute('data-connected', 'true');
  await expect(page.locator('[data-disconnect-all="multimeter"]')).toBeEnabled();
  await expect(page.locator('[data-wire-grip]:visible')).toHaveCount(1);
  expect(await button.boundingBox()).toEqual(position);
  await page.locator('[data-disconnect-all="multimeter"]').click();
  await expect(page.locator('[data-pad="P3"]')).toHaveAttribute('data-connected', 'false');
  await expect(page.locator('[data-disconnect-all]:visible:disabled')).toHaveCount(3);
});

test('touch tap and cancellation preserve a lead, touch drag removes it with reduced motion', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const key = 'uart-adapter:RX';
  await handle(page, key).dragTo(pad(page, 'P2'));
  const probe = tip(page, key);
  await probe.tap();
  const session = await page.context().newCDPSession(page);
  const start = await centre(probe);
  const box = (await mat(page).boundingBox())!;
  const empty = await freeMat(page);
  for (const type of ['touchCancel', 'touchEnd'] as const) {
    await session.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [start] });
    await session.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: box.x + empty.x, y: box.y + empty.y }] });
    await expect(page.locator('[data-wire][data-state="dragging"]')).toHaveCount(1);
    await session.send('Input.dispatchTouchEvent', { type, touchPoints: [] });
    await expect(page.locator('[data-wire][data-state="dragging"]')).toHaveCount(0);
    await expect(menu(page, key)).toHaveValue(type === 'touchCancel' ? 'P2' : '');
  }
  await expect(probe).toBeHidden();
  await expect(page.locator('[data-wire][data-state="returning"]')).toHaveCount(0);
});

test('disconnecting a second meter leaves the first on the same contacts', async ({ page }) => {
  const first = page.locator('[data-instrument="multimeter"]');
  const second = page.locator('[data-instrument="multimeter-2"]');
  await page.locator('[data-place-tool="multimeter"]').press('Enter');
  for (const id of ['multimeter', 'multimeter-2']) {
    await handle(page, `${id}:COM`).click();
    await pad(page, 'P3').click();
    await handle(page, `${id}:V`).click();
    await pad(page, 'P4').click();
  }
  await expect(second.locator('[data-desk-meter]')).toHaveText('3.30 V');
  await second.locator('[data-disconnect-all]').click();
  await expect(second.locator('[data-desk-meter]')).toHaveText('— V');
  await expect(second.locator('[data-disconnect-all]')).toBeDisabled();
  await expect(first.locator('[data-desk-meter]')).toHaveText('3.30 V');
  await expect(first.locator('[data-disconnect-all]')).toBeEnabled();
});
