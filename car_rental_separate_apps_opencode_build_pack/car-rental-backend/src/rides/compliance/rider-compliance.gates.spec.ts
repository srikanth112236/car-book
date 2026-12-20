import { UnprocessableEntityException } from '@nestjs/common';
import { evaluateRideRiderEligibility, type RideEligibilityCandidate, type RideEligibilityContext } from '../dispatch/ride-eligibility';
import { buildRideOfferSnapshot } from '../dispatch/ride-dispatch.rules';
import { RideAcceptService } from '../dispatch/ride-accept.service';
import { RideRiderLockService } from '../dispatch/ride-lock.service';
import { createInMemoryModel } from '../rides/ride-test.models';

const NOW = new Date('2026-12-20T06:30:00.000Z');

function eligibilityContext(overrides: Partial<RideEligibilityContext> = {}): RideEligibilityContext {
  return {
    rideId: 'rd_1',
    companyId: 'comp_a',
    zoneId: 'zone_a',
    vehicleClass: 'CAB_MINI',
    paymentMode: 'cash',
    zoneActive: true,
    zoneEnabledVehicleClasses: ['BIKE', 'AUTO', 'CAB_MINI', 'CAB_PRIME', 'CAB_SUV'],
    zonePermitFlags: { bikeTaxi: true, auto: true, cab: true },
    requiresAc: true,
    wave: 1,
    startAt: NOW.toISOString(),
    ...overrides,
  };
}

function eligibilityCandidate(overrides: Partial<RideEligibilityCandidate> = {}): RideEligibilityCandidate {
  return {
    rider: {
      riderId: 'rider_1',
      companyId: 'comp_a',
      status: 'active',
      kycStatus: 'approved',
      documentsVerified: true,
    },
    availability: {
      status: 'ONLINE',
      acceptingJobs: true,
      lastHeartbeatAt: new Date(NOW.getTime() - 10_000).toISOString(),
    },
    location: {
      lat: 17.44,
      lng: 78.44,
      accuracyM: 30,
      capturedAt: new Date(NOW.getTime() - 5_000).toISOString(),
      mocked: false,
      spoofed: false,
    },
    vehicle: {
      vehicleId: 'veh_1',
      companyId: 'comp_a',
      active: true,
      vehicleClass: 'CAB_MINI',
      seats: 4,
      isAC: true,
      documentsVerified: true,
    },
    earningsModel: 'commission',
    commissionModeActive: true,
    compliance: { paymentPolicy: 'standard', duesPaise: 0 },
    activeRideCount: 0,
    distanceToPickupKm: 1.2,
    etaToPickupMin: 4,
    ...overrides,
  };
}

function rideDoc(overrides: Record<string, any> = {}) {
  return {
    rideId: 'rd_1',
    companyId: 'comp_a',
    customerId: 'cust_1',
    zoneId: 'zone_a',
    vehicleClass: 'BIKE',
    paymentMode: 'cash',
    status: 'searching_driver',
    pickup: { lat: 17.44, lng: 78.44 },
    drop: { lat: 17.45, lng: 78.46 },
    distanceKm: 6,
    durationMin: 10,
    approximate: false,
    fareSnapshot: { fareSubtotalPaise: 6600, totalChargePaise: 6900, currency: 'INR' },
    assignment: {},
    dispatch: { startedAt: NOW, wave: 1, offersIssued: 1 },
    timeline: [{ status: 'searching_driver', at: NOW.toISOString(), actor: { type: 'customer', id: 'cust_1' } }],
    events: [{ seq: 1, rideId: 'rd_1', type: 'ride.created', data: {}, sentAt: NOW.toISOString() }],
    version: 1,
    eventSequence: 1,
    ...overrides,
  };
}

function offerDoc(overrides: Record<string, any> = {}) {
  return {
    offerId: 'ro_1',
    companyId: 'comp_a',
    rideId: 'rd_1',
    riderId: 'rider_1',
    vehicleId: 'veh_1',
    score: 82,
    scoreBreakdown: { score: 82 },
    wave: 1,
    expiresAt: new Date(NOW.getTime() + 15000),
    sentAt: NOW,
    status: 'sent',
    offerSnapshot: {
      vehicleClass: 'BIKE',
      paymentMode: 'online',
      netEarningsPaise: 5610,
      fareSubtotalPaise: 6600,
    },
    version: 0,
    ...overrides,
  };
}

function buildAcceptHarness() {
  const offers = createInMemoryModel({ name: 'ride_offers', unique: [{ fields: ['offerId'] }] });
  const assignments = createInMemoryModel({
    name: 'ride_assignments',
    unique: [
      { fields: ['assignmentId'] },
      { fields: ['rideId'], partialFilterExpression: { isActive: true } },
      { fields: ['riderId'], partialFilterExpression: { isActive: true } },
      { fields: ['vehicleId'], partialFilterExpression: { isActive: true } },
    ],
  });
  const rides = createInMemoryModel({ name: 'rides', unique: [{ fields: ['rideId'] }] });
  const availabilities = createInMemoryModel({ name: 'rideravailability' });
  const riders = createInMemoryModel({ name: 'riders' });
  const vehicles = createInMemoryModel({ name: 'ridervehicles' });
  const compliance = createInMemoryModel({
    name: 'rider_compliance_states',
    unique: [{ fields: ['companyId', 'riderId'] }],
  });
  const locks = new RideRiderLockService(undefined);
  const audit = { write: jest.fn(async (_entry?: any) => undefined) };
  const outbox = { enqueue: jest.fn(async () => undefined) };
  const service = new RideAcceptService(
    offers.model,
    assignments.model,
    rides.model,
    locks,
    audit as any,
    outbox as any,
    availabilities.model,
    riders.model,
    vehicles.model,
    compliance.model,
  );
  return { service, offers, assignments, rides, availabilities, riders, vehicles, compliance, audit, outbox };
}

async function seedAccept(
  h: ReturnType<typeof buildAcceptHarness>,
  complianceOverrides: Record<string, any> = {},
  rideOverrides: Record<string, any> = {},
) {
  await h.rides.model.create(rideDoc(rideOverrides));
  await h.offers.model.create(offerDoc({ offerId: 'ro_1', rideId: 'rd_1' }));
  await h.availabilities.model.create({
    riderId: 'rider_1',
    companyId: 'comp_a',
    status: 'ONLINE',
    acceptingJobs: true,
    lastHeartbeatAt: NOW,
    version: 0,
  });
  await h.riders.model.create({
    riderId: 'rider_1',
    companyId: 'comp_a',
    fullName: 'Ravi Kumar',
    phone: '9876543210',
    rating: 4.8,
    activeVehicleId: 'veh_1',
  });
  await h.vehicles.model.create({
    vehicleId: 'veh_1',
    riderId: 'rider_1',
    companyId: 'comp_a',
    registrationNumber: 'TS09AB1234',
    model: 'Pulsar',
    status: 'active',
  });
  await h.compliance.model.create({
    companyId: 'comp_a',
    riderId: 'rider_1',
    paymentPolicy: 'standard',
    duesPaise: 0,
    onlineOnlyOverride: false,
    ...complianceOverrides,
  });
}

function errorResponse(error: any): any {
  return error?.getResponse?.() ?? {};
}

describe('rider compliance eligibility at offer and accept time (Phase 3.4)', () => {
  it('applies FULL/ONLINE_ONLY, overrides/abuse lock, cooldown and class caps in the dispatch eligibility gate', () => {
    // FULL/standard allows cash.
    expect(evaluateRideRiderEligibility(eligibilityCandidate(), eligibilityContext({ paymentMode: 'cash' }), { now: NOW }).eligible).toBe(true);
    // ONLINE_ONLY blocks cash but allows online.
    const onlineOnlyCash = evaluateRideRiderEligibility(
      eligibilityCandidate({ compliance: { paymentPolicy: 'ONLINE_ONLY', duesPaise: 0 } }),
      eligibilityContext({ paymentMode: 'cash' }),
      { now: NOW },
    );
    expect(onlineOnlyCash.reasonCodes).toContain('ONLINE_ONLY_CASH_BLOCKED');
    expect(
      evaluateRideRiderEligibility(
        eligibilityCandidate({ compliance: { paymentPolicy: 'online_only', duesPaise: 0 } }),
        eligibilityContext({ paymentMode: 'online' }),
        { now: NOW },
      ).eligible,
    ).toBe(true);
    // Explicit override or slab/abuse lock forces ONLINE_ONLY even when stored policy is standard/FULL.
    for (const compliance of [
      { paymentPolicy: 'standard', onlineOnlyOverride: true, duesPaise: 0 },
      { paymentPolicy: 'FULL', slabOverrideRateBps: 1500, duesPaise: 0 },
    ]) {
      expect(
        evaluateRideRiderEligibility(
          eligibilityCandidate({ compliance }),
          eligibilityContext({ paymentMode: 'cash' }),
          { now: NOW },
        ).reasonCodes,
      ).toContain('ONLINE_ONLY_CASH_BLOCKED');
    }
    // Compliance cooldown blocks until expiry; expired cooldown is ignored.
    expect(
      evaluateRideRiderEligibility(
        eligibilityCandidate({
          compliance: { paymentPolicy: 'standard', duesPaise: 0, cooldownUntil: new Date(NOW.getTime() + 60_000) },
        }),
        eligibilityContext({ paymentMode: 'online' }),
        { now: NOW },
      ).reasonCodes,
    ).toContain('COOLDOWN_ACTIVE');
    expect(
      evaluateRideRiderEligibility(
        eligibilityCandidate({
          compliance: { paymentPolicy: 'standard', duesPaise: 0, cooldownUntil: new Date(NOW.getTime() - 60_000) },
        }),
        eligibilityContext({ paymentMode: 'online' }),
        { now: NOW },
      ).eligible,
    ).toBe(true);
    // Per-class caps + validated override; soft warns, hard blocks.
    const soft = evaluateRideRiderEligibility(
      eligibilityCandidate({
        vehicle: { ...eligibilityCandidate().vehicle, vehicleClass: 'BIKE', seats: 1, isAC: false },
        compliance: { paymentPolicy: 'standard', duesPaise: 10000 },
      }),
      eligibilityContext({ vehicleClass: 'BIKE', requiresAc: false, paymentMode: 'online' }),
      { now: NOW },
    );
    expect(soft.eligible).toBe(true);
    expect(soft.warnings[0]).toContain('10000');
    expect(
      evaluateRideRiderEligibility(
        eligibilityCandidate({
          vehicle: { ...eligibilityCandidate().vehicle, vehicleClass: 'BIKE', seats: 1, isAC: false },
          compliance: { paymentPolicy: 'standard', duesPaise: 15000 },
        }),
        eligibilityContext({ vehicleClass: 'BIKE', requiresAc: false, paymentMode: 'online' }),
        { now: NOW },
      ).reasonCodes,
    ).toContain('DUES_HARD_CAP_EXCEEDED');
    expect(
      evaluateRideRiderEligibility(
        eligibilityCandidate({
          compliance: { paymentPolicy: 'standard', duesPaise: 7000, caps: { softPaise: 5000, hardPaise: 6500 } },
        }),
        eligibilityContext({ paymentMode: 'online' }),
        { now: NOW },
      ).reasonCodes,
    ).toContain('DUES_HARD_CAP_EXCEEDED');
  });

  it('applies the compliance slab override to the upfront offer commission preview', () => {
    const base = buildRideOfferSnapshot({
      vehicleClass: 'BIKE',
      pickup: { areaLabel: 'Pickup' },
      drop: { areaLabel: 'Drop' },
      pickupDistanceKm: 1.2,
      roadKm: 6,
      estimatedDurationMin: 12,
      paymentMode: 'online',
      fareSubtotalPaise: 6600,
      platformFeeChargePaise: 300,
      pickupCompensationPaise: 0,
      todayRideNumber: 11,
    });
    expect(base).toMatchObject({
      commissionPaise: 792,
      netEarningsPaise: 5808,
      slabPreview: { rateBps: 1200, slabLabel: 'slab_2_11-20' },
    });
    const overridden = buildRideOfferSnapshot({
      vehicleClass: 'BIKE',
      pickup: { areaLabel: 'Pickup' },
      drop: { areaLabel: 'Drop' },
      pickupDistanceKm: 1.2,
      roadKm: 6,
      estimatedDurationMin: 12,
      paymentMode: 'online',
      fareSubtotalPaise: 6600,
      platformFeeChargePaise: 300,
      pickupCompensationPaise: 0,
      todayRideNumber: 11,
      commissionRateOverrideBps: 1500,
    });
    expect(overridden).toMatchObject({
      commissionPaise: 990,
      netEarningsPaise: 5610,
      slabPreview: {
        rateBps: 1500,
        commissionPaise: 990,
        slabOverrideApplied: true,
        slabLabel: 'override_1500bps',
      },
    });
  });

  it('re-evaluates compliance on accept and blocks cash/cap/cooldown offers without side effects', async () => {
    const cases: Array<{
      label: string;
      compliance: Record<string, any>;
      ride?: Record<string, any>;
      expectedCode: string;
    }> = [
      {
        label: 'ONLINE_ONLY cash',
        compliance: { paymentPolicy: 'online_only', duesPaise: 0 },
        ride: { paymentMode: 'cash' },
        expectedCode: 'ONLINE_ONLY_CASH_BLOCKED',
      },
      {
        label: 'onlineOnlyOverride cash',
        compliance: { paymentPolicy: 'standard', onlineOnlyOverride: true, duesPaise: 0 },
        ride: { paymentMode: 'cash' },
        expectedCode: 'ONLINE_ONLY_CASH_BLOCKED',
      },
      {
        label: 'slab abuse override cash',
        compliance: { paymentPolicy: 'standard', slabOverrideRateBps: 1500, duesPaise: 0 },
        ride: { paymentMode: 'cash' },
        expectedCode: 'ONLINE_ONLY_CASH_BLOCKED',
      },
      {
        label: 'active compliance cooldown',
        compliance: { paymentPolicy: 'standard', duesPaise: 0, cooldownUntil: new Date(NOW.getTime() + 60_000) },
        ride: { paymentMode: 'online' },
        expectedCode: 'COOLDOWN_ACTIVE',
      },
      {
        label: 'dues hard cap',
        compliance: { paymentPolicy: 'standard', duesPaise: 15000 },
        ride: { paymentMode: 'online' },
        expectedCode: 'DUES_HARD_CAP_EXCEEDED',
      },
    ];
    for (const testCase of cases) {
      const h = buildAcceptHarness();
      await seedAccept(h, testCase.compliance, testCase.ride);
      const error = await h.service
        .acceptOffer({ companyId: 'comp_a', riderId: 'rider_1', offerId: 'ro_1', now: NOW, env: {} })
        .catch((err) => err);
      expect({ label: testCase.label, type: error instanceof UnprocessableEntityException }).toEqual({
        label: testCase.label,
        type: true,
      });
      expect(errorResponse(error)).toMatchObject({
        code: 'RIDE_RIDER_NOT_ELIGIBLE',
        reasonCode: testCase.expectedCode,
      });
      expect(errorResponse(error).reasonCodes).toContain(testCase.expectedCode);
      expect(h.assignments.rows).toHaveLength(0);
      expect(h.offers.rows[0].status).toBe('sent');
      expect(h.rides.rows[0].status).toBe('searching_driver');
      expect(h.availabilities.rows[0].status).toBe('ONLINE');
      expect(h.availabilities.rows[0].activeJobId).toBeUndefined();
    }
  });

  it('allows accept when compliance is FULL/online-compatible, cooldown expired, or policy matches online ride', async () => {
    // Cash ride with FULL/standard compliance.
    const cash = buildAcceptHarness();
    await seedAccept(cash, { paymentPolicy: 'standard', duesPaise: 0 }, { paymentMode: 'cash' });
    const cashAccepted = await cash.service.acceptOffer({
      companyId: 'comp_a',
      riderId: 'rider_1',
      offerId: 'ro_1',
      now: NOW,
      env: {},
    });
    expect(cashAccepted.accepted).toBe(true);
    expect(cashAccepted.ride).toMatchObject({ status: 'driver_assigned', paymentMode: 'cash' });
    expect(cash.assignments.rows).toHaveLength(1);

    // ONLINE_ONLY driver accepts an online ride.
    const online = buildAcceptHarness();
    await seedAccept(
      online,
      { paymentPolicy: 'online_only', duesPaise: 0, cooldownUntil: new Date(NOW.getTime() - 60_000) },
      { paymentMode: 'online' },
    );
    const onlineAccepted = await online.service.acceptOffer({
      companyId: 'comp_a',
      riderId: 'rider_1',
      offerId: 'ro_1',
      now: NOW,
      env: {},
    });
    expect(onlineAccepted.accepted).toBe(true);
    expect(online.rides.rows[0].status).toBe('driver_assigned');

    // ONLINE_ONLY driver with onlineOnlyOverride true (stored standard) still accepts online but would reject cash.
    const overrideOnline = buildAcceptHarness();
    await seedAccept(
      overrideOnline,
      { paymentPolicy: 'standard', onlineOnlyOverride: true, duesPaise: 0 },
      { paymentMode: 'company_qr' },
    );
    const overrideAccepted = await overrideOnline.service.acceptOffer({
      companyId: 'comp_a',
      riderId: 'rider_1',
      offerId: 'ro_1',
      now: NOW,
      env: {},
    });
    expect(overrideAccepted.accepted).toBe(true);
  });
});
