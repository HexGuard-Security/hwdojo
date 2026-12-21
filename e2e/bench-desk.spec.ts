import { expect, test, type Locator, type Page } from '@playwright/test';
import { needsDatabase, signIn } from './helpers.ts';

test.skip(needsDatabase, 'needs the dev/test Postgres cluster (TEST_DATABASE_URL)');
test.use({ viewport: { width: 1440, height: 900 } });

type Point = { x: number; y: number };
const centre = (locator: Locator) =>
  locator.evaluate((el) => {
    const box = el.getBoundingClientRect();
    return { x: box.left + box.width / 2, y: box.top + box.height / 2 };
  });
const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);

async function drag(page: Page, from: Point, to: Point) {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(to.x, to.y, { steps: 8 });
  await page.mouse.up();
}

async function openBench(page: Page, lab: string) {
  await signIn(page, `/labs/${lab}/bench`);
  await expect(page.getByRole('button', { name: 'Reset Bench' })).toBeEnabled();
  await page.evaluate(async () => {
    await document.fonts.ready;
  });
}

test('pan moves the whole desk, Fit frames the equipment and Restore returns it to its starting layout', async ({ page }) => {
  await openBench(page, 'uart-console');
  const desk = page.locator('[data-board-area]');
  const board = page.locator('[data-desk-item="board"]');
  const meter = page.locator('[data-desk-item="multimeter"]');
  const placement = () => board.evaluate((el) => getComputedStyle(el).transform);
  const initialPlacement = await placement();
  const start = await centre(board);
  const grip = await centre(board.locator('[data-grip]'));
  await drag(page, grip, { x: grip.x + 45, y: grip.y + 28 });
  await expect.poll(async () => distance(await centre(board), start)).toBeGreaterThan(30);
  const movedPlacement = await placement();
  expect(movedPlacement).not.toBe(initialPlacement);

  const width = () => board.evaluate((el) => el.getBoundingClientRect().width);
  const initialWidth = await width();
  await page.locator('[data-desk-action="zoom-in"]').click();
  await expect.poll(width).toBeGreaterThan(initialWidth);
  const a = await centre(board);
  const b = await centre(meter);
  // Pick free mat space even if an instrument has been moved into the middle.
  const free = await desk.evaluate((el) => {
    const box = el.getBoundingClientRect();
    for (let y = box.top + 55; y < box.bottom - 20; y += 25) {
      for (let x = box.left + 65; x < box.right - 20; x += 25) {
        const hit = document.elementFromPoint(x, y);
        if (hit && el.contains(hit) && !hit.closest('[data-desk-item], button, a')) return { x, y };
      }
    }
    throw new Error('No free mat space for panning');
  });
  await drag(page, free, { x: free.x - 40, y: free.y - 20 });
  await expect.poll(async () => distance(await centre(board), { x: a.x - 40, y: a.y - 20 })).toBeLessThan(2);
  expect(distance(await centre(meter), { x: b.x - 40, y: b.y - 20 })).toBeLessThan(2);

  await page.locator('[data-desk-action="fit"]').click();
  await expect
    .poll(() =>
      desk.evaluate((el) => {
        const mat = el.getBoundingClientRect();
        const items = el.querySelectorAll('[data-desk-plane] [data-desk-item]');
        return (
          items.length >= 2 &&
          Array.from(items).every((item) => {
            const r = item.getBoundingClientRect();
            return r.left >= mat.left - 1 && r.top >= mat.top - 1 && r.right <= mat.right + 1 && r.bottom <= mat.bottom + 1;
          })
        );
      }),
    )
    .toBe(true);
  expect(await placement()).toBe(movedPlacement);
  await page.locator('[data-desk-action="restore"]').click();
  await expect.poll(placement).toBe(initialPlacement);
});

test('a probe snaps to copper, stays clipped as its tool moves and follows the wiring controls', async ({ page }) => {
  await openBench(page, 'uart-console');
  const tip = page.locator('[data-lead-handle="uart-adapter:GND"] [data-tip]');
  const wire = page.locator('[data-wire="uart-adapter:GND"][data-state="attached"]');
  const cable = wire.locator('path').first();
  const menu = page.getByRole('combobox', { name: 'UART adapter GND' });
  const pad = (id: string) => page.locator(`[data-pad="${id}"] .pad-copper`);
  const aligned = (id: string) => expect.poll(async () => distance(await centre(wire.locator('circle')), await centre(pad(id)))).toBeLessThan(2);

  await drag(page, await centre(tip), await centre(pad('P3')));
  await expect(menu).toHaveValue('P3');
  await aligned('P3');
  await expect(cable).toHaveAttribute('d', /M.+C/);
  const shape = await cable.getAttribute('d');
  const grip = page.locator('[data-desk-item="uart-adapter"] [data-grip]');
  const from = await centre(grip);
  await drag(page, from, { x: from.x + 50, y: from.y - 24 });
  await expect.poll(async () => distance(await centre(grip), from)).toBeGreaterThan(30);
  await expect.poll(() => cable.getAttribute('d')).not.toBe(shape);
  await aligned('P3');

  await drag(page, await centre(wire.locator('[data-wire-grip]')), await centre(pad('P1')));
  await expect(menu).toHaveValue('P1');
  await aligned('P1');

  await menu.selectOption('P2');
  await aligned('P2');
  await menu.selectOption('');
  await expect(wire).toHaveCount(0);
  await expect(page.locator('[data-pad="P2"]')).toHaveAttribute('data-connected', 'false');
});

test('the first Lab streams USB bytes into the desk monitor and serial console', async ({ page }) => {
  await openBench(page, 'blink-serial');
  const usb = page.locator('[data-desk-item="usb"]');
  const bytes = async () => Number((await usb.locator('[data-usb-bytes]').textContent())?.replace(/\D/g, ''));
  await expect(usb).toBeVisible();
  const terminal = page.getByRole('tabpanel', { name: 'USB serial' }).locator('[data-terminal]');
  await expect(terminal).toContainText('hello from hwdojo');
  await page.locator('[data-desk-action="console"]').click();
  await expect(terminal).toBeHidden();
  await usb.locator('[data-open-console]').click();
  await expect(terminal).toBeFocused();
  const first = await bytes();
  await expect.poll(bytes, { timeout: 10_000 }).toBeGreaterThan(first);
  await expect(usb.locator('[data-usb-trace]')).toHaveAttribute('d', /M.+V13/);
  // Only the cable flexes when equipment moves. Its two USB plugs keep their shape.
  const cable = page.locator('[data-usb-cord] > path').first();
  const plug = page.locator('[data-plug] path').first();
  const wireShape = await cable.getAttribute('d');
  const plugShape = await plug.getAttribute('d');
  await usb.locator('[data-grip]').press('Shift+ArrowDown');
  await expect.poll(() => cable.getAttribute('d')).not.toBe(wireShape);
  expect(await plug.getAttribute('d')).toBe(plugShape);
});

test('a compact laptop can expand the desk and open the meter controls from its face', async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 768 });
  await openBench(page, 'uart-console');
  const panels = [page.locator('#bench-steps'), page.locator('[data-window="console"]'), page.locator('[data-window="flag"]')];
  const meter = page.locator('[data-window="multimeter"]');
  const com = meter.locator('[data-lead="multimeter:COM"]');
  const focus = page.locator('[data-desk-action="focus"]');
  for (const panel of panels) await expect(panel).toBeVisible();
  await focus.click();
  for (const panel of panels) await expect(panel).toBeHidden();
  await focus.click();
  for (const panel of panels) await expect(panel).toBeVisible();
  await expect(meter).toBeHidden();
  await page.locator('[data-inspect-tool="multimeter"]').click();
  await expect(meter).toBeVisible();
  await expect(com).toBeFocused();
  await page.locator('[data-lead-handle="multimeter:COM"]').press('Space');
  await page.keyboard.press('Enter');
  await expect(com).toHaveValue('P1');
  await expect(page.locator('[data-lead-handle="multimeter:COM"]')).toHaveAttribute('data-attached', 'true');
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(1024);
});

test('moving and minimizing the console preserves unsent input when the UART adapter reopens it', async ({ page }) => {
  await openBench(page, 'uart-console');
  const terminal = page.locator('[data-window="console"]');
  const input = terminal.getByRole('textbox', { name: 'Type into the UART adapter' });
  await input.fill('unfinished line');
  const grip = terminal.locator('[data-window-grip]');
  const from = await centre(grip);
  const to = { x: from.x + 90, y: from.y - 80 };
  await drag(page, from, to);
  await expect.poll(async () => distance(await centre(grip), to)).toBeLessThan(2);
  await terminal.locator('[data-window-hide]').click();
  await expect(terminal).toBeHidden();

  await page.locator('.dock-tool [data-open-port="uart-adapter"]').click();
  await expect(terminal).toBeVisible();
  await expect(terminal.getByRole('tab', { name: 'UART adapter' })).toHaveAttribute('aria-selected', 'true');
  await expect(input).toBeFocused();
  await expect(input).toHaveValue('unfinished line');
});

test('at QHD the adapter stays smaller than the instruments and a board close-up keeps the probe on copper', async ({ page }) => {
  await page.setViewportSize({ width: 2560, height: 1440 });
  await openBench(page, 'uart-console');
  const item = (id: string) => page.locator(`[data-desk-item="${id}"]`);
  const width = (id: string) => item(id).evaluate((el) => el.getBoundingClientRect().width);
  const adapter = await width('uart-adapter');
  const board = await width('board');
  expect(adapter).toBeGreaterThan(0);
  expect(adapter).toBeLessThan(board / 2);
  for (const id of ['multimeter', 'logic-analyzer']) {
    const instrument = await width(id);
    expect(instrument).toBeGreaterThan(adapter);
    expect(instrument).toBeLessThan(board);
  }

  const pad = page.locator('[data-pad="P3"] .pad-copper');
  const contact = page.locator('[data-wire="uart-adapter:GND"][data-state="attached"] circle');
  const aligned = () => expect.poll(async () => distance(await centre(contact), await centre(pad))).toBeLessThan(2);
  await page.getByRole('combobox', { name: 'UART adapter GND' }).selectOption('P3');
  await aligned();
  const start = await centre(pad);
  const inspect = page.locator('[data-desk-action="inspect"]');
  await inspect.click();
  await expect(inspect).toHaveAttribute('aria-pressed', 'true');
  await expect.poll(() => width('board')).toBeGreaterThan(board);
  await aligned();
  await inspect.click();
  await expect(inspect).toHaveAttribute('aria-pressed', 'false');
  await expect.poll(() => width('board')).toBeCloseTo(board, 0);
  await expect.poll(async () => distance(await centre(pad), start)).toBeLessThan(2);
  await aligned();
});

test('device controls change settings, capture a trace, and disconnect a lead without menus', async ({ page }) => {
  await openBench(page, 'uart-console');
  await page.locator('[data-model-baud]').selectOption('115200');
  await expect(page.locator('[data-setting="uart-adapter:baud"]')).toHaveValue('115200');
  await expect(page.locator('[data-desk-baud]')).toHaveText('115200');
  const lead = page.locator('[data-lead-handle="uart-adapter:GND"]');
  const pad = page.locator('[data-pad="P3"] .pad-copper');
  await lead.click();
  await pad.click();
  await expect(lead.locator('[data-clip-name]')).toHaveText('P3');
  await lead.click();
  await pad.click();
  await expect(lead).toHaveAttribute('data-attached', 'false');
  await page.locator('[data-model-capture]').click();
  const analyzer = page.locator('[data-window="logic-analyzer"]');
  await expect(analyzer).toBeVisible();
  await expect(analyzer.locator('[data-measurements]')).toBeVisible();
  await analyzer.locator('[data-window-hide]').click();
  await expect(analyzer).toBeHidden();
  await page.locator('[data-instrument="multimeter"] .instrument').click();
  await expect(page.locator('[data-window="multimeter"]')).toBeVisible();
});

test('board reset uses the confirmation dialog and the floating flag retains its draft', async ({ page }) => {
  await openBench(page, 'blink-serial');
  await expect(page.locator('svg[data-board]')).toHaveAttribute('data-powered', 'true');
  await page.locator('[data-model-reset]').click();
  const dialog = page.getByRole('dialog', { name: 'Reset the Bench?' });
  await expect(dialog).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();

  const flag = page.locator('[data-window="flag"]');
  const input = flag.getByRole('textbox');
  await input.fill('partial');
  await flag.locator('[data-window-hide]').click();
  await expect(flag).toBeHidden();
  await page.locator('[data-desk-action="flag"]').click();
  await expect(input).toBeFocused();
  await expect(input).toHaveValue('partial');
});
