import { expect, test } from '@playwright/test';
import { makeAdmin, needsDatabase, signIn, sinkEmail } from './helpers.ts';

// The Support inbox (spec #139, ticket #163).
test.skip(needsDatabase, 'needs the dev/test Postgres cluster (TEST_DATABASE_URL)');
test.describe.configure({ timeout: 120_000 });

test('a contact message arrives New with the sender’s Account; the Admin replies from support@ and closes it; spam is deleted with a reason', async ({ browser }) => {
  // A signed-in Learner writes in.
  const learner = await (await browser.newContext()).newPage();
  const learnerEmail = await signIn(learner, '/');
  const tag = Date.now().toString(36);
  await learner.goto('/contact');
  await learner.getByLabel('Your email address').fill(learnerEmail);
  await learner.getByLabel('Topic').selectOption({ label: 'Labs and Lessons' });
  await learner.getByLabel('Message').fill(`Stuck on the baud rate in uart-console (${tag}).`);
  await learner.getByRole('button', { name: 'Send Message' }).click();
  await expect(learner.getByRole('status')).toContainText('Your message is on its way');

  const admin = await (await browser.newContext()).newPage();
  const email = await signIn(admin, '/');
  makeAdmin(email);
  await signIn(admin, '/admin', email);
  const card = admin.getByRole('region', { name: /^New messages/ });
  await expect(card.getByRole('link', { name: learnerEmail })).toBeVisible();
  await expect(admin.getByRole('navigation', { name: 'Admin sections' }).getByRole('link', { name: /Support/ })).toBeVisible();

  await card.getByRole('link', { name: learnerEmail }).click();
  await expect(admin.getByRole('heading', { level: 1, name: 'Labs and Lessons' })).toBeVisible();
  await expect(admin.getByText(`Stuck on the baud rate in uart-console (${tag}).`)).toBeVisible();
  const account = admin.getByRole('complementary').getByRole('region', { name: 'Their Account' });
  await expect(account.getByRole('link', { name: learnerEmail })).toBeVisible();
  await expect(account.getByText('they were signed in')).toBeVisible();

  await admin.getByRole('button', { name: 'Send reply' }).click();
  await expect(admin.getByRole('alert')).toHaveText('Write a reply first.');
  await admin.getByLabel('Reply').fill('Set the adapter to 115200 baud, then open the console.');
  await admin.getByRole('button', { name: 'Send reply' }).click();
  await expect(admin.getByText('Reply sent.')).toBeVisible();
  await expect(admin.locator('[data-meta]')).toHaveText(`${learnerEmail}, Replied`);
  const reply = await sinkEmail(admin, learnerEmail, 'support-reply');
  expect(reply.text).toContain('Set the adapter to 115200 baud, then open the console.');
  expect(reply.text).toContain(`> Stuck on the baud rate in uart-console (${tag}).`);

  await admin.getByRole('button', { name: 'Close' }).click();
  await expect(admin.locator('[data-meta]')).toHaveText(`${learnerEmail}, Closed`);

  // Spam: selected in the list, deleted with a reason.
  await admin.goto('/admin/support');
  await admin.getByRole('button', { name: 'Closed' }).click();
  await admin.getByRole('checkbox', { name: `Select the message from ${learnerEmail}` }).first().check();
  await admin.getByRole('button', { name: 'Delete as spam…' }).click();
  const dialog = admin.getByRole('dialog', { name: 'Delete as spam' });
  await dialog.getByRole('button', { name: 'Delete' }).click();
  await expect(dialog.getByRole('alert')).toHaveText('Give a reason of at least 3 characters.');
  await dialog.getByLabel('Reason (kept in the audit log)').fill('Test cleanup');
  await dialog.getByRole('button', { name: 'Delete' }).click();
  await expect(admin.getByRole('status').filter({ hasText: 'message(s) deleted.' })).toBeVisible();
});

test('an Account shows the emails sent to it, with sign-in codes blanked out; Support lists email problems', async ({ browser }) => {
  const learner = await (await browser.newContext()).newPage();
  const learnerEmail = await signIn(learner, '/');
  // A first code goes out before the Account exists; the next one is on the Account's record.
  await signIn(learner, '/', learnerEmail);
  const admin = await (await browser.newContext()).newPage();
  const email = await signIn(admin, '/');
  makeAdmin(email);
  await signIn(admin, '/admin/accounts', email);
  await admin.getByLabel('Email contains').fill(learnerEmail);
  await admin.getByRole('button', { name: 'Search' }).click();
  await admin.getByRole('link', { name: learnerEmail }).click();
  const emails = admin.locator('[data-account-emails]');
  await expect(emails).toContainText('Your hwdojo sign-in code: ••••••');
  await expect(emails).not.toContainText(/code: \d{6}/);
  await admin.goto('/admin/support');
  await expect(admin.getByRole('heading', { name: 'Email problems' })).toBeVisible();
});
