import { BadRequestException } from '@nestjs/common';
import type { DeliveryVehicleClass } from '../contracts/common.dto';

/**
 * Hard eligibility gate (Chunk 3.2, Plan Section 7.1).
 *
 * Pure, deterministic evaluation of every "must pass ALL" condition before a
 * dispatch offer may be sent to a rider:
 *  1. rider active / not suspended; KYC approved; required documents valid;
 *  2. active/grace/cancelled-at-period-end subscription covers job start,
 *     company, zone/class and fair-use quota;
 *  3. active vehicle of the job class fits parcel weight/volume;
 *  4. rider online, acceptingJobs=true, heartbeat fresh (<=45s default);
 *  5. zero active jobs unless explicit batching + chained near-drop policy;
 *  6. location accuracy <=150m, fresh, not mocked/spoofed;
 *  7. rider distance/ETA within the current wave limit (when provided);
 *  8. no active cooldown, penalty hold or support block;
 *  9. route serviceable, service zone active, rider covers pickup/drop zones.
 *
 * This module has no I/O: `RiderEligibilityGateService` loads documents,
 * vehicle, subscription, availability and active assignments then calls
 * `evaluateRiderEligibility`.
 */

export const DEFAULT_REQUIRED_KYC_DOCUMENTS = [
  'aadhaar',
  'pan',
  'driving_licence',
  'selfie',
] as const;
export const DEFAULT_REQUIRED_VEHICLE_DOCUMENTS = ['rc', 'insurance', 'puc'] as const;
export const VALID_DOCUMENT_STATUSES = ['verified', 'approved'] as const;

export const DEFAULT_HEARTBEAT_MAX_AGE_SECONDS = 45;
export const MIN_HEARTBEAT_MAX_AGE_SECONDS = 5;
export const MAX_HEARTBEAT_MAX_AGE_SECONDS = 300;
export const DEFAULT_LOCATION_MAX_ACCURACY_M = 150;
export const MIN_LOCATION_MAX_ACCURACY_M = 10;
export const MAX_LOCATION_MAX_ACCURACY_M = 5000;
export const DEFAULT_CHAIN_MAX_DISTANCE_KM = 0.5;
export const DEFAULT_CHAIN_MAX_ETA_MIN = 2;

export interface WaveLimit {
  maxDistanceKm: number;
  maxEtaMin: number;
}
export const DEFAULT_WAVE_LIMITS: Record<number, WaveLimit> = {
  1: { maxDistanceKm: 2, maxEtaMin: 8 },
  2: { maxDistanceKm: 5, maxEtaMin: 20 },
  3: { maxDistanceKm: 10, maxEtaMin: 40 },
};

export type EligibilityReasonCode =
  | 'RIDER_NOT_FOUND'
  | 'RIDER_COMPANY_MISMATCH'
  | 'RIDER_NOT_ACTIVE'
  | 'RIDER_SUSPENDED'
  | 'KYC_NOT_APPROVED'
  | 'DOCUMENTS_NOT_VERIFIED'
  | 'DOCUMENTS_EXPIRED'
  | 'DOCUMENT_MISSING'
  | 'DOCUMENT_NOT_APPROVED'
  | 'DOCUMENT_EXPIRED'
  | 'SUBSCRIPTION_INACTIVE'
  | 'SUBSCRIPTION_NOT_STARTED'
  | 'SUBSCRIPTION_EXPIRED'
  | 'SUBSCRIPTION_COMPANY_MISMATCH'
  | 'SUBSCRIPTION_ZONE_NOT_COVERED'
  | 'SUBSCRIPTION_CLASS_NOT_COVERED'
  | 'FAIR_USE_QUOTA_EXCEEDED'
  | 'VEHICLE_MISSING'
  | 'VEHICLE_INACTIVE'
  | 'VEHICLE_CLASS_MISMATCH'
  | 'RIDER_VEHICLE_CLASS_NOT_ENABLED'
  | 'VEHICLE_COMPANY_MISMATCH'
  | 'VEHICLE_CAPACITY_WEIGHT_EXCEEDED'
  | 'VEHICLE_CAPACITY_VOLUME_MISSING'
  | 'VEHICLE_CAPACITY_VOLUME_EXCEEDED'
  | 'RIDER_OFFLINE'
  | 'NOT_ACCEPTING_JOBS'
  | 'HEARTBEAT_STALE'
  | 'AVAILABILITY_COMPANY_MISMATCH'
  | 'LOCATION_MISSING'
  | 'LOCATION_INACCURATE'
  | 'LOCATION_STALE'
  | 'LOCATION_SPOOFED'
  | 'RIDER_ALREADY_ON_ACTIVE_JOB'
  | 'MULTIPLE_ACTIVE_JOBS'
  | 'ACTIVE_JOB_NOT_NEAR_COMPLETION'
  | 'CHAIN_DISTANCE_TOO_FAR'
  | 'CHAIN_ETA_TOO_HIGH'
  | 'COOLDOWN_ACTIVE'
  | 'PENALTY_HOLD_ACTIVE'
  | 'SUPPORT_BLOCKED'
  | 'ROUTE_NOT_SERVICEABLE'
  | 'SERVICE_ZONE_INACTIVE'
  | 'RIDER_ZONE_NOT_COVERED'
  | 'WAVE_DISTANCE_EXCEEDED'
  | 'WAVE_ETA_EXCEEDED';

export type EligibilityCategory =
  | 'profile'
  | 'documents'
  | 'subscription'
  | 'vehicle'
  | 'availability'
  | 'location'
  | 'workload'
  | 'restrictions'
  | 'zone'
  | 'wave';

export interface EligibilityBlockingReason {
  code: EligibilityReasonCode;
  category: EligibilityCategory;
  message: string;
  detail?: Record<string, any>;
}

export interface EligibilityCategoryCheck {
  passed: boolean;
  codes: string[];
}

export interface RiderEligibilityResult {
  eligible: boolean;
  riderId: string | null;
  jobId?: string;
  companyId: string;
  evaluatedAt: string;
  reasonCodes: EligibilityReasonCode[];
  blockingReasons: EligibilityBlockingReason[];
  checks: Record<EligibilityCategory, EligibilityCategoryCheck>;
  warnings: string[];
  policy: {
    heartbeatMaxAgeSec: number;
    locationMaxAccuracyM: number;
    allowBatching: boolean;
    chainMaxDistanceKm: number;
    chainMaxEtaMin: number;
    requireDropZone: boolean;
    wave: number;
    waveMaxDistanceKm: number;
    waveMaxEtaMin: number;
  };
}

export interface EligibilityJobContext {
  jobId?: string;
  companyId: string;
  vehicleClass: DeliveryVehicleClass | string;
  pickupZoneId?: string;
  dropZoneId?: string;
  /** Requested pickup slot / job start time (ISO or Date); defaults to `now`. */
  startAt?: Date | string | null;
  pickupSlotAt?: Date | string | null;
  parcel?: { weightKg?: number | null; volumeCbm?: number | null; category?: string } | null;
  wave?: number | null;
  routeServiceable?: boolean;
  serviceZoneActive?: boolean;
}

export interface EligibilityDocumentInput {
  documentId?: string;
  riderId?: string;
  companyId?: string;
  type: string;
  status?: string;
  expiresAt?: Date | string | null;
  vehicleId?: string;
  uploadedAt?: Date | string;
  verifiedAt?: Date | string;
}

export interface RiderEligibilityInput {
  rider?: Record<string, any> | null;
  availability?: Record<string, any> | null;
  vehicle?: Record<string, any> | null;
  documents?: EligibilityDocumentInput[] | null | undefined;
  subscription?: Record<string, any> | null | undefined;
  activeAssignments?: Array<Record<string, any>> | null;
  activeJobCount?: number | null;
  chainDistanceToDropKm?: number | null;
  chainEtaToDropMin?: number | null;
  distanceToPickupKm?: number | null;
  etaToPickupMin?: number | null;
}

export interface RiderEligibilityOptions {
  now?: Date;
  env?: NodeJS.ProcessEnv;
  heartbeatMaxAgeSec?: number;
  locationMaxAccuracyM?: number;
  allowBatching?: boolean;
  chainMaxDistanceKm?: number;
  chainMaxEtaMin?: number;
  requireDropZone?: boolean;
  requiredKycDocuments?: string[];
  requiredVehicleDocuments?: string[];
  requireDocuments?: boolean;
  allowGrace?: boolean;
  allowCancelledAtPeriodEnd?: boolean;
  waveLimits?: Record<number, Partial<WaveLimit>>;
}

export interface ResolvedEligibilityPolicy {
  heartbeatMaxAgeSec: number;
  locationMaxAccuracyM: number;
  allowBatching: boolean;
  chainMaxDistanceKm: number;
  chainMaxEtaMin: number;
  requireDropZone: boolean;
  requiredKycDocuments: string[];
  requiredVehicleDocuments: string[];
  requireDocuments: boolean;
  allowGrace: boolean;
  allowCancelledAtPeriodEnd: boolean;
  waveLimits: Record<number, WaveLimit>;
}

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, value));
}

function parseIntEnv(raw: unknown, fallback: number): number {
  const parsed = Number.parseInt(String(raw ?? ''), 10);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function parseBoolEnv(raw: unknown, fallback = false): boolean {
  if (raw === undefined || raw === null || String(raw).trim() === '') return fallback;
  return ['1', 'true', 'yes', 'on'].includes(String(raw).trim().toLowerCase());
}

export function resolveHeartbeatMaxAgeSeconds(env: NodeJS.ProcessEnv = process.env): number {
  return clamp(
    parseIntEnv(env.DELIVERY_HEARTBEAT_MAX_AGE_SECONDS, DEFAULT_HEARTBEAT_MAX_AGE_SECONDS),
    MIN_HEARTBEAT_MAX_AGE_SECONDS,
    MAX_HEARTBEAT_MAX_AGE_SECONDS,
  );
}

export function resolveLocationMaxAccuracyM(env: NodeJS.ProcessEnv = process.env): number {
  return clamp(
    parseIntEnv(env.DELIVERY_LOCATION_MAX_ACCURACY_M, DEFAULT_LOCATION_MAX_ACCURACY_M),
    MIN_LOCATION_MAX_ACCURACY_M,
    MAX_LOCATION_MAX_ACCURACY_M,
  );
}

export function resolveChainMaxDistanceKm(env: NodeJS.ProcessEnv = process.env): number {
  const raw = Number(env.DELIVERY_CHAIN_MAX_DISTANCE_KM);
  if (!Number.isFinite(raw)) return DEFAULT_CHAIN_MAX_DISTANCE_KM;
  return clamp(raw, 0, 5);
}

export function resolveChainMaxEtaMin(env: NodeJS.ProcessEnv = process.env): number {
  const raw = Number(env.DELIVERY_CHAIN_MAX_ETA_MIN);
  if (!Number.isFinite(raw)) return DEFAULT_CHAIN_MAX_ETA_MIN;
  return clamp(raw, 0, 30);
}

export function resolveRiderEligibilityPolicy(options: RiderEligibilityOptions = {}): ResolvedEligibilityPolicy {
  const env = options.env ?? process.env;
  const waveLimits: Record<number, WaveLimit> = {};
  for (const [wave, limits] of Object.entries(DEFAULT_WAVE_LIMITS)) {
    waveLimits[Number(wave)] = { ...limits };
  }
  for (const [wave, override] of Object.entries(options.waveLimits ?? {})) {
    const n = Number(wave);
    const base = waveLimits[n] ?? { ...DEFAULT_WAVE_LIMITS[3] };
    waveLimits[n] = {
      maxDistanceKm:
        override?.maxDistanceKm !== undefined && Number.isFinite(Number(override.maxDistanceKm))
          ? Math.max(0, Number(override.maxDistanceKm))
          : base.maxDistanceKm,
      maxEtaMin:
        override?.maxEtaMin !== undefined && Number.isFinite(Number(override.maxEtaMin))
          ? Math.max(0, Number(override.maxEtaMin))
          : base.maxEtaMin,
    };
  }
  return {
    heartbeatMaxAgeSec: clamp(
      options.heartbeatMaxAgeSec ?? resolveHeartbeatMaxAgeSeconds(env),
      MIN_HEARTBEAT_MAX_AGE_SECONDS,
      MAX_HEARTBEAT_MAX_AGE_SECONDS,
    ),
    locationMaxAccuracyM: clamp(
      options.locationMaxAccuracyM ?? resolveLocationMaxAccuracyM(env),
      MIN_LOCATION_MAX_ACCURACY_M,
      MAX_LOCATION_MAX_ACCURACY_M,
    ),
    allowBatching: options.allowBatching ?? parseBoolEnv(env.DELIVERY_BATCHING_ENABLED, false),
    chainMaxDistanceKm:
      options.chainMaxDistanceKm ?? resolveChainMaxDistanceKm(env),
    chainMaxEtaMin: options.chainMaxEtaMin ?? resolveChainMaxEtaMin(env),
    requireDropZone: options.requireDropZone !== false,
    requiredKycDocuments: [
      ...(options.requiredKycDocuments ?? [...DEFAULT_REQUIRED_KYC_DOCUMENTS]),
    ],
    requiredVehicleDocuments: [
      ...(options.requiredVehicleDocuments ?? [...DEFAULT_REQUIRED_VEHICLE_DOCUMENTS]),
    ],
    requireDocuments: options.requireDocuments !== false,
    allowGrace: options.allowGrace !== false,
    allowCancelledAtPeriodEnd: options.allowCancelledAtPeriodEnd !== false,
    waveLimits,
  };
}

function parseDate(value: Date | string | number | null | undefined): Date | null {
  if (value === undefined || value === null || value === '') return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isFinite(date.getTime()) ? date : null;
}

function isValidCoordinate(lat: unknown, lng: unknown): boolean {
  const latN = Number(lat);
  const lngN = Number(lng);
  return (
    Number.isFinite(latN) &&
    Number.isFinite(lngN) &&
    latN >= -90 &&
    latN <= 90 &&
    lngN >= -180 &&
    lngN <= 180
  );
}

const ACTIVE_ASSIGNMENT_STATUS_SET = new Set([
  'assigned',
  'accepted',
  'en_route_pickup',
  'arrived_pickup',
  'picked_up',
  'in_transit',
  'arrived_drop',
]);

function isActiveAssignmentRow(row: any): boolean {
  if (!row || typeof row !== 'object') return false;
  if (row.isActive === true) return true;
  if (row.isActive === false) return false;
  return ACTIVE_ASSIGNMENT_STATUS_SET.has(String(row.status || ''));
}

const ALL_CATEGORIES: EligibilityCategory[] = [
  'profile',
  'documents',
  'subscription',
  'vehicle',
  'availability',
  'location',
  'workload',
  'restrictions',
  'zone',
  'wave',
];

/**
 * Pure eligibility evaluation. Returns `eligible: true` only when every
 * category has zero blocking reasons. All failing conditions are collected
 * (so callers can show every reason), in deterministic order.
 */
export function vehicleClassMatchesJob(candidateClass: unknown, jobClass: unknown): boolean {
  const c = String(candidateClass ?? '').trim().toUpperCase();
  const j = String(jobClass ?? '').trim().toUpperCase();
  if (!c || !j) return false;
  if (c === j) return true;
  if (j === '2W') return c === 'BIKE' || c === 'BIKE_LITE' || c === 'SCOOTY';
  if (j === '3W') return c === 'AUTO' || c === 'E_AUTO';
  return false;
}

export function evaluateRiderEligibility(
  input: RiderEligibilityInput,
  job: EligibilityJobContext,
  options: RiderEligibilityOptions = {},
): RiderEligibilityResult {
  if (!job || typeof job !== 'object' || !String(job.companyId || '').trim() || !String(job.vehicleClass || '').trim()) {
    throw new BadRequestException('job context with companyId and vehicleClass is required');
  }
  const policy = resolveRiderEligibilityPolicy(options);
  const now = options.now instanceof Date ? options.now : new Date();
  const jobStart = parseDate(job.pickupSlotAt) ?? parseDate(job.startAt) ?? now;
  const companyId = String(job.companyId);
  const codesByCategory = new Map<EligibilityCategory, string[]>();
  for (const category of ALL_CATEGORIES) codesByCategory.set(category, []);
  const blockers: EligibilityBlockingReason[] = [];
  const warnings: string[] = [];
  const add = (
    category: EligibilityCategory,
    code: EligibilityReasonCode,
    message: string,
    detail?: Record<string, any>,
  ) => {
    codesByCategory.get(category)!.push(code);
    blockers.push({ code, category, message, ...(detail ? { detail } : {}) });
  };

  const rider = input?.rider;
  if (!rider || typeof rider !== 'object') {
    add('profile', 'RIDER_NOT_FOUND', 'Rider was not found');
    return {
      eligible: false,
      riderId: null,
      ...(job.jobId ? { jobId: String(job.jobId) } : {}),
      companyId,
      evaluatedAt: now.toISOString(),
      reasonCodes: ['RIDER_NOT_FOUND'],
      blockingReasons: blockers,
      checks: Object.fromEntries(
        ALL_CATEGORIES.map((category) => [
          category,
          { passed: (codesByCategory.get(category) ?? []).length === 0, codes: [...(codesByCategory.get(category) ?? [])] },
        ]),
      ) as Record<EligibilityCategory, EligibilityCategoryCheck>,
      warnings,
      policy: {
        heartbeatMaxAgeSec: policy.heartbeatMaxAgeSec,
        locationMaxAccuracyM: policy.locationMaxAccuracyM,
        allowBatching: policy.allowBatching,
        chainMaxDistanceKm: policy.chainMaxDistanceKm,
        chainMaxEtaMin: policy.chainMaxEtaMin,
        requireDropZone: policy.requireDropZone,
        wave: Math.min(3, Math.max(1, parseIntEnv(job.wave ?? 1, 1))),
        waveMaxDistanceKm: policy.waveLimits[Math.min(3, Math.max(1, parseIntEnv(job.wave ?? 1, 1)))]?.maxDistanceKm ?? 10,
        waveMaxEtaMin: policy.waveLimits[Math.min(3, Math.max(1, parseIntEnv(job.wave ?? 1, 1)))]?.maxEtaMin ?? 40,
      },
    };
  }
  const riderId = rider.riderId ? String(rider.riderId) : null;

  // 1. Profile / KYC ---------------------------------------------------------
  if (rider.companyId !== undefined && String(rider.companyId) !== companyId) {
    add('profile', 'RIDER_COMPANY_MISMATCH', 'Rider belongs to another company', {
      riderCompanyId: rider.companyId,
      companyId,
    });
  }
  if (rider.suspended === true || String(rider.status || '') === 'suspended') {
    add('profile', 'RIDER_SUSPENDED', 'Rider is suspended', {
      suspendedUntil: rider.suspendedUntil ?? null,
      reason: rider.suspensionReason ?? null,
    });
  } else if (String(rider.status || '') !== 'active') {
    add('profile', 'RIDER_NOT_ACTIVE', `Rider status is ${String(rider.status || 'unknown')}, expected active`, {
      status: rider.status ?? null,
    });
  }
  if (String(rider.kycStatus || '') !== 'approved') {
    add('profile', 'KYC_NOT_APPROVED', `Rider KYC status is ${String(rider.kycStatus || 'unknown')}, expected approved`, {
      kycStatus: rider.kycStatus ?? null,
    });
  }

  // 8 (restrictions) ---------------------------------------------------------
  if (rider.supportBlocked === true) {
    add('restrictions', 'SUPPORT_BLOCKED', 'Rider is blocked by support');
  }
  const cooldownUntil = parseDate(rider.cooldownUntil);
  if (cooldownUntil && cooldownUntil.getTime() > now.getTime()) {
    add('restrictions', 'COOLDOWN_ACTIVE', 'Rider is in a post-cancel/decline cooldown', {
      cooldownUntil: cooldownUntil.toISOString(),
    });
  }
  const penaltyHoldUntil = parseDate(rider.penaltyHoldUntil);
  if (penaltyHoldUntil && penaltyHoldUntil.getTime() > now.getTime()) {
    add('restrictions', 'PENALTY_HOLD_ACTIVE', 'Rider is on a penalty hold', {
      penaltyHoldUntil: penaltyHoldUntil.toISOString(),
    });
  }

  // Documents ---------------------------------------------------------------
  if (policy.requireDocuments) {
    const docsProvided = Array.isArray(input.documents);
    if (!docsProvided) {
      // Snapshot fallback on the rider row when no document rows were supplied.
      if (rider.documentsVerified !== true) {
        add('documents', 'DOCUMENTS_NOT_VERIFIED', 'Rider documents are not verified');
      } else {
        const expiresAt = parseDate(rider.documentsExpireAt);
        if (expiresAt && expiresAt.getTime() <= jobStart.getTime()) {
          add('documents', 'DOCUMENTS_EXPIRED', 'Rider documents have expired', {
            expiresAt: expiresAt.toISOString(),
          });
        }
      }
    } else {
      const docs = (input.documents ?? []) as EligibilityDocumentInput[];
      const vehicleId = input.vehicle?.vehicleId ? String(input.vehicle.vehicleId) : undefined;
      const validateDocType = (type: string, isKyc: boolean) => {
        const candidates = docs.filter((doc) => {
          if (!doc || String(doc.type || '') !== type) return false;
          if (isKyc || !vehicleId) return true;
          return !doc.vehicleId || String(doc.vehicleId) === vehicleId;
        });
        if (candidates.length === 0) {
          add('documents', 'DOCUMENT_MISSING', `Required ${isKyc ? 'KYC' : 'vehicle'} document is missing: ${type}`, {
            type,
          });
          return;
        }
        const valid = candidates.some((doc) => {
          const status = String(doc.status || 'pending');
          if (!(VALID_DOCUMENT_STATUSES as readonly string[]).includes(status)) return false;
          const expiresAt = parseDate(doc.expiresAt);
          return !expiresAt || expiresAt.getTime() > jobStart.getTime();
        });
        if (valid) return;
        const allExpired = candidates.every((doc) => {
          const expiresAt = parseDate(doc.expiresAt);
          return String(doc.status || '') === 'expired' || (expiresAt !== null && expiresAt.getTime() <= jobStart.getTime());
        });
        if (allExpired) {
          add('documents', 'DOCUMENT_EXPIRED', `Required document has expired: ${type}`, { type });
        } else {
          const latest = candidates[candidates.length - 1];
          add('documents', 'DOCUMENT_NOT_APPROVED', `Required document is not approved: ${type}`, {
            type,
            status: latest?.status ?? null,
          });
        }
      };
      for (const type of policy.requiredKycDocuments) validateDocType(type, true);
      for (const type of policy.requiredVehicleDocuments) validateDocType(type, false);
    }
  }

  // 2. Subscription ----------------------------------------------------------
  const sub: Record<string, any> | null | undefined =
    input.subscription === undefined
      ? {
          companyId: rider.companyId,
          status: rider.subscriptionStatus ?? 'none',
          planCode: rider.subscriptionPlanCode,
          startsAt: rider.subscriptionStartsAt,
          endsAt: rider.subscriptionExpiresAt,
          graceEndsAt: rider.subscriptionGraceEndsAt,
          zoneIds: rider.zoneIds,
          vehicleClasses: rider.vehicleClasses,
          jobQuotaFairUse: rider.jobQuotaFairUse,
          jobsUsed: rider.jobsUsedInPeriod,
        }
      : input.subscription;
  if (!sub || typeof sub !== 'object') {
    add('subscription', 'SUBSCRIPTION_INACTIVE', 'Rider has no active subscription plan');
  } else {
    if (sub.companyId !== undefined && String(sub.companyId) !== companyId) {
      add('subscription', 'SUBSCRIPTION_COMPANY_MISMATCH', 'Subscription belongs to another company', {
        subscriptionCompanyId: sub.companyId,
        companyId,
      });
    }
    const status = String(sub.status || 'none');
    const graceOk = policy.allowGrace && status === 'grace';
    const cancelledOk = policy.allowCancelledAtPeriodEnd && status === 'cancelled_at_period_end';
    const activeLike = status === 'active' || status === 'renewal_due' || graceOk || cancelledOk;
    if (!activeLike) {
      add('subscription', 'SUBSCRIPTION_INACTIVE', `Rider subscription is not active (status ${status})`, { status });
    } else {
      if (status !== 'active') {
        warnings.push(`Subscription status "${status}" is allowed for this offer window`);
      }
      const startsAt = parseDate(sub.startsAt);
      if (startsAt && startsAt.getTime() > jobStart.getTime()) {
        add('subscription', 'SUBSCRIPTION_NOT_STARTED', 'Subscription does not start until after the job start time', {
          startsAt: startsAt.toISOString(),
          jobStart: jobStart.toISOString(),
        });
      }
      const endsAt = parseDate(sub.endsAt);
      const graceEnds = parseDate(sub.graceEndsAt);
      const effectiveEnd = graceOk ? (graceEnds ?? endsAt) : endsAt;
      if (!effectiveEnd || effectiveEnd.getTime() <= jobStart.getTime()) {
        add('subscription', 'SUBSCRIPTION_EXPIRED', 'Subscription has expired for the job start time', {
          endsAt: endsAt ? endsAt.toISOString() : null,
          graceEndsAt: graceEnds ? graceEnds.toISOString() : null,
          jobStart: jobStart.toISOString(),
        });
      }
    }
    const subZones = Array.isArray(sub.zoneIds) ? sub.zoneIds.map(String).filter(Boolean) : [];
    const requiredZones = [
      ...(job.pickupZoneId ? [String(job.pickupZoneId)] : []),
      ...(policy.requireDropZone && job.dropZoneId ? [String(job.dropZoneId)] : []),
    ];
    for (const zoneId of [...new Set(requiredZones)]) {
      if (subZones.length > 0 && !subZones.includes(zoneId)) {
        add('subscription', 'SUBSCRIPTION_ZONE_NOT_COVERED', `Subscription does not cover zone ${zoneId}`, { zoneId });
      }
    }
    const subClasses = Array.isArray(sub.vehicleClasses) ? sub.vehicleClasses.map(String).filter(Boolean) : [];
    if (subClasses.length > 0 && !subClasses.includes(String(job.vehicleClass))) {
      add('subscription', 'SUBSCRIPTION_CLASS_NOT_COVERED', `Subscription does not cover vehicle class ${job.vehicleClass}`, {
        vehicleClass: job.vehicleClass,
        coveredClasses: subClasses,
      });
    }
    const quotaRaw = sub.jobQuotaFairUse ?? sub.jobQuota ?? sub.quota;
    if (quotaRaw !== undefined && quotaRaw !== null) {
      const quota = Number(quotaRaw);
      const used = Number(sub.jobsUsed ?? sub.jobsUsedInPeriod ?? 0);
      if (Number.isFinite(quota) && Number.isFinite(used) && used >= quota) {
        add('subscription', 'FAIR_USE_QUOTA_EXCEEDED', `Fair-use job quota exceeded (${used}/${quota})`, {
          used,
          quota,
        });
      }
    }
  }

  // 3. Vehicle capacity / class ---------------------------------------------
  const vehicle = input.vehicle;
  if (!vehicle || typeof vehicle !== 'object') {
    add('vehicle', 'VEHICLE_MISSING', 'Rider has no active vehicle');
  } else {
    if (vehicle.companyId !== undefined && String(vehicle.companyId) !== companyId) {
      add('vehicle', 'VEHICLE_COMPANY_MISMATCH', 'Vehicle belongs to another company', {
        vehicleCompanyId: vehicle.companyId,
      });
    }
    if (String(vehicle.status || 'inactive') !== 'active') {
      add('vehicle', 'VEHICLE_INACTIVE', `Vehicle status is ${String(vehicle.status || 'inactive')}, expected active`, {
        status: vehicle.status ?? null,
      });
    }
    const riderClasses = Array.isArray(rider.vehicleClasses) ? rider.vehicleClasses.map(String) : [];
    if (riderClasses.length > 0 && !riderClasses.some((cls) => vehicleClassMatchesJob(cls, job.vehicleClass))) {
      add('vehicle', 'RIDER_VEHICLE_CLASS_NOT_ENABLED', `Rider profile does not enable vehicle class ${job.vehicleClass}`, {
        vehicleClass: job.vehicleClass,
        riderClasses,
      });
    }
    if (!vehicleClassMatchesJob(vehicle.vehicleClass, job.vehicleClass)) {
      add('vehicle', 'VEHICLE_CLASS_MISMATCH', `Vehicle class ${String(vehicle.vehicleClass || 'unknown')} cannot serve ${job.vehicleClass}`, {
        vehicleClass: vehicle.vehicleClass ?? null,
        jobVehicleClass: job.vehicleClass,
      });
    }
    const weightKg = Number(job.parcel?.weightKg);
    if (Number.isFinite(weightKg) && weightKg > 0) {
      const capacityKg = Number(vehicle.capacityKg);
      if (!Number.isFinite(capacityKg) || capacityKg < weightKg) {
        add('vehicle', 'VEHICLE_CAPACITY_WEIGHT_EXCEEDED', 'Vehicle weight capacity is below the parcel weight', {
          weightKg,
          capacityKg: Number.isFinite(capacityKg) ? capacityKg : null,
        });
      }
    }
    const volumeCbm = Number(job.parcel?.volumeCbm);
    if (Number.isFinite(volumeCbm) && volumeCbm > 0) {
      const capacityCbm = Number(vehicle.capacityCbm);
      if (!Number.isFinite(capacityCbm) || capacityCbm <= 0) {
        add('vehicle', 'VEHICLE_CAPACITY_VOLUME_MISSING', 'Vehicle volume capacity (CBM) is missing', {
          volumeCbm,
          capacityCbm: null,
        });
      } else if (capacityCbm < volumeCbm) {
        add('vehicle', 'VEHICLE_CAPACITY_VOLUME_EXCEEDED', 'Vehicle volume capacity is below the parcel volume', {
          volumeCbm,
          capacityCbm,
        });
      }
    }
  }

  // 4. Availability / heartbeat ---------------------------------------------
  const availability = input.availability;
  if (!availability || typeof availability !== 'object') {
    add('availability', 'RIDER_OFFLINE', 'Rider availability is offline/missing');
    add('location', 'LOCATION_MISSING', 'Rider location is missing');
  } else {
    if (availability.companyId !== undefined && String(availability.companyId) !== companyId) {
      add('availability', 'AVAILABILITY_COMPANY_MISMATCH', 'Availability row belongs to another company', {
        availabilityCompanyId: availability.companyId,
      });
    }
    const status = String(availability.status || 'OFFLINE').toUpperCase();
    const onlineStatus = status === 'ONLINE' || status === 'IDLE';
    const busyChainAllowed = status === 'BUSY' && policy.allowBatching;
    if (!onlineStatus && !busyChainAllowed) {
      add('availability', 'RIDER_OFFLINE', `Rider is not online (status ${status})`, { status });
    }
    if (availability.acceptingJobs !== true) {
      add('availability', 'NOT_ACCEPTING_JOBS', 'Rider is not accepting jobs');
    }
    const heartbeat = parseDate(availability.lastHeartbeatAt);
    if (!heartbeat) {
      add('availability', 'HEARTBEAT_STALE', 'Rider heartbeat is missing');
    } else {
      const ageMs = now.getTime() - heartbeat.getTime();
      if (ageMs > policy.heartbeatMaxAgeSec * 1000 || ageMs < -5000) {
        add('availability', 'HEARTBEAT_STALE', 'Rider heartbeat is stale', {
          ageSec: Math.round(ageMs / 1000),
          maxAgeSec: policy.heartbeatMaxAgeSec,
        });
      }
    }

    // 6. Location ------------------------------------------------------------
    const geoCoords = availability.geo?.coordinates;
    const hasGeo = Array.isArray(geoCoords)
      ? isValidCoordinate(geoCoords[1], geoCoords[0])
      : isValidCoordinate(availability.lat, availability.lng);
    if (!hasGeo) {
      add('location', 'LOCATION_MISSING', 'Rider location coordinates are missing or invalid');
    }
    const accuracyM = Number(availability.accuracyM);
    if (!Number.isFinite(accuracyM) || accuracyM > policy.locationMaxAccuracyM) {
      add('location', 'LOCATION_INACCURATE', `Rider location accuracy is worse than ${policy.locationMaxAccuracyM} m`, {
        accuracyM: Number.isFinite(accuracyM) ? accuracyM : null,
        maxAccuracyM: policy.locationMaxAccuracyM,
      });
    }
    const lastLocationAt = parseDate(availability.lastLocationAt);
    if (availability.stale === true) {
      add('location', 'LOCATION_STALE', 'Rider location is marked stale');
    } else if (lastLocationAt && now.getTime() - lastLocationAt.getTime() > policy.heartbeatMaxAgeSec * 1000) {
      add('location', 'LOCATION_STALE', 'Rider location is stale', {
        ageSec: Math.max(0, Math.round((now.getTime() - lastLocationAt.getTime()) / 1000)),
        maxAgeSec: policy.heartbeatMaxAgeSec,
      });
    }
    if (availability.mockLocationFlagged === true) {
      add('location', 'LOCATION_SPOOFED', 'Rider location was flagged as mocked/spoofed');
    }
  }

  // 5. Workload / batching ---------------------------------------------------
  const activeAssignments = Array.isArray(input.activeAssignments)
    ? input.activeAssignments.filter(isActiveAssignmentRow)
    : [];
  const activeCount = Number.isFinite(Number(input.activeJobCount))
    ? Math.max(0, Number(input.activeJobCount))
    : activeAssignments.length;
  if (activeCount > 1) {
    add('workload', 'MULTIPLE_ACTIVE_JOBS', `Rider has ${activeCount} active jobs`, { activeCount });
  } else if (activeCount === 1) {
    if (!policy.allowBatching) {
      add('workload', 'RIDER_ALREADY_ON_ACTIVE_JOB', 'Rider already has an active job and batching is disabled', {
        activeCount,
      });
    } else {
      const active = activeAssignments[0];
      if (active?.status && !['in_transit', 'arrived_drop'].includes(String(active.status))) {
        add('workload', 'ACTIVE_JOB_NOT_NEAR_COMPLETION', `Active job status ${String(active.status)} is not near completion`, {
          status: active.status,
        });
      }
      const chainDistance = Number(input.chainDistanceToDropKm);
      if (!Number.isFinite(chainDistance) || chainDistance > policy.chainMaxDistanceKm) {
        add('workload', 'CHAIN_DISTANCE_TOO_FAR', 'Rider is not within the chained-dispatch distance of the current drop', {
          chainDistanceToDropKm: Number.isFinite(chainDistance) ? chainDistance : null,
          maxKm: policy.chainMaxDistanceKm,
        });
      }
      const chainEta = Number(input.chainEtaToDropMin);
      if (!Number.isFinite(chainEta) || chainEta > policy.chainMaxEtaMin) {
        add('workload', 'CHAIN_ETA_TOO_HIGH', 'Rider is not within the chained-dispatch ETA of the current drop', {
          chainEtaToDropMin: Number.isFinite(chainEta) ? chainEta : null,
          maxMin: policy.chainMaxEtaMin,
        });
      }
    }
  }

  // 9. Zone / serviceability -------------------------------------------------
  if (job.routeServiceable === false) {
    add('zone', 'ROUTE_NOT_SERVICEABLE', 'Job route is not serviceable');
  }
  if (job.serviceZoneActive === false) {
    add('zone', 'SERVICE_ZONE_INACTIVE', 'Job service zone is inactive');
  }
  const requiredZones = [
    ...(job.pickupZoneId ? [String(job.pickupZoneId)] : []),
    ...(policy.requireDropZone && job.dropZoneId ? [String(job.dropZoneId)] : []),
  ];
  if (requiredZones.length > 0) {
    const riderZones = Array.isArray(rider.zoneIds) ? rider.zoneIds.map(String).filter(Boolean) : [];
    for (const zoneId of [...new Set(requiredZones)]) {
      if (!riderZones.includes(zoneId)) {
        add('zone', 'RIDER_ZONE_NOT_COVERED', `Rider does not cover job zone ${zoneId}`, { zoneId });
      }
    }
  }

  // 7. Wave distance / ETA ---------------------------------------------------
  const waveRaw = Number.parseInt(String(job.wave ?? 1), 10);
  const wave = Number.isFinite(waveRaw) ? Math.min(3, Math.max(1, waveRaw)) : 1;
  const waveLimit = policy.waveLimits[wave] ?? policy.waveLimits[3];
  const distanceToPickup = input.distanceToPickupKm;
  if (distanceToPickup !== undefined && distanceToPickup !== null) {
    const distance = Number(distanceToPickup);
    if (!Number.isFinite(distance) || distance > waveLimit.maxDistanceKm) {
      add('wave', 'WAVE_DISTANCE_EXCEEDED', `Rider is outside wave ${wave} radius (${waveLimit.maxDistanceKm} km)`, {
        distanceToPickupKm: Number.isFinite(distance) ? distance : null,
        wave,
        maxDistanceKm: waveLimit.maxDistanceKm,
      });
    }
  }
  const etaToPickup = input.etaToPickupMin;
  if (etaToPickup !== undefined && etaToPickup !== null) {
    const eta = Number(etaToPickup);
    if (!Number.isFinite(eta) || eta > waveLimit.maxEtaMin) {
      add('wave', 'WAVE_ETA_EXCEEDED', `Rider ETA exceeds wave ${wave} limit (${waveLimit.maxEtaMin} min)`, {
        etaToPickupMin: Number.isFinite(eta) ? eta : null,
        wave,
        maxEtaMin: waveLimit.maxEtaMin,
      });
    }
  }

  const checks = Object.fromEntries(
    ALL_CATEGORIES.map((category) => [
      category,
      { passed: (codesByCategory.get(category) ?? []).length === 0, codes: [...(codesByCategory.get(category) ?? [])] },
    ]),
  ) as Record<EligibilityCategory, EligibilityCategoryCheck>;
  const reasonCodes = [...new Set(blockers.map((reason) => reason.code))];
  return {
    eligible: blockers.length === 0,
    riderId,
    ...(job.jobId ? { jobId: String(job.jobId) } : {}),
    companyId,
    evaluatedAt: now.toISOString(),
    reasonCodes,
    blockingReasons: blockers,
    checks,
    warnings,
    policy: {
      heartbeatMaxAgeSec: policy.heartbeatMaxAgeSec,
      locationMaxAccuracyM: policy.locationMaxAccuracyM,
      allowBatching: policy.allowBatching,
      chainMaxDistanceKm: policy.chainMaxDistanceKm,
      chainMaxEtaMin: policy.chainMaxEtaMin,
      requireDropZone: policy.requireDropZone,
      wave,
      waveMaxDistanceKm: waveLimit.maxDistanceKm,
      waveMaxEtaMin: waveLimit.maxEtaMin,
    },
  };
}
