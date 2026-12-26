import { defineConfig, devices } from '@playwright/test';

/**
 * Realtime browser E2E config (approval plan: docs/delivery/REALTIME-BROWSER-E2E-TEST-PLAN.md).
 *
 * Expects a running local full stack (isolated scratch MongoDB backend + seeded
 * data + frontend dev/preview server) or E2E_BASE_URL override:
 *   BACKEND:  E2E_API_URL   (default http://localhost:4200/api/v1)
 *   FRONTEND: E2E_BASE_URL  (default http://localhost:5185)
 *
 * Visible run (Playwright --headed launches visible Chrome):
 *   E2E_SLOWMO=60 npx playwright test -c playwright.realtime.config.ts --headed
 *   (or: npm run test:e2e:realtime:headed)
 * Headless run:
 *   npx playwright test -c playwright.realtime.config.ts
 *   (or: npm run test:e2e:realtime)
 */
export default defineConfig({
  testDir: './e2e',
  testMatch: /delivery-realtime.*\.spec\.ts/,
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 180_000,
  expect: { timeout: 15_000 },
  reporter: [
    ['list'],
    ['html', { outputFolder: 'playwright-report-realtime', open: 'never' }],
    ['json', { outputFile: 'test-results/realtime-results.json' }],
  ],
  outputDir: 'test-results/realtime-artifacts',
  use: {
    baseURL: process.env.E2E_BASE_URL ?? 'http://localhost:5185',
    channel: 'chrome',
    serviceWorkers: 'block',
    launchOptions: {
      slowMo: Number(process.env.E2E_SLOWMO ?? 0),
    },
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

