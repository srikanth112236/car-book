import { h3CellsForRadius } from '../../delivery/geo/geo.util';
import { validateAssignmentLease } from '../../mobility/dispatch/lease';
import { RideDispatchService } from './ride-dispatch.service';
import { createInMemoryModel } from '../rides/ride-test.models';

const NOW = new Date('2026-12-20T06:30:00.000Z');
const PICKUP = { lat: 17.44, lng: 78.44, addressLabel: 'Hitech City Gate' };
const DROP = { lat: 17.45, lng: 78.46, addressLabel: 'Jubilee Hills' };
const H3_CELL = h3CellsForRadius(PICKUP.lat, PICKUP.lng, 2, 9)[0];

function rideDoc(overrides: Record<string, any> = {}) {
  return {
    rideId: 'rd_1',
    companyId: 'comp_a',
    customerId: 'cust_1',
    zoneId: 'zone_a',
    vehicleClass: 'BIKE',
    paymentMode: 'online',
    status: 'searching_driver',
    pickup: PICKUP,
    drop: DROP,
    distanceKm: 6,
    durationMin: 10,
    approximate: false,
    fareSnapshot: {
      fareSubtotalPaise: 6600,
      platformFeeChargePaise: 300,
      pickupCompensationPaise: 0,
      totalChargePaise: 6900,
    },
    assignment: {},
    dispatch: {
      startedAt: NOW,
      lastTickAt: NOW,
      wave: 1,
      waveStartedAt: NOW,
      offersIssued: 0,
      redispatchCount: 0,
      excludedRiderIds: [],
      zoneSnapshot: {
        zoneId: 'zone_a',
        active: true,
        enabledVehicleClasses: ['BIKE'],
        paymentMethods: ['online', 'cash'],
        permitFlags: { bikeTaxi: true },
        cancellationPolicy: {},
        maxRoadKm: 60,
        tier: 'tier_1',
      },
    },
    timeline: [{ status: 'searching_driver', at: NOW.toISOString(), actor: { type: 'customer', id: 'cust_1' } }],
    events: [{ seq: 1, rideId: 'rd_1', type: 'ride.created', data: {}, sentAt: NOW.toISOString() }],
    version: 0,
    eventSequence: 1,
    ...overrides,
  };
}

function seedDriver(
  harness: any,
  riderId: string,
  options: { status?: string; availability?: Record<string, any>; vehicleId?: string } = {},
) {
  const vehicleId = options.vehicleId ?? `veh_${riderId}`;
  const future = new Date(NOW.getTime() + 86_400_000);
  harness.riders.rows.push({
    riderId,
    companyId: 'comp_a',
    status: 'active',
    kycStatus: 'approved',
    documentsVerified: true,
    activeVehicleId: vehicleId,
    rating: 4.7,
    acceptanceRate: 90,
    completedJobs: 40,
    priorityDispatchWeight: 6,
  });
  harness.vehicles.rows.push({
    vehicleId,
    riderId,
    companyId: 'comp_a',
    vehicleClass: 'BIKE',
    seats: 1,
    isAC: false,
    status: 'active',
    registrationNumber: `TS09${riderId.slice(-4).toUpperCase()}`,
  });
  for (const doc of [
    { type: 'driving_licence', status: 'verified', expiresAt: future },
    { type: 'rc', status: 'verified', vehicleId },
    { type: 'insurance', status: 'verified', vehicleId },
    { type: 'puc', status: 'verified', vehicleId },
  ]) {
    harness.documents.rows.push({
      documentId: `doc_${riderId}_${doc.type}`,
      riderId,
      companyId: 'comp_a',
      ...doc,
    });
  }
  harness.availabilities.rows.push({
    riderId,
    companyId: 'comp_a',
    status: options.status ?? 'ONLINE',
    acceptingJobs: true,
    h3r9: H3_CELL,
    lat: PICKUP.lat + 0.001,
    lng: PICKUP.lng + 0.001,
    accuracyM: 12,
    lastHeartbeatAt: new Date(NOW.getTime() - 2000),
    lastLocationAt: new Date(NOW.getTime() - 2000),
    stale: false,
    mockLocationFlagged: false,
    version: 0,
    ...(options.availability ?? {}),
  });
}

function buildHarness() {
  const rides = createInMemoryModel({ name: 'rides', unique: [{ fields: ['rideId'] }] });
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
  const riders = createInMemoryModel({ name: 'riders' });
  const availabilities = createInMemoryModel({ name: 'rideravailability' });
  const vehicles = createInMemoryModel({ name: 'ridervehicles' });
  const documents = createInMemoryModel({ name: 'riderdocuments' });
  const subscriptions = createInMemoryModel({ name: 'ridersubscriptions' });
  const compliance = createInMemoryModel({ name: 'rider_compliance_states' });
  const audit = { write: jest.fn(async () => undefined) };
  const service = new RideDispatchService(
    rides.model,
    offers.model,
    assignments.model,
    riders.model,
    availabilities.model,
    vehicles.model,
    documents.model,
    subscriptions.model,
    compliance.model,
    audit as any,
  );
  return { service, rides, offers, assignments, riders, availabilities, vehicles, documents, subscriptions, compliance, audit };
}

describe('RideDispatchService lifecycle: expiry timer, re-wave and silent re-match (Phase 2.4)', () => {
  it('expires lapsed offers and re-waves the affected searching ride to another eligible driver', async () => {
    const harness = buildHarness();
    seedDriver(harness, 'rider_1');
    seedDriver(harness, 'rider_2');
    harness.rides.rows.push(
      rideDoc({
        dispatch: {
          ...rideDoc().dispatch,
          startedAt: new Date(NOW.getTime() - 10000),
          waveStartedAt: new Date(NOW.getTime() - 10000),
          offersIssued: 1,
        },
      }),
    );
    harness.offers.rows.push({
      offerId: 'ro_old',
      companyId: 'comp_a',
      rideId: 'rd_1',
      riderId: 'rider_1',
      vehicleId: 'veh_rider_1',
      wave: 1,
      status: 'sent',
      sentAt: new Date(NOW.getTime() - 20000),
      expiresAt: new Date(NOW.getTime() - 1000),
      version: 0,
    });

    const result = await harness.service.expireDueOffers({ now: NOW, env: {} });
    expect(result.expiredCount).toBe(1);
    expect(result.expiredOfferIds).toEqual(['ro_old']);
    expect(result.rideIds).toEqual(['rd_1']);
    expect(result.rewaves).toHaveLength(1);
    expect(result.rewaves[0]).toMatchObject({
      rideId: 'rd_1',
      companyId: 'comp_a',
      wave: 1,
      dispatchedCount: 1,
      skipped: false,
    });
    const oldOffer = harness.offers.rows.find((offer) => offer.offerId === 'ro_old');
    expect(oldOffer).toMatchObject({ status: 'expired', expiredAt: NOW });
    const newOffers = harness.offers.rows.filter((offer) => offer.status === 'sent');
    expect(newOffers).toHaveLength(1);
    expect(newOffers[0]).toMatchObject({ riderId: 'rider_2', wave: 1, status: 'sent' });
    expect(newOffers[0].expiresAt).toEqual(new Date(NOW.getTime() + 15000));
    expect(harness.audit.write).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'rides.offer.expired', entityId: 'ro_old' }),
    );

    // Disabled re-wave only expires the offer.
    const noWave = buildHarness();
    seedDriver(noWave, 'rider_1');
    noWave.rides.rows.push(
      rideDoc({
        dispatch: { ...rideDoc().dispatch, startedAt: new Date(NOW.getTime() - 5000) },
      }),
    );
    noWave.offers.rows.push({
      offerId: 'ro_old',
      companyId: 'comp_a',
      rideId: 'rd_1',
      riderId: 'rider_1',
      status: 'sent',
      expiresAt: new Date(NOW.getTime() - 1000),
      version: 0,
    });
    const expiredOnly = await noWave.service.expireDueOffers({
      now: NOW,
      env: { RIDE_REWAVE_ON_EXPIRY: 'false' },
    });
    expect(expiredOnly.expiredCount).toBe(1);
    expect(expiredOnly.rewaves).toEqual([]);
    expect(noWave.offers.rows.every((offer) => offer.status === 'expired')).toBe(true);
  });

  it('tick advances searching rides through waves/exhaustion and expires offers', async () => {
    const harness = buildHarness();
    seedDriver(harness, 'rider_1');
    harness.rides.rows.push(
      rideDoc({
        dispatch: {
          ...rideDoc().dispatch,
          startedAt: new Date(NOW.getTime() - 20000),
          waveStartedAt: new Date(NOW.getTime() - 20000),
        },
      }),
    );
    const tick = await harness.service.tick({ now: NOW, env: {} });
    expect(tick.expiredOffersCount).toBe(0);
    expect(tick.searchAdvances).toHaveLength(1);
    expect(tick.searchAdvances[0]).toMatchObject({
      rideId: 'rd_1',
      wave: 2,
      dispatchedCount: 1,
      skipped: false,
      exhausted: false,
      status: 'searching_driver',
    });
    expect(harness.offers.rows[0]).toMatchObject({ riderId: 'rider_1', wave: 2, status: 'sent' });

    const exhausted = buildHarness();
    seedDriver(exhausted, 'rider_1');
    exhausted.rides.rows.push(
      rideDoc({
        dispatch: {
          ...rideDoc().dispatch,
          startedAt: new Date(NOW.getTime() - 70000),
          waveStartedAt: new Date(NOW.getTime() - 70000),
        },
      }),
    );
    const exhaustedTick = await exhausted.service.tick({ now: NOW, env: { RIDE_REWAVE_ON_EXPIRY: 'false' } });
    expect(exhaustedTick.searchAdvances[0]).toMatchObject({
      rideId: 'rd_1',
      skipped: false,
      exhausted: true,
      status: 'no_driver_found',
    });
    expect(exhausted.rides.rows[0].status).toBe('no_driver_found');
  });

  it('silently re-matches a stalled accepted driver, revoking the old lease and keeping the locked fare', async () => {
    const harness = buildHarness();
    seedDriver(harness, 'rider_old', {
      status: 'BUSY',
      availability: {
        lastLocationAt: new Date(NOW.getTime() - 300000),
        lastHeartbeatAt: new Date(NOW.getTime() - 300000),
        activeJobId: 'rd_1',
        activeAssignmentId: 'asg_old',
        status: 'BUSY',
      },
    });
    seedDriver(harness, 'rider_new');
    const assignedAt = new Date(NOW.getTime() - 600000);
    harness.rides.rows.push(
      rideDoc({
        status: 'driver_assigned',
        assignedAt,
        version: 3,
        eventSequence: 2,
        events: [
          ...rideDoc().events,
          { seq: 2, rideId: 'rd_1', type: 'ride.state_changed', data: { to: 'driver_assigned' }, sentAt: assignedAt.toISOString() },
        ],
        timeline: [...rideDoc().timeline, { status: 'driver_assigned', at: assignedAt.toISOString(), actor: { type: 'rider', id: 'rider_old' } }],
        assignment: {
          assignmentId: 'asg_old',
          riderId: 'rider_old',
          vehicleId: 'veh_rider_old',
          status: 'driver_assigned',
          isActive: true,
          leaseToken: 'lease_old',
        },
        dispatch: {
          ...rideDoc().dispatch,
          startedAt: new Date(NOW.getTime() - 600000),
          offersIssued: 1,
          wave: 1,
        },
      }),
    );
    harness.assignments.rows.push({
      assignmentId: 'asg_old',
      companyId: 'comp_a',
      rideId: 'rd_1',
      riderId: 'rider_old',
      vehicleId: 'veh_rider_old',
      status: 'driver_assigned',
      isActive: true,
      leaseToken: 'lease_old',
      leaseIssuedAt: assignedAt,
      leaseExpiresAt: new Date(NOW.getTime() + 3600_000),
      assignedAt,
      acceptedAt: assignedAt,
      version: 0,
    });
    const fareBefore = JSON.parse(JSON.stringify(harness.rides.rows[0].fareSnapshot));

    const result = await harness.service.silentRematch({
      rideId: 'rd_1',
      companyId: 'comp_a',
      now: NOW,
      env: { RIDE_STALL_REMATCH_SECONDS: '60' },
    });
    expect(result).toMatchObject({
      rematched: true,
      skipped: false,
      previousRiderId: 'rider_old',
      previousAssignmentId: 'asg_old',
    });
    expect(result.dispatchedOffers.length).toBeGreaterThanOrEqual(1);
    expect(result.dispatchedOffers.every((offer: any) => offer.riderId !== 'rider_old')).toBe(true);
    expect(result.dispatchedOffers.some((offer: any) => offer.riderId === 'rider_new')).toBe(true);

    const storedRide = harness.rides.rows[0];
    expect(storedRide.status).toBe('searching_driver');
    expect(storedRide.assignment).toEqual({});
    expect(storedRide.assignedAt).toBeUndefined();
    expect(storedRide.fareSnapshot).toEqual(fareBefore);
    // Two state transitions (+2) then dispatch metadata persistence (+1).
    expect(storedRide.version).toBe(6);
    expect(storedRide.timeline.slice(-2).map((entry: any) => entry.status)).toEqual([
      'cancelled_by_driver',
      'searching_driver',
    ]);
    expect(storedRide.events.slice(-2).map((event: any) => event.data.to)).toEqual([
      'cancelled_by_driver',
      'searching_driver',
    ]);
    expect(storedRide.dispatch).toMatchObject({
      silentRematchCount: 1,
      redispatchCount: 1,
      wave: 1,
      lastSilentRematchReason: 'DRIVER_STALLED',
    });
    expect(storedRide.dispatch.excludedRiderIds).toContain('rider_old');

    const oldAssignment = harness.assignments.rows.find((row) => row.assignmentId === 'asg_old');
    expect(oldAssignment).toMatchObject({
      status: 'reassigned',
      isActive: false,
      leaseRevokedAt: NOW,
      leaseRevokeReason: 'DRIVER_STALLED',
      reassignmentReason: 'DRIVER_STALLED',
    });
    expect(validateAssignmentLease({
      active: oldAssignment.isActive === true,
      leaseToken: oldAssignment.leaseToken,
      leaseExpiresAt: oldAssignment.leaseExpiresAt,
      leaseRevokedAt: oldAssignment.leaseRevokedAt,
      now: NOW,
    })).toEqual({ valid: false, reason: 'INACTIVE' });
    const oldAvailability = harness.availabilities.rows.find((row) => row.riderId === 'rider_old');
    expect(oldAvailability).toMatchObject({ status: 'ONLINE' });
    expect(oldAvailability.activeJobId).toBeUndefined();
    expect(oldAvailability.activeAssignmentId).toBeUndefined();
    expect(harness.audit.write).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'rides.ride.silent_rematch',
        entity: 'rides.ride',
        entityId: 'rd_1',
        after: expect.objectContaining({
          status: 'searching_driver',
          previousRiderId: 'rider_old',
          silentRematchCount: 1,
          fareLocked: true,
          totalChargePaise: 6900,
        }),
      }),
    );
  });

  it('skips silent re-match when disabled, too early, moving, or attempt-capped', async () => {
    const build = (rideOverrides: Record<string, any>, availabilityOverrides: Record<string, any> = {}) => {
      const harness = buildHarness();
      seedDriver(harness, 'rider_old', {
        availability: {
          status: 'BUSY',
          activeJobId: 'rd_1',
          activeAssignmentId: 'asg_old',
          lastLocationAt: new Date(NOW.getTime() - 600000),
          lastHeartbeatAt: new Date(NOW.getTime() - 600000),
          ...availabilityOverrides,
        },
      });
      const assignedAt = new Date(NOW.getTime() - 600000);
      harness.rides.rows.push(
        rideDoc({
          status: 'driver_assigned',
          assignedAt,
          assignment: { assignmentId: 'asg_old', riderId: 'rider_old', status: 'driver_assigned', isActive: true },
          ...rideOverrides,
        }),
      );
      return harness;
    };

    const disabled = await build({}).service.silentRematch({
      rideId: 'rd_1',
      companyId: 'comp_a',
      now: NOW,
      env: { RIDE_STALL_REMATCH_ENABLED: 'false', RIDE_STALL_REMATCH_SECONDS: '60' },
    });
    expect(disabled).toMatchObject({ rematched: false, skipped: true, skipReason: 'STALL_REMATCH_DISABLED' });

    const early = await build({
      dispatch: { ...rideDoc().dispatch, startedAt: NOW },
      assignedAt: new Date(NOW.getTime() - 10000),
    }).service.silentRematch({
      rideId: 'rd_1',
      companyId: 'comp_a',
      now: NOW,
      env: { RIDE_STALL_REMATCH_SECONDS: '60' },
    });
    expect(early).toMatchObject({ rematched: false, skipped: true, skipReason: 'TOO_EARLY' });

    const moving = await build(
      {},
      { lastLocationAt: new Date(NOW.getTime() - 5000), lastHeartbeatAt: new Date(NOW.getTime() - 5000), movingTowardPickup: true },
    );
    const moved = await moving.service.silentRematch({
      rideId: 'rd_1',
      companyId: 'comp_a',
      now: NOW,
      env: { RIDE_STALL_REMATCH_SECONDS: '60' },
    });
    expect(moved).toMatchObject({ rematched: false, skipped: true, skipReason: 'DRIVER_MOVING' });

    const capped = await build({
      dispatch: { ...rideDoc().dispatch, silentRematchCount: 2 },
    });
    const maxed = await capped.service.silentRematch({
      rideId: 'rd_1',
      companyId: 'comp_a',
      now: NOW,
      env: { RIDE_STALL_REMATCH_SECONDS: '60', RIDE_MAX_SILENT_REMATCHES: '2' },
    });
    expect(maxed).toMatchObject({ rematched: false, skipped: true, skipReason: 'MAX_REMATCHES_REACHED' });
    expect(capped.rides.rows[0].status).toBe('driver_assigned');
  });

  it('reopens a driver-cancelled ride for re-wave excluding the previous driver and keeps the locked fare', async () => {
    const harness = buildHarness();
    seedDriver(harness, 'rider_old');
    seedDriver(harness, 'rider_new');
    const fare = JSON.parse(JSON.stringify(rideDoc().fareSnapshot));
    harness.rides.rows.push(
      rideDoc({
        status: 'cancelled_by_driver',
        fareSnapshot: fare,
        assignment: { assignmentId: 'asg_old', riderId: 'rider_old', status: 'cancelled_by_driver', isActive: false },
        dispatch: { ...rideDoc().dispatch, redispatchCount: 0, excludedRiderIds: [] },
        version: 6,
        eventSequence: 3,
        timeline: [...rideDoc().timeline, { status: 'cancelled_by_driver', at: NOW.toISOString(), actor: { type: 'rider', id: 'rider_old' } }],
        events: [...rideDoc().events, { seq: 3, rideId: 'rd_1', type: 'ride.state_changed', data: { to: 'cancelled_by_driver' }, sentAt: NOW.toISOString() }],
      }),
    );
    const result = await harness.service.reopenForRematch({
      rideId: 'rd_1',
      companyId: 'comp_a',
      now: NOW,
      env: {},
      excludeRiderIds: ['rider_old'],
      reasonCode: 'vehicle_breakdown',
    });
    expect(result).toMatchObject({ reopened: true, skipped: false, rideId: 'rd_1', companyId: 'comp_a' });
    expect(result.dispatchedOffers.some((offer: any) => offer.riderId === 'rider_new')).toBe(true);
    expect(result.dispatchedOffers.every((offer: any) => offer.riderId !== 'rider_old')).toBe(true);
    const stored = harness.rides.rows[0];
    expect(stored.status).toBe('searching_driver');
    expect(stored.assignment).toEqual({});
    expect(stored.fareSnapshot).toEqual(fare);
    expect(stored.dispatch).toMatchObject({
      redispatchCount: 1,
      lastRematchReason: 'vehicle_breakdown',
      offersIssued: 1,
    });
    expect(stored.dispatch.excludedRiderIds).toContain('rider_old');
    expect(stored.events.at(-1)).toMatchObject({
      type: 'ride.state_changed',
      data: expect.objectContaining({ from: 'cancelled_by_driver', to: 'searching_driver' }),
    });

    const notReopenable = buildHarness();
    seedDriver(notReopenable, 'rider_old');
    notReopenable.rides.rows.push(rideDoc({ status: 'in_progress' }));
    const skipped = await notReopenable.service.reopenForRematch({
      rideId: 'rd_1',
      companyId: 'comp_a',
      now: NOW,
      env: {},
    });
    expect(skipped).toMatchObject({ reopened: false, skipped: true, skipReason: 'RIDE_NOT_REOPENABLE' });
  });

  it('tick scans stalled assignments and runs silent re-match', async () => {
    const harness = buildHarness();
    seedDriver(harness, 'rider_old', {
      status: 'BUSY',
      availability: {
        status: 'BUSY',
        activeJobId: 'rd_1',
        activeAssignmentId: 'asg_old',
        lastLocationAt: new Date(NOW.getTime() - 600000),
        lastHeartbeatAt: new Date(NOW.getTime() - 600000),
      },
    });
    seedDriver(harness, 'rider_new');
    const assignedAt = new Date(NOW.getTime() - 600000);
    harness.rides.rows.push(
      rideDoc({
        status: 'driver_assigned',
        assignedAt,
        assignment: { assignmentId: 'asg_old', riderId: 'rider_old', vehicleId: 'veh_rider_old', status: 'driver_assigned', isActive: true },
        dispatch: { ...rideDoc().dispatch, startedAt: assignedAt, offersIssued: 1 },
      }),
    );
    harness.assignments.rows.push({
      assignmentId: 'asg_old',
      companyId: 'comp_a',
      rideId: 'rd_1',
      riderId: 'rider_old',
      vehicleId: 'veh_rider_old',
      status: 'driver_assigned',
      isActive: true,
      leaseToken: 'lease_old',
      assignedAt,
      acceptedAt: assignedAt,
      version: 0,
    });
    const tick = await harness.service.tick({
      now: NOW,
      env: { RIDE_STALL_REMATCH_SECONDS: '60' },
    });
    expect(tick.stalledRideIds).toEqual(['rd_1']);
    expect(tick.silentRematches).toEqual([
      expect.objectContaining({
        rideId: 'rd_1',
        rematched: true,
        skipped: false,
        dispatchedCount: 1,
        previousRiderId: 'rider_old',
      }),
    ]);
    expect(harness.rides.rows[0].status).toBe('searching_driver');
    expect(harness.offers.rows.some((offer) => offer.riderId === 'rider_new' && offer.status === 'sent')).toBe(true);
  });
});
