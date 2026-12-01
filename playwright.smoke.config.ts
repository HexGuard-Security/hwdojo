import { defineConfig, devices } from '@playwright/test';

/**
 * Smoke suite against a deployed environment (staging): no local server.
 *   SMOKE_BASE_URL=https://staging.hwdojo.com CF_ACCESS_CLIENT_ID=… CF_ACCESS_CLIENT_SECRET=… SMOKE_SINK_TOKEN=… \
 *   pnpm exec playwright test -c playwright.smoke.config.ts
 * Every request carries the Cloudflare Access service token. No retries: this gates Releases (ADR 0007).
 */
const accessHeaders: Record<string, string> =
  process.env.CF_ACCESS_CLIENT_ID && process.env.CF_ACCESS_CLIENT_SECRET
    ? { 'CF-Access-Client-Id': process.env.CF_ACCESS_CLIENT_ID, 'CF-Access-Client-Secret': process.env.CF_ACCESS_CLIENT_SECRET }
    : {};

export default defineConfig({
  testDir: 'e2e/smoke',
  retries: 0,
  workers: 1,
  timeout: 60_000,
  reporter: process.env.CI ? [['github'], ['list']] : 'list',
  use: {
    baseURL: process.env.SMOKE_BASE_URL ?? 'https://staging.hwdojo.com',
    extraHTTPHeaders: accessHeaders,
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
});
