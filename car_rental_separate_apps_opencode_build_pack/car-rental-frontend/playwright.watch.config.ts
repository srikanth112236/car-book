import { defineConfig, devices } from '@playwright/test';

/**
 * Visual watch-tour config (Rapido-style end-to-end journey).
 *
 * Runs ONLY `e2e/delivery-rapido-watch-tour.spec.ts` in a visible Chrome
 * window. Every step dwells E2E_WATCH_SECONDS (default 25s) with an on-page
 * overlay banner so the whole journey can be watched and analysed.
 *
 * Expects a running local full stack (backend :4200, frontend :5185) and a
 * freshly seeded scratch DB:
 *   npm run test:e2e:realtime:tour
 *   E2E_WATCH_SECONDS=10 npm run test:e2e:realtime:tour
 */
export default defineConfig({
  testDir: './e2e',
  testMatch: /delivery-rapido-watch-tour\.spec\.ts/,
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 25 * 60_000,
  expect: { timeout: 20_000 },
  reporter: [['list']],
  outputDir: 'test-results/watch-tour-artifacts',
  use: {
    baseURL: process.env.E2E_BASE_URL ?? 'http://localhost:5185',
    channel: 'chrome',
    headless: false,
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
