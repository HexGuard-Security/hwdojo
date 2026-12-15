import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    projects: [
      {
        test: {
          name: 'unit',
          include: ['packages/*/src/**/*.test.ts', 'apps/*/src/**/*.test.ts'],
        },
      },
      {
        test: {
          name: 'content',
          include: ['packages/content/test/**/*.test.ts', 'packages/bench/test/**/*.test.ts', 'content/labs/_tests/bench/**/*.test.ts', 'packages/editor/test/**/*.test.ts'],
          testTimeout: 20_000,
        },
      },
      {
        test: {
          name: 'hw101',
          include: ['apps/hw101/test/**/*.test.ts'],
          globalSetup: ['apps/hw101/test/build.ts'],
          testTimeout: 30_000,
        },
      },
      {
        test: {
          name: 'integration',
          include: ['apps/server/test/**/*.test.ts'],
          globalSetup: ['apps/server/test/global-setup.ts'],
        },
      },
    ],
  },
});
