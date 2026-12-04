import { expect, test } from '@playwright/test';
import { giveRole, makeAdmin, needsDatabase, releaseContent, signIn } from './helpers.ts';

// Labs in the admin (spec #139, ticket #152).
test.skip(needsDatabase, 'needs the dev/test Postgres cluster (TEST_DATABASE_URL)');
test.describe.configure({ timeout: 120_000 });

test('an Admin edits a Lab’s text and Steps (not which Steps exist), and changes free or paid with a reason', async ({ page }) => {
  const email = await signIn(page, '/');
  makeAdmin(email);
  await signIn(page, '/admin/content', email);
  await expect(page.locator('[data-items]')).toHaveAttribute('aria-busy', 'false');
  await page.getByRole('button', { name: 'Labs', exact: true }).click();
  const row = page.locator('[data-items] tr').filter({ hasText: 'Fixture Paid Lab' });
  await row.getByRole('link', { name: 'Edit' }).click();
  await expect(page.locator('.hw-doc')).toHaveAttribute('contenteditable', 'true');
  const id = Number(new URL(page.url()).searchParams.get('id'));

  // The package is shown, not edited; no address change or search panel for a Lab.
  await expect(page.getByText('Lab package (in git): hwdojo-cam; tools: uart-adapter.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Change address…' })).toBeHidden();
  await expect(page.getByRole('button', { name: 'Search & sharing' })).toBeHidden();
  await expect(page.getByLabel('Minutes')).toHaveValue('10');

  // Steps: the package's, in order; their words are editable.
  const steps = page.getByRole('region', { name: 'Steps' });
  await expect(steps.getByRole('group')).toHaveCount(1);
  const unlock = steps.getByRole('group', { name: 'Step 1: unlock' });
  const hints = unlock.getByLabel('Hints (one per line)');
  const hint = `A fresh hint ${Date.now().toString(36)}`;
  await hints.fill(`${await hints.inputValue()}\n${hint}`.trim());
  await page.getByLabel('What you’ll learn').fill('How Paid access works\nWhere the Pass is checked');
  await expect
    .poll(async () => ((await (await page.request.get(`/api/admin/content/items/${id}`)).json()) as { steps: { hints: string[] }[]; fields: { learn: string[] } }), { timeout: 15_000 })
    .toMatchObject({ steps: [{ hints: expect.arrayContaining([hint]) }], fields: { learn: ['How Paid access works', 'Where the Pass is checked'] } });

  // Free or paid: Admin-only, with a reason.
  await expect(page.locator('[data-access]')).toHaveText('Paid (needs a Pass)');
  await page.getByRole('button', { name: 'Change free or paid…' }).click();
  const dialog = page.getByRole('dialog', { name: 'Free or paid' });
  await expect(dialog.getByLabel('Access')).toHaveValue('free');
  await dialog.getByRole('button', { name: 'Change access' }).click();
  await expect(dialog.getByRole('alert')).toHaveText('Give a reason of at least 3 characters.');
  await dialog.getByLabel('Reason (kept in the audit log)').fill('Free for the workshop');
  await dialog.getByRole('button', { name: 'Change access' }).click();
  await expect(dialog).toBeHidden();
  await expect(page.locator('[data-save-status]')).toHaveText('Access changed to Free. It goes live in the next content Release.');

  // While that Release is pending the Lab waits (as after a Publish); once it's live, change it back
  // so the fixture stays as it was for other tests.
  await expect(page.getByRole('button', { name: 'Change free or paid…' })).toBeHidden();
  releaseContent();
  await page.reload();
  await expect(page.locator('[data-access]')).toHaveText('Free');
  await page.getByRole('button', { name: 'Change free or paid…' }).click();
  await dialog.getByLabel('Reason (kept in the audit log)').fill('Workshop over');
  await dialog.getByRole('button', { name: 'Change access' }).click();
  await expect(page.locator('[data-save-status]')).toHaveText('Access changed to Paid (needs a Pass). It goes live in the next content Release.');
  releaseContent();
});

test('an Editor sees the Lab but can’t change free or paid', async ({ browser }) => {
  const admin = await (await browser.newContext()).newPage();
  const adminEmail = await signIn(admin, '/');
  makeAdmin(adminEmail);
  await signIn(admin, '/admin', adminEmail);
  const editor = await (await browser.newContext()).newPage();
  const editorEmail = await signIn(editor, '/');
  await giveRole(admin, editorEmail, 'editor');
  await signIn(editor, '/admin/content', editorEmail);
  await expect(editor.locator('[data-items]')).toHaveAttribute('aria-busy', 'false');
  await editor.getByRole('button', { name: 'Labs', exact: true }).click();
  await editor.locator('[data-items] tr').filter({ hasText: 'Fixture Paid Lab' }).getByRole('link', { name: 'Edit' }).click();
  await expect(editor.getByRole('region', { name: 'Steps' })).toBeVisible();
  await expect(editor.getByRole('button', { name: 'Change free or paid…' })).toBeHidden();
  const id = Number(new URL(editor.url()).searchParams.get('id'));
  const status = await editor.evaluate(async (p) => (await fetch(p, { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ access: 'free', reason: 'Sneaky' }) })).status, `/api/admin/content/items/${id}/access`);
  expect(status).toBe(403);
});
