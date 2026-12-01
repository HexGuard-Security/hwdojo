import { expect, type Page } from '@playwright/test';
import { E2E_SINK_TOKEN } from '../playwright.config.ts';

export const needsDatabase = !process.env.TEST_DATABASE_URL;

/** The smoke suite passes the deployed environment's sink token; local e2e uses the fixed one. */
const sinkToken = () => process.env.SMOKE_SINK_TOKEN ?? E2E_SINK_TOKEN;

export async function codeFor(page: Page, email: string): Promise<string> {
  const res = await page.request.get(`/api/test/emails/latest?to=${encodeURIComponent(email)}&kind=sign-in-code`, {
    headers: { 'x-test-sink-token': sinkToken() },
  });
  expect(res.ok()).toBe(true);
  const { text } = (await res.json()) as { text: string };
  const code = /\b(\d{6})\b/.exec(text)?.[1];
  expect(code).toBeTruthy();
  return code ?? '';
}

/** Signs a fresh test Learner in through the real sign-in screen. */
export async function signIn(page: Page, next = '/'): Promise<string> {
  const email = `e2e-${Date.now()}-${Math.floor(Math.random() * 1e6)}@test.hwdojo.com`;
  await page.goto(`/sign-in?next=${encodeURIComponent(next)}`);
  await page.getByLabel('Email address').fill(email);
  await page.getByRole('button', { name: 'Email Me a Code' }).click();
  await expect(page.getByLabel('Sign-in code')).toBeFocused();
  await page.getByLabel('Sign-in code').fill(await codeFor(page, email));
  await page.getByRole('button', { name: 'Sign In' }).click();
  await expect(page.getByRole('link', { name: /^Account:/ })).toBeVisible();
  return email;
}
