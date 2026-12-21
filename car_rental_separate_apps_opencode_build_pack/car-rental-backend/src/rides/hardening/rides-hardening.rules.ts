/**
 * Local Rides Phase 8.5 load/soak/chaos + backup/restore pure rules.
 *
 * Deterministic helpers shared by the real-Mongo load/soak harness, the
 * backup/restore RTO-RPO drill and unit tests. No I/O lives here.
 */
export const RIDE_HARDENING_DEFAULTS = {
  raceMultiplier: 100,
  minRaceMultiplier: 10,
  maxRaceMultiplier: 500,
  p95ThresholdMs: 5_000,
  minP95ThresholdMs: 50,
  maxP95ThresholdMs: 120_000,
  rtoTargetSec: 3_600,
  minRtoTargetSec: 60,
  maxRtoTargetSec: 86_400,
  rpoTargetSec: 300,
  minRpoTargetSec: 30,
  maxRpoTargetSec: 7_200,
  soakTargetSec: 86_400,
  minSoakTargetSec: 60,
  maxSoakTargetSec: 7 * 86_400,
  soakBatch: 10,
  minSoakBatch: 1,
  maxSoakBatch: 100,
  soakIntervalMs: 1_000,
  minSoakIntervalMs: 0,
  maxSoakIntervalMs: 60_000,
} as const;

export interface RideHardeningPolicy {
  raceMultiplier: number;
  p95ThresholdMs: number;
  rtoTargetSec: number;
  rpoTargetSec: number;
  soakTargetSec: number;
  soakBatch: number;
  soakIntervalMs: number;
}

function envInt(
  env: NodeJS.ProcessEnv | undefined,
  key: string,
  fallback: number,
  min: number,
  max: number,
): number {
  const raw = env?.[key];
  if (raw === undefined || raw === null || String(raw).trim() === '') return fallback;
  const parsed = Number.parseInt(String(raw), 10);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(max, Math.max(min, Math.trunc(parsed)));
}

export function resolveRideHardeningPolicy(
  env: NodeJS.ProcessEnv = process.env,
): RideHardeningPolicy {
  return {
    raceMultiplier: envInt(
      env,
      'RIDES_LOAD_RACE_MULTIPLIER',
      RIDE_HARDENING_DEFAULTS.raceMultiplier,
      RIDE_HARDENING_DEFAULTS.minRaceMultiplier,
      RIDE_HARDENING_DEFAULTS.maxRaceMultiplier,
    ),
    p95ThresholdMs: envInt(
      env,
      'RIDES_LOAD_P95_MS',
      RIDE_HARDENING_DEFAULTS.p95ThresholdMs,
      RIDE_HARDENING_DEFAULTS.minP95ThresholdMs,
      RIDE_HARDENING_DEFAULTS.maxP95ThresholdMs,
    ),
    rtoTargetSec: envInt(
      env,
      'RIDES_RTO_TARGET_SEC',
      RIDE_HARDENING_DEFAULTS.rtoTargetSec,
      RIDE_HARDENING_DEFAULTS.minRtoTargetSec,
      RIDE_HARDENING_DEFAULTS.maxRtoTargetSec,
    ),
    rpoTargetSec: envInt(
      env,
      'RIDES_RPO_TARGET_SEC',
      RIDE_HARDENING_DEFAULTS.rpoTargetSec,
      RIDE_HARDENING_DEFAULTS.minRpoTargetSec,
      RIDE_HARDENING_DEFAULTS.maxRpoTargetSec,
    ),
    soakTargetSec: envInt(
      env,
      'RIDES_SOAK_TARGET_SEC',
      RIDE_HARDENING_DEFAULTS.soakTargetSec,
      RIDE_HARDENING_DEFAULTS.minSoakTargetSec,
      RIDE_HARDENING_DEFAULTS.maxSoakTargetSec,
    ),
    soakBatch: envInt(
      env,
      'RIDES_SOAK_BATCH',
      RIDE_HARDENING_DEFAULTS.soakBatch,
      RIDE_HARDENING_DEFAULTS.minSoakBatch,
      RIDE_HARDENING_DEFAULTS.maxSoakBatch,
    ),
    soakIntervalMs: envInt(
      env,
      'RIDES_SOAK_INTERVAL_MS',
      RIDE_HARDENING_DEFAULTS.soakIntervalMs,
      RIDE_HARDENING_DEFAULTS.minSoakIntervalMs,
      RIDE_HARDENING_DEFAULTS.maxSoakIntervalMs,
    ),
  };
}

function round2(value: number): number {
  return Math.round((Number(value) || 0) * 100) / 100;
}

export interface RideLatencySummary {
  count: number;
  p50Ms: number;
  p95Ms: number;
  p99Ms: number;
  maxMs: number;
}

export function percentile(values: number[], pct: number): number {
  if (!values.length) return 0;
  const sorted = values.filter((value) => Number.isFinite(value)).sort((a, b) => a - b);
  if (!sorted.length) return 0;
  const safePct = Math.min(100, Math.max(0, Number(pct) || 0));
  const index = Math.min(sorted.length - 1, Math.max(0, Math.ceil((safePct / 100) * sorted.length) - 1));
  return round2(sorted[index]);
}

export function summarizeRideLatencies(values: number[]): RideLatencySummary {
  const nums = (Array.isArray(values) ? values : []).filter((value) => Number.isFinite(value));
  if (!nums.length) return { count: 0, p50Ms: 0, p95Ms: 0, p99Ms: 0, maxMs: 0 };
  return {
    count: nums.length,
    p50Ms: percentile(nums, 50),
    p95Ms: percentile(nums, 95),
    p99Ms: percentile(nums, 99),
    maxMs: round2(Math.max(...nums)),
  };
}

export interface RideRaceInvariantInput {
  rides?: any[];
  offers?: any[];
  assignments?: any[];
  availabilities?: any[];
}

export interface RideRaceInvariantOptions {
  requireAssignedRideStatus?: boolean;
  checkAvailability?: boolean;
  requireOfferAssignmentLink?: boolean;
}

export interface RideRaceInvariantResult {
  ok: boolean;
  failures: string[];
  acceptedOffers: number;
  activeAssignments: number;
  busyAvailabilities: number;
  busyWithoutActiveAssignment: number;
}

function sameId(value: unknown): string {
  return String(value ?? '').trim();
}

/**
 * Verify zero double-booking invariants for a synthetic dispatch race batch.
 * Checks active assignment uniqueness by ride/rider/vehicle, accepted offer
 * uniqueness/completeness, active ride status linkage and (when present)
 * availability BUSY linkage. Returns deterministic failure strings.
 */
export function evaluateRideRaceInvariants(
  input: RideRaceInvariantInput,
  options: RideRaceInvariantOptions = {},
): RideRaceInvariantResult {
  const rides = Array.isArray(input?.rides) ? input.rides : [];
  const offers = Array.isArray(input?.offers) ? input.offers : [];
  const assignments = Array.isArray(input?.assignments) ? input.assignments : [];
  const availabilities = Array.isArray(input?.availabilities) ? input.availabilities : [];
  const failures: string[] = [];
  const acceptedOffers = offers.filter((offer) => String(offer?.status ?? '') === 'accepted');
  const activeAssignments = assignments.filter((assignment) => assignment?.isActive === true);
  const activeByRide = new Map<string, any[]>();
  const activeByRider = new Map<string, any[]>();
  const activeByVehicle = new Map<string, any[]>();
  const add = (map: Map<string, any[]>, key: string, row: any) => {
    if (!key) return;
    const list = map.get(key) ?? [];
    list.push(row);
    map.set(key, list);
  };
  for (const assignment of activeAssignments) {
    const base = `${sameId(assignment.companyId)}:${sameId(assignment.rideId)}`;
    if (!sameId(assignment.assignmentId)) failures.push(`active_assignment_missing_id:${base}`);
    if (!sameId(assignment.rideId)) failures.push(`active_assignment_missing_ride:${base}`);
    if (!sameId(assignment.riderId)) failures.push(`active_assignment_missing_rider:${base}`);
    if (!sameId(assignment.vehicleId)) failures.push(`active_assignment_missing_vehicle:${base}`);
    add(activeByRide, base, assignment);
    add(activeByRider, `${sameId(assignment.companyId)}:${sameId(assignment.riderId)}`, assignment);
    add(activeByVehicle, `${sameId(assignment.companyId)}:${sameId(assignment.vehicleId)}`, assignment);
  }
  for (const [key, rows] of activeByRide) {
    if (rows.length > 1) failures.push(`duplicate_active_assignment_ride:${key}:${rows.length}`);
  }
  for (const [key, rows] of activeByRider) {
    if (rows.length > 1) failures.push(`duplicate_active_assignment_rider:${key}:${rows.length}`);
  }
  for (const [key, rows] of activeByVehicle) {
    if (rows.length > 1) failures.push(`duplicate_active_assignment_vehicle:${key}:${rows.length}`);
  }

  const acceptedByRide = new Map<string, any[]>();
  for (const offer of acceptedOffers) {
    const key = `${sameId(offer.companyId)}:${sameId(offer.rideId)}`;
    const list = acceptedByRide.get(key) ?? [];
    list.push(offer);
    acceptedByRide.set(key, list);
  }
  for (const [key, rows] of acceptedByRide) {
    if (rows.length > 1) failures.push(`duplicate_accepted_offer_ride:${key}:${rows.length}`);
  }

  const rideByKey = new Map<string, any>();
  for (const ride of rides) rideByKey.set(`${sameId(ride.companyId)}:${sameId(ride.rideId)}`, ride);
  const offerByKey = new Map<string, any>();
  for (const offer of offers) offerByKey.set(`${sameId(offer.companyId)}:${sameId(offer.offerId)}`, offer);
  const assignmentByKey = new Map<string, any>();
  for (const assignment of activeAssignments) {
    assignmentByKey.set(`${sameId(assignment.companyId)}:${sameId(assignment.assignmentId)}`, assignment);
  }

  if (options.requireOfferAssignmentLink !== false) {
    for (const assignment of activeAssignments) {
      const key = `${sameId(assignment.companyId)}:${sameId(assignment.rideId)}`;
      if (options.requireAssignedRideStatus) {
        const ride = rideByKey.get(key);
        if (!ride) failures.push(`active_assignment_missing_ride_row:${key}`);
        else if (String(ride.status ?? '') !== 'driver_assigned') {
          failures.push(`active_assignment_ride_status:${key}:${String(ride.status ?? '')}`);
        }
      }
      const offerId = sameId(assignment.offerId);
      if (offerId) {
        const offer = offerByKey.get(`${sameId(assignment.companyId)}:${offerId}`);
        if (!offer) failures.push(`active_assignment_missing_offer:${key}:${offerId}`);
        else {
          if (String(offer.status ?? '') !== 'accepted') {
            failures.push(`active_assignment_offer_status:${key}:${offerId}:${String(offer.status ?? '')}`);
          }
          if (sameId(offer.rideId) !== sameId(assignment.rideId)) {
            failures.push(`active_assignment_offer_ride_mismatch:${key}:${offerId}`);
          }
          if (sameId(offer.riderId) !== sameId(assignment.riderId)) {
            failures.push(`active_assignment_offer_rider_mismatch:${key}:${offerId}`);
          }
        }
      } else {
        failures.push(`active_assignment_missing_offer_id:${key}`);
      }
    }
    for (const offer of acceptedOffers) {
      const key = `${sameId(offer.companyId)}:${sameId(offer.rideId)}`;
      const linked = activeAssignments.some(
        (assignment) =>
          sameId(assignment.companyId) === sameId(offer.companyId) &&
          sameId(assignment.rideId) === sameId(offer.rideId) &&
          sameId(assignment.offerId) === sameId(offer.offerId),
      );
      if (!linked) failures.push(`accepted_offer_without_active_assignment:${key}:${sameId(offer.offerId)}`);
    }
  }

  if (options.requireAssignedRideStatus) {
    for (const ride of rides) {
      const key = `${sameId(ride.companyId)}:${sameId(ride.rideId)}`;
      if (String(ride.status ?? '') === 'driver_assigned' && !activeByRide.has(key)) {
        failures.push(`assigned_ride_without_active_assignment:${key}`);
      }
    }
  }

  const busyAvailabilities = availabilities.filter(
    (row) => String(row?.status ?? '').toUpperCase() === 'BUSY',
  );
  let busyWithoutActiveAssignment = 0;
  if (options.checkAvailability !== false && availabilities.length > 0) {
    const availabilityByRider = new Map<string, any>();
    for (const row of availabilities) {
      availabilityByRider.set(`${sameId(row.companyId)}:${sameId(row.riderId)}`, row);
    }
    for (const assignment of activeAssignments) {
      const key = `${sameId(assignment.companyId)}:${sameId(assignment.riderId)}`;
      const row = availabilityByRider.get(key);
      if (!row) {
        failures.push(`active_assignment_missing_availability:${key}`);
        continue;
      }
      if (String(row.status ?? '').toUpperCase() !== 'BUSY') {
        failures.push(`active_assignment_availability_not_busy:${key}:${String(row.status ?? '')}`);
      }
      if (sameId(row.activeAssignmentId) !== sameId(assignment.assignmentId)) {
        failures.push(`active_assignment_availability_mismatch:${key}`);
      }
    }
    for (const row of busyAvailabilities) {
      const key = `${sameId(row.companyId)}:${sameId(row.riderId)}`;
      const active = activeByRider.get(key) ?? [];
      if (active.length === 0) {
        busyWithoutActiveAssignment += 1;
        failures.push(`busy_availability_without_assignment:${key}`);
        continue;
      }
      if (!active.some((assignment) => sameId(assignment.assignmentId) === sameId(row.activeAssignmentId))) {
        busyWithoutActiveAssignment += 1;
        failures.push(`busy_availability_stale_assignment:${key}`);
      }
    }
  }

  return {
    ok: failures.length === 0,
    failures,
    acceptedOffers: acceptedOffers.length,
    activeAssignments: activeAssignments.length,
    busyAvailabilities: busyAvailabilities.length,
    busyWithoutActiveAssignment,
  };
}

export interface RideSoakEvaluationInput {
  elapsedSec: number;
  targetSec: number;
  cycles: number;
  invariantFailures: number;
  errors: number;
  latenciesMs: number[];
  latencyLimitMs: number;
  requireFullTarget?: boolean;
}

export interface RideSoakEvaluationResult {
  ok: boolean;
  fullTargetMet: boolean;
  latency: RideLatencySummary;
  failures: string[];
}

export function evaluateRideSoakResult(input: RideSoakEvaluationInput): RideSoakEvaluationResult {
  const latency = summarizeRideLatencies(input?.latenciesMs ?? []);
  const failures: string[] = [];
  const elapsedSec = Math.max(0, Number(input?.elapsedSec) || 0);
  const targetSec = Math.max(1, Number(input?.targetSec) || 1);
  const fullTargetMet = elapsedSec >= targetSec;
  if (input?.requireFullTarget === true && !fullTargetMet) {
    failures.push(`soak_duration_short:${round2(elapsedSec)}<${targetSec}`);
  }
  if (Math.max(0, Number(input?.errors) || 0) > 0) failures.push(`soak_errors:${input.errors}`);
  if (Math.max(0, Number(input?.invariantFailures) || 0) > 0) {
    failures.push(`soak_invariant_failures:${input.invariantFailures}`);
  }
  if (latency.p95Ms > Math.max(0, Number(input?.latencyLimitMs) || 0)) {
    failures.push(`soak_p95_over_limit:${latency.p95Ms}>${input.latencyLimitMs}`);
  }
  if (Math.max(0, Number(input?.cycles) || 0) <= 0) failures.push('soak_no_cycles');
  return { ok: failures.length === 0, fullTargetMet, latency, failures };
}

function toDate(value: unknown): Date | null {
  if (value instanceof Date && Number.isFinite(value.getTime())) return value;
  if (value === null || value === undefined || value === '') return null;
  const parsed = new Date(String(value));
  return Number.isFinite(parsed.getTime()) ? parsed : null;
}

export interface RideBackupRestoreInput {
  latestSourceWriteAt?: string | Date | null;
  latestRestoredWriteAt?: string | Date | null;
  backupCompletedAt?: string | Date | null;
  incidentAt?: string | Date | null;
  restoreVerifiedAt?: string | Date | null;
  sourceCollections: number;
  restoredCollections: number;
  sourceDocuments: number;
  restoredDocuments: number;
  sourceIndexes: number;
  restoredIndexes: number;
  missingCollections?: string[];
  missingIndexes?: string[];
  keyDocumentsVerified?: boolean;
  policy?: Pick<RideHardeningPolicy, 'rtoTargetSec' | 'rpoTargetSec'>;
}

export interface RideBackupRestoreEvaluation {
  ok: boolean;
  failures: string[];
  rtoSec: number;
  rpoSec: number;
  backupAgeSec: number;
  dataLossSec: number;
  withinRto: boolean;
  withinRpo: boolean;
}

export function evaluateRideBackupRestoreDrill(
  input: RideBackupRestoreInput,
): RideBackupRestoreEvaluation {
  const policy = input?.policy ?? resolveRideHardeningPolicy({});
  const failures: string[] = [];
  const backupAt = toDate(input?.backupCompletedAt);
  const incidentAt = toDate(input?.incidentAt);
  const restoredAt = toDate(input?.restoreVerifiedAt);
  if (!backupAt) failures.push('missing_backup_completed_at');
  if (!incidentAt) failures.push('missing_incident_at');
  if (!restoredAt) failures.push('missing_restore_verified_at');
  const backupAgeSec =
    backupAt && incidentAt ? Math.max(0, round2((incidentAt.getTime() - backupAt.getTime()) / 1000)) : 0;
  const rtoSec =
    incidentAt && restoredAt ? Math.max(0, round2((restoredAt.getTime() - incidentAt.getTime()) / 1000)) : 0;
  const sourceWrite = toDate(input?.latestSourceWriteAt);
  const restoredWrite = toDate(input?.latestRestoredWriteAt);
  const dataLossSec =
    sourceWrite && restoredWrite
      ? Math.max(0, round2((sourceWrite.getTime() - restoredWrite.getTime()) / 1000))
      : 0;
  const rpoSec = Math.max(backupAgeSec, dataLossSec);
  const withinRto = rtoSec <= policy.rtoTargetSec;
  const withinRpo = rpoSec <= policy.rpoTargetSec;
  if (!withinRto) failures.push(`rto_exceeded:${rtoSec}>${policy.rtoTargetSec}`);
  if (!withinRpo) failures.push(`rpo_exceeded:${rpoSec}>${policy.rpoTargetSec}`);
  if (Number(input?.sourceCollections) !== Number(input?.restoredCollections)) {
    failures.push(`collection_count_mismatch:${input?.sourceCollections}!=${input?.restoredCollections}`);
  }
  if (Number(input?.sourceDocuments) !== Number(input?.restoredDocuments)) {
    failures.push(`document_count_mismatch:${input?.sourceDocuments}!=${input?.restoredDocuments}`);
  }
  if (Number(input?.sourceIndexes) !== Number(input?.restoredIndexes)) {
    failures.push(`index_count_mismatch:${input?.sourceIndexes}!=${input?.restoredIndexes}`);
  }
  if ((input?.missingCollections ?? []).length > 0) {
    failures.push(`missing_collections:${input!.missingCollections!.join(',')}`);
  }
  if ((input?.missingIndexes ?? []).length > 0) {
    failures.push(`missing_indexes:${input!.missingIndexes!.join(',')}`);
  }
  if (input?.keyDocumentsVerified === false) failures.push('key_documents_missing_or_mismatch');
  if (sourceWrite && restoredWrite && restoredWrite.getTime() < sourceWrite.getTime()) {
    failures.push(`restored_latest_write_behind_source:${dataLossSec}s`);
  }
  return {
    ok: failures.length === 0,
    failures,
    rtoSec,
    rpoSec,
    backupAgeSec,
    dataLossSec,
    withinRto,
    withinRpo,
  };
}
