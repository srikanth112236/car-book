/**
 * Deterministic fixtures + invariant helpers for the dispatch race harness
 * (Chunk 3.6). Used by `scripts/verify-dispatch-concurrency.js` and the Jest
 * concurrency spec.
 */

export const RACE_TIME = new Date('2026-12-19T10:00:00.000Z');
export const RACE_DEFAULT_CONCURRENCY = 100;
export const RACE_DEFAULT_ROUNDS = 8;
export const RACE_DEFAULT_RETRY_CONCURRENCY = 25;
export const RACE_DEFAULT_LOAD_JOBS = 25;
export const RACE_DEFAULT_LEASE_TTL_SECONDS = 600;
export const RACE_TIME_BUDGET_MS = 120_000;

export const RACE_SCENARIOS = [
  'single_job_race',
  'same_rider_two_jobs_race',
  'duplicate_retry_storm',
  'expiry_exact_race',
  'expiry_boundary_duel',
  'job_cancel_vs_accept_race',
  'lease_revoke_vs_transition_race',
  'mixed_batch_load',
] as const;
export type RaceScenarioName = (typeof RACE_SCENARIOS)[number];

export function offsetSeconds(base: Date, seconds: number): Date {
  return new Date(base.getTime() + seconds * 1000);
}

export function buildRaceJob(companyId: string, jobId: string, overrides: Record<string, any> = {}): any {
  return {
    jobId,
    jobNumber: `DEL-RACE-${jobId}`,
    companyId,
    status: 'searching_rider',
    pickup: {
      locality: 'Indiranagar',
      city: 'Bengaluru',
      pincode: '560038',
      line1: '12 100ft road',
      contactName: 'Asha',
      contactPhone: '9876543210',
      geo: { lat: 12.9716, lng: 77.5946 },
    },
    drop: {
      locality: 'Koramangala',
      city: 'Bengaluru',
      pincode: '560034',
      line1: '99 80ft road',
      contactName: 'Ravi',
      contactPhone: '9123456780',
      geo: { lat: 12.9352, lng: 77.6245 },
    },
    parcel: { weightKg: 2, volumeCbm: 0.003, category: 'small_parcel' },
    vehicleClass: '2W',
    schedule: { pickupSlotAt: offsetSeconds(RACE_TIME, 1800).toISOString() },
    pricingSnapshot: {
      distanceKm: 6.5,
      durationMin: 22,
      total: 245.44,
      payoutPreview: 183.04,
      approximate: false,
      pricingRuleSnapshot: { zoneId: 'zone_blr' },
    },
    payment: { mode: 'prepaid', status: 'pending' },
    assignment: {},
    timeline: [],
    version: 0,
    eventSequence: 1,
    dispatch: { startedAt: RACE_TIME, wave: 1, offersIssued: 1 },
    ...overrides,
  };
}

export function buildRaceOffer(
  companyId: string,
  jobId: string,
  riderId: string,
  offerId: string,
  overrides: Record<string, any> = {},
): any {
  return {
    offerId,
    companyId,
    jobId,
    riderId,
    score: 85,
    scoreBreakdown: {
      score: 85,
      components: { roadEtaToPickup: 0.8 },
      eta: { toPickupMin: 4, distanceKm: 1.2, approximate: false, source: 'race-fixture' },
    },
    wave: 1,
    expiresAt: offsetSeconds(RACE_TIME, 60),
    sentAt: RACE_TIME,
    status: 'sent',
    offerSnapshot: {
      pickupArea: { locality: 'Indiranagar', city: 'Bengaluru', pincode: '560038' },
      dropArea: { locality: 'Koramangala', city: 'Bengaluru', pincode: '560034' },
      wave: 1,
    },
    version: 0,
    ...overrides,
  };
}

export function buildRaceAvailability(
  companyId: string,
  riderId: string,
  overrides: Record<string, any> = {},
): any {
  return {
    riderId,
    companyId,
    status: 'ONLINE',
    acceptingJobs: true,
    lat: 12.9716,
    lng: 77.5946,
    accuracyM: 10,
    version: 0,
    ...overrides,
  };
}

export interface RaceInvariantInput {
  assignments: any[];
  offers: any[];
  jobs?: any[];
}

export interface RaceInvariantSummary {
  ok: boolean;
  activeAssignmentCount: number;
  acceptedOfferCount: number;
  duplicateActiveJobIds: string[];
  duplicateActiveRiderIds: string[];
  orphanAcceptedOfferIds: string[];
  orphanActiveAssignmentIds: string[];
  activeAssignmentsWithoutJob: string[];
  totalActiveAssignmentsPerJobMax: number;
  totalActiveAssignmentsPerRiderMax: number;
}

function groupCounts(rows: any[], field: string): Map<string, number> {
  const counts = new Map<string, number>();
  for (const row of rows) {
    const key = String(row?.[field] ?? '');
    if (!key) continue;
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return counts;
}

/**
 * Zero-double-assignment invariant checker used after every race scenario:
 *  - at most one active assignment per jobId and per riderId;
 *  - every accepted offer has exactly one matching active assignment;
 *  - every active assignment references an accepted offer for the same job/rider;
 *  - every active assignment references an existing job.
 */
export function evaluateRaceInvariants(input: RaceInvariantInput): RaceInvariantSummary {
  const assignments = Array.isArray(input.assignments) ? input.assignments : [];
  const offers = Array.isArray(input.offers) ? input.offers : [];
  const jobs = Array.isArray(input.jobs) ? input.jobs : [];
  const active = assignments.filter((row) => row?.isActive === true);
  const accepted = offers.filter((row) => String(row?.status) === 'accepted');

  const jobCounts = groupCounts(active, 'jobId');
  const riderCounts = groupCounts(active, 'riderId');
  const duplicateActiveJobIds = [...jobCounts.entries()]
    .filter(([, count]) => count > 1)
    .map(([id]) => id)
    .sort();
  const duplicateActiveRiderIds = [...riderCounts.entries()]
    .filter(([, count]) => count > 1)
    .map(([id]) => id)
    .sort();

  const orphanAcceptedOfferIds = accepted
    .filter((offer) => {
      const matches = active.filter(
        (assignment) =>
          String(assignment.offerId ?? '') === String(offer.offerId) &&
          String(assignment.jobId ?? '') === String(offer.jobId) &&
          String(assignment.riderId ?? '') === String(offer.riderId),
      );
      return matches.length !== 1;
    })
    .map((offer) => String(offer.offerId))
    .sort();

  const orphanActiveAssignmentIds = active
    .filter((assignment) => {
      const offer = offers.find((row) => String(row.offerId ?? '') === String(assignment.offerId ?? ''));
      return (
        !offer ||
        String(offer.status) !== 'accepted' ||
        String(offer.jobId ?? '') !== String(assignment.jobId ?? '') ||
        String(offer.riderId ?? '') !== String(assignment.riderId ?? '')
      );
    })
    .map((assignment) => String(assignment.assignmentId))
    .sort();

  const jobIds = new Set(jobs.map((job) => String(job.jobId ?? '')));
  const activeAssignmentsWithoutJob = active
    .filter((assignment) => !jobIds.has(String(assignment.jobId ?? '')))
    .map((assignment) => String(assignment.assignmentId))
    .sort();

  const totalActiveAssignmentsPerJobMax = Math.max(0, ...jobCounts.values());
  const totalActiveAssignmentsPerRiderMax = Math.max(0, ...riderCounts.values());

  return {
    ok:
      duplicateActiveJobIds.length === 0 &&
      duplicateActiveRiderIds.length === 0 &&
      orphanAcceptedOfferIds.length === 0 &&
      orphanActiveAssignmentIds.length === 0 &&
      activeAssignmentsWithoutJob.length === 0,
    activeAssignmentCount: active.length,
    acceptedOfferCount: accepted.length,
    duplicateActiveJobIds,
    duplicateActiveRiderIds,
    orphanAcceptedOfferIds,
    orphanActiveAssignmentIds,
    activeAssignmentsWithoutJob,
    totalActiveAssignmentsPerJobMax,
    totalActiveAssignmentsPerRiderMax,
  };
}

export function conflictCode(error: any): string | null {
  try {
    const response = typeof error?.getResponse === 'function' ? error.getResponse() : error?.response;
    if (response && typeof response === 'object' && response.code) return String(response.code);
  } catch {
    /* ignore */
  }
  const match = String(error?.message ?? '').match(/"code"\s*:\s*"([A-Z0-9_]+)"/);
  return match ? match[1] : null;
}
