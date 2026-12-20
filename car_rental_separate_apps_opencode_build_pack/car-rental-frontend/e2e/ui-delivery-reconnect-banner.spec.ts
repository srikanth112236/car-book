import { test, expect } from '@playwright/test';

test.use({ serviceWorkers: 'block' });

const TOKEN = 'trk_reconnect.token';
const JOB_ID = 'job_reconnect_001';

const TRACKING = {
  jobId: JOB_ID,
  jobNumber: 'DEL-20261219-REC001',
  status: 'searching_rider',
  pickupArea: 'MG Road, Bengaluru',
  dropArea: 'Koramangala, Bengaluru',
  timeline: [{ status: 'booked', at: '2026-12-19T10:00:00.000Z' }],
  otpRequired: true,
  total: 139.24,
};

test.describe('delivery reconnect UX (Chunk 4.7)', () => {
  test('shows the offline reconnect banner and clears it when connectivity returns', async ({
    page,
  }) => {
    await page.routeWebSocket(/socket\.io/, (ws) => {
      void ws.close();
    });
    await page.route('**/socket.io/**', (route) => route.abort());
    await page.route('**/api/v1/**', (route) => {
      const path = new URL(route.request().url()).pathname;
      if (path.endsWith('/stream')) return route.abort();
      if (path.endsWith('/events')) {
        return route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            jobId: JOB_ID,
            room: `job:${JOB_ID}`,
            stream: { type: 'job', id: JOB_ID },
            fromSeq: 0,
            latestSeq: 0,
            earliestSeq: 1,
            truncated: false,
            events: [],
            heartbeatIntervalMs: 15000,
            serverTime: '2026-12-19T10:00:00.000Z',
          }),
        });
      }
      if (path.endsWith(`/track/${TOKEN}`)) {
        return route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify(TRACKING),
        });
      }
      return route.fulfill({ status: 200, contentType: 'application/json', body: '{}' });
    });

    await page.goto(`/delivery/track/${TOKEN}`, { waitUntil: 'domcontentloaded' });
    await expect(page.getByTestId('delivery-tracking-status')).toHaveAttribute(
      'data-status',
      'searching_rider',
    );
    await expect(page.getByTestId('delivery-reconnect-banner')).toHaveCount(0);

    // Browser offline event: banner explains paused live updates/replay.
    await page.evaluate(() => window.dispatchEvent(new Event('offline')));
    const banner = page.getByTestId('delivery-reconnect-banner');
    await expect(banner).toBeVisible();
    await expect(banner).toHaveAttribute('data-state', 'offline');
    await expect(banner).toHaveAttribute('data-online', 'false');
    await expect(banner).toContainText('You are offline');
    await expect(banner).toContainText('reconnect automatically');
    // Already-loaded verified status stays visible while offline.
    await expect(page.getByTestId('delivery-tracking-status')).toHaveAttribute(
      'data-status',
      'searching_rider',
    );

    // Connectivity returns: banner clears and polling fallback status remains live.
    await page.evaluate(() => window.dispatchEvent(new Event('online')));
    await expect(page.getByTestId('delivery-reconnect-banner')).toHaveCount(0);
    await expect(page.getByTestId('delivery-tracking-transport')).toHaveAttribute(
      'data-transport',
      'polling',
      { timeout: 15_000 },
    );
    await expect(page.getByTestId('delivery-tracking-status')).toContainText('Finding a rider');
  });
});
