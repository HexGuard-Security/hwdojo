import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import { deleteAccount, downloadExport, emailText, expectEmailFrame, expectPageViewCounted, grantThroughAdmin, makeAdmin, signIn, sinkEmail, tabTo } from '../helpers.ts';

// Proves the deployed system works together: server, real Postgres, mail sink, migrations.
// Each capability once; the full suite already ran on the pull request.

test('health check reports the database', async ({ request }) => {
  const res = await request.get('/healthz');
  expect(res.status()).toBe(200);
  expect(await res.json()).toEqual({ status: 'ok', database: 'ok' });
});

test('staging is never indexed', async ({ request }) => {
  const res = await request.get('/');
  expect(res.headers()['x-robots-tag']).toBe('noindex, nofollow');
  expect(await (await request.get('/robots.txt')).text()).toContain('Disallow: /');
});

// Real, Published content only: staging has no Fixtures (they're the test suites' own content).
for (const path of ['/', '/paths', '/paths/getting-started', '/paths/getting-started/measuring-with-a-multimeter', '/labs', '/sign-in']) {
  test(`${path} renders with no serious accessibility problems`, async ({ page }) => {
    const res = await page.goto(path);
    expect(res?.status()).toBe(200);
    const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).analyze();
    expect(results.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => v.id)).toEqual([]);
  });
}

test('a new Learner signs in by email code and answers a Checkpoint', async ({ page }) => {
  const email = await signIn(page, '/paths/getting-started/measuring-with-a-multimeter');
  // The sign-in code email, as the mail sink holds it, is in the restyled frame.
  expectEmailFrame((await sinkEmail(page, email, 'sign-in-code')).html);
  const checkpoint = page.getByRole('region', { name: 'Checkpoint' });
  await checkpoint.getByRole('radio', { name: "The supply pin, which you shouldn't connect to your adapter" }).check();
  await checkpoint.getByRole('radio', { name: 'Unplug the board, then use continuity mode' }).check();
  await checkpoint.getByRole('radio', { name: "It's probably a data line, such as the device's serial TX" }).check();
  await checkpoint.getByRole('radio', { name: 'That the red lead is back in the VΩ jack, not a current jack' }).check();
  await checkpoint.getByRole('button', { name: 'Check Answers' }).click();
  await expect(page.getByText('Checkpoint passed. This Lesson is complete.')).toBeVisible();
});

test('blink-serial is completed keyboard-only, and its Flag is accepted', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await signIn(page, '/labs/blink-serial/bench');
  const terminal = page.getByRole('region', { name: 'USB serial: Console' });
  await expect(terminal).toContainText(/flag: hwdojo\{blink_[0-9a-f]{16}\}/, { timeout: 15_000 });
  const flag = /flag: (hwdojo\{blink_[0-9a-f]{16}\})/.exec((await terminal.textContent()) ?? '')?.[1] ?? '';
  const inspector = page.getByRole('complementary', { name: 'Inspector' });
  await tabTo(page, inspector.getByRole('textbox', { name: 'Flag' }));
  await page.keyboard.type(flag);
  await page.keyboard.press('Enter');
  await expect(inspector.getByRole('alert')).toHaveText('Correct. This Lab is complete.');
});

test('a Paid Lab is refused without a Pass, and no firmware is sent', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const firmware: string[] = [];
  page.on('response', (r) => {
    if (/\/api\/labs\/[^/]+\/bench$/.test(new URL(r.url()).pathname)) firmware.push(String(r.status()));
  });
  await signIn(page, '/labs/swd-dump/bench');
  await expect(page.locator('[data-overlay]').getByText('This Lab needs a Pass. Reading about it is free.')).toBeVisible();
  expect(firmware).toEqual(['403']);
});

test('a Paid Lab opens after an Admin Grant through /admin, and a page view is counted', async ({ browser }) => {
  const learnerContext = await browser.newContext();
  const learner = await learnerContext.newPage();
  await learner.setViewportSize({ width: 1440, height: 900 });
  const learnerEmail = await signIn(learner, '/labs/swd-dump/bench');
  await expect(learner.locator('[data-overlay]').getByText('This Lab needs a Pass. Reading about it is free.')).toBeVisible();

  const adminContext = await browser.newContext();
  const admin = await adminContext.newPage();
  const adminEmail = await signIn(admin, '/');
  makeAdmin(adminEmail);
  await signIn(admin, '/admin', adminEmail);
  await grantThroughAdmin(admin, learnerEmail, 'Smoke test Grant');

  await learner.reload();
  await expect(learner.getByRole('button', { name: 'Reset Bench' })).toBeEnabled();

  // Staging counts page views into its own database.
  await expectPageViewCounted(learner, admin);
  await learnerContext.close();
  await adminContext.close();
});

test('a Learner exports their data, then deletes their Account', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const email = await signIn(page, '/account');
  const data = await downloadExport(page);
  expect(data.account.email).toBe(email);
  await deleteAccount(page);
  expect(await emailText(page, email, 'account-deleted')).toContain('have been deleted');
});
