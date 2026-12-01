import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import { signIn } from '../helpers.ts';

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

for (const path of ['/', '/paths', '/paths/fixture-firmware', '/paths/fixture-firmware/spi-flash-basics', '/labs', '/sign-in']) {
  test(`${path} renders with no serious accessibility problems`, async ({ page }) => {
    const res = await page.goto(path);
    expect(res?.status()).toBe(200);
    const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).analyze();
    expect(results.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => v.id)).toEqual([]);
  });
}

test('a new Learner signs in by email code and answers a Checkpoint', async ({ page }) => {
  await signIn(page, '/paths/fixture-firmware/spi-flash-basics');
  const checkpoint = page.getByRole('region', { name: 'Checkpoint' });
  await checkpoint.getByLabel('Your answer').fill('0x9F');
  await checkpoint.getByRole('radio', { name: 'CS' }).check();
  await checkpoint.getByRole('checkbox', { name: 'DI' }).check();
  await checkpoint.getByRole('checkbox', { name: 'DO' }).check();
  await checkpoint.getByRole('button', { name: 'Check Answers' }).click();
  await expect(page.getByText('Checkpoint passed. This Lesson is complete.')).toBeVisible();
});
