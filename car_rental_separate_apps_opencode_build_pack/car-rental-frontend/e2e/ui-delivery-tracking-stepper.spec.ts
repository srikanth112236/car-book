import { test, expect } from '@playwright/test';

test.use({ serviceWorkers: 'block' });

const TOKEN = 'trk_stepper.token';
const JOB_ID = 'job_stepper_001';

const ROUTE_POINTS = [
  { lat: 12.9716, lng: 77.5946 },
  { lat: 12.953, lng: 77.609 },
  { lat: 12.935, lng: 77.624 },
];

const INITIAL_TRACKING = {
  jobId: JOB_ID,
  jobNumber: 'DEL-20261219-STEP01',
  status: 'in_transit',
  etaSec: 600,
  pickupArea: 'MG Road, Bengaluru',
  dropArea: 'Koramangala, Bengaluru',
  rider: {
    name: 'Ravi Kumar',
    vehicleClass: '2W',
    rating: 4.8,
    vehicleNumberMasked: 'KA01**1234',
    phoneMasked: '98******10',
  },
  riderLocation: {
    lat: 12.95,
    lng: 77.6,
    heading: 90,
    accuracyM: 10,
    updatedAt: '2026-12-19T10:00:00.000Z',
    stale: false,
  },
  pickupGeo: { lat: 12.9716, lng: 77.5946 },
  dropGeo: { lat: 12.935, lng: 77.624 },
  routePolyline: {
    source: 'dev-haversine',
    provider: 'dev-haversine',
    approximate: true,
    points: ROUTE_POINTS,
  },
  proofOfPickup: {
    stage: 'pickup',
    status: 'verified',
    otpVerified: true,
    photoCount: 2,
    hasSignature: true,
    capturedAt: '2026-12-19T09:57:00.000Z',
    arrivalVerified: true,
    arrivalDistanceM: 35,
  },
  timeline: [
    { status: 'booked', at: '2026-12-19T09:50:00.000Z' },
    { status: 'rider_assigned', at: '2026-12-19T09:52:00.000Z' },
    { status: 'en_route_pickup', at: '2026-12-19T09:53:00.000Z' },
    { status: 'arrived_pickup', at: '2026-12-19T09:55:00.000Z' },
    { status: 'picked_up', at: '2026-12-19T09:57:00.000Z' },
    { status: 'in_transit', at: '2026-12-19T09:58:00.000Z' },
  ],
  otpRequired: true,
  total: 139.24,
};

const DELIVERED_TRACKING = {
  ...INITIAL_TRACKING,
  status: 'delivered',
  etaSec: undefined,
  proofOfDrop: {
    stage: 'drop',
    status: 'verified',
    otpVerified: true,
    photoCount: 1,
    hasSignature: true,
    capturedAt: '2026-12-19T10:03:00.000Z',
    arrivalVerified: true,
    arrivalDistanceM: 60,
  },
  timeline: [
    ...INITIAL_TRACKING.timeline,
    { status: 'arrived_drop', at: '2026-12-19T10:01:00.000Z' },
    { status: 'delivered', at: '2026-12-19T10:03:00.000Z' },
  ],
  receipt: {
    jobNumber: 'DEL-20261219-STEP01',
    total: 139.24,
    currency: 'INR',
    paymentMode: 'prepaid',
    paymentStatus: 'paid',
    deliveredAt: '2026-12-19T10:03:00.000Z',
    paymentDisclosure: 'Dev payment adapter (no-op): no real money was charged.',
  },
};

const MOVE_EVENT = {
  v: 1,
  id: 'drt_stepper_seq_1',
  type: 'rider:location_update',
  room: `job:${JOB_ID}`,
  stream: { type: 'job', id: JOB_ID },
  seq: 1,
  ts: '2026-12-19T10:00:30.000Z',
  data: {
    riderId: 'rider_1',
    jobId: JOB_ID,
    lat: 12.951,
    lng: 77.601,
    heading: 95,
    speed: 24,
    accuracy: 10,
    batteryPct: 82,
    seq: 1,
    ts: '2026-12-19T10:00:30.000Z',
  },
};

const ARRIVED_DROP_EVENT = {
  v: 1,
  id: 'drt_stepper_seq_2',
  type: 'job:state_changed',
  room: `job:${JOB_ID}`,
  stream: { type: 'job', id: JOB_ID },
  seq: 2,
  ts: '2026-12-19T10:01:00.000Z',
  data: {
    jobId: JOB_ID,
    prevState: 'in_transit',
    nextState: 'arrived_drop',
    etaSec: 120,
    note: 'Rider reached the drop area',
  },
};

const DELIVERED_EVENT = {
  v: 1,
  id: 'drt_stepper_seq_3',
  type: 'job:state_changed',
  room: `job:${JOB_ID}`,
  stream: { type: 'job', id: JOB_ID },
  seq: 3,
  ts: '2026-12-19T10:03:00.000Z',
  data: {
    jobId: JOB_ID,
    prevState: 'arrived_drop',
    nextState: 'delivered',
    note: 'Handed over with OTP',
  },
};

test.describe('delivery tracking page + live stepper (Chunk 4.6)', () => {
  test('shows ETA, stepper, moving rider, proof, receipt and masked/action hooks through reconnect fallback', async ({
    page,
  }) => {
    await page.routeWebSocket(/socket\.io/, (ws) => {
      void ws.close();
    });
    await page.route('**/socket.io/**', (route) => route.abort());

    let trackGets = 0;
    let pollCalls = 0;
    let deliveredEventServed = false;
    let submittedRating: number | null = null;

    await page.route('**/api/v1/**', (route) => {
      const request = route.request();
      const url = new URL(request.url());
      const path = url.pathname;

      if (path.endsWith('/stream')) return route.abort();

      if (request.method() === 'POST' && path.endsWith(`/bookings/${JOB_ID}/rate`)) {
        expect(url.searchParams.get('token')).toBe(TOKEN);
        expect(request.headers()['idempotency-key']).toMatch(/^delivery-/);
        const body = request.postDataJSON() as any;
        expect(body).toMatchObject({ rating: 5, comment: 'Great delivery', tags: ['On time'] });
        submittedRating = Number(body.rating);
        return route.fulfill({
          status: 201,
          contentType: 'application/json',
          body: JSON.stringify({
            ok: true,
            id: JOB_ID,
            status: 'delivered',
            message: 'Rating submitted',
          }),
        });
      }

      if (path.endsWith(`/track/${TOKEN}/events`)) {
        pollCalls += 1;
        let events: any[] = [];
        if (pollCalls === 2) events = [MOVE_EVENT, ARRIVED_DROP_EVENT];
        else if (pollCalls === 3) {
          events = [DELIVERED_EVENT];
          deliveredEventServed = true;
        }
        return route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            jobId: JOB_ID,
            room: `job:${JOB_ID}`,
            stream: { type: 'job', id: JOB_ID },
            fromSeq: Number(url.searchParams.get('lastSeq') ?? 0),
            latestSeq: events.length ? events[events.length - 1].seq : pollCalls > 3 ? 3 : 0,
            earliestSeq: 1,
            truncated: false,
            events,
            heartbeatIntervalMs: 15000,
            serverTime: '2026-12-19T10:03:00.000Z',
          }),
        });
      }

      if (path.endsWith(`/track/${TOKEN}`)) {
        trackGets += 1;
        // React StrictMode may issue the initial read twice; keep returning
        // the initial verified state until the delivered poll event is served,
        // then refresh to the terminal read model on the next track GET.
        const base = deliveredEventServed ? DELIVERED_TRACKING : INITIAL_TRACKING;
        const body =
          submittedRating !== null && base === DELIVERED_TRACKING
            ? { ...base, rating: submittedRating, ratedAt: '2026-12-19T10:04:00.000Z' }
            : base;
        return route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify(body),
        });
      }

      return route.fulfill({ status: 200, contentType: 'application/json', body: '{}' });
    });

    await page.goto(`/delivery/track/${TOKEN}`, { waitUntil: 'domcontentloaded' });

    // Initial verified state: in transit, ETA from server, pickup proof visible, masked contact only.
    await expect(page.getByTestId('delivery-tracking-status')).toHaveAttribute('data-status', 'in_transit');
    await expect(page.getByTestId('delivery-tracking-eta')).toContainText('10 min');
    await expect(page.getByTestId('delivery-tracking-eta')).toHaveAttribute('data-eta-sec', '600');
    await expect(page.getByTestId('delivery-status-stepper')).toHaveAttribute('data-status', 'in_transit');
    await expect(page.getByTestId('delivery-status-stepper')).toHaveAttribute('data-completed', 'false');
    await expect(page.getByTestId('delivery-step-in_transit')).toHaveAttribute('data-state', 'current');
    await expect(page.getByTestId('delivery-step-picked_up')).toHaveAttribute('data-state', 'done');
    await expect(page.getByTestId('delivery-step-delivered')).toHaveAttribute('data-state', 'upcoming');
    await expect(page.getByTestId('delivery-proof-pickup')).toHaveAttribute('data-status', 'verified');
    await expect(page.getByTestId('delivery-proof-pickup')).toContainText('Handover OTP verified');
    await expect(page.getByTestId('delivery-proof-pickup')).toContainText('2 photos captured');
    await expect(page.getByTestId('delivery-proof-drop')).toHaveAttribute('data-status', 'not_recorded');
    await expect(page.getByTestId('delivery-masked-phone')).toHaveText('98******10');
    await expect(page.getByTestId('delivery-masked-call')).toBeDisabled();
    await expect(page.getByTestId('delivery-masked-chat')).toBeDisabled();
    await expect(page.getByTestId('delivery-tracking-receipt')).toHaveCount(0);

    // WebSocket -> SSE -> polling reconnect fallback engages.
    await expect(page.getByTestId('delivery-tracking-transport')).toHaveAttribute(
      'data-transport',
      'polling',
      { timeout: 15_000 },
    );

    // Poll #2 delivers rider movement + arrived_drop with revised ETA.
    await expect(page.getByTestId('delivery-tracking-status')).toHaveAttribute(
      'data-status',
      'arrived_drop',
    );
    await expect(page.getByTestId('delivery-tracking-eta')).toContainText('2 min');
    await expect(page.getByTestId('delivery-status-stepper')).toHaveAttribute(
      'data-status',
      'arrived_drop',
    );
    await expect(page.getByTestId('delivery-step-arrived_drop')).toHaveAttribute(
      'data-state',
      'current',
    );
    await expect(page.getByTestId('delivery-step-in_transit')).toHaveAttribute('data-state', 'done');
    await expect
      .poll(
        async () =>
          Number(
            await page.getByTestId('delivery-tracking-rider-marker').getAttribute('data-lat'),
          ),
        { timeout: 8_000 },
      )
      .toBeCloseTo(12.951, 3);
    await expect(page.getByTestId('delivery-tracking-location')).toContainText('12.95100');

    // Poll #3 delivers completion; page refreshes verified receipt/proof from the read model.
    await expect(page.getByTestId('delivery-tracking-status')).toHaveAttribute(
      'data-status',
      'delivered',
    );
    await expect(page.getByTestId('delivery-status-stepper')).toHaveAttribute(
      'data-completed',
      'true',
    );
    await expect(page.getByTestId('delivery-step-delivered')).toHaveAttribute('data-state', 'done');
    await expect(page.getByTestId('delivery-tracking-eta')).toContainText('Delivered');
    await expect(page.getByTestId('delivery-tracking-receipt')).toBeVisible();
    await expect(page.getByTestId('delivery-tracking-receipt')).toHaveAttribute(
      'data-payment-status',
      'paid',
    );
    await expect(page.getByTestId('delivery-receipt-total')).toContainText('139.24');
    await expect(page.getByTestId('delivery-receipt-total')).toContainText('₹');
    await expect(page.getByTestId('delivery-receipt-payment-status')).toContainText('prepaid');
    await expect(page.getByTestId('delivery-receipt-payment-status')).toContainText('paid');
    await expect(page.getByTestId('delivery-receipt-delivered-at')).toContainText('Delivered');
    await expect(page.getByTestId('delivery-tracking-receipt')).toContainText(
      'no real money was charged',
    );
    await expect(page.getByTestId('delivery-proof-drop')).toHaveAttribute('data-status', 'verified');
    await expect(page.getByTestId('delivery-proof-drop')).toContainText('Handover OTP verified');
    await expect(page.getByTestId('delivery-proof-drop')).toContainText('60 m');
    expect(trackGets).toBeGreaterThanOrEqual(2);
    expect(pollCalls).toBeGreaterThanOrEqual(3);

    // Customer actions are live and server-verified: cancel is unavailable after delivery,
    // rating validates input, sends token + Idempotency-Key, and updates the verified read model.
    await expect(page.getByTestId('delivery-action-cancel')).toBeDisabled();
    await expect(page.getByTestId('delivery-action-dispute')).toBeEnabled();
    await expect(page.getByTestId('delivery-action-rate')).toBeEnabled();
    await page.getByTestId('delivery-action-rate').click();
    await expect(page.getByTestId('delivery-action-form-rate')).toBeVisible();
    await page.getByTestId('delivery-action-confirm').click();
    await expect(page.getByTestId('delivery-tracking-action-note')).toHaveAttribute('data-tone', 'error');
    await expect(page.getByTestId('delivery-tracking-action-note')).toContainText(
      'Choose a rating from 1 to 5 stars',
    );
    await page.getByTestId('delivery-rate-option-5').click();
    await page.getByTestId('delivery-rate-tag').filter({ hasText: 'On time' }).click();
    await page.getByLabel('Rating comment').fill('Great delivery');
    const [rateResponse] = await Promise.all([
      page.waitForResponse(
        (res) => res.request().method() === 'POST' && res.url().includes(`/bookings/${JOB_ID}/rate`),
      ),
      page.getByTestId('delivery-action-confirm').click(),
    ]);
    expect(rateResponse.status()).toBe(201);
    await expect(page.getByTestId('delivery-tracking-action-note')).toHaveAttribute('data-tone', 'success');
    await expect(page.getByTestId('delivery-tracking-action-note')).toContainText(
      'rating 5/5 recorded',
    );
    await expect(page.getByTestId('delivery-tracking-rating')).toContainText('Rated 5/5');
    await expect(page.getByTestId('delivery-action-rate')).toBeDisabled();
  });
});
