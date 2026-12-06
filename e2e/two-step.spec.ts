import { createHmac } from 'node:crypto';
import { expect, test } from '@playwright/test';
import { codeFor, makeAdmin, needsDatabase, signIn } from './helpers.ts';

/** Plays the authenticator app: RFC 6238 (SHA-1, 6 digits, 30 s) for a base32 secret. */
function totpAt(secret: string, ms: number): string {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  let bits = '';
  for (const ch of secret) bits += alphabet.indexOf(ch).toString(2).padStart(5, '0');
  const key = Buffer.from(bits.match(/.{8}/g)!.map((b) => Number.parseInt(b, 2)));
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(ms / 30_000)));
  const mac = createHmac('sha1', key).update(counter).digest();
  const o = mac[mac.length - 1]! & 0x0f;
  return String((mac.readUInt32BE(o) & 0x7fffffff) % 1_000_000).padStart(6, '0');
}

test.skip(needsDatabase, 'needs the dev/test Postgres cluster (TEST_DATABASE_URL)');

test('a Learner turns on two-step sign-in, saves backup codes, and the next sign-in asks for the app’s code', async ({ page, context }) => {
  const email = await signIn(page, '/account');
  const mfa = page.getByRole('region', { name: 'Two-step sign-in' });
  await mfa.getByRole('button', { name: 'Set Up Two-Step Sign-In' }).click();
  await expect(mfa.locator('[data-mfa-qr] svg')).toBeVisible();
  const secret = ((await mfa.locator('[data-mfa-secret]').textContent()) ?? '').replace(/\s/g, '');
  expect(secret).toMatch(/^[A-Z2-7]{32}$/);

  await mfa.getByLabel('Code from the app').fill('000000');
  await mfa.getByRole('button', { name: 'Turn On' }).click();
  await expect(mfa.getByRole('status')).toContainText('That code didn’t work');
  await mfa.getByLabel('Code from the app').fill(totpAt(secret, Date.now()));
  await mfa.getByRole('button', { name: 'Turn On' }).click();
  await expect(mfa.getByRole('heading', { name: 'Save your backup codes' })).toBeVisible();
  const codes = await mfa.locator('[data-mfa-codes] li').allTextContents();
  expect(codes).toHaveLength(10);
  const download = page.waitForEvent('download');
  await mfa.getByRole('button', { name: 'Download Codes' }).click();
  expect((await download).suggestedFilename()).toBe('hwdojo-backup-codes.txt');
  await mfa.getByRole('button', { name: 'I’ve Saved Them' }).click();
  await expect(mfa).toContainText('10 backup codes left');

  // Signing in again: the email code alone isn't enough.
  const firstCode = await codeFor(page, email);
  await context.clearCookies();
  await page.goto('/sign-in?next=%2Faccount');
  await page.getByLabel('Email address').fill(email);
  await page.getByRole('button', { name: 'Email Me a Code' }).click();
  // The new email, not the first sign-in's.
  let secondCode = '';
  await expect.poll(async () => (secondCode = await codeFor(page, email)), { timeout: 15_000 }).not.toBe(firstCode);
  await page.getByLabel('Sign-in code').fill(secondCode);
  await page.getByRole('button', { name: 'Sign In' }).click();
  const step = page.getByLabel('Code from your app, or a backup code');
  await expect(step).toBeFocused();
  // Meanwhile the visitor is signed out everywhere.
  expect(await (await page.request.get('/api/auth/get-session')).json()).toBeNull();
  await step.fill(codes[0]!);
  await page.getByRole('button', { name: 'Continue' }).click();
  await page.waitForURL(/\/account$/);
  await expect(mfa).toContainText('9 backup codes left');

  // Turning it off needs a code.
  await mfa.getByLabel('Code from your app, or a backup code').fill(codes[1]!);
  await mfa.getByRole('button', { name: 'Turn Off' }).click();
  await expect(mfa.getByRole('status')).toHaveText('Two-step sign-in is off.');
  await expect(mfa.getByRole('button', { name: 'Set Up Two-Step Sign-In' })).toBeVisible();
});

test('support resets two-step sign-in for a Learner who lost their phone and backup codes', async ({ browser }) => {
  const learner = await (await browser.newContext()).newPage();
  const learnerEmail = await signIn(learner, '/account');
  // The Learner turns it on (through the same API the Account page uses).
  const post = (path: string, body: unknown) =>
    learner.evaluate(async ([p, b]) => (await fetch(`/api/account/mfa${p}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) })).json(), [path, body] as const);
  const { secret } = (await post('/setup', {})) as { secret: string };
  await post('/enable', { code: totpAt(secret, Date.now()) });

  const admin = await (await browser.newContext()).newPage();
  const adminEmail = await signIn(admin, '/');
  makeAdmin(adminEmail);
  await signIn(admin, '/admin', adminEmail);
  await admin.goto('/admin/accounts');
  await admin.getByLabel('Email contains').fill(learnerEmail);
  await admin.getByRole('button', { name: 'Search' }).click();
  await admin.getByRole('link', { name: learnerEmail }).click();
  await expect(admin.getByText(/^On since .* · 10 backup codes left$/)).toBeVisible();

  await admin.getByRole('button', { name: 'Reset Two-Step Sign-In…' }).click();
  const dialog = admin.getByRole('dialog', { name: /Reset two-step sign-in/ });
  await dialog.getByLabel('Reason (kept in the audit log)').fill('Lost phone; confirmed from their address');
  await dialog.getByRole('button', { name: 'Confirm' }).click();
  await expect(admin.getByRole('status').filter({ hasText: 'Done.' })).toBeVisible();
  await expect(admin.getByText('Off', { exact: true })).toBeVisible();
  await expect(admin.getByRole('region', { name: learnerEmail }).getByText(/Reset two-step sign-in\. “Lost phone; confirmed from their address”/)).toBeVisible();
  await expect(admin.getByRole('button', { name: 'Reset Two-Step Sign-In…' })).toHaveCount(0);
});
