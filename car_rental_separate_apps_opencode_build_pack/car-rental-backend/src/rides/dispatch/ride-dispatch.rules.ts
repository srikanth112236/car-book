import { BadRequestException } from '@nestjs/common';
import {
  RIDE_COMMISSION_SLABS,
  commissionSlabForRideNumber,
  computeCommissionPaise,
} from '../contracts/ride-money.rules';
import { kwiqdoCommissionSlabsForVehicle } from '../pricing/ride-kwiqdo.rules';
import { normalizeSlabOverrideRateBps } from '../compliance/rider-compliance.rules';
import { RIDE_VEHICLE_CLASSES, type RideVehicleClass } from '../contracts/ride-domain';
import {
  applyScorePenalty,
  compareScoredCandidates,
  computeWeightedScore,
  roundFixed,
} from '../../mobility/dispatch/weighted-score';
import {
  computeOfferExpiresAt,
  effectiveDispatchBatchSize,
  getWaveDefinition,
  isOfferExpired,
  resolveWaveAtElapsed,
  resolveWavePolicy,
  type DispatchMode,
  type WaveDefinition,
  type WaveDispatchPolicy,
  type WaveDispatchPolicyOverrides,
  type WavePolicyEnvKeys,
} from '../../mobility/dispatch/wave-policy';
import {
  clampNumber,
} from '../../mobility/dispatch/wave-policy';
import {
  RIDE_DEFAULT_HEARTBEAT_MAX_AGE_SECONDS,
  RIDE_MAX_HEARTBEAT_MAX_AGE_SECONDS,
  RIDE_MIN_HEARTBEAT_MAX_AGE_SECONDS,
} from './ride-eligibility';

/**
 * Local Rides dispatch rules (Phase 2.3): wave policy backed by the shared
 * `mobility/dispatch/wave-policy` primitives, offer snapshot builder and
 * deterministic candidate scoring. Pure - no I/O.
 */

export const RIDE_DISPATCH_ENV_KEYS: WavePolicyEnvKeys = {
  wave1End: 'RIDE_DISPATCH_WAVE1_END_SECONDS',
  wave2End: 'RIDE_DISPATCH_WAVE2_END_SECONDS',
  wave3End: 'RIDE_DISPATCH_WAVE3_END_SECONDS',
  mode: 'RIDE_DISPATCH_MODE',
  offerTtlSeconds: 'RIDE_DISPATCH_OFFER_TTL_SECONDS',
  microBatchSize: 'RIDE_DISPATCH_MICRO_BATCH_SIZE',
  maxCandidates: 'RIDE_DISPATCH_MAX_CANDIDATES',
  backhaulCustomerConfirmation: 'RIDE_DISPATCH_BACKHAUL_REQUIRE_CUSTOMER_CONFIRMATION',
};

export const RIDE_DEFAULT_OFFER_TTL_SECONDS = 15;
export const RIDE_DEFAULT_DISPATCH_MODE: DispatchMode = 'sequential';

/** Heartbeat freshness env override (clamped 5-300s, default 45s). */
export function resolveRideHeartbeatMaxAgeSeconds(env: NodeJS.ProcessEnv = process.env): number {
  const raw = env?.RIDE_HEARTBEAT_MAX_AGE_SECONDS;
  if (raw === undefined || raw === null || String(raw).trim() === '') {
    return RIDE_DEFAULT_HEARTBEAT_MAX_AGE_SECONDS;
  }
  const parsed = Number(raw);
  if (!Number.isFinite(parsed)) return RIDE_DEFAULT_HEARTBEAT_MAX_AGE_SECONDS;
  return clampNumber(
    Math.trunc(parsed),
    RIDE_MIN_HEARTBEAT_MAX_AGE_SECONDS,
    RIDE_MAX_HEARTBEAT_MAX_AGE_SECONDS,
  );
}

export function resolveRideDispatchPolicy(
  env: NodeJS.ProcessEnv = process.env,
  overrides: WaveDispatchPolicyOverrides = {},
): WaveDispatchPolicy {
  return resolveWavePolicy(env, overrides, {
    envKeys: RIDE_DISPATCH_ENV_KEYS,
    allowBackhaulDefault: false,
  });
}

export function rideEffectiveDispatchBatchSize(policy: WaveDispatchPolicy): number {
  return effectiveDispatchBatchSize(policy);
}

export function rideWaveDefinition(policy: WaveDispatchPolicy, wave: number): WaveDefinition | null {
  return getWaveDefinition(policy, wave);
}

export function rideWaveAtElapsed(
  elapsedSeconds: number,
  policy: WaveDispatchPolicy,
): { wave: WaveDefinition | null; elapsedSec: number } {
  return resolveWaveAtElapsed(elapsedSeconds, policy);
}

export function computeRideOfferExpiresAt(
  now: Date,
  policy: Pick<WaveDispatchPolicy, 'offerTtlSeconds'>,
): Date {
  return computeOfferExpiresAt(now, policy.offerTtlSeconds);
}

export function isRideOfferExpired(expiresAt: Date | string | null | undefined, now: Date = new Date()): boolean {
  return isOfferExpired(expiresAt, now);
}

export function normalizeRideDispatchActor(actor: unknown): { type: string; [key: string]: any } {
  if (!actor || typeof actor !== 'object') return { type: 'dispatch', role: 'system' };
  const src = actor as Record<string, any>;
  const type = String(src.type || src.role || 'dispatch').trim() || 'dispatch';
  return { ...src, type };
}

export interface RideOfferSnapshotInput {
  vehicleClass: string;
  pickup?: Record<string, any> | null;
  drop?: Record<string, any> | null;
  pickupAreaLabel?: string | null;
  dropAreaLabel?: string | null;
  pickupDistanceKm?: number | null;
  roadKm?: number | null;
  estimatedDurationMin?: number | null;
  paymentMode?: string | null;
  fareSubtotalPaise?: number | null;
  platformFeeChargePaise?: number | null;
  pickupCompensationPaise?: number | null;
  approximate?: boolean;
  todayRideNumber?: number | null;
  /** Rider compliance slab/abuse override rate (bps, e.g. 1500 = 15%). */
  commissionRateOverrideBps?: number | null;
  /** Runtime configured slab/free-day resolution (Phase 2). */
  commissionSlabConfig?: {
    configId?: string;
    configVersion?: number;
    slabNumber?: number;
    fromRide?: number;
    toRide?: number | null;
    rateBps: number;
    baseRateBps?: number;
    freeDayActive?: boolean;
    overrideReason?: string;
    slabs?: Array<{ fromRide: number; toRide: number | null; rateBps: number }>;
  };
  rideType?: string | null;
  rentalSnapshot?: Record<string, any> | null;
}

export interface RideOfferSlabPreview {
  rideNumberToday: number;
  rateBps: number;
  commissionPaise: number;
  slabLabel: string;
  slabOverrideApplied?: boolean;
  baseRateBps?: number;
  configVersion?: number;
  freeDayActive?: boolean;
  overrideReason?: string;
  slabs: Array<{ fromRide: number; toRide: number | null; rateBps: number; label: string }>;
}

export interface RideOfferSnapshot {
  vehicleClass: string;
  pickupAreaLabel: string;
  dropAreaLabel: string;
  pickupDistanceKm: number | null;
  pickupDistanceApproximate: boolean;
  roadKm: number;
  tripDistanceKm: number;
  estimatedDurationMin: number;
  paymentMode: string;
  fareSubtotalPaise: number;
  grossFarePaise: number;
  platformFeeChargePaise: number;
  pickupCompensationPaise: number;
  commissionBps: number;
  commissionPaise: number;
  netEarningsPaise: number;
  slabPreview: RideOfferSlabPreview;
  approximate: boolean;
  rideType?: string;
  rentalSnapshot?: Record<string, any>;
}

function areaLabel(point: Record<string, any> | null | undefined, fallbackLabel?: string | null): string {
  const explicit = String(fallbackLabel ?? '').trim();
  if (explicit) return explicit.slice(0, 120);
  if (!point || typeof point !== 'object') return '';
  const raw = String(point.areaLabel ?? point.locality ?? point.addressLabel ?? point.city ?? '').trim();
  return raw.slice(0, 120);
}

function nonNegativeInt(value: unknown, fallback = 0): number {
  const num = Number(value);
  return Number.isFinite(num) && num >= 0 ? Math.trunc(num) : fallback;
}

export function resolveRideVehicleClass(value: unknown): RideVehicleClass {
  const upper = String(value ?? '').trim().toUpperCase();
  if (!(RIDE_VEHICLE_CLASSES as readonly string[]).includes(upper)) {
    throw new BadRequestException(`vehicleClass must be one of ${RIDE_VEHICLE_CLASSES.join(', ')}`);
  }
  return upper as RideVehicleClass;
}

/** Deterministic upfront rider-facing offer snapshot (all money integer paise). */
export function buildRideOfferSnapshot(input: RideOfferSnapshotInput): RideOfferSnapshot {
  const vehicleClass = resolveRideVehicleClass(input.vehicleClass);
  const roadKm = roundFixed(Math.max(0, Number(input.roadKm ?? 0) || 0), 2);
  const estimatedDurationMin = Math.max(0, Math.round(Number(input.estimatedDurationMin ?? 0) || 0));
  const paymentMode = String(input.paymentMode || 'online').trim().toLowerCase() || 'online';
  const fareSubtotalPaise = nonNegativeInt(input.fareSubtotalPaise, 0);
  const platformFeeChargePaise = nonNegativeInt(input.platformFeeChargePaise, 0);
  const pickupCompensationPaise = nonNegativeInt(input.pickupCompensationPaise, 0);
  const rideNumberToday = Math.max(1, Math.trunc(Number(input.todayRideNumber ?? 1) || 1));
  const legacySlab = commissionSlabForRideNumber(rideNumberToday, vehicleClass);
  const config = input.commissionSlabConfig;
  const slab = config
    ? {
        slab: config.slabNumber ?? legacySlab.slab,
        fromRide: config.fromRide ?? legacySlab.fromRide,
        toRide: config.toRide === undefined ? legacySlab.toRide : config.toRide,
        rateBps: config.rateBps,
      }
    : legacySlab;
  const baseRateBps = config ? config.rateBps : legacySlab.rateBps;
  const overrideRateBps = normalizeSlabOverrideRateBps(input.commissionRateOverrideBps);
  const effectiveRateBps = overrideRateBps !== undefined ? overrideRateBps : baseRateBps;
  // Preview commission on the driver fare subtotal (locked commission base excludes fee/tax/tolls).
  const commissionPaise = Math.min(
    fareSubtotalPaise,
    computeCommissionPaise(fareSubtotalPaise, effectiveRateBps),
  );
  const netEarningsPaise = Math.max(0, fareSubtotalPaise - commissionPaise);
  const pickupDistanceRaw = Number(input.pickupDistanceKm);
  const pickupDistanceKm = Number.isFinite(pickupDistanceRaw) && pickupDistanceRaw >= 0
    ? roundFixed(pickupDistanceRaw, 2)
    : null;
  const previewSlabs =
    config?.slabs && config.slabs.length > 0
      ? config.slabs
      : kwiqdoCommissionSlabsForVehicle(vehicleClass).map((entry) => ({
          fromRide: entry.fromRide,
          toRide: entry.toRide ?? null,
          rateBps: entry.rateBps,
        }));
  const freeDayActive = config?.freeDayActive === true;

  return {
    vehicleClass,
    pickupAreaLabel: areaLabel(input.pickup, input.pickupAreaLabel),
    dropAreaLabel: areaLabel(input.drop, input.dropAreaLabel),
    pickupDistanceKm,
    pickupDistanceApproximate: pickupDistanceKm !== null,
    roadKm,
    tripDistanceKm: roadKm,
    estimatedDurationMin,
    paymentMode,
    fareSubtotalPaise,
    grossFarePaise: fareSubtotalPaise,
    platformFeeChargePaise,
    pickupCompensationPaise,
    commissionBps: effectiveRateBps,
    commissionPaise,
    netEarningsPaise,
    slabPreview: {
      rideNumberToday,
      rateBps: effectiveRateBps,
      commissionPaise,
      slabLabel:
        overrideRateBps !== undefined
          ? `override_${effectiveRateBps}bps`
          : freeDayActive
            ? `free_day_0bps`
            : `slab_${slab.slab}_${slab.fromRide}-${slab.toRide ?? 'plus'}`,
      ...(overrideRateBps !== undefined ? { slabOverrideApplied: true } : {}),
      ...(config ? { baseRateBps: config.baseRateBps ?? config.rateBps } : {}),
      ...(config?.configVersion !== undefined ? { configVersion: config.configVersion } : {}),
      ...(config?.freeDayActive !== undefined ? { freeDayActive } : {}),
      ...(config?.overrideReason ? { overrideReason: config.overrideReason } : {}),
      slabs: previewSlabs.map((entry, index) => ({
        fromRide: entry.fromRide,
        toRide: entry.toRide ?? null,
        rateBps: entry.rateBps,
        label: `slab_${index + 1}_${entry.fromRide}-${entry.toRide ?? 'plus'}`,
      })),
    },
    approximate: input.approximate === true,
    ...(input.rideType === 'rental'
      ? {
          rideType: 'rental',
          ...(input.rentalSnapshot ? { rentalSnapshot: { ...input.rentalSnapshot } } : {}),
        }
      : {}),
  };
}

export interface RideScoringWeights {
  proximity: number;
  rating: number;
  acceptanceRate: number;
  priority: number;
  experience: number;
  idle: number;
}

export const RIDE_DEFAULT_SCORING_WEIGHTS: RideScoringWeights = {
  proximity: 45,
  rating: 15,
  acceptanceRate: 10,
  priority: 10,
  experience: 10,
  idle: 10,
};

export interface RideScoringInput {
  pickupDistanceKm?: number | null;
  waveRadiusKm?: number | null;
  rating?: number | null;
  acceptanceRate?: number | null;
  completedJobs?: number | null;
  priorityDispatchWeight?: number | null;
  idleMinutes?: number | null;
  recentCancellations?: number | null;
  activeWarnings?: number | null;
  staleLocation?: boolean;
}

export interface RideScoreResult {
  score: number;
  rawScore: number;
  penalty: number;
  weightTotal: number;
  components: RideScoringWeights;
  weights: RideScoringWeights;
  weightedContributions: Record<string, number>;
}

function unit(value: unknown): number {
  const num = Number(value);
  if (!Number.isFinite(num)) return 0;
  return clampNumber(num, 0, 1);
}

/**
 * Score a ride candidate 0..100: proximity to pickup, rating, acceptance rate,
 * plan priority, experience and idle time, minus deterministic penalties.
 */
export function scoreRideCandidate(input: RideScoringInput): RideScoreResult {
  const radius = Math.max(0.05, Number(input.waveRadiusKm ?? 5) || 5);
  const distance = Math.max(0, Number(input.pickupDistanceKm ?? radius) || 0);
  const proximity = clampNumber(1 - distance / radius, 0, 1);
  const rating = unit(Number(input.rating ?? 0) / 5);
  const acceptanceRate = unit(Number(input.acceptanceRate ?? 0) / 100);
  const priority = unit(Number(input.priorityDispatchWeight ?? 5) / 10);
  const experience = unit(Number(input.completedJobs ?? 0) / 100);
  const idle = unit(Number(input.idleMinutes ?? 0) / 60);
  const components: RideScoringWeights = {
    proximity: roundFixed(proximity, 4),
    rating: roundFixed(rating, 4),
    acceptanceRate: roundFixed(acceptanceRate, 4),
    priority: roundFixed(priority, 4),
    experience: roundFixed(experience, 4),
    idle: roundFixed(idle, 4),
  };
  const weights = RIDE_DEFAULT_SCORING_WEIGHTS;
  const weighted = computeWeightedScore(
    components as unknown as Record<string, number>,
    weights as unknown as Record<string, number>,
    { contributionDigits: 4, scoreDigits: 2 },
  );
  const penalty =
    (input.staleLocation === true ? 20 : 0) +
    Math.min(15, Math.max(0, Math.trunc(Number(input.recentCancellations ?? 0) || 0)) * 3) +
    Math.min(10, Math.max(0, Math.trunc(Number(input.activeWarnings ?? 0) || 0)) * 2);
  const score = applyScorePenalty(weighted.rawScore, penalty, 2);
  return {
    score,
    rawScore: weighted.rawScore,
    penalty,
    weightTotal: weighted.weightTotal,
    components,
    weights,
    weightedContributions: weighted.weightedContributions,
  };
}

export interface ScoredRideCandidate<T = Record<string, any>> {
  candidate: T;
  riderId: string;
  score: number;
  scoreBreakdown: RideScoreResult;
}

/** Deterministic ranking: score desc, then riderId asc. */
export function rankRideCandidates<T extends { riderId: string }>(
  candidates: T[],
  scoreFn: (candidate: T) => RideScoreResult,
): Array<ScoredRideCandidate<T>> {
  const scored = candidates.map((candidate) => {
    const breakdown = scoreFn(candidate);
    return { candidate, riderId: String(candidate.riderId), score: breakdown.score, scoreBreakdown: breakdown };
  });
  return scored.sort((a, b) =>
    compareScoredCandidates(a, b, [(x, y) => String(x.riderId).localeCompare(String(y.riderId))]),
  );
}
