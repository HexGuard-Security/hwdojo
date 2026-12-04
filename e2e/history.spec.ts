import { expect, test, type Page } from '@playwright/test';
import { makeAdmin, needsDatabase, releaseContent, signIn } from './helpers.ts';

// History, compare and restore (spec #139, ticket #149).
test.skip(needsDatabase, 'needs the dev/test Postgres cluster (TEST_DATABASE_URL)');
test.describe.configure({ timeout: 120_000 });

const saved = (page: Page, id: number, text: string) =>
  expect.poll(async () => ((await (await page.request.get(`/api/admin/content/items/${id}`)).json()) as { body: string }).body, { timeout: 15_000 }).toContain(text);

test('Publish notes show in history; versions compare side by side; Restore makes an ordinary draft and keeps what it replaced', async ({ page }) => {
  const email = await signIn(page, '/');
  makeAdmin(email);
  await signIn(page, '/admin/content', email);
  await expect(page.locator('[data-items]')).toHaveAttribute('aria-busy', 'false');
  const id = await page.evaluate(async () => ((await (await fetch('/api/admin/content/items')).json()) as { items: { id: number; slug: string }[] }).items.find((i) => i.slug === 'spi-flash-basics')!.id);

  // Change the title and add a closing line, then Publish with a note.
  await page.goto(`/admin/content/edit?id=${id}`);
  await expect(page.locator('.hw-doc')).toBeVisible();
  const title = await page.getByLabel('Title', { exact: true }).inputValue();
  await page.getByLabel('Title', { exact: true }).fill(`${title}, revised`);
  await page.getByRole('button', { name: 'View as Markdown' }).click();
  const md = page.getByLabel('Markdown');
  await md.fill(`${await md.inputValue()}\nA closing line added for the history test.\n`);
  await page.getByRole('button', { name: 'View as Markdown' }).click();
  await saved(page, id, 'A closing line added for the history test.');
  await page.getByRole('button', { name: 'Publish…' }).click();
  const dialog = page.getByRole('dialog', { name: /^Publish/ });
  await expect(dialog.locator('[data-publish-checking]')).toBeHidden({ timeout: 60_000 });
  await dialog.getByLabel('What changed (optional, kept in the history)').fill('Added a closing line');
  await dialog.getByRole('button', { name: 'Publish', exact: true }).click();
  await expect(page.locator('[data-chip]')).toHaveText('Publishing…');
  releaseContent();

  // Unpublished work after that, to be replaced by a Restore.
  await page.reload();
  await expect(page.locator('.hw-doc')).toHaveAttribute('contenteditable', 'true');
  await page.locator('.hw-doc p').first().click();
  await page.keyboard.press('End');
  await page.keyboard.type(' Work in progress.');
  await saved(page, id, 'Work in progress.');

  await page.getByRole('link', { name: 'History' }).click();
  const versions = page.locator('[data-versions] li');
  await expect(versions).toHaveCount(3);
  await expect(versions.nth(0)).toContainText('Unpublished changes');
  await expect(versions.nth(1)).toContainText('Live');
  await expect(versions.nth(1)).toContainText('“Added a closing line”');
  await expect(versions.nth(1).getByRole('link', { name: /^Release \d+$/ })).toBeVisible();
  await expect(versions.nth(2)).toContainText('Was live');
  await expect(versions.nth(2)).toContainText('Imported');

  // Default: unpublished changes against live.
  await expect(page.locator('[data-compare-title]')).toContainText('Comparing Live');
  await expect(page.locator('[data-blocks] ins').filter({ hasText: 'Work in progress.' })).toBeVisible();

  // The first version against live: the title in the field list, the added line highlighted.
  await versions.nth(2).getByRole('button', { name: 'Compare with live' }).click();
  await expect(page.locator('[data-fields]')).toContainText('Title');
  await expect(page.locator('[data-fields] ins')).toHaveText(`${title}, revised`);
  await expect(page.locator('[data-blocks] .row.added ins')).toHaveText('A closing line added for the history test.');

  // Restore the first version: an ordinary draft; the work in progress becomes a Discarded draft.
  await versions.nth(2).getByRole('button', { name: 'Restore this version…' }).click();
  const confirm = page.getByRole('dialog', { name: /^Restore the version from/ });
  await expect(confirm).toContainText('kept in history as a Discarded draft');
  await confirm.getByRole('button', { name: 'Restore this version' }).click();
  await expect(page).toHaveURL(new RegExp(`/admin/content/edit\\?id=${id}&restored=1`));
  await expect(page.locator('[data-save-status]')).toHaveText('Version restored as unpublished changes.');
  await expect(page.getByLabel('Title', { exact: true })).toHaveValue(title);
  await expect(page.locator('[data-chip]')).toHaveText('Published · unpublished changes');

  await page.getByRole('link', { name: 'History' }).click();
  await expect(versions).toHaveCount(4);
  await expect(versions.nth(0)).toContainText('Restored from the version of');
  await expect(page.locator('[data-versions]')).toContainText('Discarded draft');
  await expect(versions.filter({ has: page.locator('.badge.live') })).toContainText('“Added a closing line”');
});
