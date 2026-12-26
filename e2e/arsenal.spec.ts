import { expect, test, type Locator, type Page } from '@playwright/test';
import { tabTo } from './helpers.ts';

const detail = '/arsenal/shuriken-mk1';
const views = { angle: '', front: '-front', back: '-back', backAngle: '-back-angle', layout: '-layout' };

async function expectRender(image: Locator, suffix: string, expanded = false) {
  await expect(image).toBeVisible();
  const name = new RegExp(`/shuriken-mk1${suffix}-${expanded ? '960' : '(480|960)'}[.](avif|webp)$`);
  await expect.poll(() => image.evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth ? img.currentSrc : '')).toMatch(name);
}

async function expectScreen(page: Page, id: string) {
  const firmware = page.locator('#firmware');
  await expect(firmware.locator(`[data-firmware-screen="${id}"]`)).toBeChecked();
  await expect(firmware.locator('[data-firmware-panel]:visible')).toHaveAttribute('data-firmware-panel', id);
  const image = firmware.locator(`[data-firmware-panel="${id}"] img`);
  await image.scrollIntoViewIfNeeded();
  await expect(image).toHaveAttribute('src', `/images/arsenal/shuriken-ui-${id}.png`);
  await expect(image).toHaveJSProperty('naturalWidth', 240);
}

for (const javaScriptEnabled of [true, false]) {
  test.describe(`Arsenal labels with JavaScript ${javaScriptEnabled ? 'on' : 'off'}`, () => {
    test.use({ javaScriptEnabled, viewport: { width: 360, height: 800 } });

    test('explains each term on a narrow screen', async ({ page }) => {
      await page.goto('/arsenal');
      const name = 'What these labels mean';
      const section = page.getByRole('region', { name });
      await expect(section.getByRole('heading', { name, level: 2 })).toBeVisible();
      const terms = section.locator('dl dt');
      await expect(terms).toHaveText(['Concept', 'Virtual board', 'Render', 'Prototype', 'Tested unit']);
      for (const item of await section.locator('dl > div').all()) {
        await expect(item.locator('dt')).toBeVisible();
        await expect(item.locator('dd')).toBeVisible();
      }
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
    });
  });
}

for (const path of ['/arsenal', detail]) {
  test(`${path} switches board renders and opens the chosen layout at full resolution`, async ({ page }) => {
    await page.goto(path);
    const main = page.getByRole('main');
    const purchase = { name: /^(buy|pre[ -]?order|order now|add to (cart|bag)|check ?out)\b/i };
    await expect(main.getByRole('button', purchase)).toHaveCount(0);
    await expect(main.getByRole('link', purchase)).toHaveCount(0);

    const gallery = main.locator('[data-board-gallery]');
    await expect(main.getByRole('heading', { name: 'SHURIKEN Mk.I', exact: true })).toBeVisible();
    await expect(gallery.locator('[data-board-view]')).toHaveCount(5);
    for (const [view, suffix] of Object.entries(views)) {
      const choice = gallery.locator(`[data-board-view="${view}"]`);
      if (view !== 'angle') await choice.click();
      await expect(gallery.locator('[data-board-view][aria-pressed=true]')).toHaveAttribute('data-board-view', view);
      await expectRender(gallery.locator('picture[data-view]:visible img'), suffix);
    }
    const trigger = page.locator('[data-board-expand]');
    await tabTo(page, trigger);
    await page.keyboard.press('Enter');
    const dialog = page.locator('dialog[data-board-dialog]');
    await expectRender(dialog.locator('img:visible'), views.layout, true);
    await dialog.locator('[data-zoom]').click();
    await expect.poll(() => dialog.locator('.canvas').evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(true);
    await dialog.locator('[data-next-view]').click();
    await expectRender(dialog.locator('img:visible'), views.angle, true);
    await expect(dialog.locator('.canvas')).not.toHaveClass(/zoomed/);
    await page.keyboard.press('ArrowLeft');
    await expectRender(dialog.locator('img:visible'), views.layout, true);
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await expect(trigger).toBeFocused();
    await expect(gallery.locator('[data-board-view="layout"]')).toHaveAttribute('aria-pressed', 'true');
  });
}

test('each practice target links to exactly the published lab overviews for that board', async ({ page }) => {
  // The local test catalog contains fewer published labs than the live site and an extra camera fixture.
  await page.goto('/labs');
  const labs = await page.locator('li[data-lab][data-board]:not([data-lab^="fixture-"]):not(:has(.status))').evaluateAll((rows) =>
    rows.map((row) => ({ board: row.getAttribute('data-board'), href: row.querySelector('a')!.getAttribute('href')! })),
  );
  await page.goto('/arsenal');
  const targets = page.locator('[data-target]');
  await expect(targets).toHaveCount(11);
  const ids = await targets.evaluateAll((rows) => rows.map((row) => row.getAttribute('data-target')));
  expect(new Set(ids).size).toBe(11);
  for (const { board } of labs) if (board !== 'arduino-uno') expect(ids).toContain(board);
  for (const target of await targets.all()) {
    const id = await target.getAttribute('data-target');
    const expected = labs.filter((lab) => lab.board === id).map((lab) => lab.href).sort();
    if (!expected.length) {
      await expect(target.locator('details, a[href]')).toHaveCount(0);
      continue;
    }
    const summary = target.locator('details > summary');
    await expect(summary).toHaveAccessibleName(new RegExp((await target.locator('h3').textContent())!));
    await summary.click();
    const actual = await target.getByRole('link').evaluateAll((links) => links.map((a) => a.getAttribute('href')).sort());
    expect(actual, id!).toEqual(expected);
  }
});

test.describe('on a phone', () => {
  test.use({ viewport: { width: 360, height: 800 }, hasTouch: true });

  test('filtering by availability and exploring the firmware screens works by touch', async ({ page }) => {
    await page.goto('/arsenal');
    const all = page.locator('[data-target]');
    const virtual = all.filter({ has: page.locator('details') });
    const planned = all.filter({ hasNot: page.locator('details') });
    for (const key of ['planned', 'virtual', 'all']) {
      const filter = page.locator(`[data-target-filter="${key}"]`);
      await filter.tap();
      await expect(page.locator('[data-target-filter][aria-pressed=true]')).toHaveAttribute('data-target-filter', key);
      await expect(virtual.filter({ visible: true })).toHaveCount(key === 'planned' ? 0 : await virtual.count());
      await expect(planned.filter({ visible: true })).toHaveCount(key === 'virtual' ? 0 : await planned.count());
    }
    await page.locator('[data-board-view="back"]').tap();
    await page.locator('[data-board-expand]').tap();
    await expectRender(page.locator('dialog[data-board-dialog] img:visible'), views.back, true);
    await page.keyboard.press('Escape');
    await page.locator(`main a[href="${detail}"]`).first().tap();
    await expect(page).toHaveURL(detail);
    await expectScreen(page, 'home');
    await page.locator('[data-firmware-screen="home"]').focus();
    await page.keyboard.press('ArrowRight');
    await expectScreen(page, 'subghz');
    for (const id of ['gpio', 'files', 'settings', 'about', 'home']) {
      await page.locator(`[data-firmware-choice="${id}"]`).tap();
      await expectScreen(page, id);
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
  });

  test.describe('without JavaScript', () => {
    test.use({ javaScriptEnabled: false });

    test('lab links, the product page and firmware previews remain usable', async ({ page }) => {
      await page.goto('/arsenal');
      await expect(page.locator('[data-target-filter]:visible')).toHaveCount(0);
      await expect(page.locator('[data-target]:visible')).toHaveCount(11);
      const camera = page.locator('[data-target="hwdojo-cam"]');
      await camera.locator('details > summary').tap();
      await camera.locator('a[href="/labs/uart-console"]').tap();
      await expect(page).toHaveURL('/labs/uart-console');
      await page.goBack();
      await page.locator(`main a[href="${detail}"]`).first().tap();
      await expect(page).toHaveURL(detail);
      await page.locator('[data-firmware-choice="about"]').tap();
      await expectScreen(page, 'about');
    });
  });
});
