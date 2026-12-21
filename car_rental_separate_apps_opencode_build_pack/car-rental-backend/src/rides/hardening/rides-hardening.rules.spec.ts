import {
  RIDE_HARDENING_DEFAULTS,
  evaluateRideBackupRestoreDrill,
  evaluateRideRaceInvariants,
  evaluateRideSoakResult,
  percentile,
  resolveRideHardeningPolicy,
  summarizeRideLatencies,
} from './rides-hardening.rules';

function raceSnapshot() {
  return {
    rides: [
      { companyId: 'comp_a', rideId: 'rd_1', status: 'driver_assigned' },
      { companyId: 'comp_a', rideId: 'rd_2', status: 'driver_assigned' },
    ],
    offers: [
      { companyId: 'comp_a', offerId: 'ro_1', rideId: 'rd_1', riderId: 'rider_1', status: 'accepted' },
      { companyId: 'comp_a', offerId: 'ro_1b', rideId: 'rd_1', riderId: 'rider_1b', status: 'cancelled' },
      { companyId: 'comp_a', offerId: 'ro_2', rideId: 'rd_2', riderId: 'rider_2', status: 'accepted' },
    ],
    assignments: [
      {
        companyId: 'comp_a',
        assignmentId: 'asg_1',
        rideId: 'rd_1',
        riderId: 'rider_1',
        vehicleId: 'veh_1',
        offerId: 'ro_1',
        status: 'driver_assigned',
        isActive: true,
      },
      {
        companyId: 'comp_a',
        assignmentId: 'asg_2',
        rideId: 'rd_2',
        riderId: 'rider_2',
        vehicleId: 'veh_2',
        offerId: 'ro_2',
        status: 'driver_assigned',
        isActive: true,
      },
    ],
    availabilities: [
      {
        companyId: 'comp_a',
        riderId: 'rider_1',
        status: 'BUSY',
        activeAssignmentId: 'asg_1',
      },
      {
        companyId: 'comp_a',
        riderId: 'rider_1b',
        status: 'ONLINE',
      },
      {
        companyId: 'comp_a',
        riderId: 'rider_2',
        status: 'BUSY',
        activeAssignmentId: 'asg_2',
      },
    ],
  };
}

describe('rides hardening rules (Phase 8.5)', () => {
  it('resolves and clamps load/soak/RTO-RPO policy env', () => {
    expect(resolveRideHardeningPolicy({})).toEqual({
      raceMultiplier: RIDE_HARDENING_DEFAULTS.raceMultiplier,
      p95ThresholdMs: RIDE_HARDENING_DEFAULTS.p95ThresholdMs,
      rtoTargetSec: RIDE_HARDENING_DEFAULTS.rtoTargetSec,
      rpoTargetSec: RIDE_HARDENING_DEFAULTS.rpoTargetSec,
      soakTargetSec: RIDE_HARDENING_DEFAULTS.soakTargetSec,
      soakBatch: RIDE_HARDENING_DEFAULTS.soakBatch,
      soakIntervalMs: RIDE_HARDENING_DEFAULTS.soakIntervalMs,
    });
    expect(
      resolveRideHardeningPolicy({
        RIDES_LOAD_RACE_MULTIPLIER: '9999',
        RIDES_LOAD_P95_MS: '1',
        RIDES_RTO_TARGET_SEC: '5',
        RIDES_RPO_TARGET_SEC: '999999',
        RIDES_SOAK_TARGET_SEC: '1',
        RIDES_SOAK_BATCH: '0',
        RIDES_SOAK_INTERVAL_MS: '-5',
      }),
    ).toEqual({
      raceMultiplier: RIDE_HARDENING_DEFAULTS.maxRaceMultiplier,
      p95ThresholdMs: RIDE_HARDENING_DEFAULTS.minP95ThresholdMs,
      rtoTargetSec: RIDE_HARDENING_DEFAULTS.minRtoTargetSec,
      rpoTargetSec: RIDE_HARDENING_DEFAULTS.maxRpoTargetSec,
      soakTargetSec: RIDE_HARDENING_DEFAULTS.minSoakTargetSec,
      soakBatch: RIDE_HARDENING_DEFAULTS.minSoakBatch,
      soakIntervalMs: RIDE_HARDENING_DEFAULTS.minSoakIntervalMs,
    });
    expect(
      resolveRideHardeningPolicy({
        RIDES_LOAD_RACE_MULTIPLIER: '500',
        RIDES_RTO_TARGET_SEC: '1200',
        RIDES_RPO_TARGET_SEC: '120',
        RIDES_SOAK_TARGET_SEC: '86400',
      }),
    ).toMatchObject({
      raceMultiplier: 500,
      rtoTargetSec: 1200,
      rpoTargetSec: 120,
      soakTargetSec: 86_400,
    });
  });

  it('summarizes latency percentiles deterministically', () => {
    expect(percentile([], 95)).toBe(0);
    expect(percentile([10, 20, 30, 40, 50], 50)).toBe(30);
    expect(percentile([10, 20, 30, 40, 50], 95)).toBe(50);
    expect(percentile([-10, 5, 15, 25, 35, 45, 55, 65, 75, 85], 99)).toBe(85);
    expect(summarizeRideLatencies([2, 4, 6, 8, 10])).toEqual({
      count: 5,
      p50Ms: 6,
      p95Ms: 10,
      p99Ms: 10,
      maxMs: 10,
    });
    expect(summarizeRideLatencies([])).toEqual({
      count: 0,
      p50Ms: 0,
      p95Ms: 0,
      p99Ms: 0,
      maxMs: 0,
    });
  });

  it('passes a clean race batch and flags duplicate/active/offer/availability invariants', () => {
    const clean = raceSnapshot();
    expect(
      evaluateRideRaceInvariants(clean, { requireAssignedRideStatus: true }),
    ).toMatchObject({
      ok: true,
      failures: [],
      acceptedOffers: 2,
      activeAssignments: 2,
      busyAvailabilities: 2,
      busyWithoutActiveAssignment: 0,
    });

    const duplicateRider = raceSnapshot();
    duplicateRider.assignments[1] = {
      ...duplicateRider.assignments[1],
      assignmentId: 'asg_dup',
      riderId: 'rider_1',
      isActive: true,
    };
    duplicateRider.availabilities[2] = {
      companyId: 'comp_a',
      riderId: 'rider_1',
      status: 'BUSY',
      activeAssignmentId: 'asg_dup',
    };
    const dupResult = evaluateRideRaceInvariants(duplicateRider, {
      requireAssignedRideStatus: true,
    });
    expect(dupResult.ok).toBe(false);
    expect(dupResult.failures).toEqual(
      expect.arrayContaining([
        expect.stringContaining('duplicate_active_assignment_rider:comp_a:rider_1:2'),
      ]),
    );

    const duplicateVehicle = raceSnapshot();
    duplicateVehicle.assignments[1] = {
      ...duplicateVehicle.assignments[1],
      vehicleId: 'veh_1',
    };
    expect(evaluateRideRaceInvariants(duplicateVehicle).failures).toEqual(
      expect.arrayContaining([
        expect.stringContaining('duplicate_active_assignment_vehicle:comp_a:veh_1:2'),
      ]),
    );

    const duplicateAccepted = raceSnapshot();
    duplicateAccepted.offers.push({
      companyId: 'comp_a',
      offerId: 'ro_extra',
      rideId: 'rd_1',
      riderId: 'rider_extra',
      status: 'accepted',
    });
    expect(evaluateRideRaceInvariants(duplicateAccepted).failures).toEqual(
      expect.arrayContaining([
        expect.stringContaining('duplicate_accepted_offer_ride:comp_a:rd_1:2'),
        expect.stringContaining('accepted_offer_without_active_assignment:comp_a:rd_1:ro_extra'),
      ]),
    );

    const broken = raceSnapshot();
    broken.offers[0] = { ...broken.offers[0], status: 'cancelled' };
    broken.rides[0] = { ...broken.rides[0], status: 'searching_driver' };
    broken.availabilities[0] = {
      companyId: 'comp_a',
      riderId: 'rider_1',
      status: 'ONLINE',
      activeAssignmentId: 'wrong',
    };
    const brokenResult = evaluateRideRaceInvariants(broken, {
      requireAssignedRideStatus: true,
    });
    expect(brokenResult.failures).toEqual(
      expect.arrayContaining([
        expect.stringContaining('active_assignment_offer_status:comp_a:rd_1:ro_1:cancelled'),
        expect.stringContaining('active_assignment_ride_status:comp_a:rd_1:searching_driver'),
        expect.stringContaining('active_assignment_availability_not_busy:comp_a:rider_1:ONLINE'),
      ]),
    );

    const staleBusy = raceSnapshot();
    staleBusy.availabilities.push({
      companyId: 'comp_a',
      riderId: 'rider_ghost',
      status: 'BUSY',
      activeAssignmentId: 'asg_ghost',
    });
    staleBusy.assignments.splice(1, 1);
    staleBusy.offers.splice(2, 1);
    staleBusy.rides[1] = { ...staleBusy.rides[1], status: 'searching_driver' };
    staleBusy.availabilities[2] = {
      companyId: 'comp_a',
      riderId: 'rider_2',
      status: 'ONLINE',
    };
    const stale = evaluateRideRaceInvariants(staleBusy, {
      requireAssignedRideStatus: true,
    });
    expect(stale.busyWithoutActiveAssignment).toBe(1);
    expect(stale.failures).toEqual(
      expect.arrayContaining([
        expect.stringContaining('busy_availability_without_assignment:comp_a:rider_ghost'),
      ]),
    );
  });

  it('evaluates local accelerated soak separately from the 24h full target', () => {
    expect(
      evaluateRideSoakResult({
        elapsedSec: 15,
        targetSec: 86_400,
        cycles: 41,
        invariantFailures: 0,
        errors: 0,
        latenciesMs: [80, 120, 200],
        latencyLimitMs: 5000,
      }),
    ).toMatchObject({
      ok: true,
      fullTargetMet: false,
      failures: [],
      latency: { count: 3, p95Ms: 200 },
    });
    expect(
      evaluateRideSoakResult({
        elapsedSec: 15,
        targetSec: 86_400,
        cycles: 41,
        invariantFailures: 0,
        errors: 0,
        latenciesMs: [80, 120, 200],
        latencyLimitMs: 5000,
        requireFullTarget: true,
      }),
    ).toMatchObject({ ok: false, fullTargetMet: false });
    expect(
      evaluateRideSoakResult({
        elapsedSec: 86_400,
        targetSec: 86_400,
        cycles: 1,
        invariantFailures: 0,
        errors: 0,
        latenciesMs: [10, 20],
        latencyLimitMs: 5000,
        requireFullTarget: true,
      }),
    ).toMatchObject({ ok: true, fullTargetMet: true });
    expect(
      evaluateRideSoakResult({
        elapsedSec: 30,
        targetSec: 86_400,
        cycles: 0,
        invariantFailures: 2,
        errors: 1,
        latenciesMs: [6000],
        latencyLimitMs: 5000,
      }).failures,
    ).toEqual(
      expect.arrayContaining([
        'soak_errors:1',
        'soak_invariant_failures:2',
        'soak_p95_over_limit:6000>5000',
        'soak_no_cycles',
      ]),
    );
  });

  it('checks backup/restore verification and RTO/RPO targets', () => {
    const base = {
      latestSourceWriteAt: '2026-12-21T12:00:00.000Z',
      latestRestoredWriteAt: '2026-12-21T12:00:00.000Z',
      backupCompletedAt: '2026-12-21T12:00:10.000Z',
      incidentAt: '2026-12-21T12:01:10.000Z',
      restoreVerifiedAt: '2026-12-21T12:03:10.000Z',
      sourceCollections: 24,
      restoredCollections: 24,
      sourceDocuments: 1200,
      restoredDocuments: 1200,
      sourceIndexes: 98,
      restoredIndexes: 98,
      missingCollections: [],
      missingIndexes: [],
      keyDocumentsVerified: true,
      policy: { rtoTargetSec: 3600, rpoTargetSec: 300 },
    };
    expect(evaluateRideBackupRestoreDrill(base)).toMatchObject({
      ok: true,
      failures: [],
      backupAgeSec: 60,
      rtoSec: 120,
      rpoSec: 60,
      dataLossSec: 0,
      withinRto: true,
      withinRpo: true,
    });

    const slow = evaluateRideBackupRestoreDrill({
      ...base,
      backupCompletedAt: '2026-12-21T11:50:00.000Z',
      incidentAt: '2026-12-21T12:00:00.000Z',
      restoreVerifiedAt: '2026-12-21T13:05:00.000Z',
      policy: { rtoTargetSec: 3600, rpoTargetSec: 300 },
    });
    expect(slow).toMatchObject({
      ok: false,
      withinRto: false,
      withinRpo: false,
    });
    expect(slow.failures).toEqual(
      expect.arrayContaining([
        'rto_exceeded:3900>3600',
        'rpo_exceeded:600>300',
      ]),
    );

    const drift = evaluateRideBackupRestoreDrill({
      ...base,
      restoredCollections: 23,
      restoredDocuments: 1199,
      restoredIndexes: 97,
      missingCollections: ['ride_webhook_events'],
      missingIndexes: ['ux_rides_ride_id'],
      keyDocumentsVerified: false,
      latestRestoredWriteAt: '2026-12-21T11:59:30.000Z',
    });
    expect(drift.ok).toBe(false);
    expect(drift.dataLossSec).toBe(30);
    expect(drift.rpoSec).toBe(60);
    expect(drift.failures).toEqual(
      expect.arrayContaining([
        'collection_count_mismatch:24!=23',
        'document_count_mismatch:1200!=1199',
        'index_count_mismatch:98!=97',
        'missing_collections:ride_webhook_events',
        'missing_indexes:ux_rides_ride_id',
        'key_documents_missing_or_mismatch',
        'restored_latest_write_behind_source:30s',
      ]),
    );

    const missingDates = evaluateRideBackupRestoreDrill({
      ...base,
      backupCompletedAt: null,
      incidentAt: 'bad',
      restoreVerifiedAt: undefined,
    });
    expect(missingDates.failures).toEqual(
      expect.arrayContaining([
        'missing_backup_completed_at',
        'missing_incident_at',
        'missing_restore_verified_at',
      ]),
    );
  });
});
