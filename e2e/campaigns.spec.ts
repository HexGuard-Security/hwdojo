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

test('after a refused send, Escape sends and deletes nothing, and confirming again still sends', async ({ page }) => {
  const email = await signIn(page, '/');
  makeAdmin(email);
  await signIn(page, '/admin', email);
  // Every Campaign request is answered here, so nothing reaches the server and no email can go out.
  const actions: string[] = [];
  await page.route('**/api/admin/campaigns/**', (route) => {
    const action = new URL(route.request().url()).pathname.split('/')[5];
    if (action === 'render') return route.fulfill({ json: { html: '<p>Synthetic body</p>', text: 'Synthetic body' } });
    if (action) {
      actions.push(action);
      return route.fulfill({ status: 409, json: { code: 'EMPTY' } });
    }
    return route.fulfill({ json: {
      id: 1, subject: 'Synthetic Campaign', preview: '', body: 'Synthetic body', audience: { kind: 'everyone' }, state: 'draft',
      scheduledAt: null, startedAt: null, finishedAt: null, count: 2, results: { queued: 0, sent: 0, skipped: 0, failed: 0, visits: 0 },
      tag: 'synthetic', sendAllowed: true, privacyVersion: 'test', configured: true, cap: null,
    } });
  });
  await page.goto('/admin/campaigns/edit?id=1');
  const dialog = page.getByRole('dialog', { name: 'Send this Campaign now?' });
  const open = async () => {
    await page.getByRole('button', { name: 'Send now' }).click();
    await expect(dialog).toBeVisible();
  };

  await open();
  await dialog.getByRole('button', { name: 'Send now' }).click();
  await expect(page.locator('[data-status]')).toHaveText('Write a subject and a body first.');
  expect(actions).toEqual(['send']);

  await open();
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();

  const deleting = page.getByRole('dialog', { name: 'Delete this draft?' });
  await page.getByRole('button', { name: 'Delete draft' }).click();
  await expect(deleting).toBeVisible();
  expect(actions).toEqual(['send']);
  await page.keyboard.press('Escape');
  await expect(deleting).toBeHidden();

  // Opening the dialog again gives a wrongly sent request time to be counted.
  await open();
  expect(actions).toEqual(['send']);
  await dialog.getByRole('button', { name: 'Send now' }).click();
  await expect.poll(() => actions).toEqual(['send', 'send']);
});
