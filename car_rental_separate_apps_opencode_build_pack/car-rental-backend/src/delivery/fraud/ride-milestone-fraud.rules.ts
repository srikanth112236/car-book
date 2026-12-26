import { createHmac } from 'node:crypto';
import { haversineKm } from '../providers/geo.util';
import { REWARDS_V3_MIN_TRIP_FARE_PAISE } from '../rewards/reward-v3.rules';

/**
 * Pure anti-fraud rules for ride milestones / Free-Day rewards (Phase 8).
 *
 * Covers qualifying fare/completion, GPS/route integrity, same-pair daily cap,
 * shared device/IP/payment signals, cancellation abuse and settlement-clean
 * gates. All helpers are deterministic and do not touch DB; raw signal values
 * are hashed in memory only.
 */

export const MILESTONE_FRAUD_ENV = {
  minRideFarePaise: 'MILESTONE_MIN_RIDE_FARE_PAISE',
  maxPairRidesPerDay: 'MILESTONE_MAX_SAME_PAIR_RIDES_PER_DAY',
  minTripDistanceKm: 'MILESTONE_MIN_TRIP_DISTANCE_KM',
  minTripDurationSec: 'MILESTONE_MIN_TRIP_DURATION_SEC',
  cancelAbuseWindowMinutes: 'MILESTONE_CANCEL_ABUSE_WINDOW_MINUTES',
  cancelAbuseMaxCancels: 'MILESTONE_CANCEL_ABUSE_MAX_CANCELS',
  fraudHashPepper: 'RIDE_FRAUD_HASH_PEPPER',
} as const;

export const MILESTONE_FRAUD_DEFAULTS = {
  minRideFarePaise: REWARDS_V3_MIN_TRIP_FARE_PAISE,
  maxPairRidesPerDay: 2,
  minTripDistanceKm: 0.25,
  minTripDurationSec: 30,
  cancelAbuseWindowMinutes: 30,
  cancelAbuseMaxCancels: 3,
  rapidCancelThresholdSec: 45,
  phantomPickupThreshold: 2,
} as const;

export interface MilestoneFraudConfig {
  minRideFarePaise: number;
  maxPairRidesPerDay: number;
  minTripDistanceKm: number;
  minTripDurationSec: number;
  cancelAbuseWindowMinutes: number;
  cancelAbuseMaxCancels: number;
}

function envNumber(
  env: NodeJS.ProcessEnv | undefined,
  key: string,
  fallback: number,
  min: number,
  max: number,
): number {
  const raw = env?.[key];
  if (raw === undefined || raw === null || String(raw).trim() === '') return fallback;
  const parsed = Number(raw);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(max, Math.max(min, parsed));
}

export function resolveMilestoneFraudConfig(
  env: NodeJS.ProcessEnv = process.env,
): MilestoneFraudConfig {
  return {
    minRideFarePaise: Math.round(
      envNumber(env, MILESTONE_FRAUD_ENV.minRideFarePaise, MILESTONE_FRAUD_DEFAULTS.minRideFarePaise, 0, 1_000_000),
    ),
    maxPairRidesPerDay: Math.max(
      1,
      Math.trunc(
        envNumber(
          env,
          MILESTONE_FRAUD_ENV.maxPairRidesPerDay,
          MILESTONE_FRAUD_DEFAULTS.maxPairRidesPerDay,
          1,
          20,
        ),
      ),
    ),
    minTripDistanceKm: envNumber(
      env,
      MILESTONE_FRAUD_ENV.minTripDistanceKm,
      MILESTONE_FRAUD_DEFAULTS.minTripDistanceKm,
      0,
      50,
    ),
    minTripDurationSec: Math.trunc(
      envNumber(
        env,
        MILESTONE_FRAUD_ENV.minTripDurationSec,
        MILESTONE_FRAUD_DEFAULTS.minTripDurationSec,
        0,
        3_600,
      ),
    ),
    cancelAbuseWindowMinutes: Math.trunc(
      envNumber(
        env,
        MILESTONE_FRAUD_ENV.cancelAbuseWindowMinutes,
        MILESTONE_FRAUD_DEFAULTS.cancelAbuseWindowMinutes,
        1,
        24 * 60,
      ),
    ),
    cancelAbuseMaxCancels: Math.trunc(
      envNumber(
        env,
        MILESTONE_FRAUD_ENV.cancelAbuseMaxCancels,
        MILESTONE_FRAUD_DEFAULTS.cancelAbuseMaxCancels,
        1,
        100,
      ),
    ),
  };
}

function clean(value: unknown): string {
  return String(value ?? '').trim();
}

function asDate(value: unknown): Date | null {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(String(value));
  return Number.isFinite(date.getTime()) ? date : null;
}

export function fraudIstDayKey(input: Date | string | number): string {
  const date = input instanceof Date ? input : new Date(input);
  if (!Number.isFinite(date.getTime())) return '';
  const shifted = new Date(date.getTime() + 330 * 60_000);
  return `${shifted.getUTCFullYear()}-${String(shifted.getUTCMonth() + 1).padStart(2, '0')}-${String(
    shifted.getUTCDate(),
  ).padStart(2, '0')}`;
}

export function resolveRideFarePaise(ride: any): number {
  const raw =
    ride?.fareSnapshot?.totalChargePaise ??
    ride?.amountPaidPaise ??
    ride?.fareSnapshot?.fareSubtotalPaise ??
    ride?.lockedFarePaise ??
    ride?.lockedFare ??
    0;
  const value = Number(raw);
  return Number.isFinite(value) && value > 0 ? Math.round(value) : 0;
}

export function resolveRideCaptainId(ride: any): string {
  return clean(ride?.assignment?.riderId ?? ride?.riderId);
}

export function resolveRideCustomerId(ride: any): string {
  return clean(ride?.customerId ?? ride?.customer?.customerId);
}

/** Completed, non-test ride with fare >= threshold (default Rs 60). */
export function isQualifyingCompletedRide(
  ride: any,
  config: Pick<MilestoneFraudConfig, 'minRideFarePaise'> = MILESTONE_FRAUD_DEFAULTS,
): boolean {
  if (!ride || String(ride.status ?? '').toLowerCase() !== 'completed') return false;
  if (ride.isTest === true) return false;
  if (ride.reversed === true || ride.refundedAt) return false;
  const statusLower = String(ride.paymentStatus ?? ride.payment?.status ?? '').trim().toLowerCase();
  if (statusLower === 'refunded' || statusLower === 'reversed') return false;
  if (ride.chargeback === true || ride.payment?.chargeback === true) return false;
  return resolveRideFarePaise(ride) >= Math.max(0, Number(config.minRideFarePaise) || 0);
}

function coordinate(value: any): { lat: number; lng: number } | null {
  if (!value || typeof value !== 'object') return null;
  const lat = Number(value.lat ?? value.latitude);
  const lng = Number(value.lng ?? value.longitude ?? value.lon);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  if (lat < -90 || lat > 90 || lng < -180 || lng > 180) return null;
  return { lat, lng };
}

export interface RideIntegrityResult {
  ok: boolean;
  violations: string[];
  pickupDropDistanceKm?: number;
  durationSec?: number;
}

/**
 * GPS & route integrity gate. Evaluates only evidence that is present so
 * legacy rows without telemetry are not false-flagged; explicit spoof/distance/
 * duration anomalies are flagged and excluded from milestone qualification.
 */
export function evaluateRideIntegrity(
  ride: any,
  config: Pick<MilestoneFraudConfig, 'minTripDistanceKm' | 'minTripDurationSec'> = MILESTONE_FRAUD_DEFAULTS,
): RideIntegrityResult {
  const violations: string[] = [];
  if (!ride || typeof ride !== 'object') return { ok: true, violations };
  if (
    ride.gpsSpoofSuspected === true ||
    ride.spoofSuspected === true ||
    ride.tracking?.spoofSuspected === true ||
    ride.gpsIntegrity === 'failed' ||
    ride.tracking?.integrity === 'failed' ||
    ride.locationIntegrity === 'failed'
  ) {
    violations.push('GPS_SPOOF_SUSPECTED');
  }
  const existingFlags = Array.isArray(ride.fraudFlags)
    ? ride.fraudFlags.map((flag: any) => clean(flag).toUpperCase())
    : [];
  const integrityFlags = [
    'GPS_SPOOF_SUSPECTED',
    'PICKUP_DROP_TOO_CLOSE',
    'TRIP_DISTANCE_TOO_SHORT',
    'INSTANT_COMPLETION',
    'TIMESTAMP_ANOMALY',
  ];
  for (const flag of integrityFlags) {
    if (existingFlags.includes(flag) && !violations.includes(flag)) violations.push(flag);
  }

  const pickup = coordinate(ride.pickup);
  const drop = coordinate(ride.drop);
  let pickupDropDistanceKm: number | undefined;
  if (pickup && drop) {
    pickupDropDistanceKm = Math.abs(haversineKm(pickup, drop));
    if (pickupDropDistanceKm < Math.max(0, Number(config.minTripDistanceKm) || 0)) {
      violations.push('PICKUP_DROP_TOO_CLOSE');
    }
  }

  const claimedDistance = Number(ride.distanceKm ?? ride.trip?.distanceKm);
  if (
    Number.isFinite(claimedDistance) &&
    claimedDistance >= 0 &&
    claimedDistance < Math.max(0, Number(config.minTripDistanceKm) || 0)
  ) {
    violations.push('TRIP_DISTANCE_TOO_SHORT');
  }

  const startedAt = asDate(
    ride.startedAt ??
      ride.trip?.startedAt ??
      ride.pickupOtpVerifiedAt ??
      ride.pickupAt,
  );
  const completedAt = asDate(
    ride.completedAt ?? ride.dropOtpVerifiedAt ?? ride.trip?.endedAt ?? ride.trip?.completedAt,
  );
  let durationSec: number | undefined;
  if (startedAt && completedAt) {
    durationSec = (completedAt.getTime() - startedAt.getTime()) / 1000;
    if (durationSec >= 0 && durationSec < Math.max(0, Number(config.minTripDurationSec) || 0)) {
      violations.push('INSTANT_COMPLETION');
    } else if (durationSec < 0) {
      violations.push('TIMESTAMP_ANOMALY');
    }
  }
  if (ride.instantAtPickup === true || ride.trip?.instantAtPickup === true) {
    if (!violations.includes('INSTANT_COMPLETION')) violations.push('INSTANT_COMPLETION');
  }

  return {
    ok: violations.length === 0,
    violations: [...new Set(violations)],
    ...(pickupDropDistanceKm !== undefined ? { pickupDropDistanceKm } : {}),
    ...(durationSec !== undefined ? { durationSec } : {}),
  };
}

export interface SettlementCleanlinessResult {
  clean: boolean;
  reasons: string[];
}

/** Settlement-clean gate: no payment failure, chargeback or open dispute. */
export function evaluateRideSettlementCleanliness(ride: any): SettlementCleanlinessResult {
  const reasons: string[] = [];
  if (!ride || typeof ride !== 'object') return { clean: true, reasons };
  const paymentStatus = clean(ride.paymentStatus ?? ride.payment?.status).toLowerCase();
  if (['failed', 'chargeback', 'refunded', 'reversed', 'disputed'].includes(paymentStatus)) {
    reasons.push(paymentStatus === 'refunded' ? 'REFUNDED' : 'PAYMENT_FAILURE');
  }
  if (
    ride.chargeback === true ||
    ride.payment?.chargeback === true ||
    ride.refund?.chargeback === true ||
    ride.settlement?.chargeback === true
  ) {
    reasons.push('CHARGEBACK');
  }
  const disputeStatus = clean(ride.dispute?.status ?? ride.disputeStatus).toLowerCase();
  if (disputeStatus === 'open' || disputeStatus === 'under_review' || ride.dispute?.open === true) {
    reasons.push('OPEN_DISPUTE');
  }
  const fraudFlags = Array.isArray(ride.fraudFlags) ? ride.fraudFlags.map((v: any) => clean(v).toLowerCase()) : [];
  if (fraudFlags.includes('chargeback')) reasons.push('CHARGEBACK');
  if (fraudFlags.includes('payment_failed')) reasons.push('PAYMENT_FAILURE');
  if (fraudFlags.includes('open_dispute')) reasons.push('OPEN_DISPUTE');
  return { clean: reasons.length === 0, reasons: [...new Set(reasons)] };
}

export interface PairRideCapTracker {
  allow(ride: any): boolean;
  counts(): Record<string, number>;
}

/** Caps how many rides from one customer-captain pair count per IST day. */
export function createPairRideCapTracker(maxPerDay: number): PairRideCapTracker {
  const cap = Math.max(1, Math.trunc(Number(maxPerDay) || MILESTONE_FRAUD_DEFAULTS.maxPairRidesPerDay));
  const counts = new Map<string, number>();
  return {
    allow(ride: any): boolean {
      const captainId = resolveRideCaptainId(ride);
      const customerId = resolveRideCustomerId(ride);
      const completedAt = asDate(ride?.completedAt);
      // Missing identity/time evidence cannot establish a pair; do not false-cap.
      if (!captainId || !customerId || !completedAt) return true;
      const key = `${captainId}|${customerId}|${fraudIstDayKey(completedAt)}`;
      const seen = counts.get(key) ?? 0;
      if (seen >= cap) return false;
      counts.set(key, seen + 1);
      return true;
    },
    counts(): Record<string, number> {
      return Object.fromEntries(counts.entries());
    },
  };
}

export interface PairRideCapEvaluation {
  allowed: any[];
  excluded: any[];
  allowedRideIds: string[];
  excludedRideIds: string[];
  counts: Record<string, number>;
}

/**
 * Evaluates the per-pair per-IST-day cap across a ride list, deterministic by
 * completion time (then rideId). The first `maxPerDay` rides per pair count.
 */
export function evaluatePairCap(
  rides: any[],
  config: { maxPerDay?: number } | number = {},
): PairRideCapEvaluation {
  const maxPerDay =
    typeof config === 'number'
      ? config
      : (config as any)?.maxPerDay ?? (config as any)?.maxPairRidesPerDay ?? MILESTONE_FRAUD_DEFAULTS.maxPairRidesPerDay;
  const tracker = createPairRideCapTracker(maxPerDay);
  const ordered = (Array.isArray(rides) ? [...rides] : []).sort((a, b) => {
    const at = asDate(a?.completedAt)?.getTime() ?? 0;
    const bt = asDate(b?.completedAt)?.getTime() ?? 0;
    if (at !== bt) return at - bt;
    return clean(a?.rideId).localeCompare(clean(b?.rideId));
  });
  const allowed: any[] = [];
  const excluded: any[] = [];
  const allowedRideIds: string[] = [];
  const excludedRideIds: string[] = [];
  for (const ride of ordered) {
    if (tracker.allow(ride)) {
      allowed.push(ride);
      allowedRideIds.push(clean(ride?.rideId));
    } else {
      excluded.push(ride);
      excludedRideIds.push(clean(ride?.rideId));
    }
  }
  return { allowed, excluded, allowedRideIds, excludedRideIds, counts: tracker.counts() };
}

export type RideSignalKind = 'device' | 'ip' | 'payment';

export function extractRideSignal(ride: any, kind: RideSignalKind): string {
  if (!ride || typeof ride !== 'object') return '';
  if (kind === 'device') {
    return clean(
      ride.deviceFingerprint ??
        ride.deviceId ??
        ride.dispatch?.deviceId ??
        ride.dispatch?.deviceFingerprint ??
        ride.tracking?.deviceId ??
        ride.request?.deviceId,
    );
  }
  if (kind === 'ip') {
    return clean(
      ride.ipAddress ??
        ride.ip ??
        ride.request?.ipAddress ??
        ride.dispatch?.ipAddress ??
        ride.tracking?.ipAddress ??
        ride.deviceIp,
    );
  }
  return clean(
    ride.paymentInstrumentHash ??
      ride.paymentInstrument ??
      ride.payment?.instrumentHash ??
      ride.payment?.instrument ??
      ride.payment?.methodToken ??
      ride.payment?.cardFingerprint ??
      ride.payment?.upiHash,
  );
}

export function resolveRideFraudHashPepper(env: NodeJS.ProcessEnv = process.env): string {
  return (
    clean(env?.[MILESTONE_FRAUD_ENV.fraudHashPepper]) ||
    clean(env?.KYC_HASH_PEPPER) ||
    'wheelhouse-dev-ride-fraud-pepper'
  );
}

export function hashRideSignal(
  kind: RideSignalKind,
  value: unknown,
  env: NodeJS.ProcessEnv = process.env,
): string {
  return createHmac('sha256', resolveRideFraudHashPepper(env))
    .update(`${kind}:${clean(value)}`)
    .digest('hex');
}

/**
 * Flags shared device / IP / payment-instrument signals across different
 * customer or captain accounts. Same-pair repeats are handled separately by
 * the daily pair cap.
 */
export function evaluateSharedSignalFlags(
  ride: any,
  peers: any[],
  env: NodeJS.ProcessEnv = process.env,
): string[] {
  const flags = new Set<string>();
  if (!ride || typeof ride !== 'object' || !Array.isArray(peers) || peers.length === 0) {
    return [];
  }
  const rideCustomer = resolveRideCustomerId(ride);
  const rideCaptain = resolveRideCaptainId(ride);
  for (const kind of ['device', 'ip', 'payment'] as RideSignalKind[]) {
    const raw = extractRideSignal(ride, kind);
    if (!raw) continue;
    const hash = hashRideSignal(kind, raw, env);
    for (const peer of peers) {
      if (!peer || peer === ride) continue;
      const peerRaw = extractRideSignal(peer, kind);
      if (!peerRaw) continue;
      if (hashRideSignal(kind, peerRaw, env) !== hash) continue;
      const peerCustomer = resolveRideCustomerId(peer);
      const peerCaptain = resolveRideCaptainId(peer);
      const differentPair =
        (rideCustomer && peerCustomer && rideCustomer !== peerCustomer) ||
        (rideCaptain && peerCaptain && rideCaptain !== peerCaptain);
      if (differentPair) {
        flags.add(
          kind === 'device'
            ? 'SHARED_DEVICE_SIGNAL'
            : kind === 'ip'
              ? 'SHARED_IP_SIGNAL'
              : 'SHARED_PAYMENT_SIGNAL',
        );
      }
    }
  }
  return [...flags];
}

export interface CancellationAbuseResult {
  abuse: boolean;
  flags: string[];
  cancelCount: number;
  rapidCancelCount: number;
  phantomPickupCount: number;
}

export function detectCancellationAbuse(
  rides: any[],
  config: Pick<MilestoneFraudConfig, 'cancelAbuseWindowMinutes' | 'cancelAbuseMaxCancels'> = MILESTONE_FRAUD_DEFAULTS,
  now: Date = new Date(),
): CancellationAbuseResult {
  return evaluateCancellationAbuse(rides, config, now);
}

export function evaluateCancellationAbuse(
  rides: any[],
  config: Pick<MilestoneFraudConfig, 'cancelAbuseWindowMinutes' | 'cancelAbuseMaxCancels'> = MILESTONE_FRAUD_DEFAULTS,
  now: Date = new Date(),
): CancellationAbuseResult {
  const flags = new Set<string>();
  let cancelCount = 0;
  let rapidCancelCount = 0;
  let phantomPickupCount = 0;
  const windowMs = Math.max(1, Number(config.cancelAbuseWindowMinutes) || 30) * 60_000;
  const cutoff = now.getTime() - windowMs;
  for (const ride of Array.isArray(rides) ? rides : []) {
    if (!ride) continue;
    const status = clean(ride.status).toLowerCase();
    if (status === 'cancelled_by_driver') {
      const cancelledAt = asDate(ride.cancelledAt ?? ride.updatedAt ?? ride.timelineAt);
      if (!cancelledAt || cancelledAt.getTime() >= cutoff) {
        cancelCount += 1;
        const baseline = asDate(ride.assignedAt ?? ride.acceptedAt ?? ride.createdAt ?? ride.pickupAt);
        if (
          baseline &&
          cancelledAt.getTime() >= baseline.getTime() &&
          (cancelledAt.getTime() - baseline.getTime()) / 1000 <=
            MILESTONE_FRAUD_DEFAULTS.rapidCancelThresholdSec
        ) {
          rapidCancelCount += 1;
        }
      }
    }
    if (
      ride.phantomPickup === true ||
      ride.unattendedPickup === true ||
      ride.pickup?.unattended === true ||
      ride.arrival?.phantom === true ||
      ride.safety?.unattendedPickup === true
    ) {
      phantomPickupCount += 1;
    }
  }
  if (cancelCount >= Math.max(1, Number(config.cancelAbuseMaxCancels) || 3)) {
    flags.add('REPEATED_CANCELLATIONS');
  }
  if (rapidCancelCount >= 2) flags.add('RAPID_LAST_SECOND_CANCELLATIONS');
  if (phantomPickupCount >= MILESTONE_FRAUD_DEFAULTS.phantomPickupThreshold) {
    flags.add('REPEATED_PHANTOM_PICKUPS');
  }
  return {
    abuse: flags.size > 0,
    flags: [...flags],
    cancelCount,
    rapidCancelCount,
    phantomPickupCount,
  };
}
