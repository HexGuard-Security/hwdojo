import { expect, test, type Page } from '@playwright/test';
import { makeAdmin, needsDatabase, signIn } from './helpers.ts';

// The admin's Content list (spec #139, ticket #144).
test.skip(needsDatabase, 'needs the dev/test Postgres cluster (TEST_DATABASE_URL)');

async function giveRole(admin: Page, email: string, role: 'editor' | 'reviewer') {
  const origin = new URL(admin.url()).origin;
  const found = (await (await admin.request.get(`/api/admin/accounts?email=${encodeURIComponent(email)}`)).json()) as { accounts: { id: string }[] };
  await admin.request.post(`/api/admin/accounts/${found.accounts[0]!.id}/roles`, { data: { role, grant: true, reason: `Joined as ${role}` }, headers: { origin } });
}

test.describe.configure({ timeout: 120_000 });

test('an Editor sees every item with its state, starts a Draft, and deletes it; a Reviewer only reads', async ({ browser }) => {
  const admin = await (await browser.newContext()).newPage();
  const adminEmail = await signIn(admin, '/');
  makeAdmin(adminEmail);
  await signIn(admin, '/admin', adminEmail);
  const editor = await (await browser.newContext()).newPage();
  const editorEmail = await signIn(editor, '/');
  const reviewer = await (await browser.newContext()).newPage();
  const reviewerEmail = await signIn(reviewer, '/');
  await giveRole(admin, editorEmail, 'editor');
  await giveRole(admin, reviewerEmail, 'reviewer');
  await signIn(editor, '/admin/content', editorEmail);
  await signIn(reviewer, '/admin/content', reviewerEmail);

  const items = editor.locator('[data-items]');
  await expect(items).toHaveAttribute('aria-busy', 'false');
  const row = (page: Page, title: string) => page.locator('[data-items] tr').filter({ has: page.getByText(title, { exact: true }) });
  await expect(row(editor, 'Reading a datasheet').getByText('Published', { exact: true })).toBeVisible();
  await expect(row(editor, 'Old tools').getByText('Retired', { exact: true })).toBeVisible();
  await expect(row(editor, 'Draft notes').getByText('Draft', { exact: true })).toBeVisible();

  // Filters.
  await editor.getByRole('button', { name: 'Paths', exact: true }).click();
  await expect(row(editor, 'Reading a datasheet')).toHaveCount(0);
  await editor.getByRole('button', { name: 'Articles', exact: true }).click();
  await expect(editor.locator('[data-items]')).toContainText('Reading UART boot banners');
  await editor.getByRole('button', { name: 'Glossary', exact: true }).click();
  await expect(editor.getByText('No Glossary terms yet: they arrive with the Glossary.')).toBeVisible();
  await editor.getByRole('button', { name: 'All', exact: true }).click();
  await editor.getByPlaceholder('Filter by title').fill('datasheet');
  await expect(editor.locator('[data-items] tr')).toHaveCount(1);
  await editor.getByPlaceholder('Filter by title').fill('');

  // New… then Delete…
  await editor.getByRole('button', { name: 'New…' }).click();
  const dialog = editor.getByRole('dialog', { name: 'New Draft' });
  await dialog.getByLabel('Title').fill('Logic level shifting');
  await dialog.getByRole('button', { name: 'Create Draft' }).click();
  await expect(editor.getByText('Draft “Logic level shifting” created.', { exact: false })).toBeVisible();
  const created = row(editor, 'Logic level shifting');
  await expect(created.getByText('Draft', { exact: true })).toBeVisible();
  await created.getByRole('button', { name: 'Delete…' }).click();
  await editor.getByRole('dialog', { name: 'Delete the Draft “Logic level shifting”?' }).getByRole('button', { name: 'Confirm' }).click();
  await expect(editor.getByText('Draft “Logic level shifting” deleted.')).toBeVisible();
  await expect(created).toHaveCount(0);

  // The Reviewer reads only.
  await expect(reviewer.locator('[data-items]')).toHaveAttribute('aria-busy', 'false');
  await expect(row(reviewer, 'Reading a datasheet').getByRole('link', { name: 'View', exact: true })).toBeVisible();
  await expect(reviewer.getByRole('button', { name: /Publish…|Delete…|Retire…|New…/ })).toHaveCount(0);
});

test('Publish checks a production build first and refuses what would break it', async ({ page }) => {
  const email = await signIn(page, '/');
  makeAdmin(email);
  await signIn(page, '/admin/content', email);
  await expect(page.locator('[data-items]')).toHaveAttribute('aria-busy', 'false');
  // A brand-new Lesson has no summary and isn't in any Module of its Path yet: Publish is refused.
  await page.getByRole('button', { name: 'New…' }).click();
  const create = page.getByRole('dialog', { name: 'New Draft' });
  const title = `Unfinished ${Date.now()}`;
  await create.getByLabel('Title').fill(title);
  await create.getByLabel('Path').selectOption({ label: 'Getting started' });
  await create.getByRole('button', { name: 'Create Draft' }).click();
  const row = page.locator('[data-items] tr').filter({ has: page.getByText(title, { exact: true }) });
  await row.getByRole('button', { name: 'Publish…' }).click();
  const dialog = page.getByRole('dialog', { name: `Publish “${title}”` });
  await expect(dialog.getByText('Publish is blocked until these are fixed:')).toBeVisible({ timeout: 60_000 });
  // The build's own words: the new Lesson has no summary yet.
  await expect(dialog.locator('[data-publish-errors] li').filter({ hasText: /^summary:/ })).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Publish', exact: true })).toBeDisabled();
  await dialog.getByRole('button', { name: 'Cancel' }).click();

  // The Overview lists it under "Your drafts".
  await page.goto('/admin');
  await expect(page.locator('[data-content-card="drafts"]').getByText(title)).toBeVisible();
});
