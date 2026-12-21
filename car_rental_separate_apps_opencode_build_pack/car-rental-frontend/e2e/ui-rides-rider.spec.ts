import { test, expect, type Page } from '@playwright/test';
import { auditRidesPage, expectHonestRidesCopy, expectReducedMotion } from './helpers/rides-a11y';

test.use({ serviceWorkers: 'block', viewport: { width: 390, height: 844 } });

const RIDE_ID = 'rd_e2e_1';
const TOTAL_PAISE = 14500;

function fare() {
  return {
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
    totalChargePaise: TOTAL_PAISE,
    currency: 'INR',
  };
}

function baseRide(overrides: Record<string, any> = {}) {
  return {
    rideId: RIDE_ID,
    companyId: 'comp_demo_seed01',
    status: 'en_route_pickup',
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
    fare: fare(),
    lockedFarePaise: TOTAL_PAISE,
    personalQrWarning: 'Pay only the exact locked fare shown in the app. Never pay a driver personal QR/UPI.',
    paymentMode: 'online',
    paymentStatus: 'pending',
    distanceKm: 6.8,
    durationMin: 18,
    approximate: true,
    createdAt: '2026-12-21T10:00:00.000Z',
    ...overrides,
  };
}

function offerFor(expiresAt?: string) {
  return {
    offerId: 'offer_e2e_1',
    rideId: RIDE_ID,
    vehicleClass: 'BIKE',
    expiresAt: expiresAt || new Date(Date.now() + 60_000).toISOString(),
    pickupAreaLabel: 'Hitech City',
    dropAreaLabel: 'Jubilee Hills',
    pickupDistanceKm: 1.4,
    roadKm: 6.8,
    estimatedDurationMin: 18,
    paymentMode: 'online',
    fareSubtotalPaise: 13950,
    pickupCompensationPaise: 0,
    netEarningsPaise: 12850,
    slabPreview: { slab: 2, ratePercent: 12, rateBps: 1200 },
    approximate: true,
  };
}

function summaryBase(overrides: Record<string, any> = {}) {
  return {
    currency: 'INR',
    payablePaise: 24350,
    duesPaise: 12000,
    todayEarningsPaise: 12600,
    todayRideCount: 10,
    todayCommissionPaise: 2100,
    slabNumber: 2,
    rateBps: 1200,
    nextSlabRidesRemaining: 10,
    onlineSharePct: 50,
    rollingWindowRides: 10,
    paymentPolicy: 'standard',
    paymentPolicyLabel: 'FULL',
    duesCaps: {
      BIKE: { softPaise: 10000, hardPaise: 15000 },
      AUTO: { softPaise: 10000, hardPaise: 15000 },
      CAB_MINI: { softPaise: 25000, hardPaise: 35000 },
      CAB_PRIME: { softPaise: 25000, hardPaise: 35000 },
      CAB_SUV: { softPaise: 25000, hardPaise: 35000 },
    },
    commissionSlabs: [
      { slab: 1, fromRide: 1, toRide: 10, rateBps: 1500, ratePercent: 15, label: 'slab_1_1-10', current: false },
      { slab: 2, fromRide: 11, toRide: 20, rateBps: 1200, ratePercent: 12, label: 'slab_2_11-20', current: true },
      { slab: 3, fromRide: 21, toRide: null, rateBps: 1000, ratePercent: 10, label: 'slab_3_21-plus', current: false },
    ],
    onlinePolicy: {
      windowRides: 10,
      minSampleRides: 10,
      minOnlineSharePct: 40,
      recoveryHysteresisPct: 45,
      rollingWindowRides: 10,
      onlineSharePct: 50,
      enforced: true,
      policy: 'standard',
      label: 'FULL',
    },
    ...overrides,
  };
}

interface HarnessState {
  online: boolean;
  me: Record<string, any>;
  offers: Array<Record<string, any>>;
  ride: Record<string, any> | null;
  summary: Record<string, any>;
  ledger: Array<Record<string, any>>;
  qr: Record<string, any> | null;
  qrPaid: boolean;
  qrPollCount: number;
  qrPaidAfterPolls: number;
  completedMode: string | null;
}

interface HarnessCaptured {
  availability: Array<{ kind: string; body: any; key: string }>;
  accept: Array<{ body: any; key: string }>;
  decline: Array<{ body: any; key: string }>;
  arrivePickup: Array<{ body: any; key: string }>;
  pickupVerify: Array<{ body: any; key: string }>;
  arriveDrop: Array<{ body: any; key: string }>;
  dropVerify: Array<{ body: any; key: string }>;
  paymentMode: Array<{ body: any; key: string }>;
  paymentQr: Array<{ body: any; key: string }>;
  cashCollected: Array<{ body: any; key: string }>;
}

async function seedRiderSession(page: Page) {
  await page.addInitScript(() => {
    localStorage.setItem('wh-rider-access-token', 'rider-e2e-token');
    (window as any).__chimeEvents = [];
    class FakeUtterance {
      text: string;
      lang = 'en-IN';
      rate = 1;
      pitch = 1;
      constructor(text: string) {
        this.text = text;
      }
    }
    Object.defineProperty(window, 'speechSynthesis', {
      configurable: true,
      value: {
        speak: (utterance: any) => {
          (window as any).__chimeEvents.push({ type: 'speech', text: utterance?.text });
        },
        cancel: () => {},
      },
    });
    (window as any).SpeechSynthesisUtterance = FakeUtterance;
    (window as any).AudioContext = class {
      currentTime = 0;
      destination = {};
      createOscillator() {
        (window as any).__chimeEvents.push({ type: 'tone' });
        return {
          type: 'sine',
          frequency: { setValueAtTime: () => {} },
          connect: () => {},
          start: () => {},
          stop: () => {},
        };
      }
      createGain() {
        return {
          gain: { setValueAtTime: () => {}, exponentialRampToValueAtTime: () => {} },
          connect: () => {},
        };
      }
      close() {}
    };
  });
  await page.context().grantPermissions(['geolocation']);
  await page.context().setGeolocation({ latitude: 17.4483, longitude: 78.3915, accuracy: 8 });
}

async function mockRiderRidesApi(
  page: Page,
  initial: Partial<HarnessState> = {},
): Promise<{ state: HarnessState; captured: HarnessCaptured }> {
  const state: HarnessState = {
    online: false,
    me: {
      riderId: 'rider_1',
      fullName: 'Asha Rider',
      phoneMasked: '98765**210',
      onboardingStatus: 'active',
      kycStatus: 'approved',
      availabilityStatus: 'OFFLINE',
      canGoOnline: true,
      blockingReasons: [],
      documentsVerified: true,
      city: 'Hyderabad',
    },
    offers: [offerFor()],
    ride: null,
    summary: summaryBase(),
    ledger: [],
    qr: null,
    qrPaid: false,
    qrPollCount: 0,
    qrPaidAfterPolls: 1,
    completedMode: null,
    ...initial,
  };
  const captured: HarnessCaptured = {
    availability: [],
    accept: [],
    decline: [],
    arrivePickup: [],
    pickupVerify: [],
    arriveDrop: [],
    dropVerify: [],
    paymentMode: [],
    paymentQr: [],
    cashCollected: [],
  };

  const paidStatus = (mode: string) => {
    const now = new Date().toISOString();
    const qr = mode === 'company_qr' && state.qr ? { ...state.qr, status: 'paid', paidAt: now } : undefined;
    return {
      rideId: RIDE_ID,
      mode,
      status: 'paid',
      amountDuePaise: TOTAL_PAISE,
      amountPaidPaise: TOTAL_PAISE,
      lockedFarePaise: TOTAL_PAISE,
      paidAt: now,
      ...(mode === 'company_qr' ? { paymentReference: 'pay_qr_e2e_1', qrStatus: 'paid' } : {}),
      ...(mode === 'cash' ? { paymentReference: 'cash_e2e_1' } : {}),
      ...(qr ? { qr } : {}),
      pollIntervalMs: 500,
    };
  };
  const pendingStatus = (mode: string) => ({
    rideId: RIDE_ID,
    mode,
    status: 'pending',
    amountDuePaise: TOTAL_PAISE,
    amountPaidPaise: 0,
    lockedFarePaise: TOTAL_PAISE,
    paymentStage: 'end_of_ride',
    pollIntervalMs: 500,
    ...(state.qr ? { qr: state.qr, qrStatus: state.qr.status } : {}),
  });
  const completeRide = (mode: string) => {
    if (state.completedMode === mode) return;
    state.completedMode = mode;
    const now = new Date().toISOString();
    state.ride = {
      ...(state.ride || baseRide()),
      status: 'completed',
      paymentMode: mode,
      paymentStatus: 'paid',
      completedAt: now,
      paidAt: now,
    };
    const duesDelta = mode === 'cash' ? 1200 : 0;
    state.summary = {
      ...state.summary,
      todayRideCount: 11,
      todayEarningsPaise: 18200,
      todayCommissionPaise: 2700,
      nextSlabRidesRemaining: 9,
      payablePaise: mode === 'cash' ? Math.max(0, Number(state.summary.payablePaise) - TOTAL_PAISE) : Number(state.summary.payablePaise) + 6100,
      duesPaise: Number(state.summary.duesPaise) + duesDelta,
    };
    state.ledger = [
      {
        entryId: 'led_fare_1',
        riderId: 'rider_1',
        type: 'ride_fare',
        amountPaise: 13950,
        balanceAfterPaise: Number(state.summary.payablePaise),
        rideId: RIDE_ID,
        description: 'Ride fare credit',
        occurredAt: now,
      },
      {
        entryId: 'led_comm_1',
        riderId: 'rider_1',
        type: 'commission',
        amountPaise: -1200,
        balanceAfterPaise: Number(state.summary.payablePaise),
        rideId: RIDE_ID,
        description: 'Slab 2 commission debit',
        occurredAt: now,
      },
    ];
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

    if (path.endsWith('/rider/me') && method === 'GET') return fulfill(state.me);
    if (path.endsWith('/rider/earnings/summary') && method === 'GET') {
      return fulfill({
        today: 450.5,
        week: 1250,
        month: 4200,
        completedJobs: 32,
        rating: 4.8,
        availableBalance: 850.5,
        planStatus: 'active',
        planCode: 'WEEKLY',
      });
    }
    if (path.endsWith('/rider/earnings/ledger') && method === 'GET') return fulfill([]);
    if (path.endsWith('/rider/payouts') || path.endsWith('/rider/penalties')) return fulfill([]);
    if (path.endsWith('/rider/notifications')) return fulfill([]);

    if (path.endsWith('/rider/availability/online') && method === 'POST') {
      captured.availability.push({ kind: 'online', body, key });
      state.online = true;
      state.me = { ...state.me, availabilityStatus: 'ONLINE' };
      return fulfill({ status: 'ONLINE', acceptingJobs: true, since: new Date().toISOString(), version: 1 });
    }
    if (path.endsWith('/rider/availability/pause') && method === 'POST') {
      captured.availability.push({ kind: 'pause', body, key });
      state.online = false;
      state.me = { ...state.me, availabilityStatus: 'PAUSED' };
      return fulfill({
        status: 'PAUSED',
        acceptingJobs: false,
        pausedAt: new Date().toISOString(),
        stale: false,
        version: 2,
      });
    }
    if (path.endsWith('/rider/availability/offline') && method === 'POST') {
      captured.availability.push({ kind: 'offline', body, key });
      state.online = false;
      state.me = { ...state.me, availabilityStatus: 'OFFLINE' };
      return fulfill({ status: 'OFFLINE', acceptingJobs: false, since: new Date().toISOString(), version: 3 });
    }

    if (path.endsWith('/rider/rides/offers') && method === 'GET') {
      return fulfill(state.online ? state.offers : []);
    }
    const acceptMatch = path.match(/\/rider\/rides\/offers\/([^/]+)\/accept$/);
    if (acceptMatch && method === 'POST') {
      captured.accept.push({ body, key });
      state.offers = [];
      state.ride = baseRide({ status: 'en_route_pickup', assignedAt: new Date().toISOString() });
      return fulfill({
        assignmentId: 'as_e2e_1',
        rideId: RIDE_ID,
        leaseToken: 'lease_e2e_secret_token',
        leaseExpiresAt: '2026-12-21T10:15:00.000Z',
        ride: state.ride,
      });
    }
    const declineMatch = path.match(/\/rider\/rides\/offers\/([^/]+)\/decline$/);
    if (declineMatch && method === 'POST') {
      captured.decline.push({ body, key });
      state.offers = [];
      return fulfill({ ok: true, rideId: RIDE_ID, status: 'declined', message: 'Offer declined' });
    }

    if (path.endsWith('/rider/rides/active') && method === 'GET') {
      if (!state.ride || state.ride.status === 'completed') {
        return fulfill({ code: 'RIDE_NOT_FOUND', message: 'No active ride for this driver' }, 404);
      }
      return fulfill(state.ride);
    }
    if (path.endsWith('/rider/rides/finance/summary') && method === 'GET') {
      return fulfill(state.summary);
    }
    if (path.endsWith('/rider/rides/ledger') && method === 'GET') {
      return fulfill(state.ledger);
    }

    const pickupArriveMatch = path.match(/\/rider\/rides\/([^/]+)\/arrived-pickup$/);
    if (pickupArriveMatch && method === 'POST') {
      captured.arrivePickup.push({ body, key });
      const now = new Date().toISOString();
      state.ride = {
        ...(state.ride || baseRide()),
        status: 'arrived_pickup',
        arrivedPickupAt: now,
        waiting: {
          status: 'running',
          running: true,
          arrivalVerified: true,
          arrivedAt: now,
          timerStartedAt: now,
          graceEndsAt: new Date(Date.now() + 5 * 60_000).toISOString(),
          freeMinutes: 5,
          billableMinutes: 0,
          perMinutePaise: 200,
          billablePaise: 0,
          waitedSeconds: 0,
          waitedMinutes: 0,
          source: 'geofence_verified_arrival',
        },
      };
      return fulfill({ ok: true, rideId: RIDE_ID, status: 'arrived_pickup', message: 'Arrived at pickup' });
    }
    const pickupVerifyMatch = path.match(/\/rider\/rides\/([^/]+)\/pickup-verify$/);
    if (pickupVerifyMatch && method === 'POST') {
      captured.pickupVerify.push({ body, key });
      if (!/^[0-9]{4,6}$/.test(String(body?.otp ?? ''))) {
        return fulfill({ code: 'VALIDATION_FAILED', message: 'OTP must be 4-6 digits' }, 422);
      }
      state.ride = {
        ...(state.ride || baseRide()),
        status: 'in_progress',
        startedAt: new Date().toISOString(),
        waiting: {
          ...(state.ride?.waiting || {}),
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
    const dropArriveMatch = path.match(/\/rider\/rides\/([^/]+)\/arrived-drop$/);
    if (dropArriveMatch && method === 'POST') {
      captured.arriveDrop.push({ body, key });
      state.ride = {
        ...(state.ride || baseRide()),
        status: 'arrived_drop',
        arrivedDropAt: new Date().toISOString(),
      };
      return fulfill({ ok: true, rideId: RIDE_ID, status: 'arrived_drop', message: 'Arrived at drop' });
    }
    const dropVerifyMatch = path.match(/\/rider\/rides\/([^/]+)\/drop-verify$/);
    if (dropVerifyMatch && method === 'POST') {
      captured.dropVerify.push({ body, key });
      state.ride = {
        ...(state.ride || baseRide()),
        status: 'payment_pending',
        paymentStatus: 'pending',
        paymentMode: 'online',
      };
      return fulfill(state.ride);
    }

    const paymentModeMatch = path.match(/\/rider\/rides\/([^/]+)\/payment-mode$/);
    if (paymentModeMatch && method === 'POST') {
      captured.paymentMode.push({ body, key });
      const mode = String(body?.mode || '');
      if (state.ride?.status === 'completed') {
        if (state.completedMode && state.completedMode !== mode) {
          return fulfill({ code: 'RIDE_PAYMENT_ALREADY_PAID', message: 'Payment already completed' }, 409);
        }
        return fulfill(paidStatus(state.completedMode || mode));
      }
      if (!state.ride || state.ride.status !== 'payment_pending') {
        return fulfill({ code: 'RIDE_INVALID_TRANSITION', message: 'Payment not pending' }, 409);
      }
      if (mode === 'company_qr') {
        if (state.ride.paymentMode === 'company_qr' && state.qr) {
          if (state.qrPaid || state.ride.paymentStatus === 'paid') {
            return fulfill(paidStatus('company_qr'));
          }
          state.qrPollCount += 1;
          if (state.qrPollCount > state.qrPaidAfterPolls) {
            state.qrPaid = true;
            state.qr = { ...state.qr, status: 'paid', paidAt: new Date().toISOString() };
            completeRide('company_qr');
            return fulfill(paidStatus('company_qr'));
          }
          return fulfill(pendingStatus('company_qr'));
        }
        state.ride.paymentMode = 'company_qr';
        state.ride.paymentStatus = 'pending';
        return fulfill(pendingStatus('company_qr'));
      }
      if (mode === 'online') {
        state.ride.paymentMode = 'online';
        state.ride.paymentStatus = 'pending';
        return fulfill(pendingStatus('online'));
      }
      if (mode === 'cash') {
        state.ride.paymentMode = 'cash';
        return fulfill(pendingStatus('cash'));
      }
      return fulfill({ code: 'VALIDATION_FAILED', message: 'Unsupported mode' }, 422);
    }

    const paymentQrMatch = path.match(/\/rider\/rides\/([^/]+)\/payment-qr$/);
    if (paymentQrMatch && method === 'POST') {
      captured.paymentQr.push({ body, key });
      if (!state.ride || state.ride.status !== 'payment_pending') {
        return fulfill({ code: 'RIDE_INVALID_TRANSITION', message: 'Payment not pending' }, 409);
      }
      const action = String(body?.action || '');
      if (action === 'expire' || body?.expire === true) {
        if (state.qr) state.qr = { ...state.qr, status: 'expired', expiredAt: new Date().toISOString() };
        if (state.ride && state.qr) state.ride.qr = state.qr;
        return fulfill(state.qr || { qrId: 'qr_none', status: 'expired' });
      }
      const regenerate = action === 'regenerate' || body?.regenerate === true;
      if (!state.qr || regenerate || state.qr.status !== 'active') {
        const suffix = regenerate ? `${Date.now()}` : '1';
        state.qrPollCount = 0;
        state.qrPaid = false;
        state.qr = {
          qrId: `qr_e2e_${suffix}`,
          rideId: RIDE_ID,
          provider: 'rides-dev-upi-qr',
          upiUri: 'upi://pay?pa=wheelhouse@upi&pn=WheelHouse&am=145.00&cu=INR&tr=rd_e2e_1',
          qrPayload: 'upi://pay?pa=wheelhouse@upi&pn=WheelHouse&am=145.00&cu=INR&tr=rd_e2e_1',
          amountPaise: TOTAL_PAISE,
          currency: 'INR',
          expiresAt: new Date(Date.now() + 10 * 60_000).toISOString(),
          status: 'active',
          createdAt: new Date().toISOString(),
          live: false,
          devMode: true,
          disclosure: 'Dev UPI QR adapter: simulated company QR, no real money is collected.',
        };
        state.ride.paymentMode = 'company_qr';
        state.ride.paymentStatus = 'pending';
        state.ride.qr = state.qr;
      }
      return fulfill(state.qr, 201);
    }

    const cashMatch = path.match(/\/rider\/rides\/([^/]+)\/cash-collected$/);
    if (cashMatch && method === 'POST') {
      captured.cashCollected.push({ body, key });
      if (!state.ride || state.ride.status !== 'payment_pending') {
        return fulfill({ code: 'RIDE_INVALID_TRANSITION', message: 'Payment not pending' }, 409);
      }
      if (state.ride.paymentStatus === 'paid') return fulfill(paidStatus('cash'));
      state.ride.paymentMode = 'cash';
      completeRide('cash');
      return fulfill(paidStatus('cash'));
    }

    return fulfill({});
  });

  return { state, captured };
}

async function chimeEvents(page: Page): Promise<Array<{ type: string; text?: string }>> {
  return page.evaluate(() => (window as any).__chimeEvents || []);
}

test.describe('rider app rides mode (Phase 7.2)', () => {
  test('online -> full-screen offer -> navigation -> geofence/OTP -> waiting -> end ride -> QR payment chime -> earnings', async ({
    page,
  }) => {
    await seedRiderSession(page);
    const api = await mockRiderRidesApi(page);
    await page.goto('/rider/ride', { waitUntil: 'domcontentloaded' });

    await expect(page.getByTestId('rider-ride-mode-page')).toBeVisible({ timeout: 20_000 });
    await expect(page.getByTestId('rider-ride-availability-status')).toContainText('Offline');
    await expect(page.getByTestId('rider-ride-offer-screen')).toHaveCount(0);

    // Shift online (real geolocation), then load the full-screen offer.
    await page.getByTestId('rider-ride-go-online').click();
    await expect(page.getByTestId('rider-ride-availability-status')).toContainText('Online - offers on');
    expect(api.captured.availability).toHaveLength(1);
    expect(api.captured.availability[0].kind).toBe('online');
    expect(api.captured.availability[0].key).toMatch(/^ride-availability-online-/);
    expect(api.captured.availability[0].body.geo).toMatchObject({ lat: 17.4483, lng: 78.3915 });

    // Going online reloads offers immediately; the full-screen offer opens.
    const offerScreen = page.getByTestId('rider-ride-offer-screen');
    await expect(offerScreen).toBeVisible();
    await expect(page.getByTestId('rider-offer-countdown')).toContainText('left');
    await expect(page.getByTestId('rider-offer-pickup-km')).toContainText('1.4 km (approx)');
    await expect(page.getByTestId('rider-offer-drop-area')).toContainText('Jubilee Hills');
    await expect(page.getByTestId('rider-offer-road-km')).toContainText('6.8 km');
    await expect(page.getByTestId('rider-offer-payment-mode')).toContainText('Online payment');
    await expect(page.getByTestId('rider-offer-net-earnings')).toContainText('128.50');

    await page.getByTestId('rider-ride-offer-accept').click();
    await expect.poll(() => api.captured.accept.length).toBe(1);
    const acceptCall = api.captured.accept[0];
    expect(acceptCall.body).toEqual({});
    expect(acceptCall.key).toMatch(/^ride-offer-accept-/);
    await expect(offerScreen).toHaveCount(0);
    await expect(page.getByTestId('rider-ride-active')).toBeVisible();
    await expect(page.getByTestId('rider-ride-status')).toContainText('Driver en route to pickup');
    await expect(page.locator('body')).not.toContainText('lease_e2e_secret_token');

    // Navigation handoff points at server pickup coordinates (external Google Maps).
    const pickupNav = await page.getByTestId('rider-ride-navigate').getAttribute('href');
    expect(decodeURIComponent(pickupNav || '')).toContain('17.448300,78.391500');
    expect(pickupNav).toContain('https://www.google.com/maps/dir/?api=1');
    await expect(page.getByTestId('rider-ride-navigate')).toHaveAttribute('target', '_blank');

    // Geofence arrival with real browser geolocation -> waiting timer starts.
    await page.getByTestId('rider-ride-arrive-pickup').click();
    await expect.poll(() => api.captured.arrivePickup.length).toBe(1);
    const arrivalCall = api.captured.arrivePickup[0];
    expect(arrivalCall.key).toMatch(/^ride-arrive-pickup-/);
    expect(arrivalCall.body).toMatchObject({ lat: 17.4483, lng: 78.3915 });
    expect(typeof arrivalCall.body.capturedAt).toBe('string');
    await expect(page.getByTestId('rider-waiting-timer')).toBeVisible();
    await expect(page.getByTestId('rider-waiting-timer')).toHaveAttribute('data-running', 'true');
    await expect(page.getByTestId('rider-waiting-timer')).toHaveAttribute('data-arrival-verified', 'true');
    await expect(page.getByTestId('rider-waiting-grace')).toContainText('Free grace');
    await expect
      .poll(async () => page.getByTestId('rider-waiting-clock').textContent(), { timeout: 4000 })
      .not.toBe('0:00');

    // Pickup OTP validation + verification.
    await page.getByTestId('rider-ride-verify-pickup').click();
    await expect(page.getByTestId('rider-ride-error')).toContainText('Enter the 4-6 digit OTP');
    expect(api.captured.pickupVerify).toHaveLength(0);
    await page.getByTestId('rider-ride-otp').fill('1234');
    await page.getByTestId('rider-ride-verify-pickup').click();
    await expect.poll(() => api.captured.pickupVerify.length).toBe(1);
    expect(api.captured.pickupVerify[0].body).toEqual({ otp: '1234' });
    expect(api.captured.pickupVerify[0].key).toMatch(/^ride-pickup-verify-/);
    await expect(page.getByTestId('rider-ride-status')).toContainText('Ride in progress');
    await expect(page.getByTestId('rider-waiting-timer')).toHaveAttribute('data-running', 'false');
    await expect(page.getByTestId('rider-ride-line-item-waiting_charge')).toContainText('Waiting charge');
    await expect(page.getByTestId('rider-ride-line-item-waiting_charge')).toContainText('(verified)');
    const dropNav = await page.getByTestId('rider-ride-navigate').getAttribute('href');
    expect(decodeURIComponent(dropNav || '')).toContain('17.450000,78.460000');

    // End ride at drop (geofence + drop OTP).
    await page.getByTestId('rider-ride-arrive-drop').click();
    await expect.poll(() => api.captured.arriveDrop.length).toBe(1);
    await expect(page.getByTestId('rider-ride-status')).toContainText('Arrived at drop');
    await page.getByTestId('rider-ride-otp').fill('5678');
    await page.getByTestId('rider-ride-verify-drop').click();
    await expect.poll(() => api.captured.dropVerify.length).toBe(1);
    expect(api.captured.dropVerify[0].body).toEqual({ otp: '5678' });
    await expect(page.getByTestId('rider-ride-status')).toContainText('Payment pending');
    await expect(page.getByTestId('rider-payment-mode-selector')).toBeVisible();
    await expect(page.getByTestId('rider-payment-dues')).toContainText('120.00');
    await expect(page.getByTestId('rider-payment-policy')).toContainText('FULL');
    await expect(page.getByTestId('rider-payment-online-ratio')).toContainText('50% / min 40%');
    await expect(page.getByTestId('rider-payment-warning-DUES_SOFT_CAP')).toBeVisible();
    await expect(page.getByTestId('rider-payment-mode-cash')).toBeEnabled();

    // Company QR screen. Chime must stay silent until server reports paid.
    await page.getByTestId('rider-payment-mode-company_qr').click();
    await expect(page.getByTestId('rider-payment-qr-screen')).toBeVisible();
    await expect(page.getByTestId('rider-payment-qr-payload')).toContainText('upi://pay');
    await expect(page.getByTestId('rider-payment-qr-expiry')).toContainText('Expires in');
    await expect(page.getByTestId('rider-payment-chime-status')).toHaveAttribute('data-chime-played', 'false');
    expect(await chimeEvents(page)).toEqual([]);
    expect(api.captured.paymentMode[0].body).toEqual({ mode: 'company_qr' });
    expect(api.captured.paymentMode[0].key).toMatch(/^ride-payment-mode-qr-/);
    expect(api.captured.paymentQr[0].body).toEqual({});
    expect(api.captured.paymentQr[0].key).toMatch(/^ride-payment-qr-create-/);

    await expect(page.getByTestId('rider-payment-complete')).toBeVisible({ timeout: 10_000 });
    await expect(page.getByTestId('rider-payment-chime-status')).toHaveAttribute('data-chime-played', 'true');
    await expect.poll(async () => (await chimeEvents(page)).length).toBeGreaterThan(0);
    const events = await chimeEvents(page);
    expect(events.some((event) => event.type === 'speech' && event.text === 'Payment received')).toBe(true);
    expect(events.some((event) => event.type === 'tone')).toBe(true);
    expect(api.captured.paymentMode.length).toBeGreaterThanOrEqual(3);
    for (const call of api.captured.paymentMode) {
      expect(call.key).toMatch(/^ride-payment-(mode-qr|poll)-/);
      expect(call.body).toEqual({ mode: 'company_qr' });
    }
    await expect(page.getByTestId('rider-ride-status')).toHaveAttribute('data-paid', 'true');
    await expect(page.getByTestId('rider-ride-status')).toContainText('Completed - paid');
    await expect(page.getByTestId('rider-payment-qr-screen')).toHaveCount(0);

    // Done -> empty state -> earnings page with slabs, 40% indicator, balance/dues and ledger.
    await page.getByTestId('rider-payment-done').click();
    await expect(page.getByTestId('rider-ride-empty')).toBeVisible();
    await page.getByTestId('rider-ride-earnings-link').click();
    await expect(page).toHaveURL(/\/rider\/earnings$/);
    await expect(page.getByTestId('rider-rides-earnings-panel')).toBeVisible();
    await expect(page.getByTestId('rider-rides-today-earnings')).toContainText('182.00');
    await expect(page.getByTestId('rider-rides-current-slab')).toContainText('Current slab 2');
    await expect(page.getByTestId('rider-rides-slab-2')).toHaveAttribute('data-current', 'true');
    await expect(page.getByTestId('rider-rides-online-share')).toHaveAttribute('data-online-share-pct', '50');
    await expect(page.getByTestId('rider-rides-online-share')).toHaveAttribute('data-min-share-pct', '40');
    await expect(page.getByTestId('rider-rides-online-share')).toHaveAttribute('data-enforced', 'true');
    await expect(page.getByTestId('rider-rides-online-share-copy')).toContainText('50% online');
    await expect(page.getByTestId('rider-rides-online-share-copy')).toContainText('Effective policy: FULL');
    await expect(page.getByTestId('rider-rides-balance')).toContainText('304.50');
    await expect(page.getByTestId('rider-rides-dues')).toContainText('120.00');
    await expect(page.getByTestId('rider-rides-dues-cap-BIKE')).toContainText('Hard');
    await expect(page.getByTestId('rider-rides-ledger-entry')).toHaveCount(2);
    await expect(page.getByTestId('rider-dues-repayment-link')).toBeVisible();
  });

  test('ONLINE_ONLY + hard cap block cash, online stays server-pending without fake paid state, shift pause has no streak loss', async ({
    page,
  }) => {
    await seedRiderSession(page);
    const api = await mockRiderRidesApi(page, {
      offers: [],
      ride: null,
      summary: summaryBase({
        paymentPolicy: 'online_only',
        paymentPolicyLabel: 'ONLINE_ONLY',
        duesPaise: 16000,
        onlineSharePct: 20,
      }),
    });
    api.state.summary.onlinePolicy = {
      ...api.state.summary.onlinePolicy,
      onlineSharePct: 20,
      enforced: true,
      policy: 'online_only',
      label: 'ONLINE_ONLY',
    };
    api.state.summary.duesCaps.AUTO = { softPaise: 10000, hardPaise: 15000 };
    await page.goto('/rider/ride', { waitUntil: 'domcontentloaded' });
    await expect(page.getByTestId('rider-ride-availability-status')).toContainText('Offline');

    // Online -> break (pause) -> resume -> offline; pause keeps explicit no-streak-loss note.
    await page.getByTestId('rider-ride-go-online').click();
    await expect(page.getByTestId('rider-ride-availability-status')).toContainText('Online - offers on');
    await page.getByTestId('rider-ride-pause').click();
    await expect(page.getByTestId('rider-ride-availability-status')).toContainText('On a break');
    await expect(page.getByTestId('rider-ride-break-note')).toContainText('no streak-loss');
    expect(api.captured.availability[1]).toMatchObject({ kind: 'pause', body: { reason: 'rider_break' } });
    expect(api.captured.availability[1].key).toMatch(/^ride-availability-pause-/);
    await page.getByTestId('rider-ride-go-online').click();
    await expect(page.getByTestId('rider-ride-availability-status')).toContainText('Online - offers on');
    await page.getByTestId('rider-ride-go-offline').click();
    await expect(page.getByTestId('rider-ride-availability-status')).toContainText('Offline');
    expect(api.captured.availability[2]).toMatchObject({ kind: 'online' });
    expect(api.captured.availability[3]).toMatchObject({ kind: 'offline' });

    // Attach a payment-pending ride server-side and refresh.
    api.state.ride = baseRide({ status: 'payment_pending', paymentStatus: 'pending', paymentMode: 'online' });
    await page.getByTestId('rider-ride-refresh').click();
    await expect(page.getByTestId('rider-payment-mode-selector')).toBeVisible();
    await expect(page.getByTestId('rider-payment-warning-ONLINE_ONLY_POLICY')).toBeVisible();
    await expect(page.getByTestId('rider-payment-warning-DUES_HARD_CAP')).toBeVisible();
    await expect(page.getByTestId('rider-payment-policy')).toContainText('ONLINE_ONLY');
    await expect(page.getByTestId('rider-payment-online-ratio')).toContainText('20% / min 40%');
    await expect(page.getByTestId('rider-payment-mode-cash')).toBeDisabled();
    await expect(page.getByTestId('rider-payment-mode-cash')).toHaveAttribute('data-blocked', 'true');
    expect(api.captured.cashCollected).toHaveLength(0);

    // Online mode waits for server verification: no fake paid state, no chime.
    await page.getByTestId('rider-payment-mode-online').click();
    await expect(page.getByTestId('rider-payment-online-wait')).toBeVisible();
    await expect(page.getByTestId('rider-payment-online-wait')).toContainText('145.00');
    expect(api.captured.paymentMode[0].body).toEqual({ mode: 'online' });
    expect(api.captured.paymentMode[0].key).toMatch(/^ride-payment-mode-online-/);
    await page.waitForTimeout(900);
    await expect(page.getByTestId('rider-payment-online-wait')).toBeVisible();
    await expect(page.getByTestId('rider-payment-complete')).toHaveCount(0);
    expect(api.captured.paymentMode.length).toBeGreaterThanOrEqual(2);
    for (const call of api.captured.paymentMode) {
      expect(call.body).toEqual({ mode: 'online' });
      expect(call.key).toMatch(/^ride-payment-(mode-online|poll)-/);
    }
    expect(await chimeEvents(page)).toEqual([]);

    await page.getByTestId('rider-payment-change-mode').click();
    await expect(page.getByTestId('rider-payment-mode-selector')).toBeVisible();
    await expect(page.getByTestId('rider-payment-mode-cash')).toBeDisabled();
  });

  test('cash mode shows dues/online-share warnings and completes only on explicit confirmation with no client amount', async ({
    page,
  }) => {
    await seedRiderSession(page);
    const api = await mockRiderRidesApi(page, {
      offers: [],
      ride: baseRide({ status: 'payment_pending', paymentStatus: 'pending', paymentMode: 'online' }),
      summary: summaryBase({
        duesPaise: 10000,
        onlineSharePct: 30,
        rollingWindowRides: 4,
      }),
    });
    api.state.summary.onlinePolicy = {
      ...api.state.summary.onlinePolicy,
      onlineSharePct: 30,
      rollingWindowRides: 4,
      enforced: false,
      policy: 'standard',
      label: 'FULL',
    };
    await page.goto('/rider/ride', { waitUntil: 'domcontentloaded' });
    await expect(page.getByTestId('rider-payment-mode-selector')).toBeVisible();
    await expect(page.getByTestId('rider-payment-warning-DUES_SOFT_CAP')).toBeVisible();
    await expect(page.getByTestId('rider-payment-warning-ONLINE_SHARE_SAMPLE_INCOMPLETE')).toBeVisible();
    await expect(page.getByTestId('rider-payment-mode-cash')).toBeEnabled();

    await page.getByTestId('rider-payment-mode-cash').click();
    await expect(page.getByTestId('rider-payment-cash-panel')).toBeVisible();
    await expect(page.getByTestId('rider-payment-cash-panel')).toContainText('145.00');
    await expect(page.getByTestId('rider-cash-warning-ONLINE_SHARE_SAMPLE_INCOMPLETE')).toBeVisible();
    expect(api.captured.cashCollected).toHaveLength(0);

    await page.getByTestId('rider-payment-cash-note').fill('Cash handed over by customer');
    await page.getByTestId('rider-payment-cash-confirm').click();
    await expect.poll(() => api.captured.cashCollected.length).toBe(1);
    const cashCall = api.captured.cashCollected[0];
    expect(cashCall.key).toMatch(/^ride-payment-cash-collected-/);
    expect(cashCall.body).toEqual({ note: 'Cash handed over by customer' });
    expect(Object.keys(cashCall.body)).not.toContain('amountPaise');
    expect(Object.keys(cashCall.body)).not.toContain('amountDuePaise');
    await expect(page.getByTestId('rider-payment-complete')).toBeVisible();
    await expect(page.getByTestId('rider-payment-complete')).toContainText('Cash');
    await expect(page.getByTestId('rider-payment-complete')).toContainText('145.00');
    await expect(page.getByTestId('rider-payment-chime-status')).toHaveCount(0);
    expect(await chimeEvents(page)).toEqual([]);
  });
});

test.describe('rider local rides accessibility/responsive/copy (Phase 7.5)', () => {
  test('offer dialog traps focus, mocked clock expires it, Escape dismisses; mobile audit and copy review', async ({
    page,
  }) => {
    await seedRiderSession(page);
    const api = await mockRiderRidesApi(page, { offers: [offerFor()] });
    await page.clock.install();
    await page.goto('/rider/ride', { waitUntil: 'domcontentloaded' });
    await expect(page.getByTestId('rider-ride-mode-page')).toBeVisible({ timeout: 20_000 });
    await page.getByTestId('rider-ride-go-online').click();
    const dialog = page.getByTestId('rider-ride-offer-screen');
    await expect(dialog).toBeVisible();
    // Flush the focus-trap requestAnimationFrame and countdown interval under the mocked clock.
    await page.clock.runFor(1_500);

    await expect(dialog).toHaveAttribute('role', 'dialog');
    await expect(dialog).toHaveAttribute('aria-modal', 'true');
    await expect(dialog).toHaveAttribute('aria-labelledby', 'rider-offer-title');
    await expect(dialog).toHaveAttribute('aria-describedby', 'rider-offer-hint');
    await expect(page.locator('#rider-offer-title')).toBeVisible();
    await expect(page.locator('#rider-offer-hint')).toContainText('Nothing is earned until the ride completes');

    const focusInside = () =>
      page.evaluate(() => Boolean(document.activeElement?.closest('[role="dialog"]')));
    await expect.poll(focusInside).toBe(true);
    for (let index = 0; index < 12; index += 1) {
      await page.keyboard.press('Tab');
      expect(await focusInside(), `Tab ${index + 1} stayed inside the offer dialog`).toBe(true);
    }
    await page.keyboard.press('Shift+Tab');
    expect(await focusInside(), 'Shift+Tab stayed inside the offer dialog').toBe(true);

    await auditRidesPage(page, 'rider offer dialog (mobile)');
    await expectHonestRidesCopy(page, 'rider offer dialog');

    // Mocked clock passes the server offer expiry; nothing is accepted/declined client-side.
    await page.clock.fastForward(65_000);
    await page.clock.runFor(1_000);
    await expect(page.getByTestId('rider-offer-countdown')).toContainText('Expired');
    await expect(page.getByTestId('rider-offer-countdown')).toHaveAttribute(
      'aria-label',
      'Ride offer expired',
    );
    await expect(page.getByTestId('rider-ride-offer-expired')).toBeVisible();
    await expect(page.getByTestId('rider-ride-offer-accept')).toHaveCount(0);
    expect(api.captured.accept).toHaveLength(0);

    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    await expect(page.getByTestId('rider-ride-notice')).toContainText('Offer dismissed');
    expect(api.captured.accept).toHaveLength(0);
    expect(api.captured.decline).toHaveLength(0);
  });

  test('active ride, payment and earnings pass responsive/touch/reduced-motion audits with mocked offline network', async ({
    page,
  }) => {
    await seedRiderSession(page);
    const api = await mockRiderRidesApi(page, {
      offers: [],
      ride: baseRide({ status: 'en_route_pickup', assignedAt: '2026-12-21T10:01:00.000Z' }),
      summary: summaryBase({ onlineSharePct: 50 }),
    });
    await page.goto('/rider/ride', { waitUntil: 'domcontentloaded' });
    await expect(page.getByTestId('rider-ride-mode-page')).toBeVisible({ timeout: 20_000 });
    await expect(page.getByTestId('rider-ride-status')).toContainText('Driver en route to pickup');
    await expect(page.getByTestId('rider-ride-status')).toHaveAttribute('role', 'status');
    await auditRidesPage(page, 'rider active ride (mobile)');
    await expectHonestRidesCopy(page, 'rider active ride');

    await page.setViewportSize({ width: 768, height: 1024 });
    await auditRidesPage(page, 'rider active ride (tablet)');
    await page.setViewportSize({ width: 1440, height: 900 });
    await auditRidesPage(page, 'rider active ride (desktop)');

    // Mocked offline/online network transitions: last verified snapshot stays, banners announce.
    await page.setViewportSize({ width: 390, height: 844 });
    await page.context().setOffline(true);
    await page.evaluate(() => window.dispatchEvent(new Event('offline')));
    await expect(page.getByTestId('rider-ride-offline-banner')).toBeVisible();
    await expect(page.getByTestId('rider-offline-banner')).toBeVisible();
    await expect(page.getByTestId('rider-ride-status')).toContainText('Driver en route to pickup');
    await page.context().setOffline(false);
    await page.evaluate(() => window.dispatchEvent(new Event('online')));
    await expect(page.getByTestId('rider-ride-offline-banner')).toHaveCount(0);

    // Payment-pending server snapshot: selector + online wait pass audit and reduced motion.
    api.state.ride = baseRide({
      status: 'payment_pending',
      paymentStatus: 'pending',
      paymentMode: 'online',
    });
    await page.getByTestId('rider-ride-refresh').click();
    await expect(page.getByTestId('rider-payment-mode-selector')).toBeVisible();
    await expect(page.getByTestId('rider-payment-mode-cash')).toBeEnabled();
    await auditRidesPage(page, 'rider payment selector (mobile)');
    await page.getByTestId('rider-payment-mode-online').click();
    await expect(page.getByTestId('rider-payment-online-wait')).toBeVisible();
    await expect(page.getByTestId('rider-payment-online-wait')).toContainText(
      'Payment stays pending until the gateway webhook confirms it',
    );
    expect(await page.locator('main .animate-spin').count()).toBeGreaterThan(0);
    await expectReducedMotion(page, 'rider online payment wait');

    // Earnings page: one visible h1 first, server-policy copy, no '40% rule', mobile/desktop audit.
    await page.goto('/rider/earnings', { waitUntil: 'domcontentloaded' });
    await expect(page.getByTestId('rider-rides-earnings-panel')).toBeVisible({ timeout: 20_000 });
    await expect(page.getByTestId('rider-earnings-page').locator('h1')).toHaveCount(1);
    await expect(page.getByTestId('rider-earnings-page').locator('h1')).toHaveText(
      'Earnings & ledger',
    );
    await expect(page.getByTestId('rider-rides-online-share')).toContainText(
      'Online payment share (server policy)',
    );
    await expect(page.getByTestId('rider-rides-online-share')).toContainText('minimum 40%');
    await expect(page.getByTestId('rider-rides-earnings-panel')).not.toContainText('40% rule');
    await expect(page.getByTestId('rider-rides-online-share-copy')).toContainText('online');
    await auditRidesPage(page, 'rider earnings (mobile)');
    await expectHonestRidesCopy(page, 'rider earnings');
    await page.setViewportSize({ width: 1440, height: 900 });
    await auditRidesPage(page, 'rider earnings (desktop)');
  });
});
