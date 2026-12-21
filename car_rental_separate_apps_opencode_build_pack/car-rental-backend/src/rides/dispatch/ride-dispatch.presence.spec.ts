import { h3CellsForRadius } from '../../delivery/geo/geo.util';
import { RideDispatchService } from './ride-dispatch.service';
import { createInMemoryModel } from '../rides/ride-test.models';
import {
  availabilityRowToPresenceSnapshot,
  buildRideEligibilityProjectionFromRows,
} from '../presence/rides-presence.rules';

const NOW = new Date('2026-12-21T10:30:00.000Z');
const PICKUP = { lat: 17.44, lng: 78.44, addressLabel: 'Hitech City Gate' };
const DROP = { lat: 17.45, lng: 78.46, addressLabel: 'Jubilee Hills' };
const H3_CELL = h3CellsForRadius(PICKUP.lat, PICKUP.lng, 2, 9)[0];

function rideDoc(overrides: Record<string, any> = {}) {
  return {
    rideId: 'rd_hot_1',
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
    timeline: [
      {
        status: 'searching_driver',
        at: NOW.toISOString(),
        actor: { type: 'customer', id: 'cust_1' },
      },
    ],
    events: [{ seq: 1, rideId: 'rd_hot_1', type: 'ride.created', data: {}, sentAt: NOW.toISOString() }],
    version: 0,
    eventSequence: 1,
    ...overrides,
  };
}

function hotProjection(riderId = 'rider_hot') {
  const future = new Date(NOW.getTime() + 86_400_000);
  return buildRideEligibilityProjectionFromRows({
    companyId: 'comp_a',
    riderId,
    now: NOW,
    rider: {
      riderId,
      companyId: 'comp_a',
      status: 'active',
      kycStatus: 'approved',
      documentsVerified: true,
      activeVehicleId: `veh_${riderId}`,
      rating: 4.9,
      acceptanceRate: 96,
      completedJobs: 80,
      priorityDispatchWeight: 4,
      lastJobCompletedAt: new Date(NOW.getTime() - 120_000),
    },
    vehicleRows: [
      {
        vehicleId: `veh_${riderId}`,
        companyId: 'comp_a',
        vehicleClass: 'BIKE',
        seats: 1,
        isAC: false,
        status: 'active',
      },
    ],
    documentRows: [
      { documentId: 'doc_dl', type: 'driving_licence', status: 'approved', expiresAt: future },
      { documentId: 'doc_rc', type: 'rc', vehicleId: `veh_${riderId}`, status: 'approved' },
      { documentId: 'doc_ins', type: 'insurance', vehicleId: `veh_${riderId}`, status: 'verified' },
      { documentId: 'doc_puc', type: 'puc', vehicleId: `veh_${riderId}`, status: 'verified' },
    ],
    subscription: null,
    complianceRow: {
      paymentPolicy: 'standard',
      duesPaise: 0,
      onlineSharePct: 60,
      blocked: false,
    },
  });
}

function hotPresence(riderId = 'rider_hot') {
  return availabilityRowToPresenceSnapshot(
    'comp_a',
    riderId,
    {
      status: 'ONLINE',
      acceptingJobs: true,
      lat: PICKUP.lat + 0.002,
      lng: PICKUP.lng + 0.002,
      accuracyM: 15,
      h3r9: H3_CELL,
      lastHeartbeatAt: new Date(NOW.getTime() - 5_000),
      lastLocationAt: new Date(NOW.getTime() - 5_000),
      stale: false,
      mockLocationFlagged: false,
    },
    { riderExists: true, persistedAt: NOW },
  );
}

function seedLegacyDriver(models: any, riderId: string) {
  const future = new Date(NOW.getTime() + 86_400_000);
  const vehicleId = `veh_${riderId}`;
  models.riders.rows.push({
    riderId,
    companyId: 'comp_a',
    status: 'active',
    kycStatus: 'approved',
    documentsVerified: true,
    activeVehicleId: vehicleId,
    rating: 4.8,
    acceptanceRate: 92,
    completedJobs: 60,
    priorityDispatchWeight: 8,
  });
  models.vehicles.rows.push({
    vehicleId,
    riderId,
    companyId: 'comp_a',
    vehicleClass: 'BIKE',
    seats: 1,
    isAC: false,
    status: 'active',
  });
  models.documents.rows.push(
    { documentId: 'dl', riderId, companyId: 'comp_a', type: 'driving_licence', status: 'verified', expiresAt: future },
    { documentId: 'rc', riderId, companyId: 'comp_a', vehicleId, type: 'rc', status: 'approved' },
    { documentId: 'ins', riderId, companyId: 'comp_a', vehicleId, type: 'insurance', status: 'verified' },
    { documentId: 'puc', riderId, companyId: 'comp_a', vehicleId, type: 'puc', status: 'verified' },
  );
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
  });
  models.compliance.rows.push({
    companyId: 'comp_a',
    riderId,
    paymentPolicy: 'standard',
    duesPaise: 0,
  });
}

function buildModels() {
  return {
    rides: createInMemoryModel({ name: 'rides', unique: [{ fields: ['rideId'] }] }),
    offers: createInMemoryModel({ name: 'ride_offers', unique: [{ fields: ['offerId'] }] }),
    assignments: createInMemoryModel({
      name: 'ride_assignments',
      unique: [
        { fields: ['assignmentId'] },
        { fields: ['rideId'], partialFilterExpression: { isActive: true } },
        { fields: ['riderId'], partialFilterExpression: { isActive: true } },
        { fields: ['vehicleId'], partialFilterExpression: { isActive: true } },
      ],
    }),
    riders: createInMemoryModel({ name: 'riders' }),
    availabilities: createInMemoryModel({ name: 'rideravailability' }),
    vehicles: createInMemoryModel({ name: 'ridervehicles' }),
    documents: createInMemoryModel({ name: 'riderdocuments' }),
    subscriptions: createInMemoryModel({ name: 'ridersubscriptions' }),
    compliance: createInMemoryModel({ name: 'rider_compliance_states' }),
  };
}

function presencesStub(hotCandidates: any) {
  return {
    isReady: () => true,
    getCandidates: jest.fn(hotCandidates),
    ensureEligibilityProjection: jest.fn(async () => null),
  };
}

describe('RideDispatchService presence hot path (Phase 8.1)', () => {
  it('dispatches from Redis presence + cached eligibility projection without DB candidate reads', async () => {
    const models = buildModels();
    const ride = rideDoc();
    models.rides.rows.push(ride);
    const projection = hotProjection();
    const presenceStub = presencesStub(async () => [
      { presence: hotPresence(), projection, distanceKm: 0.28 },
    ]);
    const audit = { write: jest.fn(async () => undefined) };
    const backboneStub = {
      isReady: () => true,
      scheduleOfferExpiry: jest.fn(async () => true),
    };
    // Rider/availability/vehicle/document/subscription/compliance models are
    // intentionally omitted: the hot path must not need them.
    const service = new RideDispatchService(
      models.rides.model,
      models.offers.model,
      models.assignments.model,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      audit as any,
      presenceStub as any,
      backboneStub as any,
    );

    const result = await service.startDispatch({ ride, companyId: 'comp_a', now: NOW, env: {} });
    expect(result.skipped).toBe(false);
    expect(result.dispatchedOffers).toHaveLength(1);
    expect(result.dispatchedOffers[0]).toMatchObject({
      riderId: 'rider_hot',
      vehicleId: 'veh_rider_hot',
      wave: 1,
    });
    expect(presenceStub.getCandidates).toHaveBeenCalledWith(
      'comp_a',
      { lat: PICKUP.lat, lng: PICKUP.lng },
      2,
      NOW,
      expect.objectContaining({ heartbeatMaxAgeSec: 45 }),
    );
    expect(presenceStub.ensureEligibilityProjection).not.toHaveBeenCalled();
    expect(backboneStub.scheduleOfferExpiry).toHaveBeenCalledTimes(1);
    expect(backboneStub.scheduleOfferExpiry).toHaveBeenCalledWith(
      ride,
      expect.objectContaining({ offerId: expect.any(String), riderId: 'rider_hot' }),
      expect.objectContaining({ now: NOW, env: {} }),
    );
    expect(models.offers.rows).toHaveLength(1);
  });

  it('hydrates a missing projection through ensureEligibilityProjection and still uses the hot path', async () => {
    const models = buildModels();
    const ride = rideDoc();
    models.rides.rows.push(ride);
    const projection = hotProjection('rider_hydrate');
    const presenceStub = presencesStub(async () => [
      { presence: hotPresence('rider_hydrate'), projection: null, distanceKm: 0.3 },
    ]);
    presenceStub.ensureEligibilityProjection.mockResolvedValue(projection as any);
    const service = new RideDispatchService(
      models.rides.model,
      models.offers.model,
      models.assignments.model,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      { write: jest.fn(async () => undefined) } as any,
      presenceStub as any,
    );

    const result = await service.startDispatch({ ride, companyId: 'comp_a', now: NOW, env: {} });
    expect(result.dispatchedOffers).toHaveLength(1);
    expect(result.dispatchedOffers[0].riderId).toBe('rider_hydrate');
    expect(presenceStub.ensureEligibilityProjection).toHaveBeenCalledTimes(1);
    expect(presenceStub.ensureEligibilityProjection).toHaveBeenCalledWith(
      'comp_a',
      'rider_hydrate',
      expect.objectContaining({ env: {}, now: NOW }),
    );
  });

  it('falls back to the Mongo H3 query when Redis has no hot rows or throws', async () => {
    for (const stub of [
      presencesStub(async () => []),
      presencesStub(async () => {
        throw new Error('redis down');
      }),
    ]) {
      const models = buildModels();
      seedLegacyDriver(models, 'rider_legacy');
      const ride = rideDoc({ rideId: 'rd_legacy_1' });
      models.rides.rows.push(ride);
      const service = new RideDispatchService(
        models.rides.model,
        models.offers.model,
        models.assignments.model,
        models.riders.model,
        models.availabilities.model,
        models.vehicles.model,
        models.documents.model,
        models.subscriptions.model,
        models.compliance.model,
        { write: jest.fn(async () => undefined) } as any,
        stub as any,
      );
      const result = await service.startDispatch({ ride, companyId: 'comp_a', now: NOW, env: {} });
      expect(result.dispatchedOffers).toHaveLength(1);
      expect(result.dispatchedOffers[0]).toMatchObject({
        riderId: 'rider_legacy',
        vehicleId: 'veh_rider_legacy',
      });
      expect(stub.getCandidates).toHaveBeenCalled();
    }
  });
});
