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
