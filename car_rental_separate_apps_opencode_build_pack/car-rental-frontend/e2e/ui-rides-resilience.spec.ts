import { test, expect, type Page } from '@playwright/test';

test.use({ serviceWorkers: 'block', viewport: { width: 390, height: 844 } });

const RIDE_ID = 'rd_resilience_1';

function rideBase(overrides: Record<string, any> = {}) {
  return {
    rideId: RIDE_ID,
    companyId: 'comp_demo_seed01',
    status: 'arrived_pickup',
    vehicleClass: 'BIKE',
    zoneId: 'zone_test',
    pickup: {
      lat: 17.4483,
      lng: 78.3915,
      pincode: '500081',
      addressLabel: 'Hitech City pickup point',
    },
    drop: {
      lat: 17.45,
      lng: 78.46,
      pincode: '500033',
      addressLabel: 'Jubilee Hills drop point',
    },
    fare: {
      baseFarePaise: 4500,
      distanceFarePaise: 8950,
      timeFarePaise: 500,
      nightFarePaise: 0,
      waitingFarePaise: 0,
      pickupCompensationPaise: 0,
      extraStopFarePaise: 0,
      fareSubtotalPaise: 13950,
      platformFeePaise: 300,
      platformFeeChargePaise: 300,
      taxPaise: 250,
      passThroughPaise: 0,
      totalChargePaise: 14500,
      currency: 'INR',
    },
    lineItems: [
      { code: 'base_fare', label: 'Base fare', kind: 'fare', amountPaise: 4500 },
    ],
    lockedFarePaise: 14500,
    personalQrWarning: 'Pay only the exact locked fare shown in the app.',
    paymentMode: 'online',
    paymentStatus: 'pending',
    distanceKm: 6.8,
    durationMin: 18,
    approximate: true,
    createdAt: '2026-12-21T10:00:00.000Z',
    arrivedPickupAt: '2026-12-21T10:04:00.000Z',
    ...overrides,
  };
}

function summaryBase() {
  return {
    currency: 'INR',
    payablePaise: 1000,
    duesPaise: 0,
    todayEarningsPaise: 5000,
    todayRideCount: 4,
    todayCommissionPaise: 600,
    slabNumber: 1,
    rateBps: 1500,
    nextSlabRidesRemaining: 6,
    onlineSharePct: 60,
    rollingWindowRides: 4,
    paymentPolicy: 'standard',
    paymentPolicyLabel: 'FULL',
    duesCaps: { BIKE: { softPaise: 10000, hardPaise: 15000 } },
    commissionSlabs: [{ slab: 1, fromRide: 1, toRide: 10, rateBps: 1500, ratePercent: 15, current: true }],
    onlinePolicy: { minSampleRides: 10, minOnlineSharePct: 40, enforced: true, onlineSharePct: 60 },
  };
}

async function seedRiderSession(page: Page) {
  await page.addInitScript(() => {
    localStorage.setItem('wh-rider-access-token', 'rider-resilience-token');
  });
  await page.context().grantPermissions(['geolocation']);
  await page.context().setGeolocation({ latitude: 17.4483, longitude: 78.3915, accuracy: 8 });
}

async function mockRiderApi(
  page: Page,
  options: { replayMode?: 'success' | 'conflict'; verifyFailCount?: number } = {},
) {
  const state = {
    ride: rideBase(),
    verifyFailCount: options.verifyFailCount ?? 0,
    replayMode: options.replayMode ?? 'success',
    parked: false,
  };
  const captured = {
    verifyCalls: [] as Array<{ key: string; body: any }>,
    syncPayloads: [] as any[],
  };

  await page.route('**/api/v1/**', async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname;
    const method = request.method();
    let body: any = {};
    if (method !== 'GET' && method !== 'HEAD') {
      try {
        body = request.postDataJSON() ?? {};
      } catch {
        body = {};
      }
    }
    const key = String(request.headers()['idempotency-key'] || '');
    const corsOrigin = request.headers()['origin'];
    const corsHeaders: Record<string, string> = corsOrigin
      ? {
          'access-control-allow-origin': corsOrigin,
          'access-control-allow-credentials': 'true',
          'access-control-allow-methods': 'GET,POST,PATCH,PUT,DELETE,OPTIONS',
          'access-control-allow-headers':
            'authorization,content-type,idempotency-key,x-api-key,x-correlation-id,x-api-version',
          vary: 'Origin',
        }
      : {};
    if (method === 'OPTIONS') return route.fulfill({ status: 204, headers: corsHeaders, body: '' });
    const fulfill = (payload: any, status = 200) =>
      route.fulfill({
        status,
        contentType: 'application/json',
        headers: corsHeaders,
        body: JSON.stringify(payload ?? {}),
      });

    if (path.endsWith('/rider/me') && method === 'GET') {
      return fulfill({
        riderId: 'rider_1',
        fullName: 'Asha Rider',
        phoneMasked: '98765**210',
        onboardingStatus: 'active',
        kycStatus: 'approved',
        availabilityStatus: 'ONLINE',
        canGoOnline: true,
        blockingReasons: [],
        documentsVerified: true,
        city: 'Hyderabad',
      });
    }
    if (path.endsWith('/rider/availability/online') && method === 'POST') {
      return fulfill({ status: 'ONLINE', acceptingJobs: true, version: 1 });
    }
    if (path.endsWith('/rider/availability/pause') && method === 'POST') {
      return fulfill({ status: 'PAUSED', acceptingJobs: false, pausedAt: new Date().toISOString(), version: 2 });
    }
    if (path.endsWith('/rider/availability/offline') && method === 'POST') {
      return fulfill({ status: 'OFFLINE', acceptingJobs: false, version: 3 });
    }
    if (path.endsWith('/rider/rides/offers') && method === 'GET') return fulfill([]);
    if (path.endsWith('/rider/rides/active') && method === 'GET') return fulfill(state.ride);
    if (path.endsWith('/rider/rides/finance/summary') && method === 'GET') return fulfill(summaryBase());
    if (path.endsWith('/rider/rides/ledger') && method === 'GET') return fulfill([]);
    if (path.endsWith('/rider/earnings/summary') && method === 'GET') {
      return fulfill({ today: 200, week: 400, month: 800, completedJobs: 2, rating: 4.8, availableBalance: 100 });
    }
    if (path.endsWith('/rider/earnings/ledger') && method === 'GET') return fulfill([]);
    if (path.endsWith('/rider/payouts') || path.endsWith('/rider/penalties')) return fulfill([]);
    if (path.endsWith('/rider/notifications')) return fulfill([]);
    if (path.endsWith('/auth/refresh')) return fulfill({ accessToken: 'mock-rider-token' });

    const pickupVerifyMatch = path.match(/\/rider\/rides\/([^/]+)\/pickup-verify$/);
    if (pickupVerifyMatch && method === 'POST') {
      captured.verifyCalls.push({ key, body });
      if (state.verifyFailCount > 0) {
        state.verifyFailCount -= 1;
        return route.abort('failed');
      }
      if (state.replayMode === 'conflict') {
        return fulfill(
          { code: 'RIDE_INVALID_TRANSITION', message: 'Ride changed while you were offline' },
          409,
        );
      }
      state.ride = {
        ...state.ride,
        status: 'in_progress',
        startedAt: new Date().toISOString(),
        waiting: {
          status: 'stopped',
          running: false,
          arrivalVerified: true,
          waitedSeconds: 65,
          waitedMinutes: 1,
          freeMinutes: 5,
          billableMinutes: 0,
          perMinutePaise: 200,
          billablePaise: 0,
          stoppedAt: new Date().toISOString(),
        },
        lineItems: [
          { code: 'base_fare', label: 'Base fare', kind: 'fare', amountPaise: 4500 },
          { code: 'waiting_charge', label: 'Waiting charge', kind: 'fare', amountPaise: 0, verified: true },
        ],
      };
      return fulfill(state.ride);
    }
    const arrivedDropMatch = path.match(/\/rider\/rides\/([^/]+)\/arrived-drop$/);
    if (arrivedDropMatch && method === 'POST') {
      state.ride = { ...state.ride, status: 'arrived_drop', arrivedDropAt: new Date().toISOString() };
      return fulfill({ ok: true, rideId: RIDE_ID, status: 'arrived_drop', message: 'Arrived at drop' });
    }

    return fulfill({});
  });

  return { state, captured };
}

test.describe('rides offline resilience + reconnect (Phase 7.4)', () => {
  test('queues pickup OTP offline, persists across reload and replays once with the same idempotency key', async ({
    page,
  }) => {
    await seedRiderSession(page);
    const api = await mockRiderApi(page, { verifyFailCount: 1 });
    await page.goto('/rider/ride', { waitUntil: 'domcontentloaded' });
    await expect(page.getByTestId('rider-ride-mode-page')).toBeVisible({ timeout: 20_000 });
    await expect(page.getByTestId('rider-ride-status')).toContainText('Driver at pickup');

    await page.getByTestId('rider-ride-otp').fill('1234');
    await page.getByTestId('rider-ride-verify-pickup').click();

    await expect(page.getByTestId('rider-ride-notice')).toContainText('Saved offline');
    await expect(page.getByTestId('rides-offline-banner')).toBeVisible();
    await expect(page.getByTestId('rides-offline-banner')).toHaveAttribute('data-pending', '1');
    await expect(page.getByTestId('rides-offline-banner')).toHaveAttribute('data-failed', '0');
    // Nothing was marked verified locally.
    await expect(page.getByTestId('rider-ride-status')).toContainText('Driver at pickup');
    expect(api.captured.verifyCalls).toHaveLength(1);
    const queuedKey = api.captured.verifyCalls[0].key;
    expect(queuedKey).toMatch(/^ride-pickup-verify-/);

    // Reload proves the queue is durable: startup auto-replay retries with the
    // same key, and a repeated transient failure stays queued without faking state.
    api.state.verifyFailCount = 5;
    await page.reload({ waitUntil: 'domcontentloaded' });
    await expect(page.getByTestId('rides-offline-banner')).toBeVisible({ timeout: 20_000 });
    await expect(page.getByTestId('rides-offline-banner')).toHaveAttribute('data-pending', '1');
    await expect(page.getByTestId('rides-offline-banner')).toHaveAttribute('data-failed', '0');
    // Pending action did not alter local ride state.
    await expect(page.getByTestId('rider-ride-status')).toContainText('Driver at pickup');
    await expect.poll(() => api.captured.verifyCalls.length).toBe(2);
    expect(api.captured.verifyCalls[1].key).toBe(queuedKey);

    api.state.verifyFailCount = 0;
    await page.getByTestId('rides-offline-sync').click();
    await expect(page.getByTestId('rider-ride-status')).toContainText('Ride in progress');
    await expect(page.getByTestId('rides-offline-banner')).toHaveCount(0);

    // Every replay reused the exact Idempotency-Key from the failed attempt.
    expect(api.captured.verifyCalls).toHaveLength(3);
    expect(api.captured.verifyCalls[2].key).toBe(queuedKey);
    expect(api.captured.verifyCalls[2].body).toEqual({ otp: '1234' });
    const storedQueue = await page.evaluate(() => localStorage.getItem('wh-rides-offline-queue-v1'));
    expect(storedQueue === null || storedQueue === '[]').toBe(true);
  });

  test('keeps permanent 4xx replay failures failed for review and allows explicit retry', async ({ page }) => {
    await seedRiderSession(page);
    const api = await mockRiderApi(page, { verifyFailCount: 1, replayMode: 'conflict' });
    await page.goto('/rider/ride', { waitUntil: 'domcontentloaded' });
    await expect(page.getByTestId('rider-ride-mode-page')).toBeVisible({ timeout: 20_000 });

    await page.getByTestId('rider-ride-otp').fill('5678');
    await page.getByTestId('rider-ride-verify-pickup').click();
    await expect(page.getByTestId('rides-offline-banner')).toHaveAttribute('data-pending', '1');
    const queuedKey = api.captured.verifyCalls[0].key;

    await page.getByTestId('rides-offline-sync').click();
    await expect(page.getByTestId('rides-offline-banner')).toHaveAttribute('data-failed', '1');
    await expect(page.getByTestId('rides-offline-banner')).toHaveAttribute('data-pending', '0');
    await expect(page.getByTestId('rides-offline-first-error')).toContainText(
      'Ride changed while you were offline',
    );
    expect(api.captured.verifyCalls).toHaveLength(2);
    expect(api.captured.verifyCalls[1].key).toBe(queuedKey);
    // Failed action is not auto-replayed.
    await page.waitForTimeout(300);
    expect(api.captured.verifyCalls).toHaveLength(2);

    // Explicit retry + sync succeeds with the same original key.
    api.state.replayMode = 'success';
    await page.getByTestId('rides-offline-retry-failed').click();
    await expect(page.getByTestId('rides-offline-banner')).toHaveAttribute('data-pending', '1');
    await page.getByTestId('rides-offline-sync').click();
    await expect(page.getByTestId('rider-ride-status')).toContainText('Ride in progress');
    await expect(page.getByTestId('rides-offline-banner')).toHaveCount(0);
    expect(api.captured.verifyCalls).toHaveLength(3);
    expect(api.captured.verifyCalls[2].key).toBe(queuedKey);
  });

  test('push notification click deep links navigate only to same-origin safe targets', async ({ page }) => {
    await seedRiderSession(page);
    await mockRiderApi(page);
    await page.goto('/rider/ride', { waitUntil: 'domcontentloaded' });
    await expect(page.getByTestId('rider-ride-mode-page')).toBeVisible({ timeout: 20_000 });
    await expect(page).toHaveURL(/\/rider\/ride$/);

    // External/unsafe deep links are rejected and never navigate away.
    await page.evaluate(() => {
      const target = navigator.serviceWorker;
      target.dispatchEvent(
        new MessageEvent('message', {
          data: { type: 'WH_PUSH_OPEN', deepLink: 'https://evil.example/phish' },
        }),
      );
    });
    await page.waitForTimeout(250);
    await expect(page).toHaveURL(/\/rider\/ride$/);

    // Same-origin ride/rider deep link opens the target screen.
    await page.evaluate(() => {
      navigator.serviceWorker.dispatchEvent(
        new MessageEvent('message', {
          data: { type: 'WH_PUSH_OPEN', deepLink: '/rider/earnings' },
        }),
      );
    });
    await expect(page).toHaveURL(/\/rider\/earnings$/, { timeout: 10_000 });
    await expect(page.getByTestId('rider-app-shell')).toBeVisible();
  });
});
