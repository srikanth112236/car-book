import { BadRequestException } from '@nestjs/common';
import { h3CellsForRadius } from '../geo/geo.util';
import {
  resolveHeartbeatMaxAgeSeconds,
  type EligibilityJobContext,
  type RiderEligibilityResult,
} from '../riders/rider-eligibility';

/**
 * Weighted rider matching score engine (Chunk 3.3, Plan Section 7.2).
 *
 * Pure, deterministic scoring:
 *   score (0..100) = normalized weighted average of
 *     road ETA to pickup (30%), heading alignment (10%), capacity fit (10%),
 *     rating (15%), acceptance rate (5%), completion rate (10%),
 *     subscription plan priority (5-10% by plan), idle fairness (5%),
 *     zone familiarity (5%)
 *   minus stale-location / recent-cancellation / active-warning penalties.
 *
 * Subscription priority is only a weighted component (clamped 5-10 points) and
 * can never bypass the hard eligibility gate: `rankCandidateMatches` excludes
 * candidates whose eligibility result is not eligible before scoring.
 */

export interface MatchingWeights {
  roadEtaToPickup: number;
  headingAlignment: number;
  capacityFit: number;
  rating: number;
  acceptanceRate: number;
  completionRate: number;
  subscriptionPriority: number;
  idleFairness: number;
  zoneFamiliarity: number;
}

export const DEFAULT_MATCHING_WEIGHTS: MatchingWeights = {
  roadEtaToPickup: 30,
  headingAlignment: 10,
  capacityFit: 10,
  rating: 15,
  acceptanceRate: 5,
  completionRate: 10,
  subscriptionPriority: 5,
  idleFairness: 5,
  zoneFamiliarity: 5,
};

export const MIN_PLAN_PRIORITY_WEIGHT = 5;
export const MAX_PLAN_PRIORITY_WEIGHT = 10;

export interface RiderMatchingOptions {
  now?: Date;
  env?: NodeJS.ProcessEnv;
  weights?: Partial<MatchingWeights>;
  etaMaxMin?: number;
  idleFairnessMaxMinutes?: number;
  zoneFamiliarityMaxJobs?: number;
  staleLocationPenalty?: number;
  recentCancellationPenaltyPer?: number;
  recentCancellationPenaltyMax?: number;
  activeWarningPenaltyPer?: number;
  activeWarningPenaltyMax?: number;
  exactRouteTopN?: number;
  candidateLimit?: number;
  haversineFactor?: number;
  haversineSpeedKph?: number;
}

export interface ResolvedMatchingPolicy {
  weights: MatchingWeights;
  etaMaxMin: number;
  idleFairnessMaxMinutes: number;
  zoneFamiliarityMaxJobs: number;
  staleLocationPenalty: number;
  recentCancellationPenaltyPer: number;
  recentCancellationPenaltyMax: number;
  activeWarningPenaltyPer: number;
  activeWarningPenaltyMax: number;
  exactRouteTopN: number;
  candidateLimit: number;
  haversineFactor: number;
  haversineSpeedKph: number;
}

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, value));
}

function round(value: number, digits = 2): number {
  if (!Number.isFinite(value)) return 0;
  const factor = 10 ** digits;
  return Math.round((value + Number.EPSILON) * factor) / factor;
}

function numberEnv(env: NodeJS.ProcessEnv, key: string, fallback: number): number {
  const raw = env?.[key];
  if (raw === undefined || raw === null || String(raw).trim() === '') return fallback;
  const parsed = Number(raw);
  return Number.isFinite(parsed) ? parsed : fallback;
}

export function resolveMatchingWeights(
  env: NodeJS.ProcessEnv = process.env,
  overrides: Partial<MatchingWeights> = {},
): MatchingWeights {
  const pick = (key: keyof MatchingWeights, envKey: string) => {
    const fallback = DEFAULT_MATCHING_WEIGHTS[key];
    const raw = overrides[key] !== undefined ? Number(overrides[key]) : numberEnv(env, envKey, fallback);
    if (!Number.isFinite(raw)) return fallback;
    if (key === 'subscriptionPriority') {
      return clamp(raw, MIN_PLAN_PRIORITY_WEIGHT, MAX_PLAN_PRIORITY_WEIGHT);
    }
    return clamp(raw, 0, 100);
  };
  return {
    roadEtaToPickup: pick('roadEtaToPickup', 'DELIVERY_MATCH_WEIGHT_ETA'),
    headingAlignment: pick('headingAlignment', 'DELIVERY_MATCH_WEIGHT_HEADING'),
    capacityFit: pick('capacityFit', 'DELIVERY_MATCH_WEIGHT_CAPACITY'),
    rating: pick('rating', 'DELIVERY_MATCH_WEIGHT_RATING'),
    acceptanceRate: pick('acceptanceRate', 'DELIVERY_MATCH_WEIGHT_ACCEPTANCE'),
    completionRate: pick('completionRate', 'DELIVERY_MATCH_WEIGHT_COMPLETION'),
    subscriptionPriority: pick('subscriptionPriority', 'DELIVERY_MATCH_WEIGHT_PLAN_PRIORITY'),
    idleFairness: pick('idleFairness', 'DELIVERY_MATCH_WEIGHT_IDLE_FAIRNESS'),
    zoneFamiliarity: pick('zoneFamiliarity', 'DELIVERY_MATCH_WEIGHT_ZONE_FAMILIARITY'),
  };
}

export function resolveMatchingPolicy(options: RiderMatchingOptions = {}): ResolvedMatchingPolicy {
  const env = options.env ?? process.env;
  const weights = resolveMatchingWeights(env, options.weights);
  const num = (override: number | undefined, envKey: string, fallback: number, min: number, max: number) =>
    clamp(override !== undefined ? Number(override) : numberEnv(env, envKey, fallback), min, max);
  return {
    weights,
    etaMaxMin: num(options.etaMaxMin, 'DELIVERY_MATCH_ETA_MAX_MIN', 20, 1, 120),
    idleFairnessMaxMinutes: num(options.idleFairnessMaxMinutes, 'DELIVERY_MATCH_IDLE_MAX_MINUTES', 30, 1, 1440),
    zoneFamiliarityMaxJobs: num(options.zoneFamiliarityMaxJobs, 'DELIVERY_MATCH_ZONE_MAX_JOBS', 10, 1, 1000),
    staleLocationPenalty: num(options.staleLocationPenalty, 'DELIVERY_MATCH_PENALTY_STALE_LOCATION', 10, 0, 100),
    recentCancellationPenaltyPer: num(
      options.recentCancellationPenaltyPer,
      'DELIVERY_MATCH_PENALTY_CANCELLATION_PER',
      5,
      0,
      100,
    ),
    recentCancellationPenaltyMax: num(
      options.recentCancellationPenaltyMax,
      'DELIVERY_MATCH_PENALTY_CANCELLATION_MAX',
      15,
      0,
      100,
    ),
    activeWarningPenaltyPer: num(options.activeWarningPenaltyPer, 'DELIVERY_MATCH_PENALTY_WARNING_PER', 5, 0, 100),
    activeWarningPenaltyMax: num(options.activeWarningPenaltyMax, 'DELIVERY_MATCH_PENALTY_WARNING_MAX', 15, 0, 100),
    exactRouteTopN: Math.trunc(num(options.exactRouteTopN, 'DELIVERY_MATCH_EXACT_ROUTE_TOP_N', 24, 1, 200)),
    candidateLimit: Math.trunc(num(options.candidateLimit, 'DELIVERY_MATCH_CANDIDATE_LIMIT', 100, 1, 500)),
    haversineFactor: num(options.haversineFactor, 'DELIVERY_MATCH_HAVERSINE_FACTOR', 1.25, 0.5, 5),
    haversineSpeedKph: num(options.haversineSpeedKph, 'DELIVERY_MATCH_HAVERSINE_SPEED_KPH', 22, 5, 120),
  };
}

export function resolvePlanPriorityWeight(planWeight: unknown, baseWeight: number): number {
  const raw = planWeight === undefined || planWeight === null || String(planWeight).trim() === ''
    ? baseWeight
    : Number(planWeight);
  if (!Number.isFinite(raw)) return clamp(baseWeight, MIN_PLAN_PRIORITY_WEIGHT, MAX_PLAN_PRIORITY_WEIGHT);
  return clamp(raw, MIN_PLAN_PRIORITY_WEIGHT, MAX_PLAN_PRIORITY_WEIGHT);
}

export interface LatLngPoint {
  lat: number;
  lng: number;
}

export interface MatchingJobContext extends EligibilityJobContext {
  /** Pickup coordinates used for rider→pickup ETA/heading/zone scoring. */
  pickupLocation?: LatLngPoint | { type: 'Point'; coordinates: [number, number] } | null;
  parcel?: {
    weightKg?: number | null;
    volumeCbm?: number | null;
    category?: string;
    dimensionsCm?: { lengthCm?: number; widthCm?: number; heightCm?: number } | null;
  } | null;
}

/** Accept `{lat,lng}` or GeoJSON `{type:'Point',coordinates:[lng,lat]}`. */
export function extractLatLng(value: any): LatLngPoint | null {
  if (!value || typeof value !== 'object') return null;
  if (
    value.type === 'Point' &&
    Array.isArray(value.coordinates) &&
    value.coordinates.length >= 2 &&
    Number.isFinite(Number(value.coordinates[0])) &&
    Number.isFinite(Number(value.coordinates[1]))
  ) {
    const lng = Number(value.coordinates[0]);
    const lat = Number(value.coordinates[1]);
    if (lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180) return { lat, lng };
    return null;
  }
  const lat = Number(value.lat);
  const lng = Number(value.lng);
  if (Number.isFinite(lat) && Number.isFinite(lng) && lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180) {
    return { lat, lng };
  }
  return null;
}

export function resolveJobPickupLocation(job: MatchingJobContext | Record<string, any>): LatLngPoint | null {
  if (!job || typeof job !== 'object') return null;
  const direct = extractLatLng((job as any).pickupLocation);
  if (direct) return direct;
  // Friendly fallbacks for delivery job snapshots: pickup.geo / pickup.geoJson / pickup lat,lng.
  const pickup = (job as any).pickup;
  if (pickup && typeof pickup === 'object') {
    return extractLatLng(pickup.geo) ?? extractLatLng(pickup.geoJson) ?? extractLatLng(pickup);
  }
  return null;
}

export function resolveRiderLocation(input: RiderMatchCandidateInput): LatLngPoint | null {
  const direct = extractLatLng(input.riderLocation);
  if (direct) return direct;
  const availability = input.availability;
  if (!availability || typeof availability !== 'object') return null;
  return extractLatLng(availability.geo) ?? extractLatLng(availability);
}

function toRad(deg: number): number {
  return (deg * Math.PI) / 180;
}
function toDeg(rad: number): number {
  return (rad * 180) / Math.PI;
}

export function bearingDegrees(from: LatLngPoint, to: LatLngPoint): number | null {
  if (Math.abs(from.lat - to.lat) < 1e-9 && Math.abs(from.lng - to.lng) < 1e-9) return null;
  const dLon = toRad(to.lng - from.lng);
  const y = Math.sin(dLon) * Math.cos(toRad(to.lat));
  const x =
    Math.cos(toRad(from.lat)) * Math.sin(toRad(to.lat)) -
    Math.sin(toRad(from.lat)) * Math.cos(toRad(to.lat)) * Math.cos(dLon);
  return (toDeg(Math.atan2(y, x)) + 360) % 360;
}

export interface RiderMatchCandidateInput {
  riderId?: string;
  rider?: Record<string, any> | null;
  availability?: Record<string, any> | null;
  vehicle?: Record<string, any> | null;
  /** Effective subscription priority weight for this plan (clamped 5-10). */
  planPriorityWeight?: number | null;
  /** False only if the candidate's plan is known inactive; hard gate normally rejects first. */
  planActive?: boolean;
  etaToPickupMin?: number | null;
  distanceKm?: number | null;
  etaApproximate?: boolean;
  etaSource?: string;
  headingDeg?: number | null;
  riderLocation?: LatLngPoint | { type: 'Point'; coordinates: [number, number] } | null;
  idleMinutes?: number | null;
  zoneCompletedJobs?: number | null;
  staleLocation?: boolean;
  recentCancellations?: number | null;
  activeWarnings?: number | null;
  eligibility?:
    | (Pick<RiderEligibilityResult, 'eligible' | 'reasonCodes'> & {
        blockingReasons?: RiderEligibilityResult['blockingReasons'];
      })
    | null;
}

export interface RiderMatchEtaInfo {
  toPickupMin: number | null;
  distanceKm: number | null;
  approximate: boolean;
  source: string;
}

export interface RiderMatchScore {
  riderId: string;
  /** Final score 0..100 after penalties, rounded to 2 decimals. */
  score: number;
  rawScore: number;
  penaltyTotal: number;
  penalties: {
    staleLocation: number;
    recentCancellation: number;
    activeWarnings: number;
    recentCancellations: number;
    activeWarningsCount: number;
    staleLocationFlag: boolean;
  };
  components: Record<keyof MatchingWeights, number>;
  weightedContributions: Record<keyof MatchingWeights, number>;
  baseWeights: MatchingWeights;
  weights: MatchingWeights;
  weightTotal: number;
  planPriorityWeight: number;
  eta: RiderMatchEtaInfo;
  warnings: string[];
  tieBreaker: {
    score: number;
    etaToPickupMin: number | null;
    rating: number;
    idleFairness: number;
    zoneFamiliarity: number;
    riderId: string;
  };
}

function deriveIdleMinutes(
  rider: Record<string, any>,
  availability: Record<string, any> | null | undefined,
  explicit: number | null | undefined,
  now: Date,
): number | null {
  if (explicit !== undefined && explicit !== null && Number.isFinite(Number(explicit))) {
    return Math.max(0, Number(explicit));
  }
  const candidateDate = rider?.lastActiveAt ?? availability?.since ?? null;
  if (!candidateDate) return null;
  const date = candidateDate instanceof Date ? candidateDate : new Date(candidateDate);
  if (!Number.isFinite(date.getTime())) return null;
  return Math.max(0, (now.getTime() - date.getTime()) / 60_000);
}

/**
 * Score one candidate against a job. Deterministic and pure — no I/O.
 * Never checks eligibility itself except marking/warning; callers must gate
 * first (see `rankCandidateMatches` inclusive of precomputed eligibility).
 */
export function scoreRiderMatch(
  input: RiderMatchCandidateInput,
  job: MatchingJobContext | Record<string, any>,
  options: RiderMatchingOptions = {},
): RiderMatchScore {
  if (!input || typeof input !== 'object') throw new BadRequestException('candidate input is required');
  if (!job || typeof job !== 'object') throw new BadRequestException('job context is required');
  const policy = resolveMatchingPolicy(options);
  const now = options.now instanceof Date ? options.now : new Date();
  const rider = input.rider ?? {};
  const availability = input.availability ?? null;
  const vehicle = input.vehicle ?? null;
  const riderId = String(input.riderId ?? rider.riderId ?? '');
  const baseWeights = policy.weights;
  const planWeight = resolvePlanPriorityWeight(
    input.planPriorityWeight ?? rider.priorityDispatchWeight ?? baseWeights.subscriptionPriority,
    baseWeights.subscriptionPriority,
  );
  const weights: MatchingWeights = { ...baseWeights, subscriptionPriority: planWeight };
  const weightTotal = Object.values(weights).reduce((sum, value) => sum + value, 0) || 1;

  // 1. Road ETA to pickup -----------------------------------------------------
  const etaRaw = input.etaToPickupMin;
  const etaMin =
    etaRaw === undefined || etaRaw === null || !Number.isFinite(Number(etaRaw))
      ? null
      : Math.max(0, Number(etaRaw));
  const roadEtaToPickup = etaMin === null ? 0 : clamp(1 - etaMin / policy.etaMaxMin, 0, 1);

  // 2. Heading alignment ------------------------------------------------------
  const riderLoc = resolveRiderLocation(input);
  const pickupLoc = resolveJobPickupLocation(job);
  const headingRaw = input.headingDeg ?? availability?.heading;
  let headingAlignment = 0.5;
  if (headingRaw !== undefined && headingRaw !== null && riderLoc && pickupLoc) {
    const heading = Number(headingRaw);
    if (Number.isFinite(heading)) {
      const bearing = bearingDegrees(riderLoc, pickupLoc);
      if (bearing !== null) {
        const normalizedHeading = ((heading % 360) + 360) % 360;
        const diff = Math.abs(((bearing - normalizedHeading + 540) % 360) - 180);
        headingAlignment = clamp(1 - diff / 180, 0, 1);
      }
    }
  }

  // 3. Capacity fit -----------------------------------------------------------
  const parcelWeight = Number(job.parcel?.weightKg ?? 0);
  const parcelVolume = Number(job.parcel?.volumeCbm ?? 0);
  let capacityFit = 1;
  if ((Number.isFinite(parcelWeight) && parcelWeight > 0) || (Number.isFinite(parcelVolume) && parcelVolume > 0)) {
    const capacityKg = Number(vehicle?.capacityKg);
    const capacityCbm = Number(vehicle?.capacityCbm);
    const weightOk = !(parcelWeight > 0) || (Number.isFinite(capacityKg) && capacityKg > 0 && parcelWeight <= capacityKg);
    const volumeOk = !(parcelVolume > 0) || (Number.isFinite(capacityCbm) && capacityCbm > 0 && parcelVolume <= capacityCbm);
    if (!weightOk || !volumeOk) {
      capacityFit = 0;
    } else {
      const weightUtil = parcelWeight > 0 ? parcelWeight / capacityKg : 0;
      const volumeUtil = parcelVolume > 0 ? parcelVolume / capacityCbm : 0;
      const util = clamp(Math.max(weightUtil, volumeUtil), 0, 1);
      capacityFit = clamp(1 - 0.5 * util, 0.5, 1);
    }
  }

  // 4-6. Rating / acceptance / completion ------------------------------------
  const ratingRaw = Number(rider.rating ?? 0);
  const ratingCount = Number(rider.ratingCount ?? 0);
  const rating =
    !Number.isFinite(ratingRaw) || (ratingRaw <= 0 && (!Number.isFinite(ratingCount) || ratingCount <= 0))
      ? 0.5
      : clamp(ratingRaw / 5, 0, 1);
  const acceptanceRaw = rider.acceptanceRate;
  const acceptanceRate =
    acceptanceRaw === undefined || acceptanceRaw === null || !Number.isFinite(Number(acceptanceRaw))
      ? 0.5
      : clamp(Number(acceptanceRaw) / 100, 0, 1);
  const completionRaw = rider.completionRate;
  const completionRate =
    completionRaw === undefined || completionRaw === null || !Number.isFinite(Number(completionRaw))
      ? 0.5
      : clamp(Number(completionRaw) / 100, 0, 1);

  // 7. Subscription priority (weight itself is the 5-10% plan bonus) ----------
  const subscriptionPriority = input.planActive === false ? 0 : 1;

  // 8. Idle fairness ----------------------------------------------------------
  const idleMinutes = deriveIdleMinutes(rider, availability, input.idleMinutes, now);
  const idleFairness =
    idleMinutes === null ? 0.5 : clamp(idleMinutes / policy.idleFairnessMaxMinutes, 0, 1);

  // 9. Zone familiarity -------------------------------------------------------
  let zoneCompletedJobs: number | null = null;
  if (input.zoneCompletedJobs !== undefined && input.zoneCompletedJobs !== null) {
    const raw = Number(input.zoneCompletedJobs);
    if (Number.isFinite(raw)) zoneCompletedJobs = Math.max(0, raw);
  } else if (rider.zoneJobCounts && typeof rider.zoneJobCounts === 'object' && job.pickupZoneId) {
    const raw = Number(rider.zoneJobCounts[String(job.pickupZoneId)] ?? 0);
    if (Number.isFinite(raw)) zoneCompletedJobs = Math.max(0, raw);
  }
  const zoneFamiliarity =
    zoneCompletedJobs === null
      ? job.pickupZoneId
        ? 0
        : 0.5
      : clamp(zoneCompletedJobs / policy.zoneFamiliarityMaxJobs, 0, 1);

  const components: Record<keyof MatchingWeights, number> = {
    roadEtaToPickup,
    headingAlignment,
    capacityFit,
    rating,
    acceptanceRate,
    completionRate,
    subscriptionPriority,
    idleFairness,
    zoneFamiliarity,
  };
  const weightedContributions = Object.fromEntries(
    (Object.keys(weights) as Array<keyof MatchingWeights>).map((key) => [
      key,
      round((components[key] * weights[key] * 100) / weightTotal, 4),
    ]),
  ) as Record<keyof MatchingWeights, number>;
  const weightedRaw =
    (Object.keys(weights) as Array<keyof MatchingWeights>).reduce(
      (sum, key) => sum + components[key] * weights[key],
      0,
    ) /
    weightTotal *
    100;
  const rawScore = round(clamp(weightedRaw, 0, 100), 2);

  // Penalties -----------------------------------------------------------------
  const staleLocationFlag = input.staleLocation === true || availability?.stale === true;
  const staleLocation = staleLocationFlag ? policy.staleLocationPenalty : 0;
  const recentCancellations = Math.max(
    0,
    Math.floor(Number(input.recentCancellations ?? rider.recentCancellations ?? 0) || 0),
  );
  const recentCancellation = Math.min(
    policy.recentCancellationPenaltyMax,
    recentCancellations * policy.recentCancellationPenaltyPer,
  );
  const activeWarningsCount = Math.max(
    0,
    Math.floor(Number(input.activeWarnings ?? rider.activeWarnings ?? 0) || 0),
  );
  const activeWarnings = Math.min(
    policy.activeWarningPenaltyMax,
    activeWarningsCount * policy.activeWarningPenaltyPer,
  );
  const penaltyTotal = round(staleLocation + recentCancellation + activeWarnings, 2);
  const score = round(clamp(weightedRaw - penaltyTotal, 0, 100), 2);

  const warnings: string[] = [];
  if (staleLocationFlag) warnings.push('Stale location penalty applied');
  if (recentCancellations > 0) warnings.push(`Recent cancellation penalty applied (${recentCancellations})`);
  if (activeWarningsCount > 0) warnings.push(`Active warning penalty applied (${activeWarningsCount})`);
  if (input.planActive === false) warnings.push('Subscription plan is not active');

  const etaInfo: RiderMatchEtaInfo = {
    toPickupMin: etaMin,
    distanceKm:
      input.distanceKm !== undefined && input.distanceKm !== null && Number.isFinite(Number(input.distanceKm))
        ? Math.max(0, Number(input.distanceKm))
        : null,
    approximate:
      input.etaApproximate !== undefined ? Boolean(input.etaApproximate) : input.etaSource !== 'routing-provider',
    source: String(input.etaSource || (etaMin === null ? 'unavailable' : 'precomputed')),
  };

  const roundedComponents = Object.fromEntries(
    Object.entries(components).map(([key, value]) => [key, round(value, 4)]),
  ) as Record<keyof MatchingWeights, number>;

  return {
    riderId,
    score,
    rawScore,
    penaltyTotal,
    penalties: {
      staleLocation,
      recentCancellation,
      activeWarnings,
      recentCancellations,
      activeWarningsCount,
      staleLocationFlag,
    },
    components: roundedComponents,
    weightedContributions,
    baseWeights,
    weights,
    weightTotal: round(weightTotal, 4),
    planPriorityWeight: planWeight,
    eta: etaInfo,
    warnings,
    tieBreaker: {
      score,
      etaToPickupMin: etaMin,
      rating: roundedComponents.rating,
      idleFairness: roundedComponents.idleFairness,
      zoneFamiliarity: roundedComponents.zoneFamiliarity,
      riderId,
    },
  };
}

const TIE_COMPONENT_ORDER: Array<keyof MatchingWeights> = [
  'rating',
  'idleFairness',
  'zoneFamiliarity',
  'roadEtaToPickup',
  'completionRate',
  'acceptanceRate',
  'capacityFit',
  'headingAlignment',
];

/**
 * Deterministic comparator: score desc → ETA asc → rating desc → idle fairness
 * desc → zone familiarity desc → remaining components desc → riderId asc.
 */
export function compareRiderMatchScores(a: RiderMatchScore, b: RiderMatchScore): number {
  if (b.score !== a.score) return b.score - a.score;
  const etaA = a.eta.toPickupMin === null ? Number.POSITIVE_INFINITY : a.eta.toPickupMin;
  const etaB = b.eta.toPickupMin === null ? Number.POSITIVE_INFINITY : b.eta.toPickupMin;
  if (etaA !== etaB) return etaA - etaB;
  for (const component of TIE_COMPONENT_ORDER) {
    if (b.components[component] !== a.components[component]) {
      return b.components[component] - a.components[component];
    }
  }
  const idA = String(a.riderId ?? '');
  const idB = String(b.riderId ?? '');
  if (idA === idB) return 0;
  return idA < idB ? -1 : 1;
}

export interface RankableMatchCandidate {
  input: RiderMatchCandidateInput;
  eligibility?:
    | (Pick<RiderEligibilityResult, 'eligible' | 'reasonCodes'> & {
        blockingReasons?: RiderEligibilityResult['blockingReasons'];
      })
    | null;
}

export interface RankedMatchResult {
  ranked: RiderMatchScore[];
  excluded: Array<{
    riderId: string;
    reasonCodes: string[];
    blockingReasons?: Array<Record<string, any>>;
  }>;
}

/**
 * Pure ranking helper: excludes candidates whose hard-eligibility result is
 * not eligible (subscription priority / high score can never bypass the gate),
 * scores the rest and sorts with the deterministic tie-break comparator.
 */
export function rankCandidateMatches(
  candidates: RankableMatchCandidate[],
  job: MatchingJobContext | Record<string, any>,
  options: RiderMatchingOptions = {},
): RankedMatchResult {
  if (!Array.isArray(candidates)) throw new BadRequestException('candidates must be an array');
  const ranked: RiderMatchScore[] = [];
  const excluded: RankedMatchResult['excluded'] = [];
  for (const candidate of candidates) {
    if (!candidate || !candidate.input) continue;
    if (candidate.eligibility && candidate.eligibility.eligible === false) {
      excluded.push({
        riderId: String(candidate.input.riderId ?? candidate.input.rider?.riderId ?? ''),
        reasonCodes: [...(candidate.eligibility.reasonCodes ?? [])],
        ...(candidate.eligibility.blockingReasons
          ? { blockingReasons: candidate.eligibility.blockingReasons }
          : {}),
      });
      continue;
    }
    ranked.push(scoreRiderMatch(candidate.input, job, options));
  }
  ranked.sort(compareRiderMatchScores);
  excluded.sort((a, b) => (a.riderId < b.riderId ? -1 : a.riderId > b.riderId ? 1 : 0));
  return { ranked, excluded };
}

/**
 * H3 bucket + freshness query for dispatch candidates (Section 7.2 "H3/
 * geospatial buckets retrieve candidates first"). Exact road ETA is applied to
 * the top N only by the scoring service.
 */
export function buildCandidateBucketFilter(input: {
  companyId: string;
  pickupLocation: LatLngPoint | { type: 'Point'; coordinates: [number, number] } | null | undefined;
  radiusKm: number;
  now?: Date;
  heartbeatMaxAgeSec?: number;
  env?: NodeJS.ProcessEnv;
  /** Chunk 3.4: include BUSY riders for explicit backhaul/chained dispatch. */
  allowBatching?: boolean;
}): {
  filter: Record<string, any>;
  h3Cells: string[];
  heartbeatMaxAgeSec: number;
  radiusKm: number;
  pickup: LatLngPoint;
} {
  const companyId = String(input?.companyId || '').trim();
  if (!companyId) throw new BadRequestException('companyId is required');
  const pickup = extractLatLng(input?.pickupLocation);
  if (!pickup) throw new BadRequestException('pickupLocation with valid lat/lng is required');
  const radiusKm = Number(input?.radiusKm);
  if (!Number.isFinite(radiusKm) || radiusKm <= 0 || radiusKm > 50) {
    throw new BadRequestException('radiusKm must be between 0 and 50');
  }
  const now = input.now instanceof Date ? input.now : new Date();
  const heartbeatMaxAgeSec = clamp(
    input.heartbeatMaxAgeSec ?? resolveHeartbeatMaxAgeSeconds(input.env ?? process.env),
    5,
    300,
  );
  const h3Cells = h3CellsForRadius(pickup.lat, pickup.lng, radiusKm, 9);
  const allowedStatuses = input.allowBatching === true ? ['ONLINE', 'IDLE', 'BUSY'] : ['ONLINE', 'IDLE'];
  const filter = {
    companyId,
    status: { $in: allowedStatuses },
    acceptingJobs: true,
    h3r9: { $in: h3Cells },
    lastHeartbeatAt: { $gte: new Date(now.getTime() - heartbeatMaxAgeSec * 1000) },
  };
  return { filter, h3Cells, heartbeatMaxAgeSec, radiusKm, pickup };
}
