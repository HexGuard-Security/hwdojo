import { expect, test } from '@playwright/test';
import { needsDatabase } from './helpers.ts';

test.skip(needsDatabase, 'needs the dev/test Postgres cluster (TEST_DATABASE_URL)');

test('a Visitor sends a message from the contact form', async ({ page }) => {
  await page.setExtraHTTPHeaders({ 'cf-connecting-ip': `10.9.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}` });
  await page.goto('/');
  await page.getByRole('link', { name: 'Contact' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Contact' })).toBeVisible();

  // A too-short message is pointed out, and nothing is sent.
  const email = `contact-${Date.now()}@test.hwdojo.com`;
  await page.getByLabel('Your email address').fill(email);
  await page.getByLabel('Message').fill('hi');
  await page.getByRole('button', { name: 'Send Message' }).click();
  await expect(page.getByRole('status')).toContainText('Check the highlighted fields');
  await expect(page.getByLabel('Message')).toHaveAttribute('aria-invalid', 'true');
  await expect(page.getByLabel('Message')).toBeFocused();

  await page.getByLabel('Topic').selectOption({ label: 'Passes and payments' });
  await page.getByLabel('Message').fill('Can I move my Pass to a different email address?');
  await page.getByRole('button', { name: 'Send Message' }).click();
  await expect(page.getByRole('status')).toHaveText(`Thanks. Your message is on its way, and we’ll reply to ${email}.`);
  await expect(page.getByLabel('Message')).toHaveValue('');
});
