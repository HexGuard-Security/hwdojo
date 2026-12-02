import { expect, test } from '@playwright/test';
import { needsDatabase, signIn } from './helpers.ts';

test('the pricing page shows both price lists, a currency switch, and that prices are placeholders', async ({ page }) => {
  await page.goto('/pricing');
  await expect(page.getByRole('heading', { level: 1, name: 'Pricing' })).toBeVisible();
  await expect(page.getByRole('note')).toContainText('placeholders');
  // No Cloudflare country locally: the default is USD, and the switch changes it.
  await expect(page.getByRole('radio', { name: 'USD' })).toBeChecked();
  const options = page.getByRole('region', { name: 'Pass options' });
  await expect(options).toContainText('US$19');
  await expect(options.getByText('₹1,499')).toBeHidden();
  await page.getByRole('radio', { name: 'INR' }).check();
  await expect(options.getByText('₹1,499')).toBeVisible();
  await expect(options.getByText('US$19')).toBeHidden();
  expect(await page.content()).toContain('US$49'); // both lists are in the HTML for no-JS readers and crawlers
});

test.describe('buying a Pass', () => {
  test.skip(needsDatabase, 'needs the dev/test Postgres cluster (TEST_DATABASE_URL)');
  test.use({ viewport: { width: 1440, height: 900 } });

  test('a Paid Lab asks for a Pass; buying one opens it', async ({ page }) => {
    await signIn(page, '/labs/fixture-paid-lab/bench');
    await expect(page.locator('[data-overlay]').getByText('This Lab needs a Pass. Reading about it is free.')).toBeVisible();
    await page.locator('[data-overlay]').getByRole('link', { name: 'See Pass Options' }).click();
    await expect(page).toHaveURL(/\/pricing$/);

    await page.getByRole('radio', { name: 'INR' }).check();
    await page.getByRole('region', { name: 'Pass options' }).getByRole('button', { name: 'Buy a 3-Month Pass' }).click();
    await expect(page.getByRole('heading', { name: 'Test checkout' })).toBeVisible();
    await page.getByRole('button', { name: 'Pay (test)' }).click();

    await expect(page).toHaveURL(/\/account\?purchase=complete$/);
    await expect(page.getByText('Thanks! Your Pass is active.')).toBeVisible();
    await expect(page.getByText(/^Your Pass runs until \d{1,2} \w{3} \d{4}\.$/)).toBeVisible();
    await expect(page.getByRole('listitem').filter({ hasText: 'Bought a 3-month Pass (₹1,499)' })).toBeVisible();

    await page.goto('/labs/fixture-paid-lab/bench');
    await expect(page.getByRole('button', { name: 'Reset Bench' })).toBeEnabled();
  });
});
