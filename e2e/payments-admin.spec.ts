import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { makeAdmin, needsDatabase, signIn } from './helpers.ts';

// Payments list and export (spec #139, ticket #167).
test.skip(needsDatabase, 'needs the dev/test Postgres cluster (TEST_DATABASE_URL)');

test('an Admin sees Purchases and Grants with per-currency totals and exports a CSV with a reason', async ({ page }) => {
  const email = await signIn(page, '/');
  makeAdmin(email);
  await signIn(page, '/admin/payments', email);
  await expect(page.getByRole('heading', { level: 1, name: 'Payments' })).toBeVisible();
  const totals = page.locator('[data-totals]');
  await expect(totals.getByRole('heading', { name: 'INR' })).toBeVisible();
  await expect(totals.getByRole('heading', { name: 'USD' })).toBeVisible();
  await expect(page.locator('[data-rows]')).toHaveAttribute('aria-busy', 'false');

  const exportForm = page.getByRole('form', { name: 'Export CSV' });
  await exportForm.getByLabel('From').fill('2020-01-01');
  await exportForm.getByLabel('To').fill('2030-12-31');
  await exportForm.getByRole('button', { name: 'Export CSV' }).click();
  await expect(exportForm.getByRole('alert')).toHaveText('Give a reason of at least 3 characters.');
  await exportForm.getByLabel('Reason (kept in the audit log)').fill('End-to-end check');
  const download = page.waitForEvent('download');
  await exportForm.getByRole('button', { name: 'Export CSV' }).click();
  const file = await (await download).path();
  const csv = readFileSync(file!, 'utf8');
  expect(csv.split('\n')[0]).toBe('when,account,source,plan,months,days,currency,amount,status,provider,provider_ref,id');
  expect(csv).not.toContain('@');
  await expect(exportForm.getByRole('status')).toContainText('Downloaded hwdojo-payments-2020-01-01-to-2030-12-31.csv');
});

/** Runs SQL on the end-to-end database. */
function runSql(statements: string) {
  const url = new URL(process.env.TEST_DATABASE_URL ?? '');
  url.pathname = `/${process.env.E2E_DB ?? 'hwdojo_e2e'}`;
  execFileSync('psql', [url.toString(), '-v', 'ON_ERROR_STOP=1', '-qc', statements], { stdio: 'pipe' });
}

test('Refund… on a paid Purchase shows the window and, with no provider connected, refunds nothing', async ({ page }) => {
  // A paid INR Purchase through the fake provider (which has no refunds, as Razorpay and Paddle don't yet).
  const buyer = `buyer-${Date.now()}@test.hwdojo.com`;
  const url = new URL(process.env.TEST_DATABASE_URL ?? '');
  url.pathname = `/${process.env.E2E_DB ?? 'hwdojo_e2e'}`;
  const id = `pur_e2e${Date.now()}`;
  execFileSync('psql', [url.toString(), '-qc', `insert into users (id, name, email, email_verified, created_at, updated_at) values ('${id}_u', 'Buyer', '${buyer}', true, now(), now()); insert into purchases (id, user_id, plan, months, currency, amount_minor, provider, provider_ref, status, created_at, paid_at) values ('${id}', '${id}_u', '3m', 3, 'INR', 149900, 'fake', 'fake_ref', 'paid', now(), now())`], { stdio: 'pipe' });

  const email = await signIn(page, '/');
  makeAdmin(email);
  await signIn(page, '/admin/payments', email);
  const row = page.locator('[data-rows] tr').filter({ hasText: buyer });
  await row.getByRole('button', { name: /^Refund…/ }).click();
  const dialog = page.getByRole('dialog', { name: 'Refund' });
  await expect(dialog.getByText('Full refund of ₹1,499 for a 3-month Pass.')).toBeVisible();
  await expect(dialog.getByText(/Within the 14-day refund window/)).toBeVisible();
  await expect(dialog.getByText('Receipt: None yet.')).toBeVisible();
  await dialog.getByRole('button', { name: 'Refund' }).click();
  await expect(dialog.getByRole('alert')).toHaveText('Give a reason of at least 3 characters.');
  await dialog.getByLabel('Reason (kept in the audit log)').fill('Bought by mistake');
  await dialog.getByRole('button', { name: 'Refund' }).click();
  await expect(page.locator('[data-refund-status]')).toHaveText('Payment provider not connected yet. Nothing was refunded.');
  await expect(page.locator('[data-rows] tr').filter({ hasText: buyer })).toContainText('Paid');
});

test('Refund… warns about an earlier request, and asking again needs its own confirmation', async ({ page }) => {
  const id = `pur_e2eagain${Date.now()}`;
  const buyer = `again-${Date.now()}@test.hwdojo.com`;
  // A made-up earlier request: the fake provider has no refunds, so the page can't make one here.
  runSql(`insert into users (id, name, email, email_verified, created_at, updated_at) values ('${id}_u', 'Buyer', '${buyer}', true, now(), now());
    insert into purchases (id, user_id, plan, months, currency, amount_minor, provider, provider_ref, status, created_at, paid_at) values ('${id}', '${id}_u', '3m', 3, 'INR', 149900, 'fake', 'fake_ref', 'paid', now(), now());
    insert into admin_actions (target_id, action, details, reason, created_at) values ('${id}_u', 'refund-request', '{"purchase": "${id}"}', 'Made up for this test', now())`);

  const email = await signIn(page, '/');
  makeAdmin(email);
  await signIn(page, '/admin/payments', email);
  await page.locator('[data-rows] tr').filter({ hasText: buyer }).getByRole('button', { name: /^Refund…/ }).click();
  const dialog = page.getByRole('dialog', { name: 'Refund' });
  await expect(dialog.getByText(/A refund was already asked for on .+\. Check the payment provider first/)).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Refund', exact: true })).toHaveCount(0);

  const sent: unknown[] = [];
  let answer = () => {};
  const held = new Promise<void>((resolve) => (answer = resolve));
  await page.route(`**/api/admin/payments/${id}/refund`, async (route) => {
    sent.push(route.request().postDataJSON());
    await held;
    await route.continue();
  });
  const again = dialog.getByRole('button', { name: 'Ask for the refund again' });
  await dialog.getByLabel('Reason (kept in the audit log)').fill('The provider rejected it');
  await again.click();
  await expect(dialog.getByRole('alert')).toHaveText('Check the provider first, then tick the box to ask again.');
  expect(sent).toEqual([]);

  await dialog.getByRole('checkbox', { name: 'I checked the provider, and this Purchase still needs a refund' }).check();
  await again.click();
  await expect(again).toBeDisabled();
  answer();
  await expect(page.locator('[data-refund-status]')).toHaveText('Payment provider not connected yet. Nothing was refunded.');
  expect(sent).toEqual([{ reason: 'The provider rejected it', previousRequest: expect.any(Number) }]);
});
