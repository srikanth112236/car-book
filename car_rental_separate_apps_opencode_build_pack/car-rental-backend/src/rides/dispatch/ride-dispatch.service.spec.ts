import { h3CellsForRadius } from '../../delivery/geo/geo.util';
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
        enabledVehicleClasses: ['BIKE', 'CAB_MINI'],
        paymentMethods: ['online', 'cash'],
        permitFlags: { bikeTaxi: true, cab: true },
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
  models: any,
  riderId: string,
  options: {
    vehicleId?: string;
    vehicleClass?: string;
    seats?: number;
    status?: string;
    kycStatus?: string;
    docs?: Array<Record<string, any>> | null;
    compliance?: Record<string, any>;
    availability?: Record<string, any>;
    rider?: Record<string, any>;
    vehicle?: Record<string, any>;
  } = {},
) {
  const vehicleId = options.vehicleId ?? `veh_${riderId}`;
  const future = new Date(NOW.getTime() + 86_400_000);
  models.riders.rows.push({
    riderId,
    companyId: 'comp_a',
    phone: `98765${riderId.slice(-4).padStart(4, '0')}`,
    status: options.status ?? 'active',
    kycStatus: options.kycStatus ?? 'approved',
    documentsVerified: true,
    activeVehicleId: vehicleId,
    suspended: false,
    supportBlocked: false,
    rating: 4.8,
    acceptanceRate: 92,
    completedJobs: 60,
    priorityDispatchWeight: 8,
    ...(options.rider ?? {}),
  });
  models.vehicles.rows.push({
    vehicleId,
    riderId,
    companyId: 'comp_a',
    vehicleClass: options.vehicleClass ?? 'BIKE',
    seats: options.seats ?? 1,
    isAC: false,
    status: 'active',
    registrationNumber: `TS09${riderId.slice(-4).toUpperCase()}`,
    verifiedAt: future,
    ...(options.vehicle ?? {}),
  });
  if (options.docs !== null) {
    const docs = options.docs ?? [
      { documentId: `doc_dl_${riderId}`, riderId, companyId: 'comp_a', type: 'driving_licence', status: 'verified', expiresAt: future },
      { documentId: `doc_rc_${riderId}`, riderId, companyId: 'comp_a', vehicleId, type: 'rc', status: 'approved' },
      { documentId: `doc_ins_${riderId}`, riderId, companyId: 'comp_a', vehicleId, type: 'insurance', status: 'verified' },
      { documentId: `doc_puc_${riderId}`, riderId, companyId: 'comp_a', vehicleId, type: 'puc', status: 'verified' },
    ];
    for (const doc of docs) models.documents.rows.push(doc);
  }
  models.availabilities.rows.push({
    riderId,
    companyId: 'comp_a',
    status: 'ONLINE',
    acceptingJobs: true,
    h3r9: H3_CELL,
    lat: PICKUP.lat + 0.002,
    lng: PICKUP.lng + 0.002,
    accuracyM: 15,
    lastHeartbeatAt: new Date(NOW.getTime() - 5000),
    lastLocationAt: new Date(NOW.getTime() - 5000),
    stale: false,
    mockLocationFlagged: false,
    version: 0,
    ...(options.availability ?? {}),
  });
  models.compliance.rows.push({
    companyId: 'comp_a',
    riderId,
    paymentPolicy: 'standard',
    duesPaise: 0,
    ...(options.compliance ?? {}),
  });
}

function buildHarness(options: { notifications?: any } = {}) {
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
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    options.notifications as any,
  );
  return { service, rides, offers, assignments, riders, availabilities, vehicles, documents, subscriptions, compliance, audit };
}

describe('RideDispatchService wave offers (Phase 2.3)', () => {
  it('issues a wave-1 offer to an eligible driver with upfront snapshot and persists dispatch metadata', async () => {
    const harness = buildHarness();
    seedDriver(harness, 'rider_1');
    harness.rides.rows.push(rideDoc());

    const result = await harness.service.startDispatch({
      ride: rideDoc(),
      companyId: 'comp_a',
      now: NOW,
      env: {},
    });

    expect(result.skipped).toBe(false);
    expect(result.wave).toBe(1);
    expect(result.dispatchedOffers).toHaveLength(1);
    expect(result.dispatchedOffers[0]).toMatchObject({
      companyId: 'comp_a',
      rideId: 'rd_1',
      riderId: 'rider_1',
      vehicleId: 'veh_rider_1',
      wave: 1,
      status: 'sent',
      expiresAt: new Date(NOW.getTime() + 15000),
    });
    expect(result.dispatchedOffers[0].score).toBeGreaterThan(0);
    expect(result.dispatchedOffers[0].offerSnapshot).toMatchObject({
      vehicleClass: 'BIKE',
      pickupAreaLabel: 'Hitech City Gate',
      dropAreaLabel: 'Jubilee Hills',
      paymentMode: 'online',
      fareSubtotalPaise: 6600,
      commissionPaise: 990,
      netEarningsPaise: 5610,
      approximate: false,
      pickupDistanceApproximate: true,
    });
    expect(harness.offers.rows).toHaveLength(1);
    const storedRide = harness.rides.rows[0];
    expect(storedRide.dispatch).toMatchObject({ wave: 1, offersIssued: 1 });
    expect(storedRide.version).toBe(1);
    expect(harness.audit.write).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'rides.offer.sent', entity: 'rides.offer' }),
    );
  });

  it('fails closed (no offers) when permit flags or eligibility checks fail', async () => {
    const harness = buildHarness();
    seedDriver(harness, 'rider_1');
    const noPermitRide = rideDoc({
      dispatch: {
        ...rideDoc().dispatch,
        zoneSnapshot: { ...rideDoc().dispatch.zoneSnapshot, permitFlags: {} },
      },
    });
    harness.rides.rows.push(noPermitRide);
    const result = await harness.service.startDispatch({
      ride: noPermitRide,
      companyId: 'comp_a',
      now: NOW,
      env: {},
    });
    expect(result.skipped).toBe(true);
    expect(result.skipReason).toBe('NO_ELIGIBLE_CANDIDATES');
    expect(result.dispatchedOffers).toHaveLength(0);
    expect(result.excluded).toEqual([
      { riderId: 'rider_1', reasonCodes: expect.arrayContaining(['PERMIT_NOT_ALLOWED']) },
    ]);
    expect(harness.offers.rows).toHaveLength(0);

    // Missing availability model = fail closed with no fabricated supply.
    const noAvailModels = buildHarness();
    const serviceNoAvail = new RideDispatchService(
      noAvailModels.rides.model,
      noAvailModels.offers.model,
      noAvailModels.assignments.model,
    );
    const preview = await serviceNoAvail.findEligibleCandidates(rideDoc(), {
      waveDef: {
        wave: 1,
        startSec: 0,
        endSec: 15,
        radiusKm: 2,
        maxEtaMin: 8,
        maxOffers: 3,
      },
      policy: {
        mode: 'sequential',
        offerTtlSeconds: 15,
        microBatchSize: 2,
        maxCandidates: 100,
        waves: [],
        allowBackhaul: false,
        backhaulMaxDistanceKm: 0.5,
        backhaulMaxEtaMin: 2,
        backhaulRequireCustomerConfirmation: true,
      },
      now: NOW,
      env: {},
    });
    expect(preview.eligible).toHaveLength(0);
  });

  it('blocks duplicate waves while an offer is active, expires lapsed offers and supports micro-batch', async () => {
    const harness = buildHarness();
    seedDriver(harness, 'rider_1');
    seedDriver(harness, 'rider_2');
    harness.rides.rows.push(rideDoc());

    const micro = await harness.service.startDispatch({
      ride: harness.rides.rows[0],
      companyId: 'comp_a',
      now: NOW,
      env: { RIDE_DISPATCH_MODE: 'micro_batch', RIDE_DISPATCH_MICRO_BATCH_SIZE: '2', RIDE_DISPATCH_OFFER_TTL_SECONDS: '20' },
    });
    expect(micro.dispatchedOffers).toHaveLength(2);
    expect(micro.dispatchedOffers.map((offer: any) => offer.riderId).sort()).toEqual(['rider_1', 'rider_2']);
    expect(micro.dispatchedOffers[0].expiresAt).toEqual(new Date(NOW.getTime() + 20000));

    const activeSkip = await harness.service.advanceDispatch({
      rideId: 'rd_1',
      companyId: 'comp_a',
      now: new Date(NOW.getTime() + 5000),
      env: { RIDE_DISPATCH_MODE: 'micro_batch' },
    });
    expect(activeSkip.skipped).toBe(true);
    expect(activeSkip.skipReason).toBe('WAVE_OFFER_ACTIVE');
    expect(harness.offers.rows).toHaveLength(2);

    // Advance past wave 1 into wave 2 after offers lapsed; prior riders are not re-offered.
    const wave2 = await harness.service.advanceDispatch({
      rideId: 'rd_1',
      companyId: 'comp_a',
      now: new Date(NOW.getTime() + 20000),
      env: {},
    });
    expect(wave2.expiredOffersCount).toBe(2);
    expect(wave2.wave).toBe(2);
    expect(wave2.alreadyOfferedRiderIds.sort()).toEqual(['rider_1', 'rider_2']);
    expect(wave2.dispatchedOffers).toHaveLength(0);
    expect(harness.offers.rows.every((offer) => offer.status === 'expired')).toBe(true);
  });

  it('excludes ineligible drivers with reason codes and exhausts to no_driver_found after wave 3', async () => {
    const harness = buildHarness();
    seedDriver(harness, 'rider_1', { compliance: { paymentPolicy: 'online_only', duesPaise: 0 } });
    const cashRide = rideDoc({ paymentMode: 'cash' });
    const result = await harness.service.startDispatch({
      ride: cashRide,
      companyId: 'comp_a',
      now: NOW,
      env: { RIDES_CASH_MODE_ENABLED: 'true' },
    });
    expect(result.dispatchedOffers).toHaveLength(0);
    expect(result.excluded[0].reasonCodes).toContain('ONLINE_ONLY_CASH_BLOCKED');

    const harness2 = buildHarness();
    seedDriver(harness2, 'rider_1');
    const oldRide = rideDoc({
      dispatch: {
        ...rideDoc().dispatch,
        startedAt: new Date(NOW.getTime() - 70000),
      },
    });
    harness2.rides.rows.push(oldRide);
    const exhausted = await harness2.service.advanceDispatch({
      rideId: 'rd_1',
      companyId: 'comp_a',
      now: NOW,
      env: {},
    });
    expect(exhausted.exhausted).toBe(true);
    expect(exhausted.status).toBe('no_driver_found');
    expect(harness2.rides.rows[0].status).toBe('no_driver_found');
    expect(harness2.rides.rows[0].timeline.at(-1)).toMatchObject({ status: 'no_driver_found' });
    expect(harness2.rides.rows[0].events.at(-1)).toMatchObject({
      type: 'ride.state_changed',
      data: expect.objectContaining({ from: 'searching_driver', to: 'no_driver_found' }),
    });
  });

  it('applies compliance overrides, cooldown and slab preview override at offer time (Phase 3.4)', async () => {
    // ONLINE_ONLY override blocks cash offers even when stored policy is standard/FULL.
    const overrideCash = buildHarness();
    seedDriver(overrideCash, 'rider_1', {
      compliance: { paymentPolicy: 'standard', onlineOnlyOverride: true, duesPaise: 0 },
    });
    const blocked = await overrideCash.service.startDispatch({
      ride: rideDoc({ paymentMode: 'cash' }),
      companyId: 'comp_a',
      now: NOW,
      env: { RIDES_CASH_MODE_ENABLED: 'true' },
    });
    expect(blocked.dispatchedOffers).toHaveLength(0);
    expect(blocked.excluded[0].reasonCodes).toContain('ONLINE_ONLY_CASH_BLOCKED');

    // Slab/abuse override also forces ONLINE_ONLY and previews the 15% locked rate.
    const abuseLock = buildHarness();
    seedDriver(abuseLock, 'rider_1', {
      compliance: { paymentPolicy: 'standard', slabOverrideRateBps: 1500, duesPaise: 0 },
    });
    const abuseCash = await abuseLock.service.startDispatch({
      ride: rideDoc({ paymentMode: 'cash' }),
      companyId: 'comp_a',
      now: NOW,
      env: { RIDES_CASH_MODE_ENABLED: 'true' },
    });
    expect(abuseCash.dispatchedOffers).toHaveLength(0);
    expect(abuseCash.excluded[0].reasonCodes).toContain('ONLINE_ONLY_CASH_BLOCKED');

    const overriddenOffer = await abuseLock.service.startDispatch({
      ride: rideDoc({ paymentMode: 'online' }),
      companyId: 'comp_a',
      now: NOW,
      env: {},
    });
    expect(overriddenOffer.dispatchedOffers).toHaveLength(1);
    expect(overriddenOffer.dispatchedOffers[0].offerSnapshot).toMatchObject({
      commissionPaise: 990,
      netEarningsPaise: 5610,
      slabPreview: {
        rateBps: 1500,
        slabOverrideApplied: true,
        slabLabel: 'override_1500bps',
      },
    });

    // Active compliance cooldown excludes the driver from offers.
    const cooled = buildHarness();
    seedDriver(cooled, 'rider_1', {
      compliance: {
        paymentPolicy: 'standard',
        duesPaise: 0,
        cooldownUntil: new Date(NOW.getTime() + 60_000),
        cooldownReason: 'abuse',
      },
    });
    const cooling = await cooled.service.startDispatch({
      ride: rideDoc({ paymentMode: 'online' }),
      companyId: 'comp_a',
      now: NOW,
      env: {},
    });
    expect(cooling.dispatchedOffers).toHaveLength(0);
    expect(cooling.excluded[0].reasonCodes).toContain('COOLDOWN_ACTIVE');
  });

  it('dispatches hourly rental rides only to captains opted in via acceptsHourlyRentals', async () => {
    const h = buildHarness();
    seedDriver(h, 'rider_opt_out', {
      vehicleClass: 'CAB_MINI',
      seats: 4,
      availability: { acceptsHourlyRentals: false },
    });
    seedDriver(h, 'rider_opt_in', {
      vehicleClass: 'CAB_MINI',
      seats: 4,
      availability: { acceptsHourlyRentals: true },
    });

    const result = await h.service.startDispatch({
      ride: rideDoc({
        rideType: 'rental',
        vehicleClass: 'CAB_MINI',
        rentalSnapshot: {
          packageId: 'pkg_2h_20km',
          includedMinutes: 120,
          includedKm: 20,
          basePackagePaise: 59900,
          extraKmPaise: 1400,
          extraMinPaise: 300,
        },
      }),
      companyId: 'comp_a',
      now: NOW,
      env: {},
    });

    expect(result.excluded).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          riderId: 'rider_opt_out',
          reasonCodes: expect.arrayContaining(['RENTAL_NOT_OPTED_IN']),
        }),
      ]),
    );
    expect(result.dispatchedOffers).toHaveLength(1);
    expect(result.dispatchedOffers[0].riderId).toBe('rider_opt_in');
    expect(result.dispatchedOffers[0].offerSnapshot).toMatchObject({
      rideType: 'rental',
      rentalSnapshot: expect.objectContaining({
        packageId: 'pkg_2h_20km',
        includedMinutes: 120,
        includedKm: 20,
      }),
    });
  });

  it('pushes captain ride offers and expiry inbox notices through RidePushDispatcherService', async () => {
    const notifications = {
      dispatchCaptainOffer: jest.fn(async () => ({})),
      dispatchOfferCancelled: jest.fn(async () => ({})),
      dispatchRideTransition: jest.fn(async () => ({})),
    };
    const h = buildHarness({ notifications });
    seedDriver(h, 'rider_1');
    h.rides.rows.push(rideDoc());
    const result = await h.service.startDispatch({
      ride: rideDoc(),
      companyId: 'comp_a',
      now: NOW,
      env: {},
    });
    expect(result.dispatchedOffers).toHaveLength(1);
    const offer = result.dispatchedOffers[0];
    expect(notifications.dispatchCaptainOffer).toHaveBeenCalledWith(
      expect.objectContaining({
        companyId: 'comp_a',
        rideId: 'rd_1',
        offerId: offer.offerId,
        riderId: 'rider_1',
        expiresAt: offer.expiresAt,
        now: NOW,
        env: {},
      }),
    );

    h.offers.rows[0].expiresAt = new Date(NOW.getTime() - 1000);
    const expired = await h.service.expireDueOffers({
      now: NOW,
      env: {},
      triggerRewave: false,
    });
    expect(expired.expiredCount).toBeGreaterThanOrEqual(1);
    expect(notifications.dispatchOfferCancelled).toHaveBeenCalledWith(
      expect.objectContaining({
        companyId: 'comp_a',
        rideId: 'rd_1',
        offerId: offer.offerId,
        riderId: 'rider_1',
        now: NOW,
        env: {},
      }),
    );
  });
});
