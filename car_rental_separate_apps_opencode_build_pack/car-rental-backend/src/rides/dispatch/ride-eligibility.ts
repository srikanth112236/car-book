import { BadRequestException } from '@nestjs/common';
import { RIDE_DUES_CAPS_PAISE } from '../contracts/ride-money.rules';
import { RIDE_VEHICLE_CLASSES, type RideVehicleClass } from '../contracts/ride-domain';
import type {
  DispatchEligibilityBlockingReason,
  DispatchEligibilityCategoryCheck,
  DispatchEligibilityGate,
  DispatchEligibilityResult,
} from '../../mobility/dispatch/eligibility';

/**
 * Local Rides hard dispatch eligibility rules - Phase 2.1.
 *
 * Pure, deterministic, no I/O. Implements the shared dispatch eligibility
 * contract (`DispatchEligibilityGate`) for local passenger rides:
 *  - rider active/KYC/documents;
 *  - earnings model: marginal commission mode (default) OR active plan;
 *  - vehicle class match + seats minimum + optional AC requirement;
 *  - zone permit flags (fail closed: permit flag must be explicitly true);
 *  - availability, fresh heartbeat, accurate non-spoofed location;
 *  - zero active rides, cooldown/penalty/support blocks;
 *  - zone active + class enabled;
 *  - compliance state: ONLINE_ONLY cash block, dues soft warning/hard cap block;
 *  - wave distance/ETA limits.
 */

export const RIDE_CLASS_MIN_SEATS: Record<RideVehicleClass, number> = {
  BIKE: 1,
  AUTO: 3,
  CAB_MINI: 4,
  CAB_PRIME: 4,
  CAB_SUV: 6,
};

export const RIDE_CLASS_PERMIT_KEYS: Record<RideVehicleClass, string> = {
  BIKE: 'bikeTaxi',
  AUTO: 'auto',
  CAB_MINI: 'cab',
  CAB_PRIME: 'cab',
  CAB_SUV: 'cab',
};

export const RIDE_DEFAULT_HEARTBEAT_MAX_AGE_SECONDS = 45;
export const RIDE_MIN_HEARTBEAT_MAX_AGE_SECONDS = 5;
export const RIDE_MAX_HEARTBEAT_MAX_AGE_SECONDS = 300;
export const RIDE_DEFAULT_LOCATION_MAX_ACCURACY_M = 150;
export const RIDE_MIN_LOCATION_MAX_ACCURACY_M = 10;
export const RIDE_MAX_LOCATION_MAX_ACCURACY_M = 5000;
export const RIDE_DEFAULT_REQUIRED_RIDER_DOCUMENTS = ['driving_licence'] as const;
export const RIDE_DEFAULT_REQUIRED_VEHICLE_DOCUMENTS = ['rc', 'insurance', 'puc'] as const;
export const RIDE_VALID_DOCUMENT_STATUSES = ['verified', 'approved'] as const;

export interface RideWaveLimit {
  maxDistanceKm: number;
  maxEtaMin: number;
}

export const RIDE_DEFAULT_WAVE_LIMITS: Record<number, RideWaveLimit> = {
  1: { maxDistanceKm: 2, maxEtaMin: 8 },
  2: { maxDistanceKm: 5, maxEtaMin: 20 },
  3: { maxDistanceKm: 10, maxEtaMin: 40 },
};

export type RideEligibilityCategory =
  | 'profile'
  | 'documents'
  | 'plan'
  | 'vehicle'
  | 'permits'
  | 'availability'
  | 'location'
  | 'workload'
  | 'restrictions'
  | 'zone'
  | 'compliance'
  | 'wave';

export const RIDE_ELIGIBILITY_CATEGORIES: RideEligibilityCategory[] = [
  'profile',
  'documents',
  'plan',
  'vehicle',
  'permits',
  'availability',
  'location',
  'workload',
  'restrictions',
  'zone',
  'compliance',
  'wave',
];

export type RideEligibilityReasonCode =
  | 'RIDER_NOT_FOUND'
  | 'RIDER_COMPANY_MISMATCH'
  | 'RIDER_NOT_ACTIVE'
  | 'RIDER_SUSPENDED'
  | 'KYC_NOT_APPROVED'
  | 'DOCUMENTS_NOT_VERIFIED'
  | 'DOCUMENT_MISSING'
  | 'DOCUMENT_EXPIRED'
  | 'DOCUMENT_NOT_APPROVED'
  | 'PLAN_INACTIVE'
  | 'PLAN_NOT_STARTED'
  | 'PLAN_EXPIRED'
  | 'PLAN_ZONE_NOT_COVERED'
  | 'PLAN_CLASS_NOT_COVERED'
  | 'COMMISSION_MODE_INACTIVE'
  | 'VEHICLE_MISSING'
  | 'VEHICLE_COMPANY_MISMATCH'
  | 'VEHICLE_INACTIVE'
  | 'VEHICLE_CLASS_MISMATCH'
  | 'VEHICLE_SEATS_MISSING'
  | 'VEHICLE_SEATS_INSUFFICIENT'
  | 'VEHICLE_AC_REQUIRED'
  | 'PERMIT_NOT_ALLOWED'
  | 'RIDER_OFFLINE'
  | 'NOT_ACCEPTING_JOBS'
  | 'HEARTBEAT_STALE'
  | 'LOCATION_MISSING'
  | 'LOCATION_INACCURATE'
  | 'LOCATION_STALE'
  | 'LOCATION_SPOOFED'
  | 'RIDER_ALREADY_ON_ACTIVE_RIDE'
  | 'COOLDOWN_ACTIVE'
  | 'PENALTY_HOLD_ACTIVE'
  | 'SUPPORT_BLOCKED'
  | 'ZONE_INACTIVE'
  | 'RIDE_VEHICLE_CLASS_NOT_ENABLED'
  | 'ONLINE_ONLY_CASH_BLOCKED'
  | 'DUES_HARD_CAP_EXCEEDED'
  | 'COMPLIANCE_BLOCKED'
  | 'WAVE_DISTANCE_EXCEEDED'
  | 'WAVE_ETA_EXCEEDED';

export interface RideEligibilityBlockingReason extends DispatchEligibilityBlockingReason {
  code: RideEligibilityReasonCode;
  category: RideEligibilityCategory;
}

export interface RideEligibilityPolicySnapshot {
  heartbeatMaxAgeSec: number;
  locationMaxAccuracyM: number;
  requireDocuments: boolean;
  requiredRiderDocuments: string[];
  requiredVehicleDocuments: string[];
  requireZonePermit: boolean;
  wave: number;
  waveMaxDistanceKm: number;
  waveMaxEtaMin: number;
}

export interface RideEligibilityResult extends DispatchEligibilityResult {
  riderId: string | null;
  rideId?: string;
  companyId: string;
  evaluatedAt: string;
  reasonCodes: RideEligibilityReasonCode[];
  blockingReasons: RideEligibilityBlockingReason[];
  checks: Record<RideEligibilityCategory, DispatchEligibilityCategoryCheck>;
  warnings: string[];
  policy: RideEligibilityPolicySnapshot;
}

export interface RideEligibilityContext {
  rideId?: string;
  companyId: string;
  zoneId: string;
  vehicleClass: RideVehicleClass | string;
  paymentMode?: 'online' | 'company_qr' | 'cash' | string;
  zoneActive?: boolean;
  zoneEnabledVehicleClasses?: string[] | null;
  zonePermitFlags?: Record<string, boolean> | null;
  requiresAc?: boolean;
  wave?: number | null;
  startAt?: Date | string | null;
}

export interface RideEligibilityDocumentInput {
  documentId?: string;
  type: string;
  status?: string;
  expiresAt?: Date | string | null;
  vehicleId?: string;
  companyId?: string;
}

export interface RideEligibilityCandidate {
  rider?: Record<string, any> | null;
  availability?: Record<string, any> | null;
  location?: {
    lat?: number;
    lng?: number;
    accuracyM?: number;
    capturedAt?: Date | string | null;
    mocked?: boolean;
    spoofed?: boolean;
  } | null;
  vehicle?: Record<string, any> | null;
  documents?: RideEligibilityDocumentInput[] | null | undefined;
  subscription?: Record<string, any> | null | undefined;
  earningsModel?: 'plan' | 'commission' | string;
  commissionModeActive?: boolean;
  compliance?: {
    paymentPolicy?: 'standard' | 'online_only' | string;
    duesPaise?: number;
    blocked?: boolean;
    blockReason?: string;
    caps?: Partial<{ softPaise: number; hardPaise: number }>;
  } | null;
  activeRideCount?: number | null;
  distanceToPickupKm?: number | null;
  etaToPickupMin?: number | null;
}

export interface RideEligibilityOptions {
  now?: Date;
  heartbeatMaxAgeSec?: number;
  locationMaxAccuracyM?: number;
  requiredRiderDocuments?: string[];
  requiredVehicleDocuments?: string[];
  requireDocuments?: boolean;
  requireZonePermit?: boolean;
  waveLimits?: Record<number, Partial<RideWaveLimit>>;
}

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, value));
}

function parseDate(value: unknown): Date | null {
  if (value === undefined || value === null || value === '') return null;
  const date = value instanceof Date ? value : new Date(String(value));
  return Number.isFinite(date.getTime()) ? date : null;
}

function resolvePolicy(context: RideEligibilityContext, options: RideEligibilityOptions): RideEligibilityPolicySnapshot {
  const heartbeatMaxAgeSec = clamp(
    options.heartbeatMaxAgeSec ?? RIDE_DEFAULT_HEARTBEAT_MAX_AGE_SECONDS,
    RIDE_MIN_HEARTBEAT_MAX_AGE_SECONDS,
    RIDE_MAX_HEARTBEAT_MAX_AGE_SECONDS,
  );
  const locationMaxAccuracyM = clamp(
    options.locationMaxAccuracyM ?? RIDE_DEFAULT_LOCATION_MAX_ACCURACY_M,
    RIDE_MIN_LOCATION_MAX_ACCURACY_M,
    RIDE_MAX_LOCATION_MAX_ACCURACY_M,
  );
  const waveLimits: Record<number, RideWaveLimit> = {
    1: { ...RIDE_DEFAULT_WAVE_LIMITS[1] },
    2: { ...RIDE_DEFAULT_WAVE_LIMITS[2] },
    3: { ...RIDE_DEFAULT_WAVE_LIMITS[3] },
  };
  if (options.waveLimits) {
    for (const wave of [1, 2, 3]) {
      const override = options.waveLimits[wave];
      if (!override) continue;
      if (Number.isFinite(Number(override.maxDistanceKm))) waveLimits[wave].maxDistanceKm = Math.max(0, Number(override.maxDistanceKm));
      if (Number.isFinite(Number(override.maxEtaMin))) waveLimits[wave].maxEtaMin = Math.max(0, Number(override.maxEtaMin));
    }
  }
  const rawWave = Number(context.wave ?? 1);
  const wave = Number.isFinite(rawWave) ? Math.min(3, Math.max(1, Math.trunc(rawWave))) : 1;
  return {
    heartbeatMaxAgeSec,
    locationMaxAccuracyM,
    requireDocuments: options.requireDocuments !== false,
    requiredRiderDocuments: [...(options.requiredRiderDocuments ?? RIDE_DEFAULT_REQUIRED_RIDER_DOCUMENTS)],
    requiredVehicleDocuments: [...(options.requiredVehicleDocuments ?? RIDE_DEFAULT_REQUIRED_VEHICLE_DOCUMENTS)],
    requireZonePermit: options.requireZonePermit !== false,
    wave,
    waveMaxDistanceKm: waveLimits[wave].maxDistanceKm,
    waveMaxEtaMin: waveLimits[wave].maxEtaMin,
  };
}

export function evaluateRideRiderEligibility(
  candidate: RideEligibilityCandidate,
  context: RideEligibilityContext,
  options: RideEligibilityOptions = {},
): RideEligibilityResult {
  if (!context || typeof context !== 'object') throw new BadRequestException('ride context is required');
  const companyId = String(context.companyId || '').trim();
  const zoneId = String(context.zoneId || '').trim();
  const vehicleClass = String(context.vehicleClass || '').trim().toUpperCase();
  if (!companyId) throw new BadRequestException('context.companyId is required');
  if (!zoneId) throw new BadRequestException('context.zoneId is required');
  if (!(RIDE_VEHICLE_CLASSES as readonly string[]).includes(vehicleClass)) {
    throw new BadRequestException(`context.vehicleClass must be one of ${RIDE_VEHICLE_CLASSES.join(', ')}`);
  }
  const klass = vehicleClass as RideVehicleClass;
  const now = options.now instanceof Date ? options.now : new Date();
  const startAt = parseDate(context.startAt) ?? now;
  const policy = resolvePolicy(context, options);
  const codesByCategory = new Map<RideEligibilityCategory, string[]>();
  for (const category of RIDE_ELIGIBILITY_CATEGORIES) codesByCategory.set(category, []);
  const blockers: RideEligibilityBlockingReason[] = [];
  const warnings: string[] = [];
  const add = (category: RideEligibilityCategory, code: RideEligibilityReasonCode, message: string, detail?: Record<string, any>) => {
    codesByCategory.get(category)!.push(code);
    blockers.push({ code, category, message, ...(detail ? { detail } : {}) });
  };
  const finish = (riderId: string | null): RideEligibilityResult => {
    const checks = Object.fromEntries(
      RIDE_ELIGIBILITY_CATEGORIES.map((category) => {
        const codes = codesByCategory.get(category) ?? [];
        return [category, { passed: codes.length === 0, codes: [...codes] }];
      }),
    ) as Record<RideEligibilityCategory, DispatchEligibilityCategoryCheck>;
    return {
      eligible: blockers.length === 0,
      riderId,
      ...(context.rideId ? { rideId: String(context.rideId) } : {}),
      companyId,
      evaluatedAt: now.toISOString(),
      reasonCodes: blockers.map((blocker) => blocker.code),
      blockingReasons: blockers,
      checks,
      warnings,
      policy,
    };
  };

  const rider = candidate?.rider;
  if (!rider || typeof rider !== 'object') {
    add('profile', 'RIDER_NOT_FOUND', 'Rider was not found');
    return finish(null);
  }
  const riderId = rider.riderId ? String(rider.riderId) : null;

  // Profile / KYC -------------------------------------------------------------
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

  // Restrictions --------------------------------------------------------------
  if (rider.supportBlocked === true) add('restrictions', 'SUPPORT_BLOCKED', 'Rider is blocked by support');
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

  // Documents -----------------------------------------------------------------
  if (policy.requireDocuments) {
    const docs = candidate.documents;
    if (Array.isArray(docs)) {
      const vehicleId = candidate.vehicle?.vehicleId ? String(candidate.vehicle.vehicleId) : undefined;
      const validateDoc = (type: string, isRiderDoc: boolean) => {
        const candidates = docs.filter((doc) => {
          if (!doc || String(doc.type || '') !== type) return false;
          if (isRiderDoc || !vehicleId) return true;
          return !doc.vehicleId || String(doc.vehicleId) === vehicleId;
        });
        if (candidates.length === 0) {
          add('documents', 'DOCUMENT_MISSING', `Required ${isRiderDoc ? 'rider' : 'vehicle'} document is missing: ${type}`, { type });
          return;
        }
        const valid = candidates.some((doc) => {
          const status = String(doc.status || 'pending');
          if (!(RIDE_VALID_DOCUMENT_STATUSES as readonly string[]).includes(status)) return false;
          const expiresAt = parseDate(doc.expiresAt);
          return !expiresAt || expiresAt.getTime() > startAt.getTime();
        });
        if (valid) return;
        const allExpired = candidates.every((doc) => {
          const expiresAt = parseDate(doc.expiresAt);
          return String(doc.status || '') === 'expired' || (expiresAt !== null && expiresAt.getTime() <= startAt.getTime());
        });
        if (allExpired) {
          add('documents', 'DOCUMENT_EXPIRED', `Required document has expired: ${type}`, { type });
        } else {
          add('documents', 'DOCUMENT_NOT_APPROVED', `Required document is not approved: ${type}`, {
            type,
            status: candidates[candidates.length - 1]?.status ?? null,
          });
        }
      };
      for (const type of policy.requiredRiderDocuments) validateDoc(type, true);
      for (const type of policy.requiredVehicleDocuments) validateDoc(type, false);
    } else {
      if (rider.documentsVerified !== true) {
        add('documents', 'DOCUMENTS_NOT_VERIFIED', 'Rider documents are not verified');
      } else {
        const docsExpireAt = parseDate(rider.documentsExpireAt);
        if (docsExpireAt && docsExpireAt.getTime() <= startAt.getTime()) {
          add('documents', 'DOCUMENT_EXPIRED', 'Rider documents have expired', {
            expiresAt: docsExpireAt.toISOString(),
          });
        }
      }
      if (candidate.vehicle && candidate.vehicle.documentsVerified !== true) {
        add('documents', 'DOCUMENTS_NOT_VERIFIED', 'Vehicle documents are not verified', { scope: 'vehicle' });
      } else if (candidate.vehicle) {
        const vehicleDocsExpireAt = parseDate(candidate.vehicle.documentsExpireAt);
        if (vehicleDocsExpireAt && vehicleDocsExpireAt.getTime() <= startAt.getTime()) {
          add('documents', 'DOCUMENT_EXPIRED', 'Vehicle documents have expired', {
            scope: 'vehicle',
            expiresAt: vehicleDocsExpireAt.toISOString(),
          });
        }
      }
    }
  }

  // Earnings model: plan OR marginal commission mode -------------------------
  const earningsModel = String(candidate.earningsModel ?? 'commission').trim().toLowerCase();
  if (earningsModel === 'plan') {
    const sub = candidate.subscription;
    if (!sub || typeof sub !== 'object') {
      add('plan', 'PLAN_INACTIVE', 'Rider has no active plan');
    } else {
      if (sub.companyId !== undefined && String(sub.companyId) !== companyId) {
        add('plan', 'PLAN_INACTIVE', 'Plan belongs to another company');
      }
      const status = String(sub.status || 'none');
      const allowedStatuses = ['active', 'renewal_due', 'grace'];
      if (!allowedStatuses.includes(status)) {
        add('plan', 'PLAN_INACTIVE', `Rider plan is not active (status ${status})`, { status });
      }
      const startsAt = parseDate(sub.startsAt);
      if (startsAt && startsAt.getTime() > startAt.getTime()) {
        add('plan', 'PLAN_NOT_STARTED', 'Plan does not start until after the ride start time', {
          startsAt: startsAt.toISOString(),
          startAt: startAt.toISOString(),
        });
      }
      const endsAt = parseDate(status === 'grace' ? sub.graceEndsAt ?? sub.endsAt : sub.endsAt);
      if (!endsAt || endsAt.getTime() <= startAt.getTime()) {
        add('plan', 'PLAN_EXPIRED', 'Plan has expired for the ride start time', {
          endsAt: endsAt ? endsAt.toISOString() : null,
          startAt: startAt.toISOString(),
        });
      }
      const zones = Array.isArray(sub.zoneIds) ? sub.zoneIds.map(String).filter(Boolean) : [];
      if (zones.length > 0 && !zones.includes(zoneId)) {
        add('plan', 'PLAN_ZONE_NOT_COVERED', `Plan does not cover zone ${zoneId}`, { zoneId, zones });
      }
      const classes = Array.isArray(sub.vehicleClasses) ? sub.vehicleClasses.map(String).filter(Boolean) : [];
      if (classes.length > 0 && !classes.includes(klass)) {
        add('plan', 'PLAN_CLASS_NOT_COVERED', `Plan does not cover vehicle class ${klass}`, {
          vehicleClass: klass,
          classes,
        });
      }
    }
  } else if (earningsModel === 'commission') {
    if (candidate.commissionModeActive === false) {
      add('plan', 'COMMISSION_MODE_INACTIVE', 'Commission earnings mode is inactive for this rider');
    }
  } else {
    add('plan', 'PLAN_INACTIVE', `Unsupported earnings model '${earningsModel}'`);
  }

  // Vehicle: class, seats, optional AC ---------------------------------------
  const vehicle = candidate.vehicle;
  if (!vehicle || typeof vehicle !== 'object') {
    add('vehicle', 'VEHICLE_MISSING', 'Rider has no active vehicle');
  } else {
    if (vehicle.companyId !== undefined && String(vehicle.companyId) !== companyId) {
      add('vehicle', 'VEHICLE_COMPANY_MISMATCH', 'Vehicle belongs to another company');
    }
    if (vehicle.active === false) add('vehicle', 'VEHICLE_INACTIVE', 'Vehicle is inactive');
    if (String(vehicle.vehicleClass || '') !== klass) {
      add('vehicle', 'VEHICLE_CLASS_MISMATCH', `Vehicle class ${String(vehicle.vehicleClass || 'unknown')} does not match ${klass}`, {
        vehicleClass: vehicle.vehicleClass ?? null,
        requiredClass: klass,
      });
    }
    const seatsRaw = vehicle.seats;
    const seats = seatsRaw === undefined || seatsRaw === null || seatsRaw === '' ? NaN : Number(seatsRaw);
    if (!Number.isFinite(seats)) {
      add('vehicle', 'VEHICLE_SEATS_MISSING', 'Vehicle seat capacity is missing', { requiredSeats: RIDE_CLASS_MIN_SEATS[klass] });
    } else if (seats < RIDE_CLASS_MIN_SEATS[klass]) {
      add('vehicle', 'VEHICLE_SEATS_INSUFFICIENT', `Vehicle seats ${seats} below required ${RIDE_CLASS_MIN_SEATS[klass]} for ${klass}`, {
        seats,
        requiredSeats: RIDE_CLASS_MIN_SEATS[klass],
      });
    }
    if (context.requiresAc === true && vehicle.isAC !== true) {
      add('vehicle', 'VEHICLE_AC_REQUIRED', 'AC vehicle required for this ride');
    }
  }

  // Zone permits (fail closed: flag must be explicitly true)
  if (policy.requireZonePermit) {
    const permitKey = RIDE_CLASS_PERMIT_KEYS[klass];
    const flags = context.zonePermitFlags ?? {};
    if (flags[permitKey] !== true) {
      add('permits', 'PERMIT_NOT_ALLOWED', `Zone permit flag '${permitKey}' is not enabled for ${klass}`, {
        permitKey,
        vehicleClass: klass,
      });
    }
  }

  // Availability / heartbeat --------------------------------------------------
  const availability = candidate.availability;
  if (!availability || typeof availability !== 'object') {
    add('availability', 'RIDER_OFFLINE', 'Rider availability is missing (offline)');
  } else {
    const status = String(availability.status || '').toUpperCase();
    if (status !== 'ONLINE' && status !== 'IDLE') {
      add('availability', 'RIDER_OFFLINE', `Rider is not online (status ${status || 'unknown'})`, { status });
    }
    if (availability.acceptingJobs !== true) {
      add('availability', 'NOT_ACCEPTING_JOBS', 'Rider is not accepting rides');
    }
    const heartbeatAt = parseDate(availability.lastHeartbeatAt);
    if (!heartbeatAt || now.getTime() - heartbeatAt.getTime() > policy.heartbeatMaxAgeSec * 1000) {
      add('availability', 'HEARTBEAT_STALE', `Heartbeat is missing or older than ${policy.heartbeatMaxAgeSec}s`, {
        lastHeartbeatAt: heartbeatAt ? heartbeatAt.toISOString() : null,
        maxAgeSec: policy.heartbeatMaxAgeSec,
      });
    }
  }

  // Location ------------------------------------------------------------------
  const loc = candidate.location;
  if (!loc || typeof loc !== 'object') {
    add('location', 'LOCATION_MISSING', 'Rider location is missing');
  } else {
    const lat = Number(loc.lat);
    const lng = Number(loc.lng);
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || lat < -90 || lat > 90 || lng < -180 || lng > 180) {
      add('location', 'LOCATION_MISSING', 'Rider location coordinates are missing or invalid');
    }
    if (loc.accuracyM !== undefined && loc.accuracyM !== null) {
      const accuracy = Number(loc.accuracyM);
      if (!Number.isFinite(accuracy) || accuracy > policy.locationMaxAccuracyM) {
        add('location', 'LOCATION_INACCURATE', `Rider location accuracy exceeds ${policy.locationMaxAccuracyM}m`, {
          accuracyM: Number.isFinite(accuracy) ? accuracy : null,
          maxAccuracyM: policy.locationMaxAccuracyM,
        });
      }
    }
    const capturedAt = parseDate(loc.capturedAt);
    const availabilityStale = availability?.stale === true;
    if (
      availabilityStale ||
      (capturedAt && now.getTime() - capturedAt.getTime() > policy.heartbeatMaxAgeSec * 1000)
    ) {
      add('location', 'LOCATION_STALE', 'Rider location is stale', {
        capturedAt: capturedAt ? capturedAt.toISOString() : null,
        maxAgeSec: policy.heartbeatMaxAgeSec,
      });
    }
    if (loc.mocked === true || loc.spoofed === true) {
      add('location', 'LOCATION_SPOOFED', 'Rider location appears mocked or spoofed');
    }
  }

  // Workload ------------------------------------------------------------------
  const activeRideCount = Number(candidate.activeRideCount ?? 0);
  if (Number.isFinite(activeRideCount) && activeRideCount > 0) {
    add('workload', 'RIDER_ALREADY_ON_ACTIVE_RIDE', 'Rider already has an active ride', { activeRideCount });
  }

  // Zone / class --------------------------------------------------------------
  if (context.zoneActive === false) add('zone', 'ZONE_INACTIVE', 'Ride zone is inactive', { zoneId });
  if (Array.isArray(context.zoneEnabledVehicleClasses)) {
    const enabled = context.zoneEnabledVehicleClasses.map(String);
    if (!enabled.includes(klass)) {
      add('zone', 'RIDE_VEHICLE_CLASS_NOT_ENABLED', `Vehicle class ${klass} is not enabled in zone ${zoneId}`, {
        zoneId,
        vehicleClass: klass,
        enabledVehicleClasses: enabled,
      });
    }
  }

  // Compliance: dues caps + ONLINE_ONLY cash rule -----------------------------
  const compliance = candidate.compliance ?? {};
  if (compliance.blocked === true) {
    add('compliance', 'COMPLIANCE_BLOCKED', 'Rider compliance state is blocked', {
      reason: compliance.blockReason ?? null,
    });
  }
  const classCaps = RIDE_DUES_CAPS_PAISE[klass];
  const caps = {
    softPaise: Number.isFinite(Number(compliance.caps?.softPaise)) ? Number(compliance.caps?.softPaise) : classCaps.softPaise,
    hardPaise: Number.isFinite(Number(compliance.caps?.hardPaise)) ? Number(compliance.caps?.hardPaise) : classCaps.hardPaise,
  };
  const duesPaise = Number.isFinite(Number(compliance.duesPaise)) && Number(compliance.duesPaise) > 0 ? Number(compliance.duesPaise) : 0;
  if (duesPaise >= caps.hardPaise) {
    add('compliance', 'DUES_HARD_CAP_EXCEEDED', `Rider dues ${duesPaise} paise reached hard cap ${caps.hardPaise} paise`, {
      duesPaise,
      hardCapPaise: caps.hardPaise,
    });
  } else if (duesPaise >= caps.softPaise) {
    warnings.push(`Rider dues ${duesPaise} paise reached soft cap ${caps.softPaise} paise`);
  }
  const paymentPolicy = String(compliance.paymentPolicy ?? 'standard');
  if (paymentPolicy === 'online_only' && String(context.paymentMode || '') === 'cash') {
    add('compliance', 'ONLINE_ONLY_CASH_BLOCKED', 'Rider is on ONLINE_ONLY policy; cash ride is blocked', {
      paymentPolicy,
      paymentMode: context.paymentMode,
    });
  }

  // Wave distance / ETA limits ------------------------------------------------
  const distanceToPickupKm = candidate.distanceToPickupKm;
  if (distanceToPickupKm !== undefined && distanceToPickupKm !== null && Number.isFinite(Number(distanceToPickupKm))) {
    if (Number(distanceToPickupKm) > policy.waveMaxDistanceKm) {
      add('wave', 'WAVE_DISTANCE_EXCEEDED', `Pickup distance exceeds wave ${policy.wave} limit`, {
        distanceToPickupKm: Number(distanceToPickupKm),
        waveMaxDistanceKm: policy.waveMaxDistanceKm,
        wave: policy.wave,
      });
    }
  }
  const etaToPickupMin = candidate.etaToPickupMin;
  if (etaToPickupMin !== undefined && etaToPickupMin !== null && Number.isFinite(Number(etaToPickupMin))) {
    if (Number(etaToPickupMin) > policy.waveMaxEtaMin) {
      add('wave', 'WAVE_ETA_EXCEEDED', `Pickup ETA exceeds wave ${policy.wave} limit`, {
        etaToPickupMin: Number(etaToPickupMin),
        waveMaxEtaMin: policy.waveMaxEtaMin,
        wave: policy.wave,
      });
    }
  }

  return finish(riderId);
}

/** Ride eligibility adapter for the shared dispatch eligibility gate contract. */
export const rideEligibilityGate: DispatchEligibilityGate<
  RideEligibilityCandidate,
  RideEligibilityContext,
  RideEligibilityResult,
  RideEligibilityOptions
> = {
  evaluate: evaluateRideRiderEligibility,
};
