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

test('a probe snaps to copper, stays clipped as its tool moves and follows the Inspector', async ({ page }) => {
  await openBench(page, 'uart-console');
  const tip = page.locator('[data-lead-handle="uart-adapter:GND"] [data-tip]');
  const wire = page.locator('[data-wire="uart-adapter:GND"][data-state="attached"]');
  const cable = wire.locator('path').first();
  const inspector = page.getByRole('complementary', { name: 'Inspector' });
  const menu = inspector.getByRole('combobox', { name: 'UART adapter GND' });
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
  const inspector = page.locator('#bench-inspector');
  await expect(inspector).toBeHidden();
  const focus = page.locator('[data-desk-action="focus"]');
  await focus.click();
  await expect(page.locator('#bench-steps')).toBeHidden();
  await expect(page.locator('#bench-console')).toBeHidden();
  await focus.click();
  await expect(page.locator('#bench-steps')).toBeVisible();
  await expect(page.locator('#bench-console')).toBeVisible();
  await expect(inspector).toBeHidden();
  await page.locator('[data-inspect-tool="multimeter"]').click();
  await expect(inspector).toBeVisible();
  await expect(inspector.locator('[data-lead="multimeter:COM"]')).toBeFocused();
  await page.locator('[data-lead-handle="multimeter:COM"]').press('Space');
  await page.keyboard.press('Enter');
  await expect(inspector.locator('[data-lead="multimeter:COM"]')).toHaveValue('P1');
  await expect(page.locator('[data-lead-handle="multimeter:COM"]')).toHaveAttribute('data-attached', 'true');
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(1024);
});
