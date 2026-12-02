import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { defineConfig } from '@playwright/test';

/**
 * Read-only smoke suite against production (ADR 0007): HTTP requests only, no browser, no writes.
 *   SMOKE_BASE_URL=https://hwdojo.com pnpm exec playwright test -c playwright.smoke-production.config.ts
 * Before launch, production runs on a local port and SMOKE_BASE_URL points there.
 * No retries: a failure rolls the Release back.
 */
export default defineConfig({
  testDir: 'e2e/smoke-production',
  // It also runs from a release directory on the box (launch day), which it must not write to.
  outputDir: join(tmpdir(), 'hwdojo-smoke-production'),
  retries: 0,
  workers: 4,
  timeout: 30_000,
  reporter: process.env.CI ? [['github'], ['list']] : 'list',
  use: { baseURL: process.env.SMOKE_BASE_URL ?? 'https://hwdojo.com' },
});
