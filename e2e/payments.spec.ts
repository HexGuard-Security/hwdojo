import { expect, test, type Page } from '@playwright/test';
import { needsDatabase, signIn, tabTo } from './helpers.ts';

const fromBench = '/pricing?lab=fixture-paid-lab';
const labNote = (page: Page) => page.getByText('That Lab’s Bench needs a Pass. Any Pass opens every Lab.');
const buyButton = (page: Page) => page.getByRole('region', { name: 'Pass options' }).getByRole('button', { name: 'Buy a 3-Month Pass' });
const thanks = (page: Page) => page.getByRole('status').filter({ hasText: 'Thanks! Your Pass is active.' });
const remembered = (page: Page) => page.evaluate(() => Object.values(sessionStorage));

/** From an address on Pricing, signed in, through the test provider and back to Account. */
async function buyFrom(page: Page, address: string) {
  await page.goto(address);
  // Buy works once the page knows the currency and who is signed in.
  await expect(page.getByRole('radio', { name: 'USD' })).toBeChecked();
  await expect(page.getByRole('button', { name: /^Account:/ })).toBeVisible();
  await buyButton(page).click();
  await page.getByRole('button', { name: 'Pay (test)' }).click();
  await expect(page).toHaveURL(/\/account\?purchase=complete$/);
}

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

test('signing in to buy comes back to Pricing, with the Lab only when it is a real one', async ({ page }) => {
  await page.route('**/api/auth/get-session', (route) => route.fulfill({ json: null }));
  for (const [address, next] of [
    [fromBench, fromBench],
    ['/pricing', '/pricing'],
    ['/pricing?lab=no-such-lab', '/pricing'],
    [`/pricing?lab=${encodeURIComponent('https://evil.example/')}`, '/pricing'],
    [`/pricing?lab=${encodeURIComponent('//evil.example')}`, '/pricing'],
  ] as const) {
    await page.goto(address);
    // The button works once the page has checked the session.
    await expect(async () => {
      await buyButton(page).click({ timeout: 1000 });
      await expect(page).toHaveURL((url) => url.pathname === '/sign-in', { timeout: 1000 });
    }).toPass();
    expect(new URL(page.url()).search, address).toBe(`?next=${encodeURIComponent(next)}`);
  }
});

test.describe('buying a Pass', () => {
  test.skip(needsDatabase, 'needs the dev/test Postgres cluster (TEST_DATABASE_URL)');
  test.use({ viewport: { width: 1440, height: 900 } });

  test('a Paid Lab asks for a Pass; buying one opens it', async ({ page }) => {
    await signIn(page, '/labs/fixture-paid-lab/bench');
    await expect(page).toHaveURL(/\/pricing\?lab=fixture-paid-lab$/);
    await expect(page.getByText('That Lab’s Bench needs a Pass. Any Pass opens every Lab.')).toBeVisible();

    await page.getByRole('radio', { name: 'INR' }).check();
    await page.getByRole('region', { name: 'Pass options' }).getByRole('button', { name: 'Buy a 3-Month Pass' }).click();
    await expect(page.getByRole('heading', { name: 'Test checkout' })).toBeVisible();
    await page.getByRole('button', { name: 'Pay (test)' }).click();

    await expect(page).toHaveURL(/\/account\?purchase=complete$/);
    await expect(page.getByText('Thanks! Your Pass is active.')).toBeVisible();
    await expect(thanks(page).getByRole('link', { name: 'Go back to Fixture Paid Lab' })).toHaveAttribute('href', '/labs/fixture-paid-lab/bench');
    await expect(page.getByText(/^Your Pass runs until \d{1,2} \w{3} \d{4}\.$/)).toBeVisible();
    await expect(page.getByRole('listitem').filter({ hasText: 'Bought a 3-month Pass (₹1,499)' })).toBeVisible();

    await page.goto('/labs/fixture-paid-lab/bench');
    await expect(page.getByRole('button', { name: 'Reset Bench' })).toBeEnabled();
  });

  test('a Lab chosen before signing in is one link away after payment, and only once', async ({ page }) => {
    await page.goto(fromBench);
    await expect(page.getByRole('banner').getByRole('link', { name: 'Sign In' })).toBeVisible();
    await expect(page.getByRole('radio', { name: 'USD' })).toBeChecked();
    await buyButton(page).click();
    await expect(page).toHaveURL(`/sign-in?next=${encodeURIComponent(fromBench)}`);
    await signIn(page, new URL(page.url()).searchParams.get('next') ?? '');
    await expect(page).toHaveURL(fromBench);
    await expect(labNote(page)).toBeVisible();

    // The payment isn't confirmed yet when the Learner lands: no link, and the Lab is kept.
    const pending = (url: URL) => url.pathname === '/api/account/pass';
    await page.route(pending, (route) => route.fulfill({ json: { endsAt: null, active: false, history: [] } }));
    await buyFrom(page, fromBench);
    await expect(page.getByText('Paid Labs need a Pass. Everything else is free.')).toBeVisible();
    await expect(page.locator('[data-purchased-lab]')).toBeHidden();
    expect(await remembered(page)).toEqual(['fixture-paid-lab']);
    await page.unroute(pending);

    // Confirmed: the link is part of the announced message, and the Lab is then forgotten.
    await page.reload();
    const back = thanks(page).getByRole('link', { name: 'Go back to Fixture Paid Lab' });
    await expect(back).toBeVisible();
    await expect(page).toHaveURL(/\/account\?purchase=complete$/);
    expect(await remembered(page)).toEqual([]);
    await tabTo(page, back);
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL('/labs/fixture-paid-lab/bench');
    await expect(page.getByRole('button', { name: 'Reset Bench' })).toBeEnabled();

    await page.goto('/account?purchase=complete');
    await expect(thanks(page)).toBeVisible();
    await expect(thanks(page).getByRole('link')).toHaveCount(0);
  });

  for (const address of ['/pricing', '/pricing?lab=no-such-lab', `/pricing?lab=${encodeURIComponent('https://evil.example/')}`]) {
    test(`buying from ${address} shows no link, and forgets an older Lab`, async ({ page }) => {
      await signIn(page, fromBench);
      await expect(page.getByRole('radio', { name: 'USD' })).toBeChecked();
      await buyButton(page).click();
      await expect(page.getByRole('heading', { name: 'Test checkout' })).toBeVisible();
      expect(await remembered(page)).toEqual(['fixture-paid-lab']);

      await buyFrom(page, address);
      await expect(thanks(page)).toBeVisible();
      await expect(thanks(page).getByRole('link')).toHaveCount(0);
      expect(await remembered(page)).toEqual([]);
    });
  }

  test('with storage blocked, buying works and Account shows its usual message', async ({ page }) => {
    await page.addInitScript(() => {
      Object.defineProperty(window, 'sessionStorage', {
        get() {
          throw new DOMException('blocked', 'SecurityError');
        },
      });
    });
    await signIn(page);
    await buyFrom(page, fromBench);
    await expect(thanks(page)).toBeVisible();
    await expect(thanks(page).getByRole('link')).toHaveCount(0);
    await expect(page.getByText(/^Your Pass runs until /)).toBeVisible();
  });
});
