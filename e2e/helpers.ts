import { execFileSync } from 'node:child_process';
import { expect, type Locator, type Page } from '@playwright/test';
import { E2E_SINK_TOKEN } from '../playwright.config.ts';

export const needsDatabase = !process.env.TEST_DATABASE_URL;

/** The smoke suite passes the deployed environment's sink token; local e2e uses the fixed one. */
const sinkToken = () => process.env.SMOKE_SINK_TOKEN ?? E2E_SINK_TOKEN;

export async function codeFor(page: Page, email: string, kind = 'sign-in-code'): Promise<string> {
  const code = /\b(\d{6})\b/.exec(await emailText(page, email, kind))?.[1];
  expect(code).toBeTruthy();
  return code ?? '';
}

/** The newest email of a kind sent to a test address, from the sink (polled: some email is sent in the background). */
export async function sinkEmail(page: Page, email: string, kind: string): Promise<{ subject: string; text: string; html: string }> {
  let found = { subject: '', text: '', html: '' };
  await expect
    .poll(
      async () => {
        const res = await page.request.get(`/api/test/emails/latest?to=${encodeURIComponent(email)}&kind=${kind}`, {
          headers: { 'x-test-sink-token': sinkToken() },
        });
        if (!res.ok()) return false;
        found = (await res.json()) as typeof found;
        return true;
      },
      { timeout: 10_000, intervals: [100, 250, 500, 1000] },
    )
    .toBe(true);
  return found;
}

/** The plain-text part of the newest email of a kind sent to a test address. */
export const emailText = async (page: Page, email: string, kind: string) => (await sinkEmail(page, email, kind)).text;

/** Checks an email's HTML is in the one frame (spec #95): wordmark, hosted 1×/2× logo, dark mode, no remote fonts. */
export function expectEmailFrame(html: string) {
  expect(html).toContain('>HWDOJO</p>');
  expect(html).toContain('https://hwdojo.com/email/logo@2x.png');
  expect(html).toContain('https://hwdojo.com/email/logo.png 1x');
  expect(html).toContain('<meta name="color-scheme" content="light dark"');
  expect(html).toContain('@media (prefers-color-scheme: dark)');
  expect(html).not.toMatch(/@font-face|@import|fonts\.googleapis/);
}

/** As an Admin, gives `email` a role through the admin API (with a reason), the way the Accounts page does. */
export async function giveRole(admin: Page, email: string, role: 'editor' | 'reviewer' | 'moderator') {
  const origin = new URL(admin.url()).origin;
  const found = (await (await admin.request.get(`/api/admin/accounts?email=${encodeURIComponent(email)}`)).json()) as { accounts: { id: string }[] };
  const id = found.accounts[0]?.id ?? '';
  const res = await admin.request.post(`/api/admin/accounts/${id}/roles`, { data: { role, grant: true, reason: `Joined as ${role}` }, headers: { origin } });
  expect(res.ok()).toBe(true);
}

/** Signs a test Learner in through the real sign-in screen: a fresh Account, or `existingEmail` again. */
export async function signIn(page: Page, next = '/', existingEmail?: string): Promise<string> {
  const email = existingEmail ?? `e2e-${Date.now()}-${Math.floor(Math.random() * 1e6)}@test.hwdojo.com`;
  // Locally there is no Cloudflare in front, so give each test's browser its own client IP, as Cloudflare's
  // CF-Connecting-IP would; otherwise the whole suite shares one sign-in rate-limit bucket. (On staging,
  // Cloudflare sets the header itself.)
  if (!process.env.SMOKE_BASE_URL) {
    const octet = () => 1 + Math.floor(Math.random() * 254);
    await page.setExtraHTTPHeaders({ 'cf-connecting-ip': `10.${octet()}.${octet()}.${octet()}` });
  }
  await page.goto(`/sign-in?next=${encodeURIComponent(next)}`);
  await page.getByLabel('Email address').fill(email);
  await page.getByRole('button', { name: 'Email Me a Code' }).click();
  await expect(page.getByLabel('Sign-in code')).toBeFocused();
  await page.getByLabel('Sign-in code').fill(await codeFor(page, email));
  await page.getByRole('button', { name: 'Sign In' }).click();
  // Sign-in has the shared top bar too, so the Account avatar can appear before the page moves on:
  // wait for the navigation to the next page first, or a following goto() interrupts it.
  await page.waitForURL((url) => url.pathname !== '/sign-in');
  await expect(page.getByRole('button', { name: /^Account:/ })).toBeVisible();
  return email;
}

/** Presses Tab until `target` has focus (keyboard-only navigation), failing after `max` presses. */
export async function tabTo(page: Page, target: Locator, max = 80): Promise<void> {
  for (let i = 0; i < max; i++) {
    if (await target.evaluate((el) => el === document.activeElement)) return;
    await page.keyboard.press('Tab');
  }
  throw new Error('could not reach the element with Tab');
}

/**
 * Makes an existing Account an Admin with the real server command: against the
 * e2e database locally, or through ops/make-admin.sh on staging (smoke).
 */
export function makeAdmin(email: string) {
  if (process.env.SMOKE_BASE_URL) {
    execFileSync('ops/make-admin.sh', ['staging', email], { stdio: 'pipe' });
    return;
  }
  const url = new URL(process.env.TEST_DATABASE_URL ?? '');
  url.pathname = `/${process.env.E2E_DB ?? 'hwdojo_e2e'}`;
  execFileSync('node', ['apps/server/src/admin/make-admin.ts', email], {
    env: { ...process.env, APP_ENV: 'test', DATABASE_URL: url.toString(), MAIL_TRANSPORT: 'sink' },
    stdio: 'pipe',
  });
}

/** Records a code Release going live, as ops/deploy.sh does after its health check. */
export function recordCodeRelease(sha: string) {
  const url = new URL(process.env.TEST_DATABASE_URL ?? '');
  url.pathname = `/${process.env.E2E_DB ?? 'hwdojo_e2e'}`;
  execFileSync('node', ['apps/server/src/content/release-worker.ts', 'record-code', '--sha', sha, '--dir', `/srv/hwdojo/e2e/releases/${sha}`], {
    env: { ...process.env, DATABASE_URL: url.toString() },
    stdio: 'pipe',
  });
}

/** Lets pending content Releases go live, as the worker does after a successful build (e2e has no worker). */
export function releaseContent(opts: { schedules?: boolean } = {}) {
  const url = new URL(process.env.TEST_DATABASE_URL ?? '');
  url.pathname = `/${process.env.E2E_DB ?? 'hwdojo_e2e'}`;
  execFileSync('node', ['apps/server/test/e2e-release-live.ts', ...(opts.schedules ? ['--schedules'] : [])], { env: { ...process.env, DATABASE_URL: url.toString() }, stdio: 'pipe' });
}

/** As an Admin on /admin/accounts: find the Account by email and grant Pass time with a reason. */
export async function grantThroughAdmin(admin: Page, learnerEmail: string, reason: string) {
  await admin.goto('/admin/accounts');
  await admin.getByLabel('Email contains').fill(learnerEmail);
  await admin.getByRole('button', { name: 'Search' }).click();
  await admin.getByRole('link', { name: learnerEmail }).click();
  await expect(admin.getByRole('heading', { level: 2, name: learnerEmail })).toBeVisible();
  await expect(admin.getByText('No Pass yet')).toBeVisible();
  await admin.getByLabel('Months').fill('1');
  await admin.getByLabel('Days').fill('0');
  await admin.getByRole('button', { name: 'Grant Pass Time' }).click();
  const dialog = admin.getByRole('dialog', { name: 'Grant 1 month' });
  await dialog.getByLabel('Reason (kept in the audit log)').fill(reason);
  await dialog.getByRole('button', { name: 'Confirm' }).click();
  await expect(admin.getByText(/^Active until /)).toBeVisible();
}

/**
 * Visits the home page with a unique utm_source, then (as an Admin) reads the
 * campaigns table on /api/admin/metrics: the view must have been counted.
 */
export async function expectPageViewCounted(visitor: Page, admin: Page) {
  const tag = `check-${Date.now()}-${Math.floor(Math.random() * 1e6)}`;
  await visitor.goto(`/?utm_source=${tag}`);
  await expect(visitor.getByRole('heading', { level: 1 })).toBeVisible();
  const res = await admin.request.get('/api/admin/metrics?days=7');
  expect(res.status()).toBe(200);
  const { tables } = (await res.json()) as { tables: { id: string; rows: (string | number)[][] }[] };
  expect(tables.find((t) => t.id === 'campaigns')?.rows).toContainEqual([tag, 1]);
}

/** On /account: downloads the data export and returns it parsed. */
export async function downloadExport(page: Page): Promise<{ account: { email: string; name: string; passReminders: boolean }; progress: unknown[] }> {
  const link = page.getByRole('link', { name: 'Download My Data' });
  await expect(link).toHaveAttribute('href', '/api/account/export');
  if (process.env.SMOKE_BASE_URL) {
    // Through Cloudflare Access the smoke suite authenticates with service-token headers, which Chromium
    // doesn't add to downloads (people pass Access with its cookie, which downloads do carry). So fetch the
    // same URL with the page's session and headers, and check it is still served as a download.
    const res = await page.request.get('/api/account/export');
    expect(res.status()).toBe(200);
    expect(res.headers()['content-disposition']).toMatch(/^attachment; filename="hwdojo-account-\d{4}-\d{2}-\d{2}\.json"$/);
    return res.json();
  }
  const download = page.waitForEvent('download');
  await link.click();
  const file = await download;
  expect(file.suggestedFilename()).toMatch(/^hwdojo-account-\d{4}-\d{2}-\d{2}\.json$/);
  const { readFile } = await import('node:fs/promises');
  return JSON.parse(await readFile((await file.path()) ?? '', 'utf8'));
}

/** On /account: deletes the Account through the confirmation dialog and lands on the goodbye page. */
export async function deleteAccount(page: Page) {
  await page.getByRole('button', { name: 'Delete Account…' }).click();
  const dialog = page.getByRole('dialog', { name: 'Delete your Account?' });
  await expect(dialog.getByRole('button', { name: 'Delete My Account' })).toBeDisabled();
  await dialog.getByLabel('Type DELETE to confirm').fill('delete');
  await dialog.getByRole('button', { name: 'Delete My Account' }).click();
  await expect(page).toHaveURL(/\/account-deleted$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Your Account has been deleted' })).toBeVisible();
}

/** Local e2e only: gives an Account 30 days of Pass time straight in the e2e database (a Grant). */
export function givePass(email: string) {
  const url = new URL(process.env.TEST_DATABASE_URL ?? '');
  url.pathname = `/${process.env.E2E_DB ?? 'hwdojo_e2e'}`;
  execFileSync(
    'psql',
    [url.toString(), '-qc', `insert into pass_entries (user_id, source, days, acquired_at) select id, 'grant', 30, now() from users where email = '${email.replace(/'/g, "''")}'`],
    { stdio: 'pipe' },
  );
}

/**
 * A row of the admin's content list, found as a person would on a long, paginated list: by typing
 * its title into "Filter by title" first.
 */
export async function contentRow(page: Page, title: string): Promise<Locator> {
  await expect(page.locator('[data-items]')).toHaveAttribute('aria-busy', 'false');
  const row = page.locator('[data-items] tr').filter({ has: page.getByText(title, { exact: true }) });
  // The list may reload just after (a Draft was created, say) and redraw unfiltered: fill again
  // until the row shows.
  await expect(async () => {
    const filter = page.getByPlaceholder('Filter by title');
    if ((await filter.inputValue()) !== title) await filter.fill(title);
    await expect(row).toBeVisible({ timeout: 2_000 });
  }).toPass({ timeout: 20_000 });
  return row;
}

/** Takes an HW101 Member past the forum's new-member limits (images need that), as time and posts would. */
export function makeForumRegular(handle: string) {
  const url = new URL(process.env.TEST_DATABASE_URL ?? '');
  url.pathname = `/${process.env.E2E_DB ?? 'hwdojo_e2e'}`;
  execFileSync('node', ['apps/server/test/e2e-forum-regular.ts', handle], { env: { ...process.env, DATABASE_URL: url.toString() }, stdio: 'pipe' });
}
