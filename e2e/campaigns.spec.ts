import { expect, test } from '@playwright/test';
import { makeAdmin, needsDatabase, signIn, sinkEmail } from './helpers.ts';

// Campaigns (spec #139, ticket #171).
test.skip(needsDatabase, 'needs the dev/test Postgres cluster (TEST_DATABASE_URL)');

test('an Admin writes a Campaign, sees who gets it and previews it, and sends a test to themselves through the mail sink', async ({ page }) => {
  const email = await signIn(page, '/');
  makeAdmin(email);
  await signIn(page, '/admin/campaigns', email);
  await expect(page.getByRole('heading', { level: 1, name: 'Campaigns' })).toBeVisible();
  // The e2e server has no Privacy Policy version for marketing set: Send is off, with the reason.
  await expect(page.getByRole('note')).toContainText('Sending is off until the Privacy Policy that covers marketing email is in effect.');

  const form = page.getByRole('form', { name: 'New Campaign' });
  await form.getByRole('button', { name: 'Create' }).click();
  await expect(form.getByRole('alert')).toHaveText('Give the Campaign a subject.');
  await form.getByLabel('Subject').fill('New Lab: dump firmware over SWD');
  await form.getByRole('button', { name: 'Create' }).click();

  await expect(page.getByRole('heading', { level: 1, name: 'New Lab: dump firmware over SWD' })).toBeVisible();
  await page.getByLabel('Preview line').fill('Attach to a real STM32 in your browser.');
  const editor = page.locator('[data-editor] .ProseMirror');
  await editor.click();
  await page.keyboard.type('The SWD Lab is live: halt the core and read its flash.');
  await expect(page.locator('[data-status]')).toHaveText('Saved');

  // Who gets it: a live count for each group.
  await expect(page.locator('[data-count]')).toHaveText(/^Recipients right now: \d+$/);
  await page.getByLabel('Send to').selectOption('joined');
  await expect(page.getByLabel('Days')).toBeVisible();
  await expect(page.locator('[data-status]')).toHaveText('Saved');

  // Previews: the email as sent, and its plain text with the Unsubscribe line.
  await page.getByRole('button', { name: 'Plain text' }).click();
  await expect(page.locator('[data-plain]')).toContainText('The SWD Lab is live: halt the core and read its flash.');
  await expect(page.locator('[data-plain]')).toContainText('Unsubscribe: ');
  await page.getByRole('button', { name: 'Phone' }).click();
  await expect(page.frameLocator('[data-frame]').getByRole('heading', { name: 'New Lab: dump firmware over SWD' })).toBeVisible();

  await expect(page.getByRole('button', { name: 'Send now' })).toBeDisabled();
  await page.getByRole('button', { name: 'Send test to me' }).click();
  await expect(page.locator('[data-status]')).toHaveText('Test sent to your email, with [Test] in the subject. It isn’t counted.');
  const mail = await sinkEmail(page, email, 'campaign-test');
  expect(mail.subject).toBe('[Test] New Lab: dump firmware over SWD');
  expect(mail.text).toContain('The SWD Lab is live: halt the core and read its flash.');
  expect(mail.text).toMatch(/Unsubscribe: http:\/\/[^/]+\/unsubscribe\?u=/);
  expect(mail.html).not.toMatch(/<img(?![^>]*logo)/);
  await expect(page.locator('[data-results] dd').first()).toHaveText('0');

  await page.goto('/admin/campaigns');
  await expect(page.getByRole('link', { name: 'New Lab: dump firmware over SWD' }).first()).toBeVisible();
});
