import { expect, test, type Browser, type Page } from '@playwright/test';
import { makeAdmin, needsDatabase, signIn } from './helpers.ts';

// Soft lock and Take over (spec #139, ticket #148). The e2e server shortens "gone quiet" to 3 s.
test.skip(needsDatabase, 'needs the dev/test Postgres cluster (TEST_DATABASE_URL)');
test.describe.configure({ timeout: 120_000 });

async function writer(browser: Browser): Promise<Page> {
  const page = await (await browser.newContext()).newPage();
  const email = await signIn(page, '/');
  makeAdmin(email);
  await signIn(page, '/admin/content', email);
  await expect(page.locator('[data-items]')).toHaveAttribute('aria-busy', 'false');
  return page;
}
const idOf = (page: Page, slug: string) =>
  page.evaluate(async (s) => ((await (await fetch('/api/admin/content/items')).json()) as { items: { id: number; slug: string }[] }).items.find((i) => i.slug === s)!.id, slug);

test('a second writer gets a read-only view while the first edits, can Take over once they go quiet, and keeps their last save', async ({ browser }) => {
  const first = await writer(browser);
  const second = await writer(browser);
  const id = await idOf(first, 'what-is-hardware-hacking');
  const body = async () => ((await (await first.request.get(`/api/admin/content/items/${id}`)).json()) as { body: string }).body;

  await first.goto(`/admin/content/edit?id=${id}`);
  await expect(first.locator('.hw-doc')).toHaveAttribute('contenteditable', 'true');
  await first.locator('.hw-doc p').first().click();
  await first.keyboard.press('Control+Home');
  await first.keyboard.type('First writer’s words. ');
  await expect.poll(body, { timeout: 15_000 }).toContain('First writer’s words. ');

  // The second writer: read-only, told who's editing; Take over waits for the first to go quiet.
  await second.goto(`/admin/content/edit?id=${id}`);
  const lock = second.locator('[data-lock]');
  await expect(lock).toContainText('is editing, so this is read-only');
  await expect(second.locator('.hw-doc')).toHaveAttribute('contenteditable', 'false');
  await expect(second.getByLabel('Title', { exact: true })).toHaveJSProperty('readOnly', true);
  // Writes are refused on the server too, not just in the page.
  const refused = await second.request.post(`/api/admin/content/items/${id}/save`, { data: { body: 'x' }, headers: { origin: new URL(second.url()).origin } });
  expect(refused.status()).toBe(409);
  expect(((await refused.json()) as { code: string }).code).toBe('LOCKED');

  // Quiet (3 s here): Take over opens and starts from the first writer's last save.
  await expect(lock.getByRole('button', { name: 'Take over' })).toBeEnabled({ timeout: 15_000 });
  await expect(lock).toContainText('Taking over keeps their last save');
  await lock.getByRole('button', { name: 'Take over' }).click();
  await expect(second.locator('[data-save-status]')).toHaveText('You’re editing now, starting from the last save.');
  await expect(second.locator('.hw-doc')).toHaveAttribute('contenteditable', 'true');
  await expect(second.locator('.hw-doc')).toContainText('First writer’s words.');
  await expect(lock).toBeHidden();

  // The first writer's next change is refused; their page says so and turns read-only.
  await first.locator('.hw-doc p').first().click();
  await first.keyboard.type('Too late. ');
  await expect(first.locator('[data-save-status]')).toContainText('took over. Everything up to your last save is kept.', { timeout: 15_000 });
  await expect(first.locator('.hw-doc')).toHaveAttribute('contenteditable', 'false');
  await expect(first.locator('[data-lock]')).toContainText('is editing');
  expect(await body()).not.toContain('Too late.');

  // The second writer saves normally.
  await second.locator('.hw-doc p').first().click();
  await second.keyboard.press('Control+Home');
  await second.keyboard.type('Second writer’s words. ');
  await expect.poll(body, { timeout: 15_000 }).toContain('Second writer’s words. ');
  expect(await body()).toContain('First writer’s words. ');
});

test('leaving the editor lets go of the item at once', async ({ browser }) => {
  const first = await writer(browser);
  const second = await writer(browser);
  const id = await idOf(first, 'how-labs-work');
  await first.goto(`/admin/content/edit?id=${id}`);
  await expect(first.locator('.hw-doc')).toHaveAttribute('contenteditable', 'true');
  await first.goto('/admin/content');
  await expect(first.locator('[data-items]')).toHaveAttribute('aria-busy', 'false');
  await second.goto(`/admin/content/edit?id=${id}`);
  await expect(second.locator('.hw-doc')).toHaveAttribute('contenteditable', 'true');
  await expect(second.locator('[data-lock]')).toBeHidden();
});
