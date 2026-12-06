import { expect, test, type Page } from '@playwright/test';
import { givePass, needsDatabase, signIn } from './helpers.ts';

// The Bench's Instrument look (spec #95, ticket #103). Behaviour is covered by the Bench and per-Lab
// specs, unchanged; this checks the look's promises.
test.use({ viewport: { width: 1440, height: 900 } });
// The Bench opens only for a signed-in Learner (with a Pass for Paid Labs), so each test is one.
test.skip(needsDatabase, 'needs the dev/test Postgres cluster (TEST_DATABASE_URL)');
async function openBench(page: Page, lab: string) {
  givePass(await signIn(page, '/'));
  await page.goto(`/labs/${lab}/bench`);
  await expect(page).toHaveURL(`/labs/${lab}/bench`);
}

/** Each launch board in its real solder-mask colour, whatever the mode. */
const BOARDS: Record<string, string> = {
  'blink-serial': 'rgb(29, 93, 122)', // Uno blue
  'uart-console': 'rgb(30, 90, 70)', // camera green
  'swd-dump': 'rgb(29, 63, 110)', // SecureGate navy
  'swd-patch': 'rgb(30, 74, 54)', // door lock green
};

const luminance = (rgb: string) => {
  const [r, g, b] = rgb.match(/\d+/g)!.slice(0, 3).map((v) => Number(v) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a: string, b: string) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
};
const style = (page: Page, selector: string, prop: string) =>
  page.locator(selector).first().evaluate((el, p) => getComputedStyle(el).getPropertyValue(p), prop);

for (const scheme of ['light', 'dark'] as const) {
  test.describe(`${scheme} mode`, () => {
    test.use({ colorScheme: scheme });

    for (const [lab, pcb] of Object.entries(BOARDS)) {
      test(`${lab}: the board lies on the mat in its own colours`, async ({ page }) => {
        await openBench(page, lab);
        expect(await style(page, 'svg[data-board] .pcb', 'fill')).toBe(pcb);
        expect(await style(page, '.board-area', 'background-image')).toContain('radial-gradient');
        expect(await style(page, 'svg[data-board]', 'filter')).toContain('drop-shadow');
      });
    }

    test('the console is a scope screen, dark in both modes: output on channel 1, typing on channel 2, both AA', async ({ page }) => {
      await openBench(page, 'uart-console');
      const screen = await style(page, '.console-area', 'background-color');
      const output = await style(page, '[data-terminal]', 'color');
      const field = await style(page, '[data-terminal-input] input', 'background-color');
      const typed = await style(page, '[data-terminal-input] input', 'color');
      expect(screen).toBe('rgb(9, 14, 19)');
      expect(output).toBe('rgb(245, 197, 24)');
      expect(typed).toBe('rgb(63, 200, 228)');
      expect(output).not.toBe(typed);
      expect(contrast(output, screen)).toBeGreaterThanOrEqual(4.5);
      expect(contrast(typed, field)).toBeGreaterThanOrEqual(4.5);
      const send = await style(page, '[data-terminal-input] button', 'color');
      expect(contrast(send, await style(page, '[data-terminal-input] button', 'background-color'))).toBeGreaterThanOrEqual(4.5);
      expect(await style(page, '[data-terminal]', 'font-family')).toContain('Atkinson Hyperlegible Mono');
      expect(await style(page, '.bench-bar', 'backdrop-filter')).toBe('none');
    });
  });
}

/** Puts a met Step in the Steps pane, as the Bench script does when a Step's condition is met. */
const metStep = (page: Page) =>
  page.locator('.steps').evaluate((steps) => {
    const li = Object.assign(document.createElement('li'), { className: 'step' });
    li.dataset.met = 'true';
    li.innerHTML = '<h3><span class="tick" data-test-tick>✓</span>Met</h3>';
    steps.querySelector('ol')!.append(li);
  });

test('a met Step lights its LED once, then holds a glow', async ({ page }) => {
  await openBench(page, 'blink-serial');
  await metStep(page);
  const tick = page.locator('[data-test-tick]');
  expect(await tick.evaluate((el) => getComputedStyle(el).animationName)).toBe('led-on');
  expect(await tick.evaluate((el) => getComputedStyle(el).animationIterationCount)).toBe('1');
  expect(await tick.evaluate((el) => getComputedStyle(el).boxShadow)).not.toBe('none');
});

test.describe('reduced motion', () => {
  test.use({ reducedMotion: 'reduce' });

  test('a met Step shows its tick without animation', async ({ page }) => {
    await openBench(page, 'blink-serial');
    await metStep(page);
    const tick = page.locator('[data-test-tick]');
    expect(await tick.evaluate((el) => getComputedStyle(el).animationName)).toBe('none');
    expect(await tick.evaluate((el) => getComputedStyle(el).backgroundColor)).not.toBe('rgba(0, 0, 0, 0)');
  });
});
