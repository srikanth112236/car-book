import { defineConfig, devices } from '@playwright/test';

const frontendDir = process.cwd();

export default defineConfig({
  testDir: './e2e',
  fullyParallel: false,
  workers: 1,
  retries: 1,
  timeout: 60_000,
  expect: { timeout: 10_000 },
  reporter: [
    ['list'],
    ['html', { outputFolder: 'playwright-report', open: 'never' }],
    ['json', { outputFile: 'test-results/results.json' }],
  ],
  outputDir: 'test-results/artifacts',
  use: {
    baseURL: process.env.E2E_BASE_URL ?? 'http://localhost:5174',
    channel: 'chrome',
    headless: true,
    // Watchable runs: E2E_SLOWMO=700 makes every browser action pause so a
    // human can follow along. Default 0 keeps CI fast.
    launchOptions: { slowMo: Number(process.env.E2E_SLOWMO ?? 0) },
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
    {
      name: 'mobile-chrome',
      use: { ...devices['Pixel 7'], channel: 'chrome' },
    },
  ],
  webServer: [
    {
      // Run the production build in preview mode for stable lazy-chunk timings.
      command: 'npm run build && npm run preview -- --port 5174 --strictPort',
      url: 'http://localhost:5174',
      cwd: frontendDir,
      reuseExistingServer: true,
      timeout: 300_000,
    },
  ],
});
