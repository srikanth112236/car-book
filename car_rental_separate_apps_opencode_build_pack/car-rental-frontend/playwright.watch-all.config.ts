import { defineConfig } from '@playwright/test';

/**
 * Watch-All customer + rider visual E2E config.
 *
 * Two mobile-sized browser windows (customer left, captain right, 390x760 each
 * so both outer windows fit fully on a 1536x864 display)
 * perform every catalogued feature/action one by one. Each step holds its
 * result on screen for E2E_WATCH_SECONDS (default 5s) with an overlay showing
 * feature ID, side, expected/actual result and countdown.
 *
 * Run (backend :4200 with DELIVERY_MASKED_CALL_PROVIDER=stub and
 * DELIVERY_DISPATCH_OFFER_TTL_SECONDS=180, frontend :5185, isolated scratch DB):
 *   npm run test:e2e:watch-all
 *   E2E_WATCH_SECONDS=5 npm run test:e2e:watch-all
 *   E2E_WATCH_SECONDS=0 E2E_WATCH_HEADLESS=1 npm run test:e2e:watch-all  # debug dry run
 */
const headless = process.env.E2E_WATCH_HEADLESS === '1';
export default defineConfig({
  testDir: './e2e',
  testMatch: /watch-all\.spec\.ts/,
  globalSetup: './e2e/watch-all-global-setup.ts',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 2 * 60 * 60_000,
  expect: { timeout: 20_000 },
  reporter: [['list']],
  outputDir: 'test-results/watch-all-artifacts',
  use: {
    baseURL: process.env.E2E_BASE_URL ?? 'http://localhost:5185',
    channel: 'chrome',
    headless,
    serviceWorkers: 'block',
    ignoreHTTPSErrors: true,
    actionTimeout: 20_000,
    navigationTimeout: 30_000,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    video: 'retain-on-failure',
  },
});
