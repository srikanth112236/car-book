import { defineConfig, devices } from '@playwright/test';

/**
 * Isolated two-browser lifecycle config.
 *
 * Runs ONLY `e2e/duo-lifecycle.spec.ts` (customer + captain browsers). It is
 * isolated from `playwright.realtime.config.ts` because it intentionally
 * consumes seeded riders (`rider_e2e_realtime_8` onboarding and
 * `rider_e2e_realtime_1` delivery) and would otherwise pollute later specs.
 *
 * Expects the local full stack (backend :4200, frontend :5185) and a freshly
 * seeded scratch DB:
 *   npm run test:e2e:duo                          # fast assertions
 *   E2E_WATCH_SECONDS=10 npm run test:e2e:duo -- --headed   # visual watch
 */
export default defineConfig({
  testDir: './e2e',
  testMatch: /duo-lifecycle\.spec\.ts/,
  globalSetup: './e2e/duo-global-setup.ts',
  fullyParallel: false,
  workers: 1,
  retries: 1,
  timeout: 60 * 60_000,
  expect: { timeout: 20_000 },
  reporter: [['list']],
  outputDir: 'test-results/duo-artifacts',
  use: {
    baseURL: process.env.E2E_BASE_URL ?? 'http://localhost:5185',
    channel: 'chrome',
    serviceWorkers: 'block',
    actionTimeout: 20_000,
    navigationTimeout: 30_000,
    viewport: { width: 1440, height: 900 },
    ignoreHTTPSErrors: true,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    video: 'retain-on-failure',
  },
  projects: [
    {
      name: 'desktop-chrome',
      use: { ...devices['Desktop Chrome'], channel: 'chrome', viewport: { width: 1440, height: 900 } },
    },
  ],
});
