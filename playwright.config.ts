import { defineConfig, devices } from '@playwright/test';

// Not 4173/4174: those belong to production and staging on the box.
// CI on the shared box sets its own port and database (E2E_PORT, E2E_DB), so it never collides with a local run.
const port = Number(process.env.E2E_PORT ?? 4190);
const baseURL = `http://127.0.0.1:${port}`;

/** With the dev/test Postgres cluster available, the e2e server gets its own fresh database. */
function e2eDatabaseUrl(): string | undefined {
  const admin = process.env.TEST_DATABASE_URL;
  if (!admin) return undefined;
  const url = new URL(admin);
  url.pathname = `/${process.env.E2E_DB ?? 'hwdojo_e2e'}`;
  return url.toString();
}
const databaseUrl = e2eDatabaseUrl();
export const E2E_SINK_TOKEN = 'e2e-sink-token';

export default defineConfig({
  // The Labs' own browser tests live with the Labs, in the private content/labs repository.
  testDir: '.',
  testMatch: ['e2e/**/*.spec.ts', 'content/labs/_tests/e2e/**/*.spec.ts'],
  testIgnore: ['e2e/smoke/**', 'e2e/smoke-production/**', '**/node_modules/**'],
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['github'], ['list']] : 'list',
  use: { baseURL },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: {
    command: 'pnpm build && pnpm build:hw101 && node apps/server/test/prepare-e2e-db.ts && node apps/server/src/main.ts',
    url: `${baseURL}/`,
    reuseExistingServer: !process.env.CI,
    env: {
      PORT: String(port),
      APP_ENV: 'test',
      BASE_URL: baseURL,
      // hw101.me on the same server (ADR 0009), reached as hw101.localhost (e2e/hw101.spec.ts).
      HW101_BASE_URL: `http://hw101.localhost:${port}`,
      MAIL_TRANSPORT: 'sink',
      TEST_SINK_TOKEN: E2E_SINK_TOKEN,
      // Take over opens after 3 s of quiet instead of 5 minutes (e2e/soft-lock.spec.ts).
      CONTENT_LOCK_QUIET_MS: '3000',
      // Pages don't need the database; sign-in tests skip without one.
      DATABASE_URL: databaseUrl ?? 'postgres://nobody@127.0.0.1:1/none',
      ...(process.env.TEST_DATABASE_URL ? { TEST_DATABASE_URL: process.env.TEST_DATABASE_URL } : {}),
    },
  },
});
