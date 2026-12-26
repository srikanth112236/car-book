import { ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { RideAcceptService, resolveRideAssignmentLeaseTtlSeconds } from './ride-accept.service';
import { RideRiderLockService } from './ride-lock.service';
import { createInMemoryModel } from '../rides/ride-test.models';

const NOW = new Date('2026-12-20T06:30:00.000Z');

function rideDoc(overrides: Record<string, any> = {}) {
  return {
    rideId: 'rd_1',
    companyId: 'comp_a',
    customerId: 'cust_1',
    zoneId: 'zone_a',
    vehicleClass: 'BIKE',
    paymentMode: 'online',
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

function buildHarness(
  options: { withAvailability?: boolean; distance?: any; presence?: any; notifications?: any } = {},
) {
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
  const locks = new RideRiderLockService(undefined);
  const audit = { write: jest.fn(async () => undefined) };
  const outbox = { enqueue: jest.fn(async () => undefined) };
  const presence = options.presence ?? {
    isReady: () => true,
    syncAvailability: jest.fn(async () => true),
  };
  const service = new RideAcceptService(
    offers.model,
    assignments.model,
    rides.model,
    locks,
    audit as any,
    outbox as any,
    options.withAvailability === false ? undefined : availabilities.model,
    riders.model,
    vehicles.model,
    undefined,
    options.distance,
    presence as any,
    undefined,
    undefined,
    options.notifications as any,
  );
  return {
    service,
    offers,
    assignments,
    rides,
    availabilities,
    riders,
    vehicles,
    locks,
    audit,
    outbox,
    presence,
  };
}

async function seedBasic(harness: ReturnType<typeof buildHarness>, rideOverrides: Record<string, any> = {}, offerOverrides: Record<string, any> = {}) {
  await harness.rides.model.create(rideDoc(rideOverrides));
  await harness.offers.model.create(offerDoc(offerOverrides));
  await harness.availabilities.model.create({
    riderId: 'rider_1',
    companyId: 'comp_a',
    status: 'ONLINE',
    acceptingJobs: true,
    lastHeartbeatAt: NOW,
    version: 0,
  });
  await harness.riders.model.create({
    riderId: 'rider_1',
    companyId: 'comp_a',
    fullName: 'Ravi Kumar',
    phone: '9876543210',
    rating: 4.8,
    activeVehicleId: 'veh_1',
  });
  await harness.vehicles.model.create({
    vehicleId: 'veh_1',
    riderId: 'rider_1',
    companyId: 'comp_a',
    registrationNumber: 'TS09AB1234',
    model: 'Pulsar',
    status: 'active',
  });
}

function errorCode(error: any): string | undefined {
  return error?.getResponse?.()?.code;
}

describe('RideAcceptService atomic accept (Phase 2.3)', () => {
  it('accepts an offer atomically: offer claim + active assignment lease + ride transition + sibling cancel', async () => {
    const harness = buildHarness();
    await seedBasic(harness);
    await harness.offers.model.create(
      offerDoc({ offerId: 'ro_sibling', riderId: 'rider_2', vehicleId: 'veh_2', expiresAt: new Date(NOW.getTime() + 15000) }),
    );

    const result = await harness.service.acceptOffer({
      companyId: 'comp_a',
      riderId: 'rider_1',
      offerId: 'ro_1',
      deviceId: 'dev_1',
      now: NOW,
      env: {},
    });

    expect(result).toMatchObject({
      accepted: true,
      replayed: false,
      siblingsCancelled: 1,
      lease: {
        token: expect.stringMatching(/^lease_[a-f0-9]{48}$/),
        issuedAt: NOW.toISOString(),
        expiresAt: new Date(NOW.getTime() + 3600_000).toISOString(),
        ttlSeconds: 3600,
      },
    });
    expect(result.offer).toMatchObject({ status: 'accepted', acceptedAt: NOW, version: 1 });
    expect(result.assignment).toMatchObject({
      companyId: 'comp_a',
      rideId: 'rd_1',
      riderId: 'rider_1',
      vehicleId: 'veh_1',
      offerId: 'ro_1',
      status: 'driver_assigned',
      isActive: true,
      deviceId: 'dev_1',
    });
    expect(result.assignment.leaseToken).toBe(result.lease.token);
    expect(harness.presence.syncAvailability).toHaveBeenCalledWith(
      'comp_a',
      'rider_1',
      expect.objectContaining({
        status: 'BUSY',
        acceptingJobs: true,
        activeJobId: 'rd_1',
        activeAssignmentId: result.assignment.assignmentId,
      }),
    );
    expect(result.ride).toMatchObject({
      status: 'driver_assigned',
      version: 2,
      eventSequence: 2,
    });
    expect(result.ride.assignment).toMatchObject({
      assignmentId: result.assignment.assignmentId,
      riderId: 'rider_1',
      vehicleId: 'veh_1',
      offerId: 'ro_1',
      status: 'driver_assigned',
      isActive: true,
      leaseToken: result.lease.token,
    });
    expect(result.ride.assignment.rider).toMatchObject({
      riderId: 'rider_1',
      displayName: 'Ravi Kumar',
      vehicleClass: 'BIKE',
      vehicleNumber: 'TS09AB1234',
    });
    expect(result.ride.timeline.at(-1)).toMatchObject({ status: 'driver_assigned', actor: { type: 'rider', id: 'rider_1' } });
    expect(result.ride.events.at(-1)).toMatchObject({
      seq: 2,
      type: 'ride.state_changed',
      data: expect.objectContaining({ from: 'searching_driver', to: 'driver_assigned' }),
    });

    const availability = harness.availabilities.rows[0];
    expect(availability).toMatchObject({
      status: 'BUSY',
      activeJobId: 'rd_1',
      activeAssignmentId: result.assignment.assignmentId,
      version: 1,
    });
    const sibling = harness.offers.rows.find((offer) => offer.offerId === 'ro_sibling');
    expect(sibling).toMatchObject({ status: 'cancelled', cancelReason: 'OFFER_ALREADY_TAKEN' });
    expect(harness.offers.rows.find((offer) => offer.offerId === 'ro_1')?.status).toBe('accepted');
    expect(harness.assignments.rows.filter((row) => row.isActive === true)).toHaveLength(1);
    expect(harness.audit.write).toHaveBeenCalledWith(expect.objectContaining({ action: 'rides.offer.accepted' }));
    expect(harness.audit.write).toHaveBeenCalledWith(expect.objectContaining({ action: 'rides.assignment.accepted' }));
    expect(harness.outbox.enqueue).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'rides.assignment.accepted', companyId: 'comp_a' }),
      expect.anything(),
    );

    // Replay of the accepted offer returns the existing assignment/lease idempotently.
    const replay = await harness.service.acceptOffer({
      companyId: 'comp_a',
      riderId: 'rider_1',
      offerId: 'ro_1',
      now: new Date(NOW.getTime() + 1000),
      env: {},
    });
    expect(replay).toMatchObject({
      accepted: true,
      replayed: true,
      assignment: { assignmentId: result.assignment.assignmentId },
      lease: { token: result.lease.token },
      siblingsCancelled: 0,
    });
    expect(harness.assignments.rows).toHaveLength(1);
  });

  it('captures the assignment-time location baseline for later cancellation movement evidence', async () => {
    const harness = buildHarness();
    await seedBasic(harness);
    const av = harness.availabilities.rows[0];
    av.lat = 17.45;
    av.lng = 78.45;
    av.accuracyM = 15;
    av.lastLocationAt = NOW;
    const result = await harness.service.acceptOffer({
      companyId: 'comp_a',
      riderId: 'rider_1',
      offerId: 'ro_1',
      now: NOW,
      env: {},
    });
    expect(result.assignment.startLocation).toMatchObject({ lat: 17.45, lng: 78.45, accuracyM: 15 });
    expect(result.assignment.pickupDistanceM).toBeGreaterThan(0);
    expect(result.assignment.pickupDistanceAt).toEqual(NOW);
    expect(result.ride.assignment).toMatchObject({
      startLocation: { lat: 17.45, lng: 78.45, accuracyM: 15 },
      pickupDistanceM: result.assignment.pickupDistanceM,
    });
  });

  it('captures verified dead-mile pickup compensation evidence from routed road distance (fail-closed)', async () => {
    const distance = {
      route: jest.fn(async () => ({
        distanceKm: 4.5,
        durationMin: 14,
        straightLineKm: 3.2,
        approximate: false,
        source: 'provider-road',
        provider: 'test-route',
        basis: 'provider-road',
        fallbackUsed: false,
      })),
    };
    const harness = buildHarness({ distance });
    await seedBasic(harness, {
      rateCardSnapshot: { freePickupKm: 2, pickupPerKmPaise: 300 },
      dispatch: { startedAt: NOW, wave: 1, offersIssued: 1, zoneSnapshot: { fallbackDistanceAllowed: false } },
    });
    const av = harness.availabilities.rows[0];
    av.lat = 17.45;
    av.lng = 78.45;
    av.accuracyM = 15;
    av.lastLocationAt = NOW;
    const result = await harness.service.acceptOffer({
      companyId: 'comp_a',
      riderId: 'rider_1',
      offerId: 'ro_1',
      now: NOW,
      env: {},
    });
    expect(distance.route).toHaveBeenCalledWith(
      { lat: 17.45, lng: 78.45 },
      { lat: 17.44, lng: 78.44 },
      { allowApproximate: false, env: {} },
    );
    expect(result.assignment.pickupCompensation).toMatchObject({
      version: 1,
      verified: true,
      pickupRoadKm: 4.5,
      freePickupKm: 2,
      chargeableKm: 2.5,
      perKmPaise: 300,
      compensationPaise: 750,
      approximate: false,
      zoneFallbackAllowed: false,
      source: 'provider-road',
      basis: 'provider-road',
      baseline: { lat: 17.45, lng: 78.45, accuracyM: 15 },
      pickup: { lat: 17.44, lng: 78.44 },
    });
    expect(result.ride.pickupCompensation).toEqual(result.assignment.pickupCompensation);
    expect(result.ride.assignment.pickupCompensation).toEqual(result.assignment.pickupCompensation);

    // Approximate routing is rejected unless the ride zone snapshot allows it.
    const approxDistance = {
      route: jest.fn(async () => ({
        distanceKm: 4.5,
        durationMin: 14,
        straightLineKm: 3.2,
        approximate: true,
        source: 'dev-approx',
        provider: 'test-route',
        basis: 'dev-approx-road',
        fallbackUsed: true,
      })),
    };
    const disallowed = buildHarness({ distance: approxDistance });
    await seedBasic(disallowed, {
      rateCardSnapshot: { freePickupKm: 2, pickupPerKmPaise: 300 },
      dispatch: { startedAt: NOW, wave: 1, offersIssued: 1, zoneSnapshot: { fallbackDistanceAllowed: false } },
    });
    Object.assign(disallowed.availabilities.rows[0], {
      lat: 17.45,
      lng: 78.45,
      accuracyM: 15,
      lastLocationAt: NOW,
    });
    const rejected = await disallowed.service.acceptOffer({
      companyId: 'comp_a',
      riderId: 'rider_1',
      offerId: 'ro_1',
      now: NOW,
      env: {},
    });
    expect(rejected.assignment.pickupCompensation).toMatchObject({
      verified: false,
      compensationPaise: 0,
      reason: 'PICKUP_ROUTE_APPROXIMATE_NOT_ALLOWED',
    });

    const allowed = buildHarness({ distance: approxDistance });
    await seedBasic(allowed, {
      rateCardSnapshot: { freePickupKm: 2, pickupPerKmPaise: 300 },
      dispatch: { startedAt: NOW, wave: 1, offersIssued: 1, zoneSnapshot: { fallbackDistanceAllowed: true } },
    });
    Object.assign(allowed.availabilities.rows[0], {
      lat: 17.45,
      lng: 78.45,
      accuracyM: 15,
      lastLocationAt: NOW,
    });
    const accepted = await allowed.service.acceptOffer({
      companyId: 'comp_a',
      riderId: 'rider_1',
      offerId: 'ro_1',
      now: NOW,
      env: {},
    });
    expect(approxDistance.route).toHaveBeenLastCalledWith(
      { lat: 17.45, lng: 78.45 },
      { lat: 17.44, lng: 78.44 },
      { allowApproximate: true, env: {} },
    );
    expect(accepted.assignment.pickupCompensation).toMatchObject({
      verified: true,
      approximate: true,
      zoneFallbackAllowed: true,
      compensationPaise: 750,
    });

    // Stale availability baseline never calls routing and yields zero compensation.
    const staleDistance = { route: jest.fn() };
    const stale = buildHarness({ distance: staleDistance });
    await seedBasic(stale, {
      rateCardSnapshot: { freePickupKm: 2, pickupPerKmPaise: 300 },
      dispatch: { startedAt: NOW, wave: 1, offersIssued: 1, zoneSnapshot: { fallbackDistanceAllowed: true } },
    });
    Object.assign(stale.availabilities.rows[0], {
      lat: 17.45,
      lng: 78.45,
      accuracyM: 15,
      lastLocationAt: new Date(NOW.getTime() - 10 * 60_000),
      lastHeartbeatAt: new Date(NOW.getTime() - 10 * 60_000),
    });
    const staleResult = await stale.service.acceptOffer({
      companyId: 'comp_a',
      riderId: 'rider_1',
      offerId: 'ro_1',
      now: NOW,
      env: {},
    });
    expect(staleDistance.route).not.toHaveBeenCalled();
    expect(staleResult.assignment.pickupCompensation).toMatchObject({
      verified: false,
      compensationPaise: 0,
      reason: 'LOCATION_STALE',
    });
  });

  it('rejects expired, missing, foreign and already-terminal offers with clean locked errors', async () => {
    const expired = buildHarness();
    await seedBasic(expired, {}, { expiresAt: new Date(NOW.getTime() - 1000) });
    await expect(
      expired.service.acceptOffer({ companyId: 'comp_a', riderId: 'rider_1', offerId: 'ro_1', now: NOW, env: {} }),
    ).rejects.toMatchObject({ response: { code: 'RIDE_OFFER_EXPIRED' } });
    expect(expired.offers.rows[0].status).toBe('expired');
    expect(expired.assignments.rows).toHaveLength(0);
    expect(expired.rides.rows[0].status).toBe('searching_driver');

    const missing = buildHarness();
    await expect(
      missing.service.acceptOffer({ companyId: 'comp_a', riderId: 'rider_1', offerId: 'ro_missing', now: NOW, env: {} }),
    ).rejects.toBeInstanceOf(NotFoundException);

    const foreign = buildHarness();
    await seedBasic(foreign);
    await expect(
      foreign.service.acceptOffer({ companyId: 'comp_a', riderId: 'rider_2', offerId: 'ro_1', now: NOW, env: {} }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(foreign.assignments.rows).toHaveLength(0);

    const terminal = buildHarness();
    await seedBasic(terminal, {}, { status: 'declined', declineReason: 'too_far' });
    await expect(
      terminal.service.acceptOffer({ companyId: 'comp_a', riderId: 'rider_1', offerId: 'ro_1', now: NOW, env: {} }),
    ).rejects.toMatchObject({ response: { code: 'RIDE_OFFER_EXPIRED' } });
  });

  it('blocks double-booking for active rider/vehicle and unavailable driver state', async () => {
    const riderBusy = buildHarness();
    await seedBasic(riderBusy);
    await riderBusy.assignments.model.create({
      assignmentId: 'asg_existing',
      companyId: 'comp_a',
      rideId: 'rd_other',
      riderId: 'rider_1',
      vehicleId: 'veh_other',
      status: 'in_progress',
      isActive: true,
      version: 0,
    });
    await expect(
      riderBusy.service.acceptOffer({ companyId: 'comp_a', riderId: 'rider_1', offerId: 'ro_1', now: NOW, env: {} }),
    ).rejects.toMatchObject({ response: { code: 'RIDE_RIDER_ALREADY_ON_ACTIVE_RIDE' } });
    expect(riderBusy.rides.rows[0].status).toBe('searching_driver');
    expect(riderBusy.offers.rows[0].status).toBe('sent');

    const vehicleBusy = buildHarness();
    await seedBasic(vehicleBusy);
    await vehicleBusy.assignments.model.create({
      assignmentId: 'asg_existing',
      companyId: 'comp_a',
      rideId: 'rd_other',
      riderId: 'rider_other',
      vehicleId: 'veh_1',
      status: 'en_route_pickup',
      isActive: true,
      version: 0,
    });
    await expect(
      vehicleBusy.service.acceptOffer({ companyId: 'comp_a', riderId: 'rider_1', offerId: 'ro_1', now: NOW, env: {} }),
    ).rejects.toMatchObject({ response: { code: 'RIDE_VEHICLE_ALREADY_ASSIGNED' } });

    const busy = buildHarness();
    await seedBasic(busy);
    busy.availabilities.rows[0].status = 'BUSY';
    await expect(
      busy.service.acceptOffer({ companyId: 'comp_a', riderId: 'rider_1', offerId: 'ro_1', now: NOW, env: {} }),
    ).rejects.toMatchObject({ response: { code: 'RIDE_RIDER_ALREADY_ON_ACTIVE_RIDE' } });

    const offline = buildHarness();
    await seedBasic(offline);
    offline.availabilities.rows[0].status = 'OFFLINE';
    await expect(
      offline.service.acceptOffer({ companyId: 'comp_a', riderId: 'rider_1', offerId: 'ro_1', now: NOW, env: {} }),
    ).rejects.toMatchObject({ response: { code: 'RIDE_RIDER_NOT_ELIGIBLE' } });
  });

  it('keeps exactly one winner under concurrent accepts on the same ride (100% unique active indexes)', async () => {
    const harness = buildHarness();
    await harness.rides.model.create(rideDoc());
    const riderCount = 12;
    for (let i = 0; i < riderCount; i += 1) {
      const riderId = `rider_${i}`;
      const vehicleId = `veh_${i}`;
      await harness.offers.model.create(offerDoc({ offerId: `ro_${i}`, riderId, vehicleId }));
      await harness.availabilities.model.create({
        riderId,
        companyId: 'comp_a',
        status: 'ONLINE',
        acceptingJobs: true,
        lastHeartbeatAt: NOW,
        version: 0,
      });
    }
    const settled = await Promise.allSettled(
      Array.from({ length: riderCount }, (_, i) =>
        harness.service.acceptOffer({
          companyId: 'comp_a',
          riderId: `rider_${i}`,
          offerId: `ro_${i}`,
          now: NOW,
          env: {},
        }),
      ),
    );
    const fulfilled = settled.filter((entry) => entry.status === 'fulfilled');
    const rejected = settled.filter((entry): entry is PromiseRejectedResult => entry.status === 'rejected');
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(riderCount - 1);
    for (const rejection of rejected) {
      expect(rejection.reason).toBeInstanceOf(ConflictException);
      expect(['RIDE_OFFER_ALREADY_TAKEN', 'RIDE_OFFER_EXPIRED']).toContain(errorCode(rejection.reason));
    }
    const activeAssignments = harness.assignments.rows.filter((row) => row.isActive === true);
    expect(activeAssignments).toHaveLength(1);
    expect(harness.rides.rows[0].status).toBe('driver_assigned');
    expect(harness.rides.rows[0].assignment.assignmentId).toBe(activeAssignments[0].assignmentId);
    expect(harness.availabilities.rows.filter((row) => row.status === 'BUSY')).toHaveLength(1);
    // Losers must not leak active availability claims.
    expect(harness.availabilities.rows.every((row) => !row.activeAssignmentId || row.activeAssignmentId === activeAssignments[0].assignmentId)).toBe(true);
  });

  it('serializes concurrent accepts by one driver across rides to exactly one active ride', async () => {
    const harness = buildHarness();
    const rideCount = 8;
    for (let i = 0; i < rideCount; i += 1) {
      await harness.rides.model.create(rideDoc({ rideId: `rd_${i}` }));
      await harness.offers.model.create(offerDoc({ offerId: `ro_${i}`, rideId: `rd_${i}` }));
    }
    await harness.availabilities.model.create({
      riderId: 'rider_1',
      companyId: 'comp_a',
      status: 'ONLINE',
      acceptingJobs: true,
      lastHeartbeatAt: NOW,
      version: 0,
    });
    const settled = await Promise.allSettled(
      Array.from({ length: rideCount }, (_, i) =>
        harness.service.acceptOffer({
          companyId: 'comp_a',
          riderId: 'rider_1',
          offerId: `ro_${i}`,
          now: NOW,
          env: {},
        }),
      ),
    );
    const fulfilled = settled.filter((entry) => entry.status === 'fulfilled');
    const rejected = settled.filter((entry): entry is PromiseRejectedResult => entry.status === 'rejected');
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(rideCount - 1);
    for (const rejection of rejected) {
      expect(rejection.reason).toBeInstanceOf(ConflictException);
      expect(['RIDE_RIDER_ALREADY_ON_ACTIVE_RIDE', 'RIDE_OFFER_EXPIRED', 'RIDE_OFFER_ALREADY_TAKEN']).toContain(
        errorCode(rejection.reason),
      );
    }
    expect(harness.assignments.rows.filter((row) => row.isActive === true)).toHaveLength(1);
    expect(harness.rides.rows.filter((row) => row.status === 'driver_assigned')).toHaveLength(1);
  });

  it('validates assignment leases and resolves lease TTL env', async () => {
    expect(resolveRideAssignmentLeaseTtlSeconds({})).toBe(3600);
    expect(resolveRideAssignmentLeaseTtlSeconds({ RIDE_ASSIGNMENT_LEASE_TTL_SECONDS: '30' })).toBe(60);
    expect(resolveRideAssignmentLeaseTtlSeconds({ RIDE_ASSIGNMENT_LEASE_TTL_SECONDS: '999999' })).toBe(86400);
    expect(resolveRideAssignmentLeaseTtlSeconds({}, 600)).toBe(600);

    const harness = buildHarness();
    await seedBasic(harness);
    const accepted = await harness.service.acceptOffer({
      companyId: 'comp_a',
      riderId: 'rider_1',
      offerId: 'ro_1',
      now: NOW,
      env: { RIDE_ASSIGNMENT_LEASE_TTL_SECONDS: '120' },
    });
    expect(accepted.lease.ttlSeconds).toBe(120);
    const lease = await harness.service.assertAssignmentLease({
      companyId: 'comp_a',
      assignmentId: accepted.assignment.assignmentId,
      leaseToken: accepted.lease.token,
      now: new Date(NOW.getTime() + 1000),
    });
    expect(lease.assignmentId).toBe(accepted.assignment.assignmentId);
    await expect(
      harness.service.assertAssignmentLease({
        companyId: 'comp_a',
        assignmentId: accepted.assignment.assignmentId,
        leaseToken: 'wrong-token',
        now: NOW,
      }),
    ).rejects.toMatchObject({
      response: { code: 'RIDE_INVALID_TRANSITION', reasonCode: 'ASSIGNMENT_LEASE_INVALID' },
    });
    await expect(
      harness.service.assertAssignmentLease({
        companyId: 'comp_a',
        assignmentId: accepted.assignment.assignmentId,
        leaseToken: accepted.lease.token,
        now: new Date(NOW.getTime() + 121_000),
      }),
    ).rejects.toMatchObject({
      response: { reasonCode: 'ASSIGNMENT_LEASE_INVALID', leaseReason: 'EXPIRED' },
    });
  });

  it('notifies the customer of assignment and cancels sibling captain offers through the dispatcher', async () => {
    const notifications = {
      dispatchRideStateChange: jest.fn(async () => ({})),
      dispatchRideScheduledAssigned: jest.fn(async () => ({})),
      dispatchOfferCancelled: jest.fn(async () => ({})),
    };
    const harness = buildHarness({ notifications });
    await seedBasic(harness, { scheduledAt: NOW });
    await harness.offers.model.create(
      offerDoc({ offerId: 'ro_sibling', riderId: 'rider_2', wave: 1 }),
    );
    const accepted = await harness.service.acceptOffer({
      companyId: 'comp_a',
      riderId: 'rider_1',
      offerId: 'ro_1',
      now: NOW,
      env: {},
    });
    expect(accepted.accepted).toBe(true);
    expect(notifications.dispatchRideStateChange).toHaveBeenCalledWith(
      expect.objectContaining({
        companyId: 'comp_a',
        rideId: 'rd_1',
        seq: 2,
        toStatus: 'driver_assigned',
        audience: 'customer',
        now: NOW,
        env: {},
      }),
    );
    expect(notifications.dispatchOfferCancelled).toHaveBeenCalledWith(
      expect.objectContaining({
        companyId: 'comp_a',
        rideId: 'rd_1',
        offerId: 'ro_sibling',
        riderId: 'rider_2',
        now: NOW,
        env: {},
      }),
    );
    expect(notifications.dispatchRideScheduledAssigned).toHaveBeenCalledWith(
      expect.objectContaining({
        companyId: 'comp_a',
        rideId: 'rd_1',
        seq: 2,
        now: NOW,
        env: {},
      }),
    );
  });
});
