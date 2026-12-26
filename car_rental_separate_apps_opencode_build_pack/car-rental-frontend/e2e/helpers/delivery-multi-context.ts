import type { Page } from '@playwright/test';

export const DELIVERY_TRACKING_TOKEN = 'trk_multi.context.token';
export const DELIVERY_JOB_ID = 'job_multi_001';
export const DELIVERY_JOB_NUMBER = 'DEL-20261220-MC001';
export const DELIVERY_RIDER_TOKEN = 'rider-multi-context-token';
export const DELIVERY_OFFER_ID = 'off_multi_1';
export const DELIVERY_RIDER_ID = 'rider_multi_1';

export const DEV_DISCLOSURE =
  'Dev payment adapter (no-op): no real money was charged and no live payment gateway is connected.';

export const ADMIN_USER = {
  _id: 'admin_multi_1',
  name: 'Demo Owner',
  email: 'demo@gmail.com',
  companyId: 'comp_demo_seed01',
  companyName: 'Demo Mobility',
  status: 'active',
  role: 'TENANT_ADMIN',
  branchIds: [],
  allBranches: true,
  isTenantAdmin: true,
};

export const SERVICEABLE = {
  serviceable: true,
  distanceKm: 6.5,
  durationMin: 18,
  approximate: true,
  distanceSource: 'haversine-dev',
  eligibleVehicleClasses: ['2W', '3W'],
  prohibitedCheck: { allowed: true, flags: [] },
  pickupZoneId: 'zone_blr',
  dropZoneId: 'zone_blr',
  addressConfidence: 0.85,
  etaMinMinutes: 18,
  etaMaxMinutes: 22,
};

export function quoteFor(vehicleClass = '2W') {
  const is3W = vehicleClass === '3W';
  return {
    quoteId: is3W ? 'dq_multi_3w' : 'dq_multi_2w',
    quoteToken: is3W ? 'signed.multi.quote.3w' : 'signed.multi.quote.2w',
    expiresAt: new Date(Date.now() + 300_000).toISOString(),
    vehicleClass,
    distanceKm: 6.5,
    durationMin: 18,
    approximate: true,
    distanceSource: 'haversine-dev',
    lineItems: [
      { code: 'base_fare', label: 'Base fare', amount: is3W ? 45 : 30 },
      { code: 'distance', label: 'Road distance (6.50 km)', amount: is3W ? 110.5 : 78 },
      { code: 'weight_slab', label: 'Weight slab (up to 2 kg)', amount: is3W ? 6.5 : 10 },
      { code: 'gst', label: 'GST (18%)', amount: is3W ? 29.16 : 21.24 },
    ],
    subtotal: is3W ? 162 : 118,
    taxPct: 18,
    tax: is3W ? 29.16 : 21.24,
    total: is3W ? 191.16 : 139.24,
    cancellationSchedule: [
      { stage: 'before_assign', feeType: 'none' },
      { stage: 'after_assign_before_pickup', feeType: 'percent_base', feeValue: 20 },
      { stage: 'after_pickup', feeType: 'not_allowed' },
    ],
    insurance: {
      active: false,
      disclosure: 'Insurance not yet active - declared value recorded for disclosure only (D8 pending).',
      declaredValue: 2500,
    },
    capacityFitConfirmed: true,
  };
}

export function syntheticAdminToken(): string {
  const header = Buffer.from(JSON.stringify({ alg: 'none', typ: 'JWT' })).toString('base64');
  const payload = Buffer.from(
    JSON.stringify({
      sub: ADMIN_USER._id,
      companyId: ADMIN_USER.companyId,
      role: ADMIN_USER.role,
      permissions: ['*'],
      exp: Math.floor(Date.now() / 1000) + 3600,
    }),
  ).toString('base64');
  return `${header}.${payload}.sig`;
}

export interface DeliveryMultiContextState {
  booked: boolean;
  offerAccepted: boolean;
  offerDeclined: boolean;
  status: string;
  seq: number;
  events: any[];
  timeline: Array<{ status: string; at: string; note?: string }>;
  assignmentId: string;
  leaseToken: string;
  leaseExpiresAt: string;
  proofPickup: boolean;
  proofDrop: boolean;
  bookCalls: Array<{ body: any; key: string }>;
  commits: string[];
}

const BASE_TS = '2026-12-20T10:00:00.000Z';
const ACTIVE_ASSIGNMENT_STATUSES = [
  'rider_assigned',
  'en_route_pickup',
  'arrived_pickup',
  'picked_up',
  'in_transit',
  'arrived_drop',
];
const PENDING_JOB_STATUSES = ['booked', 'searching_rider', ...ACTIVE_ASSIGNMENT_STATUSES];

export function createDeliveryMultiContextState(): DeliveryMultiContextState {
  return {
    booked: false,
    offerAccepted: false,
    offerDeclined: false,
    status: 'booked',
    seq: 0,
    events: [],
    timeline: [],
    assignmentId: 'asg_multi_1',
    leaseToken: 'lease_multi_token',
    leaseExpiresAt: new Date(Date.now() + 3600_000).toISOString(),
    proofPickup: false,
    proofDrop: false,
    bookCalls: [],
    commits: [],
  };
}

function at(minute: number): string {
  return new Date(new Date(BASE_TS).getTime() + minute * 60_000).toISOString();
}

function pushStateEvent(
  state: DeliveryMultiContextState,
  prevState: string,
  nextState: string,
  note: string,
): void {
  state.seq += 1;
  state.status = nextState;
  state.timeline.push({ status: nextState, at: at(state.seq * 2), note });
  state.events.push({
    v: 1,
    id: `drt_multi_${state.seq}`,
    type: 'job:state_changed',
    room: `job:${DELIVERY_JOB_ID}`,
    stream: { type: 'job', id: DELIVERY_JOB_ID },
    seq: state.seq,
    ts: at(state.seq * 2),
    data: {
      jobId: DELIVERY_JOB_ID,
      prevState,
      nextState,
      note,
      etaSec: nextState === 'delivered' ? undefined : 480,
    },
  });
  state.commits.push(`${prevState}->${nextState}`);
}

function riderActiveDetail(state: DeliveryMultiContextState) {
  return {
    jobId: DELIVERY_JOB_ID,
    jobNumber: DELIVERY_JOB_NUMBER,
    status: state.status,
    assignmentId: state.assignmentId,
    leaseToken: state.leaseToken,
    vehicleClass: '2W',
    distanceKm: 6.5,
    pickupAddress: '12 100ft road, MG Road, Bengaluru, 560001',
    dropAddress: '99 80ft road, Koramangala, Bengaluru, 560034',
    pickupLat: 12.9716,
    pickupLng: 77.5946,
    dropLat: 12.9352,
    dropLng: 77.6245,
    pickupContactName: 'Asha Rao',
    pickupContactPhone: '9876543210',
    dropContactName: 'Ravi',
    dropContactPhone: '9123456780',
    itemCategory: 'small_parcel',
    itemDescription: 'Books',
    weightKg: 2,
    paymentMode: 'prepaid',
    total: 139.24,
    earnings: 96.4,
    pickupOtpRequired: true,
    dropOtpRequired: true,
    pickupOtpHint: 'Ask the customer for the 4-digit pickup OTP at handover',
    pickupPhotos: state.proofPickup ? ['pickup_photo_1', 'pickup_photo_2'] : [],
    dropPhotos: state.proofDrop ? ['drop_photo_1'] : [],
    leaseExpiresAt: state.leaseExpiresAt,
  };
}

function trackingResult(state: DeliveryMultiContextState) {
  const hasRider = state.offerAccepted;
  const delivered = state.status === 'delivered';
  return {
    jobId: DELIVERY_JOB_ID,
    jobNumber: DELIVERY_JOB_NUMBER,
    status: state.status,
    ...(delivered ? {} : { etaSec: 480 }),
    pickupArea: 'MG Road, Bengaluru',
    dropArea: 'Koramangala, Bengaluru',
    ...(hasRider
      ? {
          rider: {
            name: 'Asha Rider',
            vehicleClass: '2W',
            rating: 4.8,
            vehicleNumberMasked: 'KA01**1234',
            phoneMasked: '98******10',
          },
          riderLocation: {
            lat: 12.951,
            lng: 77.61,
            heading: 92,
            accuracyM: 10,
            updatedAt: at(1),
            stale: false,
          },
        }
      : {}),
    pickupGeo: { lat: 12.9716, lng: 77.5946 },
    dropGeo: { lat: 12.9352, lng: 77.6245 },
    routePolyline: {
      source: 'dev-haversine',
      provider: 'dev-haversine',
      approximate: true,
      points: [
        { lat: 12.9716, lng: 77.5946 },
        { lat: 12.953, lng: 77.609 },
        { lat: 12.9352, lng: 77.6245 },
      ],
    },
    timeline: state.timeline,
    ...(state.proofPickup || delivered
      ? {
          proofOfPickup: {
            stage: 'pickup',
            status: 'verified',
            otpVerified: true,
            photoCount: 2,
            hasSignature: true,
            capturedAt: at(3),
            arrivalVerified: true,
            arrivalDistanceM: 22,
          },
        }
      : {}),
    ...(delivered
      ? {
          proofOfDrop: {
            stage: 'drop',
            status: 'verified',
            otpVerified: true,
            photoCount: 1,
            hasSignature: true,
            capturedAt: at(6),
            arrivalVerified: true,
            arrivalDistanceM: 18,
          },
          receipt: {
            jobNumber: DELIVERY_JOB_NUMBER,
            total: 139.24,
            currency: 'INR',
            paymentMode: 'prepaid',
            paymentStatus: 'paid',
            deliveredAt: at(7),
            paymentDisclosure: DEV_DISCLOSURE,
          },
        }
      : {}),
    otpRequired: true,
    total: 139.24,
  };
}

function liveBoard(state: DeliveryMultiContextState) {
  const pending = PENDING_JOB_STATUSES.includes(state.status);
  const active = ACTIVE_ASSIGNMENT_STATUSES.includes(state.status) && state.offerAccepted;
  const pickupStage = ['en_route_pickup', 'arrived_pickup', 'picked_up', 'in_transit', 'arrived_drop'].includes(
    state.status,
  );
  const onlineRiders = [
    {
      riderId: DELIVERY_RIDER_ID,
      name: 'Asha Rider',
      phoneMasked: '98******10',
      availabilityStatus: active ? 'BUSY' : 'ONLINE',
      state: active ? 'busy' : 'online',
      acceptingJobs: true,
      ...(active ? { activeJobId: DELIVERY_JOB_ID } : {}),
      stale: false,
      staleReasons: [],
      heartbeatAgeSec: 6,
      locationAgeSec: 3,
      zoneIds: ['zone_blr'],
    },
  ];
  const pendingJobs = pending
    ? [
        {
          jobId: DELIVERY_JOB_ID,
          jobNumber: DELIVERY_JOB_NUMBER,
          status: state.status,
          vehicleClass: '2W',
          createdAt: at(0),
          ...(state.offerAccepted ? { riderId: DELIVERY_RIDER_ID, riderName: 'Asha Rider' } : {}),
          total: 139.24,
          paymentMode: 'prepaid',
          pickupZoneId: 'zone_blr',
          pickupLocality: 'MG Road',
          pickupCity: 'Bengaluru',
          pickupPincode: '560001',
          dropLocality: 'Koramangala',
          dropPincode: '560034',
          dispatchWave: 1,
          redispatchCount: 0,
          waitingTimerActive: false,
          slaStage: pickupStage ? 'pickup' : 'dispatch',
          slaDeadline: new Date(Date.now() + 900_000).toISOString(),
          slaRemainingSec: 900,
          slaOverdueSec: 0,
          slaBreached: false,
        },
      ]
    : [];
  return {
    onlineRiders,
    pendingJobs,
    staleGpsAlerts: [],
    zoneHeatmap: [
      {
        zoneId: 'zone_blr',
        name: 'Bengaluru Central',
        city: 'Bengaluru',
        active: true,
        onlineRiders: active ? 0 : 1,
        idleRiders: active ? 0 : 1,
        busyRiders: active ? 1 : 0,
        pausedRiders: 0,
        staleRiders: 0,
        pendingJobs: pendingJobs.length,
        slaBreachedJobs: 0,
        demandScore: pendingJobs.length ? 2 : 0,
        demandLevel: pendingJobs.length ? 'medium' : 'low',
        center: { lat: 12.95, lng: 77.6 },
        pincodeCount: 2,
      },
    ],
    summary: {
      totalActiveRiders: 1,
      online: active ? 0 : 1,
      idle: active ? 0 : 1,
      busy: active ? 1 : 0,
      paused: 0,
      staleGpsAlerts: 0,
      pendingJobs: pendingJobs.length,
      slaBreachedJobs: 0,
      zones: 1,
      highDemandZones: 0,
      demandScoreTotal: pendingJobs.length ? 2 : 0,
    },
    thresholds: {
      staleAfterSec: 45,
      maxLocationAccuracyM: 150,
      dispatchSlaMinutes: 5,
      pickupSlaMinutes: 30,
      deliverySlaMinutes: 60,
    },
    generatedAt: new Date().toISOString(),
  };
}

function jobDetail(state: DeliveryMultiContextState) {
  return {
    jobId: DELIVERY_JOB_ID,
    jobNumber: DELIVERY_JOB_NUMBER,
    status: state.status,
    version: state.seq + 1,
    vehicleClass: '2W',
    ...(state.offerAccepted ? { riderId: DELIVERY_RIDER_ID, assignmentId: state.assignmentId } : {}),
    timeline: state.timeline.map((entry) => ({
      status: entry.status,
      at: entry.at,
      ...(entry.note ? { note: entry.note } : {}),
    })),
    offers: [
      {
        offerId: DELIVERY_OFFER_ID,
        riderId: DELIVERY_RIDER_ID,
        status: state.offerAccepted ? 'accepted' : 'sent',
        wave: 1,
        sentAt: at(0),
      },
    ],
    assignments: state.offerAccepted
      ? [
          {
            assignmentId: state.assignmentId,
            riderId: DELIVERY_RIDER_ID,
            status: state.status === 'delivered' ? 'delivered' : 'accepted',
            isActive: state.status !== 'delivered',
            assignedAt: at(1),
            leaseExpiresAt: state.leaseExpiresAt,
          },
        ]
      : [],
    proof: [
      ...(state.proofPickup
        ? [{ stage: 'pickup', photoRefs: ['pickup_photo_1', 'pickup_photo_2'] }]
        : []),
      ...(state.proofDrop ? [{ stage: 'drop', photoRefs: ['drop_photo_1'] }] : []),
    ],
    pickup: { locality: 'MG Road', city: 'Bengaluru', pincode: '560001' },
    drop: { locality: 'Koramangala', city: 'Bengaluru', pincode: '560034' },
    lease: {
      leaseIssuedAt: at(1),
      leaseExpiresAt: state.leaseExpiresAt,
    },
    createdAt: at(0),
  };
}

function riderMe() {
  return {
    riderId: DELIVERY_RIDER_ID,
    fullName: 'Asha Rider',
    phoneMasked: '98******10',
    email: 'asha.rider@example.test',
    city: 'Bengaluru',
    onboardingStatus: 'active',
    kycStatus: 'approved',
    availabilityStatus: 'ONLINE',
    canGoOnline: true,
    blockingReasons: [],
    documentsVerified: true,
    shiftSelfieVerified: true,
    emergencyContactName: 'Ravi',
    emergencyContactPhoneMasked: '90******10',
  };
}

function riderEarningsSummary() {
  return {
    today: 450.5,
    week: 1250,
    month: 4200,
    completedJobs: 32,
    rating: 4.8,
    acceptanceRate: 92,
    completionRate: 97,
    planStatus: 'active',
    planCode: 'WEEKLY',
    nextRenewalAt: at(1440),
    availableBalance: 850.5,
    lifetimeEarnings: 12500,
    lifetimePenalties: 0,
    totalPaidOut: 11000,
  };
}

export interface DeliveryBackendOptions {
  /** Optional hook for failure/delay tests; return true if handled. */
  onRequest?: (args: {
    path: string;
    method: string;
    body: any;
    route: any;
    json: (body: any, status?: number) => Promise<void>;
  }) => Promise<boolean> | boolean;
}

/**
 * Installs the shared in-memory delivery API for one browser context/page.
 * Every page/context in a multi-context test receives this same handler
 * instance backed by the same `state` object, simulating one tenant backend
 * across customer, rider and admin sessions.
 */
export async function installDeliveryMultiContextBackend(
  page: Page,
  state: DeliveryMultiContextState,
  options: DeliveryBackendOptions = {},
): Promise<void> {
  await page.routeWebSocket(/socket\.io/, (ws) => {
    void ws.close();
  });
  await page.route('**/socket.io/**', (route) => route.abort());
  await page.route('**/api/v1/**', async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname;
    const method = request.method();
    let body: any = {};
    try {
      body = request.postDataJSON?.() ?? {};
    } catch {
      body = {};
    }
    const corsOrigin = request.headers()['origin'];
    const corsHeaders: Record<string, string> = corsOrigin
      ? {
          'access-control-allow-origin': corsOrigin,
          'access-control-allow-credentials': 'true',
          'access-control-allow-methods': 'GET,POST,PATCH,DELETE,OPTIONS',
          'access-control-allow-headers':
            'authorization,content-type,idempotency-key,x-api-key,x-correlation-id,x-api-version,x-branch-id',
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
    if (options.onRequest && (await options.onRequest({ path, method, body, route, json: fulfill }))) {
      return;
    }

    if (path.endsWith('/auth/refresh')) return fulfill({ accessToken: syntheticAdminToken() });
    if (path.endsWith('/portal/marketplace/delivery/me')) {
      return fulfill({
        customerId: 'cust_multi_1',
        name: 'Watch Customer',
        email: 'watch.customer@example.test',
        phone: '9876543210',
        companyId: 'comp_demo_seed01',
      });
    }
    if (path.endsWith('/auth/me')) return fulfill(ADMIN_USER);
    if (path.endsWith('/onboarding/state')) {
      return fulfill({
        completed: true,
        skipped: false,
        splashSeen: true,
        step: 7,
        draft: {},
        checklist: {},
        tenantStatus: 'active',
        nextRoute: '/admin/dashboard',
      });
    }

    // ---- public customer booking + tracking ----
    if (path.endsWith('/public/marketplace/delivery/serviceability')) return fulfill(SERVICEABLE);
    if (path.endsWith('/public/marketplace/delivery/quote')) {
      return fulfill(quoteFor(String(body?.vehicleClass || '2W')));
    }
    if (path.endsWith('/portal/marketplace/delivery/book') && method === 'POST') {
      state.bookCalls.push({ body, key: String(request.headers()['idempotency-key'] ?? '') });
      if (!state.booked) {
        state.booked = true;
        state.status = 'booked';
        state.timeline = [{ status: 'booked', at: at(0), note: 'Booking confirmed' }];
      }
      return fulfill(
        {
          jobId: DELIVERY_JOB_ID,
          jobNumber: DELIVERY_JOB_NUMBER,
          status: 'booked',
          quoteId: 'dq_multi_2w',
          total: 139.24,
          paymentStatus: 'pending',
          pickupOtpRequired: true,
          dropOtpRequired: true,
          trackingToken: DELIVERY_TRACKING_TOKEN,
          trackingUrl: `https://track.example.test/delivery/track/${DELIVERY_TRACKING_TOKEN}`,
          createdAt: at(0),
          paymentDisclosure: DEV_DISCLOSURE,
          payment: {
            intentId: 'pi_multi_1',
            provider: 'dev-payment',
            providerOrderId: 'dev_order_multi_1',
            amount: 139.24,
            amountPaise: 13924,
            currency: 'INR',
            mode: 'prepaid',
            status: 'pending',
            devMode: true,
            live: false,
            disclosure: DEV_DISCLOSURE,
          },
        },
        201,
      );
    }
    if (path.endsWith('/public/marketplace/delivery/bookings/lookup')) {
      return fulfill({
        jobId: DELIVERY_JOB_ID,
        jobNumber: DELIVERY_JOB_NUMBER,
        status: state.status,
        trackingToken: DELIVERY_TRACKING_TOKEN,
        trackingUrl: `https://track.example.test/delivery/track/${DELIVERY_TRACKING_TOKEN}`,
        total: 139.24,
        createdAt: at(0),
      });
    }
    if (path.endsWith(`/track/${DELIVERY_TRACKING_TOKEN}/stream`)) return route.abort();
    if (path.endsWith(`/track/${DELIVERY_TRACKING_TOKEN}/events`)) {
      const lastSeq = Number(url.searchParams.get('lastSeq') || 0);
      const events = state.events.filter((entry) => entry.seq > lastSeq);
      return fulfill({
        jobId: DELIVERY_JOB_ID,
        room: `job:${DELIVERY_JOB_ID}`,
        stream: { type: 'job', id: DELIVERY_JOB_ID },
        fromSeq: lastSeq,
        latestSeq: state.seq,
        earliestSeq: state.events[0]?.seq ?? 0,
        truncated: false,
        events,
        heartbeatIntervalMs: 15000,
        serverTime: new Date().toISOString(),
      });
    }
    if (path.endsWith(`/track/${DELIVERY_TRACKING_TOKEN}`) && method === 'GET') {
      if (!state.booked) {
        return fulfill(
          { code: 'INVALID_TRACKING_TOKEN', message: 'Tracking token expired' },
          400,
        );
      }
      return fulfill(trackingResult(state));
    }

    // ---- rider offer + active job flow ----
    if (path.endsWith('/rider/me')) return fulfill(riderMe());
    if (path.endsWith('/rider/earnings/summary')) return fulfill(riderEarningsSummary());
    if (path.endsWith('/rider/notifications')) return fulfill([]);
    if (path.endsWith('/rider/offers') && method === 'GET') {
      if (!state.booked || state.offerAccepted || state.offerDeclined) return fulfill([]);
      return fulfill([
        {
          offerId: DELIVERY_OFFER_ID,
          jobId: DELIVERY_JOB_ID,
          pickupArea: 'MG Road, Bengaluru',
          dropArea: 'Koramangala, Bengaluru',
          distanceKm: 6.5,
          fare: 139.24,
          earnings: 96.4,
          weightKg: 2,
          itemType: 'small_parcel',
          paymentMode: 'prepaid',
          expiresAt: new Date(Date.now() + 30_000).toISOString(),
          vehicleClass: '2W',
          durationMin: 18,
          roadDistanceApproximate: true,
        },
      ]);
    }
    if (path.endsWith(`/rider/offers/${DELIVERY_OFFER_ID}/accept`) && method === 'POST') {
      if (!state.booked) {
        return fulfill({ code: 'OFFER_NOT_FOUND', message: 'Offer not found' }, 404);
      }
      if (!state.offerAccepted) {
        state.offerAccepted = true;
        pushStateEvent(state, 'booked', 'en_route_pickup', 'Rider accepted the live offer');
      }
      return fulfill({
        assignmentId: state.assignmentId,
        jobId: DELIVERY_JOB_ID,
        leaseToken: state.leaseToken,
        leaseExpiresAt: state.leaseExpiresAt,
        status: state.status,
        pickupOtpHint: 'Ask the customer for the 4-digit pickup OTP at handover',
      });
    }
    if (path.endsWith(`/rider/offers/${DELIVERY_OFFER_ID}/decline`) && method === 'POST') {
      state.offerDeclined = true;
      return fulfill({ ok: true, offerId: DELIVERY_OFFER_ID, status: 'declined' });
    }
    if (path.endsWith('/rider/jobs/active') && method === 'GET') {
      if (!state.offerAccepted || state.status === 'delivered') {
        return fulfill({ code: 'NO_ACTIVE_JOB', message: 'No active delivery job' }, 404);
      }
      return fulfill(riderActiveDetail(state));
    }
    if (path.endsWith(`/rider/jobs/${DELIVERY_JOB_ID}/arrived-pickup`) && method === 'POST') {
      pushStateEvent(state, state.status, 'arrived_pickup', 'Rider arrived at pickup');
      return fulfill({ ok: true, jobId: DELIVERY_JOB_ID, status: state.status, otpRequired: true });
    }
    if (path.endsWith(`/rider/jobs/${DELIVERY_JOB_ID}/pickup-verify`) && method === 'POST') {
      if (body?.otp !== '123456') {
        return fulfill(
          { code: 'PICKUP_OTP_INVALID', message: 'Invalid pickup OTP', remainingAttempts: 4 },
          401,
        );
      }
      state.proofPickup = true;
      pushStateEvent(state, state.status, 'in_transit', 'Pickup OTP and photo proof verified');
      return fulfill({ ok: true, jobId: DELIVERY_JOB_ID, status: state.status, otpRequired: true });
    }
    if (path.endsWith(`/rider/jobs/${DELIVERY_JOB_ID}/arrived-drop`) && method === 'POST') {
      pushStateEvent(state, state.status, 'arrived_drop', 'Rider arrived at drop');
      return fulfill({ ok: true, jobId: DELIVERY_JOB_ID, status: state.status, otpRequired: true });
    }
    if (path.endsWith(`/rider/jobs/${DELIVERY_JOB_ID}/deliver-verify`) && method === 'POST') {
      if (body?.otp !== '123456') {
        return fulfill(
          { code: 'DROP_OTP_INVALID', message: 'Invalid drop OTP', remainingAttempts: 4 },
          401,
        );
      }
      state.proofDrop = true;
      pushStateEvent(state, state.status, 'delivered', 'Drop OTP and proof verified - delivery completed');
      return fulfill({
        ok: true,
        jobId: DELIVERY_JOB_ID,
        status: state.status,
        otpRequired: false,
        message: 'Delivery completed and proof captured.',
      });
    }

    // ---- admin live ops + job detail ----
    if (path.endsWith('/admin/delivery/ops/live') && method === 'GET') {
      return fulfill(liveBoard(state));
    }
    if (path.endsWith(`/admin/delivery/jobs/${DELIVERY_JOB_ID}`) && method === 'GET') {
      return fulfill(jobDetail(state));
    }
    if (path.endsWith(`/admin/delivery/jobs/${DELIVERY_JOB_ID}/reassign`) && method === 'POST') {
      return fulfill({
        ...jobDetail(state),
        riderId: String(body?.riderId || DELIVERY_RIDER_ID),
        reassign: {
          jobId: DELIVERY_JOB_ID,
          reason: String(body?.reason || ''),
          leaseExpiresAt: state.leaseExpiresAt,
        },
      });
    }

    return fulfill({});
  });
}
