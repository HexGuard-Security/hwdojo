import { expect, test, type Page } from '@playwright/test';
import { makeAdmin, needsDatabase, recordCodeRelease, signIn } from './helpers.ts';

// The Releases section (spec #139, ticket #143).
test.skip(needsDatabase, 'needs the dev/test Postgres cluster (TEST_DATABASE_URL)');

async function asRole(page: Page, role: 'admin' | 'editor', admin?: Page) {
  const email = await signIn(page, '/');
  if (role === 'admin') makeAdmin(email);
  else {
    const origin = new URL(admin!.url()).origin;
    const found = (await (await admin!.request.get(`/api/admin/accounts?email=${encodeURIComponent(email)}`)).json()) as { accounts: { id: string }[] };
    await admin!.request.post(`/api/admin/accounts/${found.accounts[0]!.id}/roles`, { data: { role: 'editor', grant: true, reason: 'Writes Lessons' }, headers: { origin } });
  }
  await signIn(page, '/admin', email);
}

test('Admins and Editors see code and content Releases; only an Admin can roll the newest one back, with a reason', async ({ browser }) => {
  const older = `e2e${Date.now()}aaaa`;
  const newer = `e2e${Date.now()}bbbb`;
  recordCodeRelease(older);
  recordCodeRelease(newer);

  const admin = await (await browser.newContext()).newPage();
  await asRole(admin, 'admin');
  const editor = await (await browser.newContext()).newPage();
  await asRole(editor, 'editor', admin);

  await editor.goto('/admin/releases');
  await expect(editor.getByRole('navigation', { name: 'Admin sections' }).getByRole('link', { name: 'Releases' })).toHaveAttribute('aria-current', 'page');
  const editorRow = editor.getByRole('row').filter({ hasText: `Code ${newer.slice(0, 12)}` });
  await expect(editorRow.getByText('Live', { exact: true })).toBeVisible();
  await expect(editor.getByRole('button', { name: 'Roll Back…' })).toHaveCount(0);

  await admin.goto('/admin/releases');
  const row = admin.getByRole('row').filter({ hasText: `Code ${newer.slice(0, 12)}` });
  await expect(admin.getByRole('row').filter({ hasText: `Code ${older.slice(0, 12)}` }).getByText('Replaced', { exact: true })).toBeVisible();
  await row.getByRole('button', { name: 'Roll Back…' }).click();
  const dialog = admin.getByRole('dialog', { name: `Roll back Code ${newer.slice(0, 12)}` });
  await dialog.getByLabel('Reason (kept in the audit log)').fill('Broke the Bench');
  await dialog.getByRole('button', { name: 'Confirm' }).click();
  await expect(admin.getByText('Rollback requested. It runs within a minute.')).toBeVisible();
  await expect(row.getByText('Rolling back', { exact: true })).toBeVisible();
});
