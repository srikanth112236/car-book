import { test, expect, type Page } from '@playwright/test';

test.use({ serviceWorkers: 'block' });

const ADMIN_USER = {
  _id: 'admin_rides_1',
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

function syntheticToken(): string {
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

const ZONE_A = {
  zoneId: 'zone_a',
  name: 'Hyderabad Central',
  city: 'Hyderabad',
  tier: 'tier_1',
  pincodes: ['500081', '500032'],
  maxRoadKm: 60,
  enabledVehicleClasses: ['BIKE', 'AUTO'],
  paymentMethods: ['online', 'company_qr'],
  fallbackDistanceAllowed: false,
  launchConfig: { launchMode: 'disabled' },
  active: true,
  createdAt: '2026-12-20T10:00:00.000Z',
  updatedAt: '2026-12-20T10:00:00.000Z',
};

const RATE_CARD_1 = {
  rateCardId: 'rc_1',
  version: 2,
  zoneId: 'zone_a',
  vehicleClass: 'BIKE',
  currency: 'INR',
  baseFarePaise: 3000,
  includedKm: 2,
  perKmPaise: 1200,
  perMinPaise: 100,
  minFarePaise: 4000,
  waitingFreeMinutes: 5,
  waitingPerMinPaise: 200,
  freePickupKm: 2,
  pickupPerKmPaise: 800,
  platformFeePaise: 300,
  taxPct: 5,
  nightMultiplierBps: 12000,
  active: true,
};

const PASS_CONFIG = {
  source: 'environment',
  editable: false,
  featureFlag: 'RIDES_PASS_ENABLED',
  passEnabled: true,
  ridesEnabled: true,
  plan: {
    planId: 'wheelhouse_pass_monthly',
    planName: 'WheelHouse Pass',
    pricePaise: 9900,
    currency: 'INR',
    billingPeriodMonths: 1,
    feeWaivedRidesPerMonth: 40,
    freeCancellationsPerMonth: 2,
    rentalCouponPaise: 10000,
    rentalCouponMinBookingPaise: 150000,
    rentalCouponsPerMonth: 1,
    deliveryInsuranceCoverPaise: 200000,
    deliveryInsuranceClaimsPerMonth: 1,
    surgeCapBps: 12000,
    disclosure: 'Pass plan config is snapshotted per pass.',
  },
  defaults: {
    planId: 'wheelhouse_pass_monthly',
    planName: 'WheelHouse Pass',
    pricePaise: 9900,
    currency: 'INR',
    billingPeriodMonths: 1,
    feeWaivedRidesPerMonth: 40,
    freeCancellationsPerMonth: 2,
    rentalCouponPaise: 10000,
    rentalCouponMinBookingPaise: 150000,
    rentalCouponsPerMonth: 1,
    deliveryInsuranceCoverPaise: 200000,
    deliveryInsuranceClaimsPerMonth: 1,
    surgeCapBps: 12000,
  },
  envKeys: {
    planId: 'RIDE_PASS_PLAN_ID',
    pricePaise: 'RIDE_PASS_PRICE_PAISE',
    feeWaivedRidesPerMonth: 'RIDE_PASS_FEE_WAIVED_RIDES_PER_MONTH',
    freeCancellationsPerMonth: 'RIDE_PASS_FREE_CANCELLATIONS_PER_MONTH',
    rentalCouponPaise: 'RIDE_PASS_RENTAL_COUPON_PAISE',
    rentalCouponMinBookingPaise: 'RIDE_PASS_RENTAL_COUPON_MIN_BOOKING_PAISE',
    rentalCouponsPerMonth: 'RIDE_PASS_RENTAL_COUPONS_PER_MONTH',
    deliveryInsuranceCoverPaise: 'RIDE_PASS_DELIVERY_INSURANCE_COVER_PAISE',
    deliveryInsuranceClaimsPerMonth: 'RIDE_PASS_DELIVERY_INSURANCE_CLAIMS_PER_MONTH',
    surgeCapBps: 'RIDE_PASS_SURGE_CAP_BPS',
  },
  bounds: {
    pricePaise: { min: 100, max: 100000 },
    feeWaivedRidesPerMonth: { min: 0, max: 500 },
    freeCancellationsPerMonth: { min: 0, max: 50 },
    surgeCapBps: { min: 10000, max: 20000 },
  },
  disclosure:
    'Plan config is environment-managed (RIDE_PASS_* variables) and read-only here. Changing values requires an environment update and restart/redeploy; existing pass snapshots keep their locked plan values.',
};

function liveRide(overrides: Record<string, any> = {}) {
  return {
    rideId: 'rd_live_1',
    companyId: 'comp_demo_seed01',
    customerId: 'cust_1',
    zoneId: 'zone_a',
    vehicleClass: 'BIKE',
    paymentMode: 'online',
    status: 'en_route_pickup',
    statusSince: new Date(Date.now() - 25 * 60_000).toISOString(),
    riderId: 'rider_1',
    vehicleId: 'veh_1',
    assignmentId: 'asg_1',
    pickup: { lat: 17.4483, lng: 78.3915, pincode: '500081', addressLabel: 'Hitech City pickup' },
    drop: { lat: 17.45, lng: 78.46, pincode: '500032', addressLabel: 'Jubilee Hills drop' },
    createdAt: new Date(Date.now() - 30 * 60_000).toISOString(),
    dispatch: { wave: 1, redispatchCount: 0, offersIssued: 2, silentRematchCount: 0 },
    approximate: true,
    ...overrides,
  };
}

function rideDetail(overrides: Record<string, any> = {}) {
  return {
    ride: {
      rideId: 'rd_live_1',
      companyId: 'comp_demo_seed01',
      status: 'en_route_pickup',
      vehicleClass: 'BIKE',
      paymentMode: 'online',
      paymentStatus: 'pending',
      lockedFarePaise: 14500,
      pickup: { lat: 17.4483, lng: 78.3915, addressLabel: 'Hitech City pickup' },
      drop: { lat: 17.45, lng: 78.46, addressLabel: 'Jubilee Hills drop' },
      fare: {
        baseFarePaise: 4500,
        distanceFarePaise: 8950,
        timeFarePaise: 500,
        nightFarePaise: 0,
        waitingFarePaise: 0,
        pickupCompensationPaise: 0,
        extraStopFarePaise: 0,
        fareSubtotalPaise: 13950,
        platformFeeChargePaise: 300,
        platformFeePaise: 300,
        taxPaise: 250,
        passThroughPaise: 0,
        totalChargePaise: 14500,
        currency: 'INR',
      },
      timeline: [
        { status: 'searching_driver', at: new Date(Date.now() - 30 * 60_000).toISOString() },
        { status: 'en_route_pickup', at: new Date(Date.now() - 25 * 60_000).toISOString() },
      ],
    },
    financial: {
      currency: 'INR',
      commissionBasePaise: 13950,
      amountDuePaise: 14500,
      amountPaidPaise: 0,
      paymentMode: 'online',
      paymentStatus: 'pending',
      rateCardId: 'rc_1',
      rateCardVersion: 2,
      passApplied: false,
      platformFeeWaived: false,
      fareSnapshot: {
        baseFarePaise: 4500,
        distanceFarePaise: 8950,
        timeFarePaise: 500,
        nightFarePaise: 0,
        waitingFarePaise: 0,
        pickupCompensationPaise: 0,
        extraStopFarePaise: 0,
        fareSubtotalPaise: 13950,
        platformFeeChargePaise: 300,
        platformFeePaise: 300,
        taxPaise: 250,
        passThroughPaise: 0,
        totalChargePaise: 14500,
        currency: 'INR',
      },
      cancellation: {},
      waiting: {},
    },
    offers: [
      {
        offerId: 'offer_1',
        riderId: 'rider_1',
        wave: 1,
        score: 88,
        status: 'accepted',
      },
    ],
    assignments: [
      {
        assignmentId: 'asg_1',
        riderId: 'rider_1',
        vehicleId: 'veh_1',
        status: 'driver_assigned',
        isActive: true,
        hasLease: true,
        reassignmentReason: 'Ops shift change',
      },
    ],
    timeline: [
      { status: 'searching_driver', at: new Date(Date.now() - 30 * 60_000).toISOString() },
      { status: 'en_route_pickup', at: new Date(Date.now() - 25 * 60_000).toISOString() },
    ],
    events: [],
    ledgerEntries: [
      {
        entryId: 'le_fare_1',
        riderId: 'rider_1',
        type: 'ride_fare',
        amountPaise: 13950,
        balanceAfterPaise: 13950,
        rideId: 'rd_live_1',
        description: 'Ride fare credit',
        occurredAt: '2026-12-21T10:00:00.000Z',
      },
      {
        entryId: 'le_comm_1',
        riderId: 'rider_1',
        type: 'commission',
        amountPaise: -1674,
        balanceAfterPaise: 12276,
        rideId: 'rd_live_1',
        description: 'Commission debit',
        occurredAt: '2026-12-21T10:00:00.000Z',
      },
    ],
    settlement: {
      transferId: 'trf_1',
      rideId: 'rd_live_1',
      riderId: 'rider_1',
      status: 'on_hold',
      riderTransferPaise: 12276,
      netPayoutPaise: 12276,
      payoutFeePaise: 0,
      duesOffsetPaise: 1000,
      providerReference: 'trf_ref_1',
    },
    ...overrides,
  };
}

function complianceFixture() {
  return {
    riderId: 'rider_1',
    paymentPolicy: 'standard',
    paymentPolicyLabel: 'FULL',
    rollingPaymentPolicy: 'standard',
    onlineSharePct: 33,
    rollingWindowRides: 7,
    payablePaise: 5000,
    duesPaise: 12345,
    onlineOnlyOverride: false,
    cooldownActive: false,
  };
}

async function mockAdminApi(page: Page) {
  const captured = {
    reassign: [] as Array<{ key: string; body: any }>,
    cancel: [] as Array<{ key: string; body: any }>,
    compliancePatch: [] as Array<{ key: string; body: any }>,
    ledgerAdjust: [] as Array<{ key: string; body: any }>,
    zoneCreate: [] as Array<{ key: string; body: any }>,
    zoneUpdate: [] as Array<{ key: string; body: any; id: string }>,
    rateCardCreate: [] as Array<{ key: string; body: any }>,
    rateCardPatch: [] as Array<{ key: string; body: any; id: string; version: string | null }>,
  };

  let zones: any[] = [{ ...ZONE_A }];
  let rateCards: any[] = [{ ...RATE_CARD_1 }];
  let detail: any = rideDetail();
  let compliance: any = complianceFixture();
  const live = {
    generatedAt: new Date().toISOString(),
    counts: {
      active: 2,
      searching_driver: 0,
      driver_assigned: 0,
      en_route_pickup: 1,
      arrived_pickup: 1,
      in_progress: 0,
      arrived_drop: 0,
      payment_pending: 0,
      waiting: 1,
      staleGps: 1,
      openOffers: 1,
    },
    activeRides: [
      liveRide({ rideId: 'rd_live_1', riderId: 'rider_1', status: 'en_route_pickup' }),
      liveRide({
        rideId: 'rd_live_2',
        riderId: 'rider_2',
        vehicleId: 'veh_2',
        assignmentId: 'asg_2',
        status: 'arrived_pickup',
        statusSince: new Date(Date.now() - 4.5 * 60_000).toISOString(),
        waiting: { running: true, waitedSeconds: 270, waitedMinutes: 4, billableMinutes: 0 },
        pickup: { lat: 17.46, lng: 78.47, pincode: '500032', addressLabel: 'Jubilee Hills' },
        drop: { lat: 17.47, lng: 78.5, pincode: '500033', addressLabel: 'Banjara Hills' },
      }),
    ],
    staleLocationRiderIds: ['rider_2'],
  };

  const dailyReport = {
    date: '2026-12-21',
    currency: 'INR',
    generatedAt: '2026-12-21T12:00:00.000Z',
    providerReport: { rowCount: 1, settledCount: 1, pendingCount: 0, failedCount: 0, reversedCount: 0, grossPaise: 33500, feePaise: 0, netPaise: 33500 },
    rideFinancials: { rideCount: 1, grossChargePaise: 14500, commissionPaise: 1674, platformFeeChargePaise: 300, riderSharePaise: 12276 },
    transfers: { count: 1, paidCount: 1, reversedCount: 0, grossChargePaise: 14500, commissionPaise: 1674, platformFeeChargePaise: 300, riderTransferPaise: 12276, duesOffsetPaise: 1000, platformSharePaise: 2974, netPayoutPaise: 12276, payoutFeePaise: 0 },
    ledger: { entryCount: 2, settlementPayoutPaise: 12276, payoutFeePaise: 0, totalPayoutDebitsPaise: 12276 },
    bankCredits: { count: 1, totalPaise: 33500 },
    variances: [
      { code: 'PROVIDER_GROSS_VS_TRANSFER_NET', label: 'Provider gross vs transfer net', expectedPaise: 33500, actualPaise: 33500, variancePaise: 0, severity: 'high' },
      { code: 'BANK_CREDIT_MISSING', label: 'Bank credit vs provider net', expectedPaise: 33500, actualPaise: 0, variancePaise: -33500, severity: 'high' },
    ],
    rows: [
      {
        date: '2026-12-21',
        rowType: 'transfer',
        providerReference: 'trf_ref_1',
        providerEntryIds: ['pe_1'],
        transferId: 'trf_1',
        rideId: 'rd_live_1',
        riderId: 'rider_1',
        providerGrossPaise: 33500,
        providerFeePaise: 0,
        providerNetPaise: 33500,
        riderTransferPaise: 12276,
        duesOffsetPaise: 1000,
        platformSharePaise: 2974,
        grossChargePaise: 14500,
        commissionPaise: 1674,
        platformFeeChargePaise: 300,
        netPayoutPaise: 12276,
        payoutFeePaise: 0,
        ledgerSettlementPayoutPaise: 12276,
        ledgerPayoutFeePaise: 0,
        bankCreditPaise: 0,
        exceptionTypes: ['BANK_CREDIT_MISSING'],
      },
    ],
    exceptions: [
      {
        exceptionId: 'daily_exc_1',
        type: 'BANK_CREDIT_MISSING',
        severity: 'high',
        date: '2026-12-21',
        transferId: 'trf_1',
        rideId: 'rd_live_1',
        expectedPaise: 33500,
        actualPaise: 0,
        message: 'No bank credit matched this provider payout',
        createdAt: '2026-12-21T12:00:00.000Z',
      },
    ],
    exceptionCount: 1,
    unexplainedVariancePaise: 33500,
    matched: false,
  };
  const dailyExceptions = [
    {
      exceptionId: 'daily_exc_1',
      type: 'BANK_CREDIT_MISSING',
      severity: 'high',
      date: '2026-12-21',
      transferId: 'trf_1',
      rideId: 'rd_live_1',
      expectedPaise: 33500,
      actualPaise: 0,
      message: 'No bank credit matched this provider payout',
      createdAt: '2026-12-21T12:00:00.000Z',
    },
  ];
  const transferExceptions = [
    {
      exceptionId: 'trf_exc_1',
      type: 'LEDGER_PAYOUT_MISSING',
      severity: 'medium',
      transferId: 'trf_2',
      rideId: 'rd_live_2',
      expectedPaise: 9800,
      actualPaise: 0,
      message: 'Settlement payout ledger entry missing for paid transfer',
      createdAt: '2026-12-21T11:30:00.000Z',
    },
  ];
  const transfers = [
    {
      transferId: 'trf_1',
      rideId: 'rd_live_1',
      riderId: 'rider_1',
      paymentMode: 'online',
      payoutSpeed: 'standard',
      status: 'failed',
      riderTransferPaise: 12276,
      netPayoutPaise: 12276,
      payoutFeePaise: 0,
      duesOffsetPaise: 1000,
      providerReference: 'trf_ref_1',
    },
  ];

  await page.route('**/socket.io/**', (route) => route.abort());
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
    const key = String(request.headers()['idempotency-key'] ?? '');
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

    if (path.endsWith('/auth/refresh')) return fulfill({ accessToken: syntheticToken() });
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

    if (path.endsWith('/admin/rides/live') && method === 'GET') return fulfill(live);
    if (path.endsWith('/admin/rides/rd_live_1') && method === 'GET') return fulfill(detail);
    if (path.endsWith('/admin/rides/rd_live_1/reassign') && method === 'POST') {
      captured.reassign.push({ key, body });
      return fulfill({ rideId: 'rd_live_1', status: 'searching_driver', ok: true });
    }
    if (path.endsWith('/admin/rides/rd_live_1/cancel') && method === 'POST') {
      captured.cancel.push({ key, body });
      detail = {
        ...detail,
        ride: { ...detail.ride, status: 'cancelled_by_ops', cancelledAt: '2026-12-21T12:05:00.000Z' },
        financial: {
          ...detail.financial,
          cancellation: { cancelledBy: 'ops', reasonCode: body.reasonCode, feePaise: 0, refundDuePaise: 14500 },
        },
      };
      return fulfill({
        ride: detail.ride,
        cancelledBy: 'ops',
        feePaise: 0,
        refundDuePaise: 14500,
        driverPenalty: { penaltyId: 'pen_1', type: 'no_show', amountPaise: 5000, status: 'applied' },
      });
    }

    if (path.endsWith('/admin/rides/riders/rider_1/compliance') && method === 'GET') return fulfill(compliance);
    if (path.endsWith('/admin/rides/riders/rider_1/compliance') && method === 'PATCH') {
      captured.compliancePatch.push({ key, body });
      compliance = {
        ...compliance,
        ...(body.clearOverrides ? { slabOverrideRateBps: undefined, onlineOnlyOverride: false } : {}),
        ...(body.slabOverrideRateBps !== undefined ? { slabOverrideRateBps: body.slabOverrideRateBps } : {}),
        ...(body.onlineOnlyOverride !== undefined ? { onlineOnlyOverride: body.onlineOnlyOverride } : {}),
        ...(body.clearDuesCaps ? { duesCaps: undefined } : {}),
        ...(body.duesCaps !== undefined ? { duesCaps: body.duesCaps } : {}),
        ...(body.clearCooldown ? { cooldownUntil: undefined, cooldownActive: false } : {}),
        ...(body.cooldownUntil !== undefined ? { cooldownUntil: body.cooldownUntil } : {}),
        reason: body.reason,
        updatedAt: '2026-12-21T12:10:00.000Z',
      };
      return fulfill(compliance);
    }
    if (path.endsWith('/admin/rides/riders/rider_1/ledger-adjustments') && method === 'POST') {
      captured.ledgerAdjust.push({ key, body });
      return fulfill(
        {
          entryId: 'le_adjust_1',
          riderId: 'rider_1',
          type: body.type,
          amountPaise: body.amountPaise,
          balanceAfterPaise: 10000 + Number(body.amountPaise),
          description: body.reason,
          occurredAt: '2026-12-21T12:12:00.000Z',
        },
        201,
      );
    }
    if (path.endsWith('/admin/rides/riders/rider_1/linked-account') && method === 'GET') {
      return fulfill({
        riderId: 'rider_1',
        status: 'active',
        kycStatus: 'verified',
        payoutReady: true,
        blockers: [],
        method: 'bank',
        destinationMasked: '******1234',
        accountHolderNameMasked: 'A*** R***',
        provider: 'dev-payout',
        live: false,
        devMode: true,
        disclosure: 'Dev payout adapter: masked test data only.',
      });
    }

    if (path.endsWith('/admin/rides/settlements/daily') && method === 'GET') return fulfill(dailyReport);
    if (path.endsWith('/admin/rides/settlements/daily/exceptions') && method === 'GET') return fulfill(dailyExceptions);
    if (path.endsWith('/admin/rides/settlements/exceptions') && method === 'GET') return fulfill(transferExceptions);
    if (path.endsWith('/admin/rides/settlements') && method === 'GET') return fulfill(transfers);
    if (path.endsWith('/admin/rides/settlements/daily/csv') && method === 'GET') {
      return fulfill({ filename: 'rides-settlement-reconciliation-2026-12-21.csv', contentType: 'text/csv', date: '2026-12-21', rowCount: 1, csv: 'a,b\n1,2\n', totals: {} });
    }

    if (path.endsWith('/admin/rides/zones') && method === 'GET') return fulfill(zones);
    if (path.endsWith('/admin/rides/zones') && method === 'POST') {
      captured.zoneCreate.push({ key, body });
      const created = { zoneId: 'zone_new', ...body, createdAt: '2026-12-21T12:15:00.000Z', updatedAt: '2026-12-21T12:15:00.000Z' };
      zones = [created, ...zones];
      return fulfill(created, 201);
    }
    const zoneMatch = path.match(/\/admin\/rides\/zones\/([^/]+)$/);
    if (zoneMatch && method === 'PATCH') {
      const id = decodeURIComponent(zoneMatch[1]);
      captured.zoneUpdate.push({ key, body, id });
      zones = zones.map((zone) => (zone.zoneId === id ? { ...zone, ...body, updatedAt: '2026-12-21T12:16:00.000Z' } : zone));
      return fulfill(zones.find((zone) => zone.zoneId === id));
    }

    if (path.endsWith('/admin/rides/rate-cards') && method === 'GET') return fulfill(rateCards);
    if (path.endsWith('/admin/rides/rate-cards') && method === 'POST') {
      captured.rateCardCreate.push({ key, body });
      const created = {
        rateCardId: body.rateCardId || 'rc_new',
        version: body.rateCardId ? 3 : 1,
        ...body,
        currency: 'INR',
        createdAt: '2026-12-21T12:17:00.000Z',
      };
      rateCards = [created, ...rateCards];
      return fulfill(created, 201);
    }
    const cardMatch = path.match(/\/admin\/rides\/rate-cards\/([^/]+)$/);
    if (cardMatch && method === 'PATCH') {
      const id = decodeURIComponent(cardMatch[1]);
      const version = url.searchParams.get('version');
      captured.rateCardPatch.push({ key, body, id, version });
      rateCards = rateCards.map((card) =>
        card.rateCardId === id && (!version || String(card.version) === version)
          ? { ...card, ...body }
          : card,
      );
      return fulfill(rateCards.find((card) => card.rateCardId === id && (!version || String(card.version) === version)));
    }

    if (path.endsWith('/admin/rides/pass/config') && method === 'GET') return fulfill(PASS_CONFIG);

    return fulfill({});
  });

  return { captured, getState: () => ({ zones, rateCards, detail, compliance }) };
}

async function seedAdminSession(page: Page) {
  await page.addInitScript(
    ({ user }) => {
      localStorage.setItem('wh-staff-user', JSON.stringify(user));
      localStorage.setItem('wh-staff-perms', JSON.stringify(['*']));
    },
    { user: ADMIN_USER },
  );
}

test.describe('rides admin/ops console (Phase 7.3)', () => {
  test('live ops with SLA/stale GPS + map, fare/ledger detail, reassign/cancel and rider dues/cap override', async ({
    page,
  }) => {
    await seedAdminSession(page);
    const api = await mockAdminApi(page);
    await page.goto('/admin/rides/ops', { waitUntil: 'domcontentloaded' });

    await expect(page.getByRole('heading', { name: 'Rides live ops' })).toBeVisible({ timeout: 20_000 });
    await expect(page.getByTestId('rides-ops-row-rd_live_1')).toContainText('rd_live_1');
    await expect(page.getByTestId('rides-ops-row-rd_live_2')).toContainText('rd_live_2');
    await expect(page.getByTestId('rides-ops-count-sla-breached')).toContainText('1');
    await expect(page.getByTestId('rides-ops-sla-rd_live_1')).toHaveAttribute('data-state', 'breach');
    await expect(page.getByTestId('rides-ops-sla-rd_live_2')).toHaveAttribute('data-state', 'warn');
    await expect(page.getByTestId('rides-ops-stale-rd_live_2')).toContainText('Stale GPS');
    await expect(page.getByTestId('rides-ops-stale')).toContainText('rider_2');

    // Honest map preview uses server pickup/drop coordinates only.
    await expect(page.getByTestId('rides-ops-map')).toContainText('No live driver GPS feed is connected');
    await expect(page.getByTestId('rides-ops-map-point-rd_live_1-pickup')).toBeVisible();
    await expect(page.getByTestId('rides-ops-map-point-rd_live_1-drop')).toBeVisible();
    await expect(page.getByTestId('rides-ops-map-point-rd_live_2-pickup')).toBeVisible();

    // Detail panel: financial snapshot, fare breakdown, ledger entries and timeline.
    await page.getByTestId('rides-ops-open-rd_live_1').click();
    await expect(page.getByTestId('rides-ops-detail')).toBeVisible();
    await expect(page.getByTestId('rides-ops-detail')).toContainText('en_route_pickup');
    await expect(page.getByTestId('rides-ops-financial')).toContainText('145.00');
    await expect(page.getByTestId('rides-ops-financial')).toContainText('139.50');
    await expect(page.getByTestId('rides-ops-fare-breakdown')).toContainText('Base fare');
    await expect(page.getByTestId('rides-ops-fare-breakdown')).toContainText('Total customer charge');
    await expect(page.getByTestId('rides-ops-ledger-entry')).toHaveCount(2);
    await expect(page.getByTestId('rides-ops-ledger')).toContainText('ride_fare');
    await expect(page.getByTestId('rides-ops-ledger')).toContainText('+₹139.50');
    await expect(page.getByTestId('rides-ops-ledger')).toContainText('commission');
    await expect(page.getByTestId('rides-ops-ledger')).toContainText('-₹16.74');
    await expect(page.getByTestId('rides-ops-settlement')).toContainText('trf_1');

    // Reassign with audit reason + Idempotency-Key.
    await page.getByTestId('rides-ops-reassign-reason').fill('Driver stalled en route');
    await page.getByTestId('rides-ops-reassign-note').fill('Ops approved swap');
    await page.getByTestId('rides-ops-reassign-submit').click();
    await expect.poll(() => api.captured.reassign.length).toBe(1);
    expect(api.captured.reassign[0].key).toMatch(/^rides-reassign-/);
    expect(api.captured.reassign[0].body).toEqual({
      reason: 'Driver stalled en route',
      note: 'Ops approved swap',
    });
    await expect(page.getByTestId('rides-ops-notice')).toContainText('Audit reason recorded');

    // Ops cancel with audited reason + note + Idempotency-Key.
    await page.getByTestId('rides-ops-cancel-note').fill('Customer waited 15 min');
    await page.getByTestId('rides-ops-cancel-submit').click();
    await expect.poll(() => api.captured.cancel.length).toBe(1);
    expect(api.captured.cancel[0].key).toMatch(/^rides-cancel-/);
    expect(api.captured.cancel[0].body).toEqual({
      reasonCode: 'driver_no_show',
      note: 'Customer waited 15 min',
    });
    await expect(page.getByTestId('rides-ops-notice')).toContainText('Ops cancelled rd_live_1');
    await expect(page.getByTestId('rides-ops-notice')).toContainText('Refund due ₹145.00');
    await expect(page.getByTestId('rides-ops-notice')).toContainText('pen_1');
    await expect(page.getByTestId('rides-ops-cancel-form')).toHaveCount(0);

    // Rider dues/cap override panel pre-fills the selected ride driver.
    await expect(page.getByTestId('rider-compliance-rider-input')).toHaveValue('rider_1');
    await page.getByTestId('rider-compliance-load').click();
    await expect(page.getByTestId('rider-compliance-result')).toBeVisible();
    await expect(page.getByTestId('rider-compliance-dues')).toContainText('₹123.45');
    await expect(page.getByTestId('rider-compliance-dues')).toContainText('₹50.00');
    await expect(page.getByTestId('rider-compliance-linked')).toContainText('payoutReady yes');
    await expect(page.getByTestId('rider-compliance-result')).toContainText('******1234');

    await page.getByTestId('rider-compliance-dues-soft').fill('20');
    await page.getByTestId('rider-compliance-dues-hard').fill('40');
    await page.getByTestId('rider-compliance-reason').fill('Dues cap ops review');
    await page.getByTestId('rider-compliance-submit').click();
    await expect.poll(() => api.captured.compliancePatch.length).toBe(1);
    expect(api.captured.compliancePatch[0].key).toMatch(/^rides-compliance-/);
    expect(api.captured.compliancePatch[0].body).toEqual({
      reason: 'Dues cap ops review',
      duesCaps: { softPaise: 2000, hardPaise: 4000 },
    });
    await expect(page.getByTestId('rider-compliance-overrides')).toContainText('Slab none');
    await expect(page.getByTestId('rider-compliance-result')).toContainText('soft ₹20.00 / hard ₹40.00');
    await expect(page.getByTestId('rider-compliance-notice')).toContainText('Compliance updated');

    // Append-only ledger adjustment.
    await page.getByTestId('rider-ledger-adjust-amount').fill('50');
    await page.getByTestId('rider-ledger-adjust-reason').fill('Peak hour incentive');
    await page.getByTestId('rider-ledger-adjust-submit').click();
    await expect.poll(() => api.captured.ledgerAdjust.length).toBe(1);
    expect(api.captured.ledgerAdjust[0].key).toMatch(/^rides-ledger-adjust-/);
    expect(api.captured.ledgerAdjust[0].body).toEqual({
      type: 'incentive',
      amountPaise: 5000,
      reason: 'Peak hour incentive',
    });
    await expect(page.getByTestId('rider-ledger-adjust-result')).toContainText('le_adjust_1');
    await expect(page.getByTestId('rider-ledger-adjust-result')).toContainText('50.00');
  });

  test('settlement exceptions dashboard shows daily and transfer exception queues plus transfers', async ({
    page,
  }) => {
    await seedAdminSession(page);
    await mockAdminApi(page);
    await page.goto('/admin/rides/settlements', { waitUntil: 'domcontentloaded' });

    await expect(page.getByRole('heading', { name: 'Rides settlements' })).toBeVisible({ timeout: 20_000 });
    await expect(page.getByTestId('rides-settlements-status')).toContainText('variance');
    await expect(page.getByTestId('rides-settlements-variances')).toContainText('PROVIDER_GROSS_VS_TRANSFER_NET');
    await expect(page.getByTestId('rides-settlements-exceptions')).toContainText('BANK_CREDIT_MISSING');
    await expect(page.getByTestId('rides-settlements-transfer-exceptions')).toContainText(
      'LEDGER_PAYOUT_MISSING',
    );
    await expect(page.getByTestId('rides-settlements-transfer-exceptions')).toContainText('trf_2');
    await expect(page.getByTestId('rides-settlements-transfer-exception-row')).toHaveCount(1);
    await expect(page.getByTestId('rides-settlements-transfers')).toContainText('trf_1');
    await expect(page.getByTestId('rides-settlements-transfers')).toContainText('rider_1');
    await expect(page.getByTestId('rides-settlements-transfers')).toContainText('failed');
    await expect(page.getByTestId('rides-settlements-transfer-row')).toHaveCount(1);
  });

  test('zone, rate-card and pass config screens call audited config APIs and show env-managed pass config', async ({
    page,
  }) => {
    await seedAdminSession(page);
    const api = await mockAdminApi(page);

    // Zones list + create + update.
    await page.goto('/admin/rides/zones', { waitUntil: 'domcontentloaded' });
    await expect(page.getByRole('heading', { name: 'Rides zones' })).toBeVisible({ timeout: 20_000 });
    await expect(page.getByTestId('rides-zone-row-zone_a')).toContainText('Hyderabad Central');
    await page.getByTestId('rides-zones-new').click();
    await page.getByTestId('rides-zone-name').fill('Zone B');
    await page.getByTestId('rides-zone-city').fill('Hyderabad');
    await page.getByTestId('rides-zone-pincodes').fill('500032, 500033');
    await page.getByTestId('rides-zone-max-road-km').fill('45');
    await page.getByTestId('rides-zone-submit').click();
    await expect.poll(() => api.captured.zoneCreate.length).toBe(1);
    expect(api.captured.zoneCreate[0].key).toMatch(/^rides-zone-create-/);
    expect(api.captured.zoneCreate[0].body).toEqual({
      name: 'Zone B',
      city: 'Hyderabad',
      tier: 'tier_1',
      pincodes: ['500032', '500033'],
      enabledVehicleClasses: ['BIKE', 'AUTO'],
      paymentMethods: ['online', 'company_qr'],
      maxRoadKm: 45,
      fallbackDistanceAllowed: false,
      active: true,
    });
    await expect(page.getByTestId('rides-zones-notice')).toContainText('Created zone zone_new');
    await expect(page.getByTestId('rides-zone-row-zone_new')).toContainText('Zone B');

    await page.getByTestId('rides-zone-edit-zone_a').click();
    await expect(page.getByTestId('rides-zone-name')).toHaveValue('Hyderabad Central');
    await page.getByTestId('rides-zone-name').fill('Hyderabad Central Updated');
    await page.getByTestId('rides-zone-submit').click();
    await expect.poll(() => api.captured.zoneUpdate.length).toBe(1);
    expect(api.captured.zoneUpdate[0].key).toMatch(/^rides-zone-update-/);
    expect(api.captured.zoneUpdate[0].body).toMatchObject({
      name: 'Hyderabad Central Updated',
      pincodes: ['500081', '500032'],
      enabledVehicleClasses: ['BIKE', 'AUTO'],
      paymentMethods: ['online', 'company_qr'],
      maxRoadKm: 60,
      launchConfig: { launchMode: 'disabled' },
      active: true,
    });
    await expect(page.getByTestId('rides-zone-row-zone_a')).toContainText('Hyderabad Central Updated');

    // Rate cards list + new card (rupee -> paise) + lifecycle toggle.
    await page.goto('/admin/rides/rate-cards', { waitUntil: 'domcontentloaded' });
    await expect(page.getByRole('heading', { name: 'Rides rate cards' })).toBeVisible({ timeout: 20_000 });
    await expect(page.getByTestId('rides-ratecard-row-rc_1-v2')).toContainText('BIKE');
    await page.getByTestId('rides-ratecard-zone-id').fill('zone_a');
    await page.getByTestId('rides-ratecard-base-fare').fill('35');
    await page.getByTestId('rides-ratecard-min-fare').fill('50');
    await page.getByTestId('rides-ratecard-included-km').fill('2');
    await page.getByTestId('rides-ratecard-per-km').fill('13.5');
    await page.getByTestId('rides-ratecard-per-min').fill('1.5');
    await page.getByTestId('rides-ratecard-waiting-free').fill('5');
    await page.getByTestId('rides-ratecard-waiting-per-min').fill('2');
    await page.getByTestId('rides-ratecard-free-pickup-km').fill('2');
    await page.getByTestId('rides-ratecard-pickup-per-km').fill('8');
    await page.getByTestId('rides-ratecard-platform-fee').fill('3');
    await page.getByTestId('rides-ratecard-tax-pct').fill('5');
    await page.getByTestId('rides-ratecard-submit').click();
    await expect.poll(() => api.captured.rateCardCreate.length).toBe(1);
    expect(api.captured.rateCardCreate[0].key).toMatch(/^rides-rate-card-/);
    expect(api.captured.rateCardCreate[0].body).toEqual({
      baseFarePaise: 3500,
      perKmPaise: 1350,
      minFarePaise: 5000,
      active: true,
      zoneId: 'zone_a',
      vehicleClass: 'BIKE',
      perMinPaise: 150,
      includedKm: 2,
      waitingFreeMinutes: 5,
      waitingPerMinPaise: 200,
      freePickupKm: 2,
      pickupPerKmPaise: 800,
      platformFeePaise: 300,
      taxPct: 5,
    });
    await expect(page.getByTestId('rides-rate-cards-notice')).toContainText('Saved rate card rc_new');
    await expect(page.getByTestId('rides-ratecard-row-rc_new-v1')).toBeVisible();

    await page.getByTestId('rides-ratecard-toggle-rc_1-v2').click();
    await expect.poll(() => api.captured.rateCardPatch.length).toBe(1);
    expect(api.captured.rateCardPatch[0]).toMatchObject({
      id: 'rc_1',
      version: '2',
      body: { active: false },
    });
    expect(api.captured.rateCardPatch[0].key).toMatch(/^rides-rate-card-lifecycle-/);
    await expect(page.getByTestId('rides-rate-cards-notice')).toContainText('now inactive');

    // Pass config screen (environment-managed read-only).
    await page.goto('/admin/rides/pass', { waitUntil: 'domcontentloaded' });
    await expect(page.getByRole('heading', { name: 'Rides pass config' })).toBeVisible({ timeout: 20_000 });
    await expect(page.getByTestId('rides-pass-config-banner')).toContainText('read-only');
    await expect(page.getByTestId('rides-pass-config-banner')).toContainText('RIDES_PASS_ENABLED: enabled');
    await expect(page.getByTestId('rides-pass-plan-pricePaise')).toContainText('₹99.00');
    await expect(page.getByTestId('rides-pass-plan-feeWaivedRidesPerMonth')).toContainText('40');
    await expect(page.getByTestId('rides-pass-config-defaults')).toContainText('pricePaise');
    await expect(page.getByTestId('rides-pass-env-pricePaise')).toContainText('RIDE_PASS_PRICE_PAISE');
    await expect(page.getByTestId('rides-pass-config-bounds')).toContainText('surgeCapBps');
    await expect(page.getByTestId('rides-pass-plan-disclosure')).toContainText('snapshotted');
  });
});
