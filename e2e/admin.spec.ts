import { expect, test } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { expectPageViewCounted, givePass, grantThroughAdmin, makeAdmin, needsDatabase, signIn } from './helpers.ts';

test.skip(needsDatabase, 'needs the dev/test Postgres cluster (TEST_DATABASE_URL)');

test('to a Learner, or anyone signed out, the admin doesn’t exist: a 404', async ({ page }) => {
  for (const path of ['/admin', '/admin/accounts']) {
    const res = await page.goto(path);
    expect(res?.status(), path).toBe(404);
    await expect(page.getByRole('heading', { level: 1, name: 'Page not found' })).toBeVisible();
  }
  await signIn(page, '/');
  for (const path of ['/admin', '/admin/accounts', '/admin/content/edit']) {
    const res = await page.goto(path);
    expect(res?.status(), path).toBe(404);
    await expect(page.getByRole('heading', { level: 1, name: 'Page not found' })).toBeVisible();
  }
  expect((await page.request.get('/api/admin/me')).status()).toBe(404);
});

test('an Admin finds a Learner, disables them with a reason (ending their session), and makes them a Reviewer', async ({ browser }) => {
  const learnerContext = await browser.newContext();
  const learner = await learnerContext.newPage();
  const learnerEmail = await signIn(learner, '/account');

  const adminContext = await browser.newContext();
  const admin = await adminContext.newPage();
  const adminEmail = await signIn(admin, '/');
  makeAdmin(adminEmail);
  await signIn(admin, '/admin', adminEmail); // roles come with a fresh session
  await admin.goto('/admin/accounts');

  await admin.getByLabel('Email contains').fill(learnerEmail);
  await admin.getByRole('button', { name: 'Search' }).click();
  await admin.getByRole('link', { name: learnerEmail }).click();
  await expect(admin.getByRole('heading', { level: 2, name: learnerEmail })).toBeVisible();

  await admin.getByRole('button', { name: 'Disable Account' }).click();
  const dialog = admin.getByRole('dialog', { name: 'Disable Account' });
  await dialog.getByLabel('Reason (kept in the audit log)').fill('Shared Flags publicly');
  await dialog.getByRole('button', { name: 'Confirm' }).click();
  await expect(admin.getByRole('status').filter({ hasText: 'Done.' })).toBeVisible();
  await expect(admin.getByText('Disabled', { exact: true })).toBeVisible();
  await expect(admin.getByRole('region', { name: learnerEmail }).getByText(/Disable Account\. “Shared Flags publicly”/)).toBeVisible();

  // The Learner's session ended.
  await learner.reload();
  await expect(learner).toHaveURL(/\/sign-in/);

  await admin.getByRole('button', { name: 'Make Reviewer' }).click();
  await admin.getByRole('dialog', { name: 'Make Reviewer' }).getByLabel('Reason (kept in the audit log)').fill('Reviews Lessons');
  await admin.getByRole('dialog', { name: 'Make Reviewer' }).getByRole('button', { name: 'Confirm' }).click();
  await expect(admin.getByRole('button', { name: 'Remove Reviewer' })).toBeVisible();
  await expect(admin.getByRole('region', { name: 'Recent Admin actions' })).toContainText(`${adminEmail} → ${learnerEmail}: Make Reviewer. “Reviews Lessons”`);

  // Guard: an Admin can't remove their own Admin role (we're the only one here anyway).
  await learnerContext.close();
  await adminContext.close();
});

test('an Admin grants a month of Pass time, and the Learner\'s Paid Lab opens', async ({ browser }) => {
  const learnerContext = await browser.newContext();
  const learner = await learnerContext.newPage();
  const learnerEmail = await signIn(learner, '/labs/fixture-paid-lab/bench');
  await expect(learner).toHaveURL(/\/pricing\?lab=fixture-paid-lab$/);

  const adminContext = await browser.newContext();
  const admin = await adminContext.newPage();
  const adminEmail = await signIn(admin, '/');
  makeAdmin(adminEmail);
  await signIn(admin, '/admin', adminEmail);
  await grantThroughAdmin(admin, learnerEmail, 'Workshop attendee');
  const history = admin.getByRole('region', { name: learnerEmail });
  await expect(history.getByRole('button', { name: 'Revoke Grant' })).toBeVisible();
  await expect(history).toContainText('Grant 1 month. “Workshop attendee”');

  await learner.goto('/labs/fixture-paid-lab/bench');
  await expect(learner.getByRole('button', { name: 'Reset Bench' })).toBeEnabled();

  // Revoking takes it away again.
  await history.getByRole('button', { name: 'Revoke Grant' }).click();
  const dialog = admin.getByRole('dialog', { name: 'Revoke Grant: 1 month' });
  await dialog.getByLabel('Reason (kept in the audit log)').fill('Granted to the wrong Account');
  await dialog.getByRole('button', { name: 'Confirm' }).click();
  await expect(history.getByText(/Revoked /)).toBeVisible();
  await learner.reload();
  await expect(learner).toHaveURL(/\/pricing\?lab=fixture-paid-lab$/);

  await learnerContext.close();
  await adminContext.close();
});

test('an Admin reads the metrics tables, switches range, downloads a CSV, and sees the content view', async ({ browser, page }) => {
  const adminContext = await browser.newContext();
  const admin = await adminContext.newPage();
  const adminEmail = await signIn(admin, '/');
  makeAdmin(adminEmail);
  await signIn(admin, '/admin', adminEmail);
  await admin.goto('/admin');
  await admin.getByRole('link', { name: 'See Metrics' }).click();
  await expect(admin.getByRole('heading', { level: 1, name: 'Metrics' })).toBeVisible();
  for (const title of ['Sign-ups', 'Path drop-off', 'Lab health', 'Lab Steps', 'Pass sales', 'Pages read', 'Referring sites']) {
    await expect(admin.getByRole('heading', { level: 2, name: title })).toBeVisible();
  }
  await admin.getByLabel('Last 7 days').check();
  await expect(admin.getByRole('link', { name: 'Download Sign-ups as CSV' })).toHaveAttribute('href', '/api/admin/metrics/sign-ups.csv?days=7');
  const download = admin.waitForEvent('download');
  await admin.getByRole('link', { name: 'Download Sign-ups as CSV' }).click();
  expect((await download).suggestedFilename()).toMatch(/^hwdojo-sign-ups-7d-\d{4}-\d{2}-\d{2}\.csv$/);

  await expectPageViewCounted(page, admin);

  await admin.goto('/admin/content');
  await expect(admin.getByRole('heading', { level: 1, name: 'Content' })).toBeVisible();
  await expect(admin.getByRole('region', { name: 'Labs' }).getByRole('cell', { name: 'blink-serial', exact: true })).toBeVisible();
  await expect(admin.getByRole('region', { name: 'Paths' }).getByRole('row')).not.toHaveCount(1);
  await adminContext.close();
});

test('after one confirmed moderation action, Escape in the next dialog sends nothing, and confirming still works', async ({ page }) => {
  const email = await signIn(page, '/');
  makeAdmin(email);
  await signIn(page, '/admin', email);
  // Every Community request is answered here: empty lists, and each action is recorded and accepted.
  const actions: { path: string; reason: string }[] = [];
  await page.route('**/api/admin/community/**', (route) => {
    const request = route.request();
    if (request.method() !== 'POST') return route.fulfill({ json: { items: [], actions: [], villages: [], invites: [] } });
    const { reason } = request.postDataJSON() as { reason: string };
    actions.push({ path: new URL(request.url()).pathname.replace('/api/admin/community', ''), reason });
    return route.fulfill({ json: {} });
  });
  await page.goto('/admin/community');
  await page.getByLabel('Thread address or number').fill('7');
  const open = async (name: string) => {
    await page.getByRole('button', { name, exact: true }).click();
    const dialog = page.getByRole('dialog', { name, exact: true });
    await expect(dialog).toBeVisible();
    return dialog;
  };
  const locked = { path: '/threads/7/lock', reason: 'Synthetic lock' };
  const unlocked = { path: '/threads/7/unlock', reason: 'Synthetic unlock' };

  const lock = await open('Lock Thread');
  await lock.getByLabel('Reason').fill(locked.reason);
  await lock.getByRole('button', { name: 'Confirm' }).click();
  await expect(page.locator('[data-community-status]')).toHaveText('Done.');
  expect(actions).toEqual([locked]);

  const cancelled = await open('Unlock Thread');
  await page.keyboard.press('Escape');
  await expect(cancelled).toBeHidden();

  // Opening the dialog again gives a wrongly sent request time to be counted.
  const unlock = await open('Unlock Thread');
  expect(actions).toEqual([locked]);
  await unlock.getByLabel('Reason').fill(unlocked.reason);
  await unlock.getByRole('button', { name: 'Confirm' }).click();
  await expect.poll(() => actions).toEqual([locked, unlocked]);
});

test('an Admin sees Account counts and browses every real Account, filtered and opened from the table', async ({ browser }) => {
  // A real (non-test-domain) Learner with a Grant, straight in the e2e database.
  const email = `table-${Date.now()}@example.com`;
  const url = new URL(process.env.TEST_DATABASE_URL ?? '');
  url.pathname = `/${process.env.E2E_DB ?? 'hwdojo_e2e'}`;
  execFileSync('psql', [url.toString(), '-qc', `insert into users (id, name, email, created_at, updated_at) values ('table-${Date.now()}', 'Table Learner', '${email}', now(), now())`], { stdio: 'pipe' });
  givePass(email);

  const context = await browser.newContext();
  const admin = await context.newPage();
  const adminEmail = await signIn(admin, '/');
  makeAdmin(adminEmail);
  await signIn(admin, '/admin', adminEmail);
  await admin.goto('/admin/accounts');

  const summary = admin.getByRole('region', { name: 'Accounts at a glance' });
  await expect(summary.locator('[data-dir-count="activePass"]')).not.toHaveText('–');
  expect(Number(await summary.locator('[data-dir-count="accounts"]').textContent())).toBeGreaterThanOrEqual(1);

  const list = admin.getByRole('region', { name: 'All Accounts' }).first();
  await admin.getByLabel('Show').selectOption('grant');
  const row = admin.locator('[data-dir-rows] tr').filter({ hasText: email });
  await expect(row).toContainText('Active until');
  await expect(row).toContainText('No');
  await expect(admin.locator('[data-dir-status]')).toContainText('Accounts');
  await row.getByRole('link', { name: email }).click();
  await expect(admin.getByRole('heading', { level: 2, name: email })).toBeVisible();
  await expect(list).toBeVisible();
  await context.close();
});

test('an Admin sees the Overview dashboard: totals, daily charts, the world map and top lists; an Editor doesn’t', async ({ browser }) => {
  const url = new URL(process.env.TEST_DATABASE_URL ?? '');
  url.pathname = `/${process.env.E2E_DB ?? 'hwdojo_e2e'}`;
  const tag = Date.now();
  const rows = [['IN', 0, 120], ['US', 1, 40], ['DE', 3, 12], ['GB', 5, 6], ['BR', 2, 3]]
    .map(([c, ago, n]) => `(current_date - ${ago}, '/dash-${tag}', '', '', '${c}', 'desktop', ${n})`)
    .join(', ');
  execFileSync('psql', [url.toString(), '-qc', `insert into page_views_daily (day, path, referrer_host, utm_source, country, device, views) values ${rows}`], { stdio: 'pipe' });

  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  const admin = await context.newPage();
  const adminEmail = await signIn(admin, '/');
  makeAdmin(adminEmail);
  await signIn(admin, '/admin', adminEmail);
  const dash = admin.getByRole('region', { name: 'How hwdojo is doing' });
  await expect(dash).toBeVisible();
  await expect(dash.locator('[data-kpis]')).toHaveAttribute('aria-busy', 'false');
  await expect(dash.getByText('Page views', { exact: true })).toBeVisible();
  await expect(dash.locator('[data-ranked="countries"]')).toContainText('India');
  await expect(dash.locator('[data-ranked="pages"]')).toContainText(`/dash-${tag}`);
  await expect(dash.locator('[data-map] path').first()).toBeAttached();
  await expect(dash.locator('[data-chart="views"] svg')).toBeAttached();
  await dash.getByRole('radio', { name: '7 days' }).check();
  await expect(dash.locator('[data-dash-status]')).toContainText('(UTC)');
  await expect(dash.locator('[data-daily-table] tr')).toHaveCount(7);
  if (process.env.DASH_SHOTS) {
    await admin.screenshot({ path: `${process.env.DASH_SHOTS}/dash-light.png`, fullPage: true });
    await admin.emulateMedia({ colorScheme: 'dark' });
    await admin.screenshot({ path: `${process.env.DASH_SHOTS}/dash-dark.png`, fullPage: true });
  }
  await context.close();

  // An Editor's Overview has no dashboard, and the API says no.
  const editorContext = await browser.newContext();
  const editor = await editorContext.newPage();
  const editorEmail = await signIn(editor, '/');
  execFileSync('psql', [url.toString(), '-qc', `update users set role = 'editor' where email = '${editorEmail}'`], { stdio: 'pipe' });
  await signIn(editor, '/admin', editorEmail);
  await expect(editor.getByRole('heading', { level: 1 })).toBeVisible();
  await expect(editor.getByRole('region', { name: 'How hwdojo is doing' })).toBeHidden();
  expect((await editor.request.get('/api/admin/dashboard?days=30')).status()).toBe(403);
  await editorContext.close();
});
