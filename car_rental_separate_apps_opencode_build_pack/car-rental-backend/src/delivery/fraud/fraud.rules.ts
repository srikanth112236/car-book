import { createHmac } from 'node:crypto';
import { ServiceUnavailableException } from '@nestjs/common';
import { haversineKm } from '../providers/geo.util';

/**
 * Delivery fraud/spoof/abuse pure rules (Chunk 7.4).
 *
 * Covers velocity limits, teleport/mock/device-change location abuse,
 * repeated cancellation/decline scoring with false-positive safe holds,
 * duplicate proof/photo hashes and tenant-scoped blacklist matching.
 * Everything here is pure; services handle persistence/audit and mask/hash
 * every identifier so raw PII never reaches events or audit logs.
 */

export const FRAUD_IDENTIFIER_TYPES = [
  'phone',
  'customerId',
  'riderId',
  'deviceId',
  'email',
] as const;
export type FraudIdentifierType = (typeof FRAUD_IDENTIFIER_TYPES)[number];

export const FRAUD_RISK_FLAGS = [
  'blacklist_match',
  'velocity_limit_exceeded',
  'mock_location',
  'location_spoofed',
  'teleport_detected',
  'speed_impossible',
  'device_changed_mid_job',
  'location_inaccurate',
  'location_stale',
  'timestamp_anomaly',
  'out_of_order',
  'repeated_cancellations',
  'repeated_offer_declines',
  'duplicate_proof_image',
] as const;
export type FraudRiskFlag = (typeof FRAUD_RISK_FLAGS)[number];

export const LOCATION_ABUSE_FLAGS = [
  'mock_location',
  'location_inaccurate',
  'timestamp_anomaly',
  'out_of_order',
  'device_changed_mid_job',
  'speed_impossible',
  'teleport_detected',
] as const;
export type LocationAbuseFlag = (typeof LOCATION_ABUSE_FLAGS)[number];

export interface FraudPolicy {
  velocityWindowMinutes: number;
  repeatWindowMinutes: number;
  bookingMaxPerPhone: number;
  cancelWarnCount: number;
  cancelHoldCount: number;
  declineWarnCount: number;
  declineHoldCount: number;
  locationMaxAccuracyM: number;
  locationMaxSpeedKph: number;
  locationStaleAfterSec: number;
  locationFutureSkewMs: number;
}

export const FRAUD_DEFAULTS = {
  velocityWindowMinutes: 60,
  repeatWindowMinutes: 1440,
  bookingMaxPerPhone: 5,
  cancelWarnCount: 3,
  cancelHoldCount: 6,
  declineWarnCount: 8,
  declineHoldCount: 15,
  locationMaxAccuracyM: 50,
  locationMaxSpeedKph: 120,
  locationStaleAfterSec: 45,
  locationFutureSkewMs: 5_000,
} as const;

function clampInt(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, Math.trunc(value)));
}

function envInt(env: NodeJS.ProcessEnv | undefined, key: string, fallback: number): number {
  const raw = env?.[key];
  if (raw === undefined || raw === null || String(raw).trim() === '') return fallback;
  const parsed = Number.parseInt(String(raw), 10);
  return Number.isFinite(parsed) ? parsed : fallback;
}

export function resolveFraudPolicy(env: NodeJS.ProcessEnv = process.env): FraudPolicy {
  return {
    velocityWindowMinutes: clampInt(
      envInt(env, 'DELIVERY_FRAUD_VELOCITY_WINDOW_MINUTES', FRAUD_DEFAULTS.velocityWindowMinutes),
      5,
      1440,
    ),
    repeatWindowMinutes: clampInt(
      envInt(env, 'DELIVERY_FRAUD_REPEAT_WINDOW_MINUTES', FRAUD_DEFAULTS.repeatWindowMinutes),
      5,
      10080,
    ),
    bookingMaxPerPhone: clampInt(
      envInt(env, 'DELIVERY_FRAUD_BOOKING_MAX_PER_PHONE', FRAUD_DEFAULTS.bookingMaxPerPhone),
      1,
      100,
    ),
    cancelWarnCount: clampInt(
      envInt(env, 'DELIVERY_FRAUD_CANCEL_WARN_COUNT', FRAUD_DEFAULTS.cancelWarnCount),
      1,
      50,
    ),
    cancelHoldCount: clampInt(
      envInt(env, 'DELIVERY_FRAUD_CANCEL_HOLD_COUNT', FRAUD_DEFAULTS.cancelHoldCount),
      2,
      100,
    ),
    declineWarnCount: clampInt(
      envInt(env, 'DELIVERY_FRAUD_DECLINE_WARN_COUNT', FRAUD_DEFAULTS.declineWarnCount),
      1,
      100,
    ),
    declineHoldCount: clampInt(
      envInt(env, 'DELIVERY_FRAUD_DECLINE_HOLD_COUNT', FRAUD_DEFAULTS.declineHoldCount),
      2,
      200,
    ),
    locationMaxAccuracyM: clampInt(
      envInt(env, 'DELIVERY_LOCATION_INGEST_MAX_ACCURACY_M', FRAUD_DEFAULTS.locationMaxAccuracyM),
      5,
      500,
    ),
    locationMaxSpeedKph: clampInt(
      envInt(env, 'DELIVERY_LOCATION_MAX_SPEED_KPH', FRAUD_DEFAULTS.locationMaxSpeedKph),
      20,
      300,
    ),
    locationStaleAfterSec: clampInt(
      envInt(env, 'DELIVERY_HEARTBEAT_MAX_AGE_SECONDS', FRAUD_DEFAULTS.locationStaleAfterSec),
      5,
      300,
    ),
    locationFutureSkewMs: FRAUD_DEFAULTS.locationFutureSkewMs,
  };
}

export function normalizeFraudIdentifier(type: FraudIdentifierType, value: unknown): string {
  const raw = String(value ?? '').trim();
  if (type === 'phone') {
    const digits = raw.replace(/\D/g, '');
    if (digits.length === 12 && digits.startsWith('91')) return digits.slice(2);
    if (digits.length === 11 && digits.startsWith('0')) return digits.slice(1);
    return digits;
  }
  if (type === 'email') return raw.toLowerCase();
  return raw;
}

export function maskFraudIdentifier(type: FraudIdentifierType, value: unknown): string {
  const normalized = normalizeFraudIdentifier(type, value);
  if (!normalized) return '***';
  if (type === 'phone') {
    if (normalized.length < 4) return '*'.repeat(normalized.length);
    return `${normalized.slice(0, 2)}${'*'.repeat(Math.max(4, normalized.length - 4))}${normalized.slice(-2)}`;
  }
  if (type === 'email') {
    const [local, domain] = normalized.split('@');
    if (!domain) return `${normalized.slice(0, 1)}***`;
    return `${local.slice(0, 1) || '*'}***@${domain}`;
  }
  if (normalized.length <= 4) return '*'.repeat(normalized.length);
  return `${normalized.slice(0, 2)}***${normalized.slice(-2)}`;
}

export function resolveFraudHashSecret(env: NodeJS.ProcessEnv = process.env): string {
  const configured =
    env.DELIVERY_FRAUD_HASH_SECRET || env.DELIVERY_TRACKING_SECRET || env.DELIVERY_QUOTE_SECRET;
  if (configured) return String(configured);
  if (String(env.NODE_ENV || '').toLowerCase() === 'production') {
    throw new ServiceUnavailableException({
      code: 'FRAUD_HASH_SECRET_UNAVAILABLE',
      message: 'DELIVERY_FRAUD_HASH_SECRET is not configured',
    });
  }
  return 'dev-delivery-fraud-secret';
}

export function hashFraudIdentifier(
  type: FraudIdentifierType,
  value: unknown,
  env: NodeJS.ProcessEnv = process.env,
): string {
  const normalized = normalizeFraudIdentifier(type, value);
  return createHmac('sha256', resolveFraudHashSecret(env))
    .update(`${type}:${normalized}`)
    .digest('hex');
}

function asDate(value: unknown): Date | null {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(String(value));
  return Number.isFinite(date.getTime()) ? date : null;
}

export interface FraudBlacklistEntryLike {
  entryId?: string;
  companyId?: string;
  type: FraudIdentifierType | string;
  valueHash: string;
  maskedValue?: string;
  reason?: string;
  active?: boolean;
  expiresAt?: Date | string | null;
}

export function findBlacklistMatch(
  entries: FraudBlacklistEntryLike[] | null | undefined,
  input: {
    type: FraudIdentifierType;
    value: unknown;
    now?: Date;
    env?: NodeJS.ProcessEnv;
  },
): { matched: true; entryId: string; maskedValue: string; reason: string; valueHash: string } | null {
  const now = input.now instanceof Date ? input.now : new Date();
  const valueHash = hashFraudIdentifier(input.type, input.value, input.env ?? process.env);
  for (const entry of Array.isArray(entries) ? entries : []) {
    if (!entry || String(entry.type ?? '') !== input.type) continue;
    if (entry.active === false) continue;
    if (String(entry.valueHash ?? '') !== valueHash) continue;
    const expiresAt = asDate(entry.expiresAt);
    if (expiresAt && expiresAt.getTime() <= now.getTime()) continue;
    return {
      matched: true,
      entryId: String(entry.entryId ?? ''),
      maskedValue: String(entry.maskedValue ?? maskFraudIdentifier(input.type, input.value)),
      reason: String(entry.reason ?? 'blacklisted'),
      valueHash,
    };
  }
  return null;
}

export interface VelocityEventLike {
  identifierHash?: string;
  action?: string;
  createdAt?: Date | string;
}

export interface VelocityDecision {
  allowed: boolean;
  count: number;
  limit: number;
  windowMs: number;
  retryAfterSec: number;
  reasonCode?: 'VELOCITY_LIMIT_EXCEEDED';
}

/**
 * Sliding-window velocity check. Callers pass already tenant-scoped events/jobs
 * for the identifier; events with an explicit action must match the requested
 * action (job rows with no action are counted as booking creations).
 */
export function evaluateBookingVelocity(input: {
  events: VelocityEventLike[] | null | undefined;
  identifierHash: string;
  action?: string;
  now?: Date;
  policy?: FraudPolicy;
}): VelocityDecision {
  const now = input.now instanceof Date ? input.now : new Date();
  const policy = input.policy ?? resolveFraudPolicy({});
  const action = input.action ?? 'booking_create';
  const windowMs = policy.velocityWindowMinutes * 60_000;
  const cutoff = now.getTime() - windowMs;
  const matching = (Array.isArray(input.events) ? input.events : [])
    .filter((event) => {
      if (!event) return false;
      if (event.action !== undefined && String(event.action) !== action) return false;
      if (
        event.identifierHash !== undefined &&
        String(event.identifierHash) !== input.identifierHash
      ) {
        return false;
      }
      const at = asDate(event.createdAt);
      return Boolean(at && at.getTime() > cutoff && at.getTime() <= now.getTime() + 5_000);
    })
    .sort((a, b) => asDate(a.createdAt)!.getTime() - asDate(b.createdAt)!.getTime());
  const count = matching.length;
  const allowed = count < policy.bookingMaxPerPhone;
  const retryAfterSec = allowed
    ? 0
    : Math.max(
        1,
        Math.ceil((asDate(matching[0].createdAt)!.getTime() + windowMs - now.getTime()) / 1000),
      );
  return {
    allowed,
    count,
    limit: policy.bookingMaxPerPhone,
    windowMs,
    retryAfterSec,
    ...(allowed ? {} : { reasonCode: 'VELOCITY_LIMIT_EXCEEDED' as const }),
  };
}

export interface LocationAbuseInput {
  lat: number;
  lng: number;
  accuracyM: number;
  ts: Date | string;
  speedKph?: number;
  seq?: number;
  mockLocationFlagged?: boolean;
  deviceId?: string;
  lastDeviceId?: string;
  activeJobId?: string;
  previous?: {
    lat?: number;
    lng?: number;
    accuracyM?: number;
    lastLocationAt?: Date | string;
    lastSeq?: number | null;
  } | null;
  now?: Date;
  policy?: FraudPolicy;
  env?: NodeJS.ProcessEnv;
}

export interface LocationAbuseDecision {
  accepted: boolean;
  flags: LocationAbuseFlag[];
  reasonCode?: string;
  stale?: boolean;
}

const LOCATION_REASON_BY_FLAG: Record<LocationAbuseFlag, string> = {
  mock_location: 'LOCATION_SPOOFED',
  location_inaccurate: 'LOCATION_INACCURATE',
  timestamp_anomaly: 'LOCATION_TIMESTAMP_INVALID',
  out_of_order: 'LOCATION_OUT_OF_ORDER',
  device_changed_mid_job: 'LOCATION_DEVICE_MISMATCH',
  speed_impossible: 'LOCATION_SPEED_IMPOSSIBLE',
  teleport_detected: 'LOCATION_TELEPORT',
};

export function evaluateLocationAbuse(input: LocationAbuseInput): LocationAbuseDecision {
  const now = input.now instanceof Date ? input.now : new Date();
  const policy = input.policy ?? resolveFraudPolicy(input.env ?? {});
  const pingAt = asDate(input.ts);
  const previous = input.previous ?? null;
  const flags: LocationAbuseFlag[] = [];

  if (input.mockLocationFlagged === true) flags.push('mock_location');
  if (Number.isFinite(input.accuracyM) && input.accuracyM > policy.locationMaxAccuracyM) {
    flags.push('location_inaccurate');
  }
  if (pingAt) {
    if (pingAt.getTime() - now.getTime() > policy.locationFutureSkewMs) {
      flags.push('timestamp_anomaly');
    } else if (now.getTime() - pingAt.getTime() > policy.locationStaleAfterSec * 1000) {
      // Stale pings are uncommon network gaps, not fraud; handled below.
      const staleOnly = flags.length === 0;
      if (staleOnly) {
        return { accepted: false, flags: [], reasonCode: 'LOCATION_STALE', stale: true };
      }
    }
  } else {
    flags.push('timestamp_anomaly');
  }
  const prevSeq =
    previous?.lastSeq === null || previous?.lastSeq === undefined
      ? null
      : Number(previous.lastSeq);
  if (Number.isFinite(input.seq) && prevSeq !== null && Number(input.seq) <= prevSeq) {
    flags.push('out_of_order');
  }
  const prevAt = asDate(previous?.lastLocationAt);
  if (pingAt && prevAt && pingAt.getTime() <= prevAt.getTime()) {
    if (!flags.includes('out_of_order')) flags.push('out_of_order');
  }
  if (
    input.activeJobId &&
    input.lastDeviceId &&
    input.deviceId &&
    String(input.lastDeviceId) !== String(input.deviceId)
  ) {
    flags.push('device_changed_mid_job');
  }
  if (
    input.speedKph !== undefined &&
    Number.isFinite(input.speedKph) &&
    input.speedKph > policy.locationMaxSpeedKph
  ) {
    flags.push('speed_impossible');
  }
  if (
    typeof input.accuracyM === 'number' &&
    Number.isFinite(input.accuracyM) &&
    input.accuracyM >= 0 &&
    input.accuracyM <= policy.locationMaxAccuracyM &&
    !flags.includes('mock_location')
  ) {
    if (pingAt && prevAt && prevAt.getTime() < pingAt.getTime()) {
      const prevLat = Number(previous?.lat);
      const prevLng = Number(previous?.lng);
      if (
        Number.isFinite(prevLat) &&
        Number.isFinite(prevLng) &&
        prevLat >= -90 &&
        prevLat <= 90 &&
        prevLng >= -180 &&
        prevLng <= 180
      ) {
        const dtSec = (pingAt.getTime() - prevAt.getTime()) / 1000;
        const distanceM =
          haversineKm({ lat: prevLat, lng: prevLng }, { lat: input.lat, lng: input.lng }) * 1000;
        const prevAccuracyRaw = Number(previous?.accuracyM);
        const prevAccuracy =
          Number.isFinite(prevAccuracyRaw) && prevAccuracyRaw >= 0 ? prevAccuracyRaw : 0;
        const graceM = prevAccuracy + input.accuracyM + 5;
        const maxTravelM = (policy.locationMaxSpeedKph / 3.6) * Math.max(0, dtSec) + graceM;
        if (distanceM > maxTravelM) flags.push('teleport_detected');
      }
    }
  }
  if (!flags.length) return { accepted: true, flags: [], stale: false };
  return {
    accepted: false,
    flags,
    reasonCode: LOCATION_REASON_BY_FLAG[flags[0]],
    stale: false,
  };
}

export interface LocationAbuseClassification {
  abuse: boolean;
  flags: FraudRiskFlag[];
  severity: 'none' | 'low' | 'medium' | 'high';
}

/**
 * Maps a rider-location rejection reason to fraud/abuse risk flags. Normal
 * GPS noise (`LOCATION_INACCURATE`, `LOCATION_STALE`) and job-binding/IDOR
 * rejections are deliberately not classified as fraud, so normal flows are
 * not flagged or blocked by transient location conditions.
 */
export function classifyLocationAbuseReason(reasonCode: unknown): LocationAbuseClassification {
  switch (String(reasonCode ?? '').trim().toUpperCase()) {
    case 'LOCATION_SPOOFED':
      return { abuse: true, flags: ['mock_location'], severity: 'high' };
    case 'LOCATION_TELEPORT':
      return { abuse: true, flags: ['teleport_detected'], severity: 'high' };
    case 'LOCATION_SPEED_IMPOSSIBLE':
      return { abuse: true, flags: ['speed_impossible'], severity: 'high' };
    case 'LOCATION_DEVICE_MISMATCH':
      return { abuse: true, flags: ['device_changed_mid_job'], severity: 'high' };
    case 'LOCATION_OUT_OF_ORDER':
      return { abuse: true, flags: ['out_of_order'], severity: 'medium' };
    case 'LOCATION_TIMESTAMP_INVALID':
    case 'LOCATION_TIMESTAMP_NOT_MONOTONIC':
      return { abuse: true, flags: ['timestamp_anomaly'], severity: 'medium' };
    default:
      return { abuse: false, flags: [], severity: 'none' };
  }
}

export interface RepeatedCancelDeclineInput {
  cancelledJobs?: number;
  recentCancellations?: number;
  completedJobs?: number;
  acceptedOffers?: number;
  declinedOffers?: number;
  policy?: FraudPolicy;
}

export interface RepeatedCancelDeclineDecision {
  action: 'none' | 'flag' | 'hold';
  riskFlags: FraudRiskFlag[];
  reasons: string[];
  severity: 'none' | 'medium' | 'high';
}

/**
 * Repeated cancel/decline scoring. Warning thresholds only flag/reduce
 * priority; holds require both a high count and a poor completion record, so
 * a new rider with a few normal declines is never blocked.
 */
export function evaluateRepeatedCancelDecline(
  input: RepeatedCancelDeclineInput,
): RepeatedCancelDeclineDecision {
  const policy = input.policy ?? resolveFraudPolicy({});
  const recentCancellations = Math.max(0, Math.floor(Number(input.recentCancellations ?? 0) || 0));
  const completedJobs = Math.max(0, Math.floor(Number(input.completedJobs ?? 0) || 0));
  const declinedOffers = Math.max(0, Math.floor(Number(input.declinedOffers ?? 0) || 0));
  const acceptedOffers = Math.max(0, Math.floor(Number(input.acceptedOffers ?? 0) || 0));
  const riskFlags: FraudRiskFlag[] = [];
  const reasons: string[] = [];
  let hold = false;

  if (recentCancellations >= policy.cancelWarnCount) {
    riskFlags.push('repeated_cancellations');
    reasons.push(
      `Recent cancellations ${recentCancellations} reached warning threshold ${policy.cancelWarnCount}`,
    );
    if (recentCancellations >= policy.cancelHoldCount && recentCancellations > completedJobs) {
      hold = true;
      reasons.push(
        `Cancellation hold: ${recentCancellations} cancellations exceed completed jobs ${completedJobs}`,
      );
    }
  }
  if (declinedOffers >= policy.declineWarnCount) {
    riskFlags.push('repeated_offer_declines');
    reasons.push(`Offer declines ${declinedOffers} reached warning threshold ${policy.declineWarnCount}`);
    if (declinedOffers >= policy.declineHoldCount && acceptedOffers === 0 && completedJobs === 0) {
      hold = true;
      reasons.push(`Decline hold: ${declinedOffers} declines with zero accepted offers/completed jobs`);
    }
  }
  return {
    action: hold ? 'hold' : riskFlags.length ? 'flag' : 'none',
    riskFlags,
    reasons,
    severity: hold ? 'high' : riskFlags.length ? 'medium' : 'none',
  };
}

export function evaluateDuplicateProofPhoto(input: {
  imageHash?: string | null;
  existingHashes?: string[] | null;
}): { duplicate: boolean; flag?: 'duplicate_proof_image'; reasonCode?: string } {
  const hash = String(input.imageHash ?? '').trim().toLowerCase();
  if (!hash) return { duplicate: false };
  const found = (Array.isArray(input.existingHashes) ? input.existingHashes : []).some(
    (existing) => String(existing ?? '').trim().toLowerCase() === hash,
  );
  return found
    ? {
        duplicate: true,
        flag: 'duplicate_proof_image',
        reasonCode: 'DUPLICATE_PROOF_IMAGE_HASH',
      }
    : { duplicate: false };
}

export interface FraudRiskEvaluationInput {
  blacklist?: { matched: true; reason?: string } | null;
  velocity?: { allowed: boolean; reasonCode?: string } | null;
  location?: { flags?: string[] } | null;
  repeated?: RepeatedCancelDeclineDecision | null;
  duplicateProof?: boolean | null;
  extraFlags?: string[];
}

export interface FraudRiskEvaluation {
  blocked: boolean;
  blockReasonCode?: string;
  severity: 'none' | 'low' | 'medium' | 'high' | 'critical';
  riskFlags: string[];
  reasons: string[];
}

export function evaluateFraudRisk(input: FraudRiskEvaluationInput): FraudRiskEvaluation {
  const flags = new Set<string>();
  const reasons: string[] = [];
  let blocked = false;
  let blockReasonCode: string | undefined;
  let severity: FraudRiskEvaluation['severity'] = 'none';
  const escalate = (next: FraudRiskEvaluation['severity']): void => {
    const order = ['none', 'low', 'medium', 'high', 'critical'];
    if (order.indexOf(next) > order.indexOf(severity)) severity = next;
  };

  if (input.blacklist?.matched) {
    flags.add('blacklist_match');
    blocked = true;
    blockReasonCode = 'FRAUD_BLACKLISTED';
    escalate('critical');
    reasons.push(`Blacklist match${input.blacklist.reason ? `: ${input.blacklist.reason}` : ''}`);
  }
  if (input.velocity && input.velocity.allowed === false) {
    flags.add('velocity_limit_exceeded');
    blocked = true;
    blockReasonCode = blockReasonCode ?? input.velocity.reasonCode ?? 'VELOCITY_LIMIT_EXCEEDED';
    escalate('high');
    reasons.push('Booking velocity limit exceeded');
  }
  for (const flag of input.location?.flags ?? []) {
    flags.add(String(flag));
    escalate('high');
    if (!blockReasonCode) blockReasonCode = 'LOCATION_ABUSE_DETECTED';
    blocked = true;
    reasons.push(`Location abuse signal: ${flag}`);
  }
  if (input.repeated) {
    for (const flag of input.repeated.riskFlags) flags.add(flag);
    reasons.push(...input.repeated.reasons);
    if (input.repeated.action === 'hold') {
      escalate('high');
      blocked = true;
      blockReasonCode = blockReasonCode ?? 'REPEATED_CANCEL_DECLINE_HOLD';
    } else if (input.repeated.action === 'flag') {
      escalate('medium');
    }
  }
  if (input.duplicateProof) {
    flags.add('duplicate_proof_image');
    blocked = true;
    blockReasonCode = blockReasonCode ?? 'DUPLICATE_PROOF_IMAGE_HASH';
    escalate('high');
    reasons.push('Duplicate proof photo/image hash detected');
  }
  for (const flag of input.extraFlags ?? []) {
    if (!flag) continue;
    flags.add(String(flag));
    if (severity === 'none') escalate('low');
  }
  return {
    blocked,
    ...(blockReasonCode ? { blockReasonCode } : {}),
    severity,
    riskFlags: [...flags],
    reasons,
  };
}
