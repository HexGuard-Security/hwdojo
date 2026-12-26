import { expect, test, type Locator, type Page } from '@playwright/test';
import { codeFor, needsDatabase, signIn } from './helpers.ts';

// Error pages and failed submissions (spec #95, ticket #102).

test('an unknown URL gets the 404 page in the shell, with Paths, Labs, Home and a way to report it', async ({ page }) => {
  const response = await page.goto('/paths/no-such-path/at-all');
  expect(response?.status()).toBe(404);
  await expect(page.getByRole('heading', { level: 1, name: 'Page not found' })).toBeVisible();
  await expect(page.getByRole('banner')).toBeVisible();
  await expect(page.getByRole('contentinfo')).toBeVisible();
  const main = page.getByRole('main');
  await expect(main.getByRole('link', { name: 'Browse Paths' })).toHaveAttribute('href', '/paths');
  await expect(main.getByRole('link', { name: 'Browse Labs' })).toHaveAttribute('href', '/labs');
  await expect(main.getByRole('link', { name: 'Home', exact: true })).toHaveAttribute('href', '/');
  await main.getByRole('link', { name: 'Tell us about a broken link' }).click();
  await expect(page).toHaveURL(/\/contact\?/);
  await expect(page.getByLabel('Topic')).toHaveValue('other');
  await expect(page.getByLabel('Message')).toHaveValue(/A link led to a missing page: .*\/paths\/no-such-path\/at-all/);
});

test.describe('failed submissions', () => {
  test.skip(needsDatabase, 'needs the dev/test Postgres cluster (TEST_DATABASE_URL)');
  test.use({ viewport: { width: 1440, height: 900 } });

  const LESSON = '/paths/getting-started/legal-and-ethics';
  const BENCH = '/labs/uart-console/bench';

  /** A control, how to fill it, and where its message appears. */
  const controls = {
    Checkpoint: {
      url: LESSON,
      api: '**/api/learning/checkpoints/**',
      fill: async (page: Page) => {
        const checkpoint = page.getByRole('region', { name: 'Checkpoint' });
        await expect(checkpoint.getByRole('button', { name: 'Check Answers' })).toBeEnabled();
        await checkpoint.getByRole('radio').first().check();
        return checkpoint.getByRole('radio').first();
      },
      submit: (page: Page) => page.getByRole('region', { name: 'Checkpoint' }).getByRole('button', { name: 'Check Answers' }).click(),
      message: (page: Page) => page.locator('[data-progress-status]'),
      kept: (input: Locator) => expect(input).toBeChecked(),
    },
    Flag: {
      url: BENCH,
      api: '**/api/labs/*/flag',
      fill: async (page: Page) => {
        const input = page.getByRole('complementary', { name: 'Inspector' }).getByRole('textbox', { name: 'Flag' });
        await input.fill('hwdojo{not_yet}');
        return input;
      },
      submit: (page: Page) => page.getByRole('complementary', { name: 'Inspector' }).getByRole('button', { name: 'Submit Flag' }).click(),
      message: (page: Page) => page.getByRole('complementary', { name: 'Inspector' }).locator('[data-flag-result]'),
      kept: (input: Locator) => expect(input).toHaveValue('hwdojo{not_yet}'),
    },
  } as const;

  for (const [name, control] of Object.entries(controls)) {
    test(`${name}: offline, session ended and server errors each say so next to the control, keeping the input`, async ({ page, context }) => {
      await signIn(page, control.url);
      const input = await control.fill(page);
      const message = control.message(page);

      // Offline: the request never leaves.
      await context.setOffline(true);
      await control.submit(page);
      await expect(message).toHaveText('You’re offline. Your answers are kept; submit again when you’re back.');
      await control.kept(input);
      await context.setOffline(false);

      // A server error.
      await page.route(control.api, (route) => (route.request().method() === 'POST' ? route.fulfill({ status: 503, body: '{}' }) : route.continue()));
      await control.submit(page);
      await expect(message).toHaveText('That didn’t go through. Try again.');
      await control.kept(input);
      await page.unroute(control.api);

      // The session ended: the real server answers 401.
      await context.clearCookies(); // the session is gone, so the server answers 401
      await control.submit(page);
      await expect(message).toContainText('Your session ended.');
      await expect(message.getByRole('link', { name: 'Sign in again' })).toHaveAttribute('href', `/sign-in?next=${encodeURIComponent(control.url)}`);
      await control.kept(input);
      // Never a dialog.
      await expect(page.getByRole('dialog')).toHaveCount(0);
      await expect(page.getByRole('alertdialog')).toHaveCount(0);
    });
  }

  test('Submit Flag keeps keyboard focus while a Flag is checked, and sends it once', async ({ page }) => {
    await signIn(page, BENCH);
    const input = await controls.Flag.fill(page);
    const button = page.getByRole('complementary', { name: 'Inspector' }).getByRole('button', { name: 'Submit Flag' });
    const answered = Promise.withResolvers<void>();
    let requests = 0;
    await page.route(controls.Flag.api, async (route) => {
      requests++;
      await answered.promise;
      await route.fulfill({ json: { correct: true } });
    });
    await input.press('Tab');
    await expect(button).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(button).toHaveAttribute('aria-disabled', 'true');
    await expect(button).toBeFocused();
    await page.keyboard.press('Enter');
    await input.press('Enter');
    await button.focus();

    answered.resolve();
    await expect(controls.Flag.message(page)).toHaveText('Correct. This Lab is complete.');
    await expect(button).not.toHaveAttribute('aria-disabled');
    await expect(button).toBeFocused();
    expect(requests).toBe(1);
  });

  test('after the session ends, Sign in again brings the Learner back to the same page', async ({ page, context }) => {
    const email = await signIn(page, LESSON);
    await controls.Checkpoint.fill(page);
    await context.clearCookies(); // the session is gone, so the server answers 401
    await controls.Checkpoint.submit(page);
    await controls.Checkpoint.message(page).getByRole('link', { name: 'Sign in again' }).click();
    await expect(page).toHaveURL(/\/sign-in\?next=/);
    await page.getByLabel('Email address').fill(email);
    await page.getByRole('button', { name: 'Email Me a Code' }).click();
    await expect(page.getByLabel('Sign-in code')).toBeFocused();
    await page.getByLabel('Sign-in code').fill(await codeFor(page, email));
    await page.getByRole('button', { name: 'Sign In' }).click();
    await page.waitForURL((url) => url.pathname === LESSON);
    await expect(page.getByRole('region', { name: 'Checkpoint' }).getByRole('button', { name: 'Check Answers' })).toBeEnabled();
  });

  test('an Account change that fails says so next to the form and keeps what was typed', async ({ page, context }) => {
    await signIn(page, '/account');
    const name = page.getByLabel('Display name');
    await expect(name).toBeEnabled();
    await name.fill('Ada L.');
    const save = page.locator('[data-name-form]').getByRole('button');
    const status = page.locator('[data-settings-status]');

    await context.setOffline(true);
    await save.click();
    await expect(status).toHaveText('You’re offline. Your answers are kept; submit again when you’re back.');
    await expect(name).toHaveValue('Ada L.');
    await context.setOffline(false);

    await page.route('**/api/account/settings', (route) => (route.request().method() === 'POST' ? route.fulfill({ status: 500, body: '{}' }) : route.continue()));
    await save.click();
    await expect(status).toHaveText('That didn’t go through. Try again.');
    await page.unroute('**/api/account/settings');

    await context.clearCookies(); // the session is gone, so the server answers 401
    await save.click();
    await expect(status.getByRole('link', { name: 'Sign in again' })).toHaveAttribute('href', '/sign-in?next=%2Faccount');
    await expect(name).toHaveValue('Ada L.');
  });
});
