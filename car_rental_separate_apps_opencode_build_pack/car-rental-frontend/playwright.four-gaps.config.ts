import { defineConfig } from '@playwright/test';

/**
 * Phase 5 integrated four-gaps API E2E config.
 *
 * Runs ONLY `e2e/four-gaps-integration.spec.ts` against the real local backend
 * + isolated seeded scratch DB. Kept separate from the realtime browser suite
 * because it authenticates its own rider OTP session and would otherwise add
 * another OTP request inside the realtime suite's per-IP throttle window.
 *
 * Expects backend :4200 with DELIVERY_MASKED_CALL_PROVIDER=stub and scratch
 * MongoDB (`MONGODB_URI` includes `_e2e_`); globalSetup reseeds it first.
 */
export default defineConfig({
  testDir: './e2e',
  testMatch: /four-gaps-integration\.spec\.ts/,
  globalSetup: './e2e/four-gaps-global-setup.ts',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 180_000,
  reporter: [['list']],
  use: {
    trace: 'retain-on-failure',
  },
});
