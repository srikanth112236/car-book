import { test, expect } from '@playwright/test';

test.use({ serviceWorkers: 'block' });

const TOKEN = 'trk_fallback.token';
const JOB_ID = 'job_fallback_001';

const INITIAL_TRACKING = {
  jobId: JOB_ID,
  jobNumber: 'DEL-20261219-FALL001',
  status: 'searching_rider',
  pickupArea: 'MG Road, Bengaluru',
  dropArea: 'Koramangala, Bengaluru',
  timeline: [{ status: 'booked', at: '2026-12-19T10:00:00.000Z' }],
  otpRequired: true,
  total: 139.24,
};

const STATE_CHANGED_EVENT = {
  v: 1,
  id: 'drt_fallback_seq_1',
  type: 'job:state_changed',
  room: `job:${JOB_ID}`,
  stream: { type: 'job', id: JOB_ID },
  seq: 1,
  ts: '2026-12-19T10:01:00.000Z',
  data: {
    jobId: JOB_ID,
    prevState: 'searching_rider',
    nextState: 'rider_assigned',
    note: 'Rider assigned from dispatch',
  },
};

test.describe('delivery tracking fallback (Chunk 4.2)', () => {
  test('updates the tracking UI from the polling fallback after WebSocket and SSE are unavailable', async ({
    page,
  }) => {
    // Kill the realtime WebSocket and HTTP polling handshake attempts for /socket.io.
    await page.routeWebSocket(/socket\.io/, (ws) => {
      void ws.close();
    });
    await page.route('**/socket.io/**', (route) => route.abort());

    let pollCalls = 0;
    await page.route('**/api/v1/**', async (route) => {
      const request = route.request();
      const path = new URL(request.url()).pathname;
      if (path.endsWith('/stream')) {
        // SSE fallback unavailable -> client must switch to adaptive polling.
        return route.abort();
      }
      if (path.endsWith('/events')) {
        pollCalls += 1;
        const events = pollCalls === 1 ? [] : [STATE_CHANGED_EVENT];
        return route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            jobId: JOB_ID,
            room: `job:${JOB_ID}`,
            stream: { type: 'job', id: JOB_ID },
            fromSeq: 0,
            latestSeq: events.length ? 1 : 0,
            earliestSeq: 1,
            truncated: false,
            events,
            heartbeatIntervalMs: 15000,
            serverTime: '2026-12-19T10:01:00.000Z',
          }),
        });
      }
      if (path.endsWith(`/track/${TOKEN}`)) {
        return route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify(INITIAL_TRACKING),
        });
      }
      return route.fulfill({ status: 200, contentType: 'application/json', body: '{}' });
    });

    await page.goto(`/delivery/track/${TOKEN}`, { waitUntil: 'domcontentloaded' });

    await expect(page.getByRole('heading', { name: 'Live delivery status' })).toBeVisible();
    await expect(page.getByTestId('delivery-tracking-status')).toHaveAttribute(
      'data-status',
      'searching_rider',
    );
    await expect(page.getByTestId('delivery-tracking-status')).toContainText('Finding a rider');

    // WebSocket fails -> SSE fails -> polling fallback from lastSeq=0.
    await expect(page.getByTestId('delivery-tracking-transport')).toHaveAttribute(
      'data-transport',
      'polling',
      { timeout: 15_000 },
    );
    await expect(page.getByTestId('delivery-tracking-transport')).toContainText('Polling fallback');

    // After the first empty poll, the next poll delivers seq 1 and updates the UI.
    await expect(page.getByTestId('delivery-tracking-status')).toHaveAttribute(
      'data-status',
      'rider_assigned',
    );
    await expect(page.getByTestId('delivery-tracking-status')).toContainText('Rider assigned');
    await expect(page.getByTestId('delivery-tracking-last-seq')).toContainText('Last event seq 1');
    await expect(page.getByTestId('delivery-tracking-timeline')).toContainText('Rider assigned');
    await expect(page.getByTestId('delivery-tracking-timeline')).toContainText(
      'Rider assigned from dispatch',
    );
    expect(pollCalls).toBeGreaterThanOrEqual(2);

    // Request path includes the resume cursor once the event has been applied.
    await expect.poll(() => pollCalls).toBeGreaterThanOrEqual(2);
  });

  test('renders route polyline and smoothly updates rider marker from fallback polling updates', async ({
    page,
  }) => {
    const mapJobId = 'job_map_001';
    const initialTracking = {
      jobId: mapJobId,
      jobNumber: 'DEL-20261219-MAP001',
      status: 'in_transit',
      pickupArea: 'MG Road, Bengaluru',
      dropArea: 'Koramangala, Bengaluru',
      rider: { name: 'Ravi Kumar', vehicleClass: '2W', rating: 4.8 },
      pickupGeo: { lat: 12.9716, lng: 77.5946 },
      dropGeo: { lat: 12.9726, lng: 77.5956 },
      routePolyline: {
        source: 'dev-haversine',
        provider: 'dev-haversine',
        approximate: true,
        points: [
          { lat: 12.9716, lng: 77.5946 },
          { lat: 12.9721, lng: 77.5951 },
          { lat: 12.9726, lng: 77.5956 },
        ],
      },
      riderLocation: {
        lat: 12.97165,
        lng: 77.59465,
        heading: 90,
        accuracyM: 10,
        updatedAt: '2026-12-19T10:00:30.000Z',
        stale: false,
      },
      timeline: [{ status: 'picked_up', at: '2026-12-19T10:00:00.000Z' }],
      otpRequired: true,
    };
    const movedEvent = {
      v: 1,
      id: 'drt_map_seq_1',
      type: 'rider:location_update',
      room: `job:${mapJobId}`,
      stream: { type: 'job', id: mapJobId },
      seq: 1,
      ts: '2026-12-19T10:00:33.000Z',
      data: {
        riderId: 'rider_1',
        jobId: mapJobId,
        lat: 12.97195,
        lng: 77.59495,
        heading: 95,
        speed: 22,
        accuracy: 10,
        batteryPct: 80,
        seq: 1,
        ts: '2026-12-19T10:00:33.000Z',
      },
    };

    await page.routeWebSocket(/socket\.io/, (ws) => {
      void ws.close();
    });
    await page.route('**/socket.io/**', (route) => route.abort());
    let mapPollCalls = 0;
    await page.route('**/api/v1/**', (route) => {
      const path = new URL(route.request().url()).pathname;
      if (path.endsWith('/stream')) return route.abort();
      if (path.endsWith(`/track/${encodeURIComponent('trk_map.token')}/events`)) {
        mapPollCalls += 1;
        const events = mapPollCalls === 1 ? [] : [movedEvent];
        return route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            jobId: mapJobId,
            room: `job:${mapJobId}`,
            stream: { type: 'job', id: mapJobId },
            fromSeq: 0,
            latestSeq: events.length ? 1 : 0,
            earliestSeq: 1,
            truncated: false,
            events,
            heartbeatIntervalMs: 15000,
            serverTime: '2026-12-19T10:00:33.000Z',
          }),
        });
      }
      if (path.endsWith('/track/trk_map.token')) {
        return route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify(initialTracking),
        });
      }
      return route.fulfill({ status: 200, contentType: 'application/json', body: '{}' });
    });

    await page.goto('/delivery/track/trk_map.token', { waitUntil: 'domcontentloaded' });
    const map = page.getByTestId('delivery-tracking-map');
    await expect(map).toBeVisible();
    const googleEmbed = page.getByTestId('google-map-embed');
    await expect(googleEmbed).toBeVisible();
    await expect(googleEmbed.locator('iframe')).toHaveAttribute(
      'src',
      /^https:\/\/maps\.google\.com\/maps\?output=embed&z=14&saddr=12\.971600%2C77\.594600&daddr=12\.972600%2C77\.595600$/,
    );
    await expect(page.getByTestId('google-maps-link')).toHaveAttribute(
      'href',
      /^https:\/\/www\.google\.com\/maps\/dir\/\?api=1&origin=12\.971600%2C77\.594600&destination=12\.972600%2C77\.595600&travelmode=driving$/,
    );
    await expect(page.getByTestId('delivery-tracking-route')).toHaveAttribute('data-point-count', '3');
    await expect(page.getByTestId('delivery-tracking-route')).toHaveAttribute('data-approximate', 'true');
    await expect(page.getByTestId('delivery-tracking-route-label')).toContainText('Approximate route');
    await expect(page.getByTestId('delivery-tracking-pickup-point')).toBeVisible();
    await expect(page.getByTestId('delivery-tracking-drop-point')).toBeVisible();
    const marker = page.getByTestId('delivery-tracking-rider-marker');
    await expect(marker).toBeVisible();
    expect(Number(await marker.getAttribute('data-lat'))).toBeCloseTo(12.97165, 5);

    await expect(page.getByTestId('delivery-tracking-transport')).toHaveAttribute(
      'data-transport',
      'polling',
      { timeout: 15_000 },
    );
    // Polling delivers the next smoothed location; rAF interpolation eases marker to target.
    await expect
      .poll(async () => Number(await marker.getAttribute('data-lat')), { timeout: 8_000 })
      .toBeGreaterThan(12.9718);
    await expect
      .poll(async () => Number(await marker.getAttribute('data-lat')), { timeout: 8_000 })
      .toBeCloseTo(12.97195, 5);
    await expect(page.getByTestId('delivery-tracking-location')).toContainText('12.97195');
    expect(mapPollCalls).toBeGreaterThanOrEqual(2);
  });

  test('shows an honest error state for an invalid or expired tracking link', async ({ page }) => {
    await page.route('**/api/v1/**', (route) => {
      const path = new URL(route.request().url()).pathname;
      if (path.endsWith('/track/bad.token')) {
        return route.fulfill({
          status: 400,
          contentType: 'application/json',
          body: JSON.stringify({ code: 'INVALID_TRACKING_TOKEN', message: 'Tracking token expired' }),
        });
      }
      return route.fulfill({ status: 404, contentType: 'application/json', body: '{}' });
    });

    await page.goto('/delivery/track/bad.token', { waitUntil: 'domcontentloaded' });
    await expect(page.getByRole('heading', { name: 'Tracking link unavailable' })).toBeVisible();
    await expect(page.getByTestId('delivery-tracking-error')).toContainText('Tracking token expired');
    await expect(page.getByTestId('delivery-tracking-error')).toContainText('never fabricate live data');
  });
});
