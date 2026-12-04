import { expect, test, type Page } from '@playwright/test';
import { makeAdmin, needsDatabase, signIn } from './helpers.ts';

// The block editor (spec #139, ticket #145).
test.skip(needsDatabase, 'needs the dev/test Postgres cluster (TEST_DATABASE_URL)');
test.describe.configure({ timeout: 120_000 });

// A 1×1 PNG.
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');

async function openEditor(page: Page, title: string) {
  const email = await signIn(page, '/');
  makeAdmin(email);
  await signIn(page, '/admin/content', email);
  await expect(page.locator('[data-items]')).toHaveAttribute('aria-busy', 'false');
  await page.locator('[data-items] tr').filter({ has: page.getByText(title, { exact: true }) }).getByRole('link', { name: 'Edit' }).click();
  await expect(page.locator('.hw-doc')).toBeVisible();
  return Number(new URL(page.url()).searchParams.get('id'));
}
const bodyOf = async (page: Page, id: number) => ((await (await page.request.get(`/api/admin/content/items/${id}`)).json()) as { body: string }).body;
/** Waits until autosave has stored the words. */
const savedWith = (page: Page, id: number, text: string) => expect.poll(() => bodyOf(page, id), { timeout: 15_000 }).toContain(text);

test('a Lesson is written with a figure and an internal link, refused without alt text, then Published', async ({ page }) => {
  const id = await openEditor(page, 'Draft notes');
  await page.getByLabel('Summary').fill('Notes on where firmware hides, kept while the Lesson is being written.');

  // An internal link, found by search and stored as a reference.
  await page.locator('.hw-doc > *').last().click();
  await page.keyboard.press('End');
  await page.keyboard.press('Enter');
  await page.keyboard.type('Before this, read ');
  await page.keyboard.press('Control+k');
  const link = page.getByRole('dialog', { name: 'Link to' });
  await link.getByLabel(/Search Paths, Lessons and Labs/).fill('datasheet');
  await link.getByRole('option', { name: /Reading a datasheet/ }).click();
  await page.keyboard.type('.');

  // A figure from the + menu, with an uploaded image.
  await page.locator('.hw-gutter').getByRole('button', { name: 'Add a block below' }).click();
  await page.getByRole('menuitem', { name: 'Figure' }).click();
  const figure = page.locator('.hw-figure').last();
  const chooser = page.waitForEvent('filechooser');
  await figure.getByLabel('Image', { exact: true }).selectOption({ label: 'Upload an image…' });
  await (await chooser).setFiles({ name: 'Probe Pins.png', mimeType: 'image/png', buffer: PNG });
  await expect(figure.locator('img')).toBeVisible();
  await figure.locator('figcaption').click();
  await page.keyboard.type('The probe on the test pads.');
  await expect(figure.getByText('Add alt text: Publish is refused without it.')).toBeVisible();
  await expect(page.locator('[data-alt-warning]')).toBeVisible();
  await savedWith(page, id, '::figure[The probe on the test pads.]{src="./probe-pins.png"}');
  expect(await bodyOf(page, id)).toContain('Before this, read [Reading a datasheet](lesson:fixture-firmware/reading-a-datasheet).');

  // No alt text: Publish is refused, in the build's words.
  await page.getByRole('button', { name: 'Publish…' }).click();
  const publish = page.getByRole('dialog', { name: 'Publish “Draft notes”' });
  await expect(publish.getByText('Publish is blocked until these are fixed:')).toBeVisible({ timeout: 60_000 });
  await expect(publish.getByText(/figure \.\/probe-pins\.png needs a non-empty alt attribute/)).toBeVisible();
  await publish.getByRole('button', { name: 'Cancel' }).click();

  await figure.getByLabel('Alt text (what the image shows)').fill('A probe’s pogo pins resting on three test pads');
  await expect(page.locator('[data-alt-warning]')).toBeHidden();
  await savedWith(page, id, 'alt="A probe’s pogo pins resting on three test pads"');
  await page.getByRole('button', { name: 'Publish…' }).click();
  await expect(publish.locator('[data-publish-checking]')).toBeHidden({ timeout: 60_000 });
  await expect(publish.getByText('Publish is blocked until these are fixed:')).toBeHidden();
  await publish.getByRole('button', { name: 'Publish', exact: true }).click();
  await expect(page.locator('[data-save-status]')).toHaveText('“Draft notes” is publishing. It goes live within a couple of minutes.');
  await expect(page.locator('[data-chip]')).toHaveText('Publishing…');
  await expect(page.getByText('This is being published. Editing opens again once it’s live.')).toBeVisible();
  await expect(page.locator('.hw-doc')).toHaveAttribute('contenteditable', 'false');
});

test('autosave keeps changes in the working Revision; the live page doesn’t change until Publish', async ({ page }) => {
  const id = await openEditor(page, 'Building a safe lab');
  const live = await (await page.request.get('/paths/getting-started/building-a-safe-lab')).text();
  await page.locator('.hw-doc p').first().click();
  await page.keyboard.press('Home');
  await page.keyboard.type('Freshly edited. ');
  await savedWith(page, id, 'Freshly edited. ');
  await expect(page.locator('[data-save-status]')).toHaveText('Saved. The live page changes when you Publish.');
  await expect(page.locator('[data-chip]')).toHaveText('Published · unpublished changes');
  expect(await (await page.request.get('/paths/getting-started/building-a-safe-lab')).text()).toBe(live);

  // View as Markdown shows the same words, and edits there come back to the blocks.
  await page.getByRole('button', { name: 'View as Markdown' }).click();
  const md = page.getByLabel('Markdown');
  await expect(md).toHaveValue(/Freshly edited\. /);
  await md.fill(`${await md.inputValue()}\nA closing line from Markdown.\n`);
  await page.getByRole('button', { name: 'View as Markdown' }).click();
  await expect(page.locator('.hw-doc').getByText('A closing line from Markdown.')).toBeVisible();
  await savedWith(page, id, 'A closing line from Markdown.');
});

test('the block menu moves, duplicates and deletes blocks by keyboard, and Undo brings a deleted block back', async ({ page }) => {
  const id = await openEditor(page, 'Logic analyzers and serial adapters');
  const blocks = page.locator('.hw-doc > *');
  const first = (await blocks.nth(0).innerText()).trim();
  const second = (await blocks.nth(1).innerText()).trim();

  await blocks.nth(0).click();
  await page.keyboard.press('Shift+F10');
  const menu = page.getByRole('menu', { name: 'Block actions' });
  await expect(menu.getByRole('menuitem', { name: 'Move up' })).toBeDisabled();
  await expect(menu.getByRole('menuitem', { name: 'Move down' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(blocks.nth(0)).toHaveText(second);
  await expect(blocks.nth(1)).toHaveText(first);
  await expect(page.locator('[data-announce]')).toHaveText('Block moved down');

  // Alt+↑ moves it back.
  await page.keyboard.press('Alt+ArrowUp');
  await expect(blocks.nth(0)).toHaveText(first);

  // Duplicate, then Delete the copy, then Undo.
  const count = await blocks.count();
  await page.keyboard.press('Shift+F10');
  await page.keyboard.press('ArrowDown');
  await expect(menu.getByRole('menuitem', { name: 'Duplicate' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(blocks).toHaveCount(count + 1);
  await page.keyboard.press('Shift+F10');
  await page.keyboard.press('End');
  await expect(menu.getByRole('menuitem', { name: 'Delete' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(blocks).toHaveCount(count);
  await expect(page.locator('[data-toast]')).toContainText('Block deleted');
  await page.locator('[data-toast]').getByRole('button', { name: 'Undo' }).click();
  await expect(blocks).toHaveCount(count + 1);
  await page.keyboard.press('Control+z');
  await expect(blocks).toHaveCount(count);
  await page.keyboard.press('Control+Shift+z');
  await expect(blocks).toHaveCount(count + 1);
  // The duplicate is saved as two copies of the first block, still first.
  await expect.poll(async () => (await bodyOf(page, id)).split(first).length - 1, { timeout: 15_000 }).toBe(2);
});

test('dragging ⋮⋮ moves a block, as the block menu does', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 1600 });
  const id = await openEditor(page, 'Measuring with a multimeter');
  const blocks = page.locator('.hw-doc > *');
  const first = (await blocks.nth(0).innerText()).trim();
  await blocks.nth(0).hover();
  const grip = (await page.locator('.hw-gutter').getByRole('button', { name: 'Block actions' }).boundingBox())!;
  const target = (await blocks.nth(3).boundingBox())!;
  await page.mouse.move(grip.x + grip.width / 2, grip.y + grip.height / 2);
  await page.mouse.down();
  await page.mouse.move(grip.x + 30, grip.y + 30, { steps: 5 });
  await page.mouse.move(target.x + 20, target.y + 2, { steps: 10 });
  await page.mouse.up();
  await expect(blocks.nth(2)).toHaveText(first);
  await expect(page.locator('[data-announce]')).toHaveText('Block moved');
  await expect.poll(async () => (await bodyOf(page, id)).indexOf(first), { timeout: 15_000 }).toBeGreaterThan(0);
});
