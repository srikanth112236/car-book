import { test, expect } from '@playwright/test';

test.use({ serviceWorkers: 'block' });

const TOKEN = 'trk_push.token';
const JOB_ID = 'job_push_001';

const TRACKING = {
  jobId: JOB_ID,
  jobNumber: 'DEL-20261219-PUSH001',
  status: 'en_route_pickup',
  pickupArea: 'MG Road, Bengaluru',
  dropArea: 'Koramangala, Bengaluru',
  timeline: [{ status: 'rider_assigned', at: '2026-12-19T10:00:00.000Z' }],
  otpRequired: true,
  total: 139.24,
};

test.describe('delivery push client gate (Chunk 4.5)', () => {
  test('drops duplicate, stale-sequence, expired and invalid pushes while showing the latest accepted notification', async ({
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
      'en_route_pickup',
    );

    const dispatchPush = async (detail: Record<string, any>) => {
      await page.evaluate((payload) => {
        window.dispatchEvent(new CustomEvent('wh:push-received', { detail: payload }));
      }, detail);
    };

    // 1. First valid high-priority notification is accepted.
    await dispatchPush({
      notificationId: 'ntf_push_2',
      event: 'delivery.job.en_route_pickup',
      eventSeq: 2,
      title: 'Rider on the way',
      body: 'Ravi is heading to pickup.',
      deepLink: `/delivery/track/${TOKEN}`,
      priority: 'high',
    });
    await expect(page.getByTestId('delivery-push-latest')).toHaveAttribute(
      'data-notification-id',
      'ntf_push_2',
    );
    await expect(page.getByTestId('delivery-push-latest')).toContainText('Rider on the way');
    await expect(page.getByTestId('delivery-push-latest')).toHaveAttribute('data-event-seq', '2');

    // 2. Duplicate notificationId is dropped.
    await dispatchPush({
      notificationId: 'ntf_push_2',
      event: 'delivery.job.en_route_pickup',
      eventSeq: 2,
      title: 'Rider on the way',
    });

    // 3. Stale sequence ("Parcel picked up" at seq 1 after seq 2) is dropped.
    await dispatchPush({
      notificationId: 'ntf_push_stale',
      event: 'delivery.job.picked_up',
      eventSeq: 1,
      title: 'Parcel picked up (stale)',
    });

    // 4. Expired critical offer is dropped and does not replace the accepted alert.
    await dispatchPush({
      notificationId: 'ntf_offer_expired',
      event: 'delivery.offer.received',
      eventSeq: 3,
      title: 'Expired offer',
      expiresAt: '2026-12-19T09:00:00.000Z',
      priority: 'critical',
    });

    // 5. Payload missing eventSeq is rejected as invalid and does not advance the cursor.
    await dispatchPush({
      notificationId: 'ntf_invalid',
      event: 'delivery.job.delivered',
      title: 'Missing sequence',
    });

    await expect(page.getByTestId('delivery-push-status')).toHaveAttribute('data-accepted', '1');
    await expect(page.getByTestId('delivery-push-status')).toHaveAttribute('data-dropped', '4');
    await expect(page.getByTestId('delivery-push-status')).toContainText(
      '1 accepted · 4 duplicate/stale/expired dropped',
    );
    await expect(page.getByTestId('delivery-push-latest')).toHaveAttribute(
      'data-notification-id',
      'ntf_push_2',
    );
    await expect(page.getByTestId('delivery-push-latest')).not.toContainText('Expired offer');
    await expect(page.getByTestId('delivery-push-latest')).not.toContainText('stale');

    // 6. A newer valid notification is accepted and replaces the latest alert.
    await dispatchPush({
      notificationId: 'ntf_push_4',
      event: 'delivery.job.arrived_pickup',
      eventSeq: 4,
      title: 'Rider at pickup',
      body: 'Share the pickup OTP with the rider.',
      priority: 'high',
    });
    await expect(page.getByTestId('delivery-push-status')).toHaveAttribute('data-accepted', '2');
    await expect(page.getByTestId('delivery-push-status')).toHaveAttribute('data-dropped', '4');
    await expect(page.getByTestId('delivery-push-latest')).toHaveAttribute(
      'data-notification-id',
      'ntf_push_4',
    );
    await expect(page.getByTestId('delivery-push-latest')).toHaveAttribute('data-event-seq', '4');
    await expect(page.getByTestId('delivery-push-latest')).toContainText('Rider at pickup');
  });
});
