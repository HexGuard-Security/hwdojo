import { expect, test, type Page } from '@playwright/test';
import { makeAdmin, needsDatabase, releaseContent, signIn, contentRow } from './helpers.ts';

// Publish at… (spec #139, ticket #150).
test.skip(needsDatabase, 'needs the dev/test Postgres cluster (TEST_DATABASE_URL)');
test.describe.configure({ timeout: 120_000 });

type Item = { id: number; slug: string; title: string; state: string; hasChanges: boolean; scheduledAt: string | null };
const itemOf = (page: Page, slug: string) => page.evaluate(async (s) => ((await (await fetch('/api/admin/content/items')).json()) as { items: Item[] }).items.find((i) => i.slug === s)!, slug);
const saved = (page: Page, id: number, text: string) =>
  expect.poll(async () => ((await (await page.request.get(`/api/admin/content/items/${id}`)).json()) as { body: string }).body, { timeout: 15_000 }).toContain(text);
/** A datetime-local value `hours` from now, in the browser's time zone. */
const localIn = (page: Page, hours: number) =>
  page.evaluate((h) => {
    const d = new Date(Date.now() + h * 3_600_000);
    const p = (n: number) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
  }, hours);

test('schedule a Publish, see it on the list and Overview, cancel it, schedule again and let it run', async ({ page }) => {
  const email = await signIn(page, '/');
  makeAdmin(email);
  await signIn(page, '/admin/content', email);
  await expect(page.locator('[data-items]')).toHaveAttribute('aria-busy', 'false');
  const { id, title } = await itemOf(page, 'what-is-a-glitch');

  // Unpublished changes to schedule.
  await page.goto(`/admin/content/edit?id=${id}`);
  await expect(page.locator('.hw-doc')).toHaveAttribute('contenteditable', 'true');
  await page.getByRole('button', { name: 'View as Markdown' }).click();
  const md = page.getByLabel('Markdown');
  await md.fill(`${await md.inputValue()}\nA line that goes live on schedule.\n`);
  await page.getByRole('button', { name: 'View as Markdown' }).click();
  await saved(page, id, 'A line that goes live on schedule.');

  // Publish… at a time: a past time is refused in the dialog; a future one is scheduled.
  await page.getByRole('button', { name: 'Publish…' }).click();
  const dialog = page.getByRole('dialog', { name: /^Publish/ });
  await expect(dialog.locator('[data-publish-checking]')).toBeHidden({ timeout: 60_000 });
  await dialog.getByLabel('At a date and time').check();
  await expect(dialog.getByRole('button', { name: 'Schedule', exact: true })).toBeVisible();
  const when = dialog.getByLabel('Publish at');
  await when.fill(await localIn(page, -1));
  await dialog.getByRole('button', { name: 'Schedule', exact: true }).click();
  await expect(dialog.getByRole('alert')).toHaveText('Choose a date and time in the future.');
  await when.fill(await localIn(page, 2));
  await dialog.getByLabel('What changed (optional, kept in the history)').fill('Scheduled line');
  await dialog.getByRole('button', { name: 'Schedule', exact: true }).click();
  await expect(dialog).toBeHidden();
  await expect(page.locator('[data-save-status]')).toContainText(`“${title}” publishes`);
  await expect(page.locator('[data-scheduled]')).toContainText('Publishes');
  await expect(page.getByRole('button', { name: 'Cancel schedule' })).toBeVisible();

  // Shown on the Overview's Scheduled card…
  await page.goto('/admin');
  const card = page.locator('[data-content-card="scheduled"]');
  await expect(card).toBeVisible();
  await expect(card.getByRole('listitem').filter({ hasText: title })).toContainText('Publishes');

  // …and in the Content list, where it can be cancelled.
  await page.goto('/admin/content');
  // The list is paginated: find the row by its title first.
  await contentRow(page, title);
  const row = page.locator(`tr[data-item="${id}"]`);
  await expect(row).toContainText('Publishes');
  await row.getByRole('button', { name: 'Cancel schedule' }).click();
  await expect(page.locator('[data-content-status]')).toHaveText(`The scheduled Publish of “${title}” is cancelled. Its changes stay unpublished.`);
  await expect(row).not.toContainText('Publishes');
  // Its time could come and go: nothing is Published.
  releaseContent({ schedules: true });
  expect(await itemOf(page, 'what-is-a-glitch')).toMatchObject({ hasChanges: true, scheduledAt: null });

  // Schedule again from the list, then let its time come: it Publishes like pressing Publish.
  await row.getByRole('button', { name: 'Publish…' }).click();
  await expect(dialog.locator('[data-publish-checking]')).toBeHidden({ timeout: 60_000 });
  await dialog.getByLabel('At a date and time').check();
  await when.fill(await localIn(page, 3));
  await dialog.getByRole('button', { name: 'Schedule', exact: true }).click();
  await expect(row).toContainText('Publishes');
  releaseContent({ schedules: true });
  await page.reload();
  await expect(row).not.toContainText('Publishes');
  expect(await itemOf(page, 'what-is-a-glitch')).toMatchObject({ hasChanges: false, scheduledAt: null });
});
