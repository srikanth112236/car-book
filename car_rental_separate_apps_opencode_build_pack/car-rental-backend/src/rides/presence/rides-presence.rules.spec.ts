import {
  RIDE_PRESENCE_DEFAULTS,
  RIDES_PRESENCE_KEYS,
  availabilityRowToPresenceSnapshot,
  buildRideEligibilityCandidateFromPresence,
  buildRideEligibilityProjectionFromRows,
  mergeRidePresencePatch,
  normalizeRidePresenceSnapshot,
  presenceSnapshotToAvailabilityRow,
  resolveRidesPresencePolicy,
  shouldPersistRideLocationSample,
} from './rides-presence.rules';

const NOW = new Date('2026-12-21T10:00:00.000Z');

describe('rides presence rules (Phase 8.1)', () => {
  it('resolves presence policy defaults and clamps env overrides', () => {
    expect(resolveRidesPresencePolicy({})).toEqual({
      persistIntervalMs: RIDE_PRESENCE_DEFAULTS.persistIntervalMs,
      presenceTtlSec: RIDE_PRESENCE_DEFAULTS.presenceTtlSec,
      projectionTtlSec: RIDE_PRESENCE_DEFAULTS.projectionTtlSec,
    });
    expect(
      resolveRidesPresencePolicy({
        RIDES_LOCATION_PERSIST_INTERVAL_MS: '1',
        RIDES_PRESENCE_TTL_SEC: '999',
        RIDES_ELIGIBILITY_PROJECTION_TTL_SEC: '1',
      }),
    ).toEqual({ persistIntervalMs: 1_000, presenceTtlSec: 300, projectionTtlSec: 10 });
    expect(
      resolveRidesPresencePolicy({
        RIDES_LOCATION_PERSIST_INTERVAL_MS: '999999',
        RIDES_PRESENCE_TTL_SEC: '1',
        RIDES_ELIGIBILITY_PROJECTION_TTL_SEC: '999999',
      }),
    ).toEqual({ persistIntervalMs: 30_000, presenceTtlSec: 5, projectionTtlSec: 900 });
    expect(
      resolveRidesPresencePolicy({
        RIDES_LOCATION_PERSIST_INTERVAL_MS: 'abc',
        RIDES_PRESENCE_TTL_SEC: '',
      }),
    ).toEqual({
      persistIntervalMs: RIDE_PRESENCE_DEFAULTS.persistIntervalMs,
      presenceTtlSec: RIDE_PRESENCE_DEFAULTS.presenceTtlSec,
      projectionTtlSec: RIDE_PRESENCE_DEFAULTS.projectionTtlSec,
    });
  });

  it('builds namespaced keys with encoded segments', () => {
    expect(RIDES_PRESENCE_KEYS.rider('comp a', 'rider/1')).toBe(
      'rides:presence:rider:comp%20a:rider%2F1',
    );
    expect(RIDES_PRESENCE_KEYS.geo('comp_a')).toBe('rides:presence:geo:comp_a');
    expect(RIDES_PRESENCE_KEYS.h3('comp_a', '8928308280fffff')).toBe(
      'rides:presence:h3:comp_a:8928308280fffff',
    );
    expect(RIDES_PRESENCE_KEYS.eligibility('comp_a', 'rider_1')).toBe(
      'rides:presence:eligibility:comp_a:rider_1',
    );
  });

  it('round-trips availability state through the hot presence snapshot', () => {
    const snapshot = availabilityRowToPresenceSnapshot(
      'comp_a',
      'rider_1',
      {
        status: 'ONLINE',
        acceptingJobs: true,
        version: 4,
        since: new Date(NOW.getTime() - 60_000),
        lastHeartbeatAt: NOW,
        lastLocationAt: new Date(NOW.getTime() - 1_000),
        lat: 17.4483,
        lng: 78.3915,
        accuracyM: 12,
        h3r8: '882a',
        h3r9: '892a',
        lastSeq: 11,
        stale: false,
        mockLocationFlagged: false,
        activeJobId: 'ride_1',
        activeAssignmentId: 'asg_1',
        sosActiveUntil: new Date(NOW.getTime() + 30 * 60_000),
        sosEventId: 'sos_1',
        sosZoneIds: ['zone_a', ''],
        updatedAt: NOW,
      },
      { persistedAt: NOW, riderExists: true },
    );
    expect(snapshot).toMatchObject({
      companyId: 'comp_a',
      riderId: 'rider_1',
      status: 'ONLINE',
      acceptingJobs: true,
      version: 4,
      lat: 17.4483,
      lng: 78.3915,
      accuracyM: 12,
      h3r8: '882a',
      h3r9: '892a',
      seq: 11,
      activeJobId: 'ride_1',
      activeAssignmentId: 'asg_1',
      sosEventId: 'sos_1',
      sosZoneIds: ['zone_a'],
      persistedAt: NOW.toISOString(),
      riderExists: true,
    });
    expect(normalizeRidePresenceSnapshot(JSON.parse(JSON.stringify(snapshot)))).toMatchObject({
      seq: 11,
      persistedAt: NOW.toISOString(),
      status: 'ONLINE',
    });
    const row = presenceSnapshotToAvailabilityRow(snapshot);
    expect(row).toMatchObject({
      status: 'ONLINE',
      acceptingJobs: true,
      lat: 17.4483,
      lng: 78.3915,
      geo: { type: 'Point', coordinates: [78.3915, 17.4483] },
      lastSeq: 11,
      activeJobId: 'ride_1',
      activeAssignmentId: 'asg_1',
    });
    expect(row.lastHeartbeatAt).toBeInstanceOf(Date);
    expect(row.sosZoneIds).toEqual(['zone_a']);
  });

  it('normalizes malformed cache data and drops invalid coordinates', () => {
    expect(normalizeRidePresenceSnapshot(null)).toBeNull();
    expect(normalizeRidePresenceSnapshot({ companyId: '', riderId: 'r1' })).toBeNull();
    expect(normalizeRidePresenceSnapshot('bad')).toBeNull();
    const cleaned = normalizeRidePresenceSnapshot({
      companyId: 'comp_a',
      riderId: 'rider_1',
      status: 'idle',
      acceptingJobs: 'yes',
      lat: 999,
      lng: 78,
      stale: 'true',
      mockLocationFlagged: 1,
    });
    expect(cleaned).toMatchObject({
      status: 'IDLE',
      acceptingJobs: false,
      stale: false,
      mockLocationFlagged: false,
      riderExists: true,
    });
    expect(cleaned?.lat).toBeUndefined();
    expect(cleaned?.lng).toBeUndefined();
  });

  it('merges availability patches with undefined untouched and null clearing', () => {
    const base = availabilityRowToPresenceSnapshot('comp_a', 'rider_1', {
      status: 'ONLINE',
      acceptingJobs: true,
      lat: 12.97,
      lng: 77.59,
      h3r9: '892a',
      activeJobId: 'ride_1',
      persistedAt: new Date(NOW.getTime() - 5000),
    });
    const paused = mergeRidePresencePatch(base, 'comp_a', 'rider_1', {
      status: 'PAUSED',
      acceptingJobs: false,
      activeJobId: null,
      lat: undefined,
      version: 2,
    });
    expect(paused).toMatchObject({
      status: 'PAUSED',
      acceptingJobs: false,
      lat: 12.97,
      h3r9: '892a',
      version: 2,
      persistedAt: new Date(NOW.getTime() - 5000).toISOString(),
    });
    expect(paused.activeJobId).toBeUndefined();
  });

  it('samples persistence by time bucket and forces state transitions', () => {
    const intervalMs = 10_000;
    expect(
      shouldPersistRideLocationSample({
        previousPersistedAt: new Date(NOW.getTime() - 9_999),
        now: NOW,
        intervalMs,
      }),
    ).toBe(false);
    expect(
      shouldPersistRideLocationSample({
        previousPersistedAt: new Date(NOW.getTime() - 10_000),
        now: NOW,
        intervalMs,
      }),
    ).toBe(true);
    expect(
      shouldPersistRideLocationSample({
        previousPersistedAt: new Date(NOW.getTime() - 1_000),
        now: NOW,
        intervalMs,
        force: true,
      }),
    ).toBe(true);
    expect(
      shouldPersistRideLocationSample({ previousPersistedAt: null, now: NOW, intervalMs }),
    ).toBe(true);
    expect(
      shouldPersistRideLocationSample({
        previousPersistedAt: 'not-a-date',
        now: NOW,
        intervalMs,
      }),
    ).toBe(true);
    expect(
      shouldPersistRideLocationSample({
        previousPersistedAt: new Date(NOW.getTime() + 60_000),
        now: NOW,
        intervalMs,
      }),
    ).toBe(true);
  });

  it('builds cached eligibility projections and live candidates without fabricating facts', () => {
    const projection = buildRideEligibilityProjectionFromRows({
      companyId: 'comp_a',
      riderId: 'rider_1',
      now: NOW,
      rider: {
        riderId: 'rider_1',
        companyId: 'comp_a',
        status: 'active',
        kycStatus: 'approved',
        documentsVerified: true,
        activeVehicleId: 'veh_1',
        rating: 4.8,
        acceptanceRate: 91,
        completedJobs: 40,
        priorityDispatchWeight: 2,
        lastJobCompletedAt: new Date(NOW.getTime() - 120_000),
      },
      vehicleRows: [
        {
          vehicleId: 'veh_1',
          companyId: 'comp_a',
          vehicleClass: 'AUTO',
          seats: 3,
          isAC: false,
          status: 'active',
        },
      ],
      documentRows: [
        {
          documentId: 'doc_dl',
          type: 'driving_licence',
          status: 'approved',
          vehicleId: 'veh_1',
        },
      ],
      subscription: null,
      complianceRow: {
        paymentPolicy: 'online_only',
        slabOverrideRateBps: 999.9,
        onlineSharePct: 55,
        duesPaise: 1200,
        blocked: false,
      },
    });
    expect(projection).toMatchObject({
      version: 1,
      companyId: 'comp_a',
      riderId: 'rider_1',
      activeVehicleId: 'veh_1',
      candidate: {
        earningsModel: 'commission',
        commissionModeActive: true,
        vehicle: {
          vehicleId: 'veh_1',
          vehicleClass: 'AUTO',
          seats: 3,
          isAC: false,
          active: true,
        },
        documents: [{ documentId: 'doc_dl', type: 'driving_licence', status: 'approved' }],
        compliance: {
          paymentPolicy: 'online_only',
          slabOverrideRateBps: 999,
          onlineSharePct: 55,
          duesPaise: 1200,
          blocked: false,
        },
      },
    });
    expect(projection.candidate.rider).toMatchObject({
      rating: 4.8,
      acceptanceRate: 91,
      completedJobs: 40,
    });

    const presence = availabilityRowToPresenceSnapshot('comp_a', 'rider_1', {
      status: 'ONLINE',
      acceptingJobs: true,
      lat: 17.45,
      lng: 78.39,
      accuracyM: 14,
      lastHeartbeatAt: NOW,
      lastLocationAt: NOW,
      mockLocationFlagged: false,
    });
    const candidate = buildRideEligibilityCandidateFromPresence(presence, projection, 1.25);
    expect(candidate).toMatchObject({
      availability: {
        status: 'ONLINE',
        acceptingJobs: true,
        lastHeartbeatAt: NOW.toISOString(),
        stale: false,
      },
      location: {
        lat: 17.45,
        lng: 78.39,
        accuracyM: 14,
        capturedAt: NOW.toISOString(),
        mocked: false,
        spoofed: false,
      },
      activeRideCount: 0,
      distanceToPickupKm: 1.25,
      etaToPickupMin: null,
    });
    const busyPresence = mergeRidePresencePatch(presence, 'comp_a', 'rider_1', {
      activeJobId: 'ride_9',
      mockLocationFlagged: true,
    });
    const busy = buildRideEligibilityCandidateFromPresence(busyPresence, projection, 1.25);
    expect(busy.activeRideCount).toBe(1);
    expect(busy.location).toMatchObject({ mocked: true, spoofed: true });
  });
});
