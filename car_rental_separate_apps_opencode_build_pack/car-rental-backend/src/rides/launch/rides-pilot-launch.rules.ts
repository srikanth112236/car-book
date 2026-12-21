import { BadRequestException } from '@nestjs/common';
import { createHash } from 'crypto';
import {
  RIDE_PAYMENT_MODES,
  RIDE_VEHICLE_CLASSES,
  type RidePaymentMode,
  type RideVehicleClass,
} from '../contracts/ride-domain';
import {
  RIDE_CLASS_MIN_SEATS,
  RIDE_CLASS_PERMIT_KEYS,
  RIDE_DEFAULT_REQUIRED_RIDER_DOCUMENTS,
  RIDE_DEFAULT_REQUIRED_VEHICLE_DOCUMENTS,
  RIDE_VALID_DOCUMENT_STATUSES,
} from '../dispatch/ride-eligibility';
import { resolveRideHeartbeatMaxAgeSeconds } from '../dispatch/ride-dispatch.rules';
import { evaluateRideZonePaymentModeGate } from '../finance/ride-launch-gating.rules';
import {
  normalizeRideZoneCancellationPolicy,
  normalizeRideZoneClasses,
  normalizeRideZoneCommissionRuleRef,
  normalizeRideZoneMaxRoadKm,
  normalizeRideZonePaymentMethods,
  normalizeRideZonePermitFlags,
  normalizeRideZonePincodes,
  normalizeRideZoneSchedule,
  normalizeRideZoneSupplyThresholds,
  normalizeRideZoneTier,
  type RideZoneSupplyThresholds,
  type RideZoneTier,
} from '../zones/ride-zone.rules';
import { h3CellPair, haversineKm } from '../../delivery/geo/geo.util';

/**
 * Local Rides Phase 8.8 pilot launch + staged ramp pure rules.
 *
 * No I/O. The anchor builder emits a limited Wave 1 zone config; the seed
 * builder emits deterministic LOCAL/STAGING fixture supply (clearly marked
 * synthetic and never counted as live verified supply); the readiness
 * evaluator fails closed unless thresholds, verified supply, support window
 * and zone config all pass; the ramp planner orders next zones/tiers using
 * config only; the UAT rules bind human sign-offs to technical UAT evidence.
 */

export const RIDE_PILOT_DEFAULTS = {
  anchorCompanyId: 'comp_demo_seed01',
  anchorCity: 'Hyderabad',
  anchorZoneId: 'zone_hyd_anchor_wave1',
  anchorZoneName: 'Hyderabad Anchor (Wave 1)',
  anchorTier: 'tier_1' as RideZoneTier,
  anchorPincodes: ['500032', '500081'],
  anchorVehicleClasses: ['BIKE'] as RideVehicleClass[],
  anchorPaymentMethods: ['online'] as RidePaymentMode[],
  supportStart: '06:00',
  supportEnd: '23:00',
  supportTimezone: 'Asia/Kolkata',
  maxVehicleClasses: 2,
  maxPaymentMethods: 2,
  minOnlineRiders: 6,
  minVerifiedVehicles: 6,
  minRidersPerPincode: 2,
  minVerifiedVehiclesPerPincode: 2,
  maxSupplySeedRiders: 100,
  maxPincodeDistanceKm: 50,
  maxHeartbeatAgeSec: 45,
} as const;

export const RIDE_PILOT_RAMP_STAGES = [
  {
    stage: 1,
    id: 'wave_1_anchor',
    label: 'Wave 1 anchor zone',
    tiers: ['tier_1'] as RideZoneTier[],
  },
  {
    stage: 2,
    id: 'wave_2_tier_1_next_zones',
    label: 'Wave 2 next Tier 1 zones',
    tiers: ['tier_1'] as RideZoneTier[],
  },
  {
    stage: 3,
    id: 'wave_3_tier_2_zones',
    label: 'Wave 3 Tier 2 zones',
    tiers: ['tier_2'] as RideZoneTier[],
  },
  {
    stage: 4,
    id: 'wave_4_tier_3_zones',
    label: 'Wave 4 Tier 3 zones',
    tiers: ['tier_3'] as RideZoneTier[],
  },
] as const;

export const RIDE_PILOT_RAMP_DISCLOSURE =
  'Staged ramp uses zone/rate-card/payment capability config + verified supply readiness only; no code change per new zone or tier.';

export const RIDE_PILOT_UAT_REQUIRED_ROLES = [
  'owner',
  'ops_lead',
  'support_lead',
  'finance',
  'security_lead',
] as const;

export const RIDE_PILOT_UAT_ALLOWED_DECISIONS = ['approved', 'approved_with_conditions'] as const;
export const RIDE_PILOT_UAT_EVIDENCE_MAX_AGE_DAYS = 7;

export const RIDE_PILOT_UAT_PLACEHOLDER_RE =
  /^(?:pending|tbd|todo|test|placeholder|change[-_ ]?me|n\/?a|none|unsigned)$/i;

function clean(value: unknown): string {
  return typeof value === 'string' ? value.trim() : String(value ?? '').trim();
}

function uniqueBlockers(blockers: Array<string | undefined | null>): string[] {
  const out: string[] = [];
  for (const blocker of blockers) {
    if (blocker && !out.includes(blocker)) out.push(blocker);
  }
  return out;
}

function parseDate(value: unknown): Date | null {
  if (value === undefined || value === null || value === '') return null;
  const date = value instanceof Date ? value : new Date(String(value));
  return Number.isFinite(date.getTime()) ? date : null;
}

function nonNegativeSafeInt(value: unknown, fallback = 0): number {
  const num = Number(value);
  return Number.isSafeInteger(num) && num >= 0 ? num : fallback;
}

function positiveSafeInt(value: unknown, fallback: number): number {
  const num = Number(value);
  return Number.isSafeInteger(num) && num > 0 ? num : fallback;
}

function timeToMinutes(hhmm: string): number | null {
  const match = /^([01][0-9]|2[0-3]):([0-5][0-9])$/.exec(hhmm);
  if (!match) return null;
  return Number(match[1]) * 60 + Number(match[2]);
}

function timeInZone(now: Date, timezone: string): { hour: number; minute: number } | null {
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: timezone,
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    }).formatToParts(now);
    const hour = Number(parts.find((part) => part.type === 'hour')?.value);
    const minute = Number(parts.find((part) => part.type === 'minute')?.value);
    if (!Number.isFinite(hour) || !Number.isFinite(minute)) return null;
    return { hour, minute };
  } catch {
    return null;
  }
}

export interface RidePilotSupportWindowEvaluation {
  configured: boolean;
  valid: boolean;
  openNow: boolean;
  allDay: boolean;
  start?: string;
  end?: string;
  timezone?: string;
  checkedAt: string;
  blockers: string[];
}

export function evaluateRidePilotSupportWindow(
  input: unknown,
  now: Date = new Date(),
): RidePilotSupportWindowEvaluation {
  const checkedAt = now.toISOString();
  if (input === undefined || input === null || typeof input !== 'object' || Array.isArray(input) || Object.keys(input as object).length === 0) {
    return {
      configured: false,
      valid: false,
      openNow: false,
      allDay: false,
      checkedAt,
      blockers: ['SUPPORT_WINDOW_REQUIRED'],
    };
  }
  let schedule: { allDay: boolean; start: string; end: string; timezone: string };
  try {
    schedule = normalizeRideZoneSchedule(input, 'supportCoverageWindow');
  } catch {
    return {
      configured: true,
      valid: false,
      openNow: false,
      allDay: false,
      checkedAt,
      blockers: ['SUPPORT_WINDOW_INVALID'],
    };
  }
  const local = timeInZone(now, schedule.timezone);
  if (!local) {
    return {
      configured: true,
      valid: false,
      openNow: false,
      allDay: schedule.allDay,
      start: schedule.start,
      end: schedule.end,
      timezone: schedule.timezone,
      checkedAt,
      blockers: ['SUPPORT_WINDOW_INVALID'],
    };
  }
  const start = timeToMinutes(schedule.start);
  const end = timeToMinutes(schedule.end);
  if (start === null || end === null || start === end) {
    return {
      configured: true,
      valid: false,
      openNow: false,
      allDay: schedule.allDay,
      start: schedule.start,
      end: schedule.end,
      timezone: schedule.timezone,
      checkedAt,
      blockers: ['SUPPORT_WINDOW_INVALID'],
    };
  }
  const current = local.hour * 60 + local.minute;
  const openNow = schedule.allDay
    ? true
    : start > end
      ? current >= start || current < end
      : current >= start && current < end;
  return {
    configured: true,
    valid: true,
    openNow,
    allDay: schedule.allDay,
    start: schedule.start,
    end: schedule.end,
    timezone: schedule.timezone,
    checkedAt,
    blockers: [],
  };
}

export interface RidePilotPaymentGateSummary {
  allowed: boolean;
  reasonCode?: string;
  blockers: string[];
}

export interface RidePilotZoneConfigEvaluation {
  ok: boolean;
  blockers: string[];
  enabledVehicleClasses: RideVehicleClass[];
  paymentMethods: RidePaymentMode[];
  pincodes: string[];
  permitFlags: Record<string, boolean>;
  thresholds: RideZoneSupplyThresholds;
  minVerifiedVehiclesPerPincodeFallbackUsed: boolean;
  supportWindow: RidePilotSupportWindowEvaluation;
  paymentModeGates: Record<string, RidePilotPaymentGateSummary>;
}

export function evaluateRidePilotZoneConfig(
  zone: Record<string, any> | null | undefined,
  options: {
    env?: NodeJS.ProcessEnv;
    now?: Date;
    maxVehicleClasses?: number;
    maxPaymentMethods?: number;
  } = {},
): RidePilotZoneConfigEvaluation {
  const src = zone && typeof zone === 'object' ? zone : {};
  const env = options.env ?? process.env;
  const now = options.now instanceof Date && Number.isFinite(options.now.getTime()) ? options.now : new Date();
  const maxVehicleClasses = Math.min(
    RIDE_VEHICLE_CLASSES.length,
    Math.max(1, positiveSafeInt(options.maxVehicleClasses, RIDE_PILOT_DEFAULTS.maxVehicleClasses)),
  );
  const maxPaymentMethods = Math.min(
    RIDE_PAYMENT_MODES.length,
    Math.max(1, positiveSafeInt(options.maxPaymentMethods, RIDE_PILOT_DEFAULTS.maxPaymentMethods)),
  );
  const blockers: string[] = [];

  const rawClasses = Array.isArray(src.enabledVehicleClasses) ? src.enabledVehicleClasses : [];
  const enabledVehicleClasses: RideVehicleClass[] = [];
  for (const raw of rawClasses) {
    const value = clean(raw).toUpperCase();
    if (!(RIDE_VEHICLE_CLASSES as readonly string[]).includes(value)) {
      blockers.push(`PILOT_VEHICLE_CLASS_INVALID:${value || 'blank'}`);
    } else if (!enabledVehicleClasses.includes(value as RideVehicleClass)) {
      enabledVehicleClasses.push(value as RideVehicleClass);
    }
  }
  if (enabledVehicleClasses.length === 0) blockers.push('PILOT_VEHICLE_CLASSES_MISSING');
  if (enabledVehicleClasses.length > maxVehicleClasses) {
    blockers.push(`PILOT_TOO_MANY_VEHICLE_CLASSES:${enabledVehicleClasses.length}>${maxVehicleClasses}`);
  }

  const rawMethods = Array.isArray(src.paymentMethods) ? src.paymentMethods : [];
  const paymentMethods: RidePaymentMode[] = [];
  for (const raw of rawMethods) {
    const value = clean(raw).toLowerCase();
    if (!(RIDE_PAYMENT_MODES as readonly string[]).includes(value)) {
      blockers.push(`PILOT_PAYMENT_MODE_INVALID:${value || 'blank'}`);
    } else if (!paymentMethods.includes(value as RidePaymentMode)) {
      paymentMethods.push(value as RidePaymentMode);
    }
  }
  if (paymentMethods.length === 0) blockers.push('PILOT_PAYMENT_MODES_MISSING');
  if (paymentMethods.length > maxPaymentMethods) {
    blockers.push(`PILOT_TOO_MANY_PAYMENT_MODES:${paymentMethods.length}>${maxPaymentMethods}`);
  }

  const rawPincodes = Array.isArray(src.pincodes) ? src.pincodes : [];
  const pincodes: string[] = [];
  for (const raw of rawPincodes) {
    const pin = clean(raw);
    if (!/^[1-9][0-9]{5}$/.test(pin)) blockers.push(`PILOT_PINCODE_INVALID:${pin || 'blank'}`);
    else if (!pincodes.includes(pin)) pincodes.push(pin);
  }
  pincodes.sort();
  if (pincodes.length === 0) blockers.push('PILOT_PINCODES_MISSING');

  const permitFlags =
    src.permitFlags && typeof src.permitFlags === 'object' && !Array.isArray(src.permitFlags)
      ? { ...src.permitFlags }
      : {};
  for (const klass of enabledVehicleClasses) {
    const key = RIDE_CLASS_PERMIT_KEYS[klass];
    if (permitFlags[key] !== true) blockers.push(`ZONE_PERMIT_NOT_ALLOWED:${key}`);
  }

  const rawSupply =
    src.minimumSupply && typeof src.minimumSupply === 'object' && !Array.isArray(src.minimumSupply)
      ? src.minimumSupply
      : {};
  const thresholdFields = [
    'minOnlineRiders',
    'minVerifiedVehicles',
    'minRidersPerPincode',
    'minVerifiedVehiclesPerPincode',
  ] as const;
  const thresholds: RideZoneSupplyThresholds = {
    minOnlineRiders: 0,
    minVerifiedVehicles: 0,
    minRidersPerPincode: 0,
    minVerifiedVehiclesPerPincode: 0,
  };
  for (const field of thresholdFields) {
    const raw = rawSupply[field];
    if (raw === undefined || raw === null || String(raw).trim() === '') {
      if (field === 'minVerifiedVehiclesPerPincode' && thresholds.minRidersPerPincode > 0) {
        thresholds.minVerifiedVehiclesPerPincode = thresholds.minRidersPerPincode;
        continue;
      }
      blockers.push(`PILOT_SUPPLY_THRESHOLD_MISSING:${field}`);
      continue;
    }
    const parsed = Number(raw);
    if (!Number.isSafeInteger(parsed) || parsed < 0) {
      blockers.push(`PILOT_SUPPLY_THRESHOLD_INVALID:${field}`);
      continue;
    }
    thresholds[field] = parsed;
    if (parsed <= 0) blockers.push(`PILOT_SUPPLY_THRESHOLD_NOT_CONFIGURED:${field}`);
  }
  const minVerifiedVehiclesPerPincodeFallbackUsed =
    (rawSupply.minVerifiedVehiclesPerPincode === undefined ||
      rawSupply.minVerifiedVehiclesPerPincode === null ||
      String(rawSupply.minVerifiedVehiclesPerPincode).trim() === '') &&
    thresholds.minVerifiedVehiclesPerPincode > 0;

  const supportWindow = evaluateRidePilotSupportWindow(src.supportCoverageWindow, now);
  blockers.push(...supportWindow.blockers);

  const paymentModeGates: Record<string, RidePilotPaymentGateSummary> = {};
  for (const mode of paymentMethods) {
    const gate = evaluateRideZonePaymentModeGate(mode, src.launchConfig, env);
    paymentModeGates[mode] = {
      allowed: gate.allowed === true,
      ...(gate.reasonCode ? { reasonCode: gate.reasonCode } : {}),
      blockers: [...(gate.blockers ?? [])],
    };
    if (!gate.allowed) {
      blockers.push(
        `PILOT_PAYMENT_MODE_BLOCKED:${mode}:${gate.reasonCode ?? gate.blockers?.[0] ?? 'BLOCKED'}`,
      );
    }
  }

  return {
    ok: blockers.length === 0,
    blockers: uniqueBlockers(blockers),
    enabledVehicleClasses,
    paymentMethods,
    pincodes,
    permitFlags,
    thresholds,
    minVerifiedVehiclesPerPincodeFallbackUsed,
    supportWindow,
    paymentModeGates,
  };
}

export interface RidePilotAnchorZoneInput {
  companyId: string;
  city?: string;
  zoneId?: string;
  name?: string;
  tier?: RideZoneTier | string;
  pincodes?: string[];
  vehicleClasses?: string[];
  paymentMethods?: string[];
  maxRoadKm?: number;
  minOnlineRiders?: number;
  minVerifiedVehicles?: number;
  minRidersPerPincode?: number;
  minVerifiedVehiclesPerPincode?: number;
  supportStart?: string;
  supportEnd?: string;
  supportTimezone?: string;
  serviceHours?: Record<string, any>;
  supportCoverageWindow?: Record<string, any>;
  fallbackDistanceAllowed?: boolean;
  permitFlags?: Record<string, boolean>;
  cancellationPolicy?: Record<string, any>;
  commissionRuleRef?: string;
  launchConfig?: Record<string, any>;
  active?: boolean;
}

/**
 * Build the limited Wave 1 anchor-zone config. Defaults: one class (BIKE),
 * one payment mode (online), two Hyderabad pincodes, 06:00-23:00 IST support
 * window, explicit positive supply thresholds and all mapped class permits.
 */
export function buildRidePilotAnchorZoneConfig(
  input: RidePilotAnchorZoneInput,
): Record<string, any> {
  const companyId = clean(input?.companyId);
  if (!companyId) throw new BadRequestException('companyId is required');
  const tier = normalizeRideZoneTier(input.tier ?? RIDE_PILOT_DEFAULTS.anchorTier);
  const pincodes = normalizeRideZonePincodes(input.pincodes ?? RIDE_PILOT_DEFAULTS.anchorPincodes);
  const enabledVehicleClasses = normalizeRideZoneClasses(
    input.vehicleClasses ?? RIDE_PILOT_DEFAULTS.anchorVehicleClasses,
  );
  const paymentMethods = normalizeRideZonePaymentMethods(
    input.paymentMethods ?? RIDE_PILOT_DEFAULTS.anchorPaymentMethods,
  );
  const timezone = clean(input.supportTimezone) || RIDE_PILOT_DEFAULTS.supportTimezone;
  const supportCoverageWindow = normalizeRideZoneSchedule(
    input.supportCoverageWindow ??
      ({
        allDay: false,
        start: input.supportStart ?? RIDE_PILOT_DEFAULTS.supportStart,
        end: input.supportEnd ?? RIDE_PILOT_DEFAULTS.supportEnd,
        timezone,
      } as Record<string, any>),
    'supportCoverageWindow',
  );
  const serviceHours = normalizeRideZoneSchedule(
    input.serviceHours ?? { allDay: true, start: '00:00', end: '23:59', timezone },
    'serviceHours',
  );
  const derivedPermits: Record<string, boolean> = {};
  for (const klass of enabledVehicleClasses) {
    derivedPermits[RIDE_CLASS_PERMIT_KEYS[klass as RideVehicleClass]] = true;
  }
  const permitFlags = normalizeRideZonePermitFlags({
    ...derivedPermits,
    ...(input.permitFlags ?? {}),
  });
  const minimumSupply = normalizeRideZoneSupplyThresholds({
    minOnlineRiders: input.minOnlineRiders ?? RIDE_PILOT_DEFAULTS.minOnlineRiders,
    minVerifiedVehicles: input.minVerifiedVehicles ?? RIDE_PILOT_DEFAULTS.minVerifiedVehicles,
    minRidersPerPincode: input.minRidersPerPincode ?? RIDE_PILOT_DEFAULTS.minRidersPerPincode,
    minVerifiedVehiclesPerPincode:
      input.minVerifiedVehiclesPerPincode ?? RIDE_PILOT_DEFAULTS.minVerifiedVehiclesPerPincode,
  });
  const cancellationPolicy = normalizeRideZoneCancellationPolicy(input.cancellationPolicy);
  const doc: Record<string, any> = {
    zoneId: clean(input.zoneId) || RIDE_PILOT_DEFAULTS.anchorZoneId,
    companyId,
    name: clean(input.name) || RIDE_PILOT_DEFAULTS.anchorZoneName,
    city: clean(input.city) || RIDE_PILOT_DEFAULTS.anchorCity,
    tier,
    pincodes,
    maxRoadKm: normalizeRideZoneMaxRoadKm(input.maxRoadKm),
    enabledVehicleClasses,
    paymentMethods,
    serviceHours,
    supportCoverageWindow,
    fallbackDistanceAllowed: input.fallbackDistanceAllowed === true,
    permitFlags,
    cancellationPolicy,
    commissionRuleRef: normalizeRideZoneCommissionRuleRef(input.commissionRuleRef),
    minimumSupply,
    active: input.active === true,
  };
  if (input.launchConfig !== undefined && input.launchConfig !== null) {
    doc.launchConfig = input.launchConfig;
  }
  return doc;
}

export interface RidePilotPincodeLocation {
  lat: number;
  lng: number;
}

export function nearestRidePincode(
  lat: unknown,
  lng: unknown,
  locations: Record<string, RidePilotPincodeLocation> | null | undefined,
  maxDistanceKm: number = RIDE_PILOT_DEFAULTS.maxPincodeDistanceKm,
): { pincode: string; lat: number; lng: number; distanceKm: number } | null {
  const latNum = Number(lat);
  const lngNum = Number(lng);
  if (
    !Number.isFinite(latNum) ||
    !Number.isFinite(lngNum) ||
    latNum < -90 ||
    latNum > 90 ||
    lngNum < -180 ||
    lngNum > 180 ||
    !locations ||
    typeof locations !== 'object'
  ) {
    return null;
  }
  const limit = Math.max(0.1, Number(maxDistanceKm) || RIDE_PILOT_DEFAULTS.maxPincodeDistanceKm);
  let best: { pincode: string; lat: number; lng: number; distanceKm: number } | null = null;
  for (const [pincode, point] of Object.entries(locations)) {
    const pLat = Number(point?.lat);
    const pLng = Number(point?.lng);
    if (!Number.isFinite(pLat) || !Number.isFinite(pLng)) continue;
    const distanceKm = haversineKm({ lat: latNum, lng: lngNum }, { lat: pLat, lng: pLng });
    if (distanceKm <= limit && (!best || distanceKm < best.distanceKm)) {
      best = {
        pincode,
        lat: pLat,
        lng: pLng,
        distanceKm: Math.round(distanceKm * 100) / 100,
      };
    }
  }
  return best;
}

function roundCoord(value: number): number {
  return Math.round(value * 1_000_000) / 1_000_000;
}

function syntheticPhone(index: number, prefix: '9' | '8'): string {
  return `${prefix}${String(100_000_000 + index).slice(-9)}`;
}

export interface RidePilotSupplySeedInput {
  companyId: string;
  zone: Record<string, any>;
  now?: Date;
  pincodeLocations: Record<string, RidePilotPincodeLocation>;
  idPrefix?: string;
  synthetic?: boolean;
  maxRiders?: number;
}

export interface RidePilotSupplySeedRecords {
  riders: Array<Record<string, any>>;
  vehicles: Array<Record<string, any>>;
  documents: Array<Record<string, any>>;
  availabilities: Array<Record<string, any>>;
  summary: {
    synthetic: boolean;
    seedSource: string;
    zoneId: string;
    companyId: string;
    pincodeCounts: Record<string, { riders: number; vehicles: number; documents: number }>;
    riderCount: number;
    vehicleCount: number;
    documentCount: number;
    availabilityCount: number;
    generatedAt: string;
    disclosure: string;
  };
}

/**
 * Build deterministic synthetic supply fixture records for the anchor zone.
 * Coordinates are small deterministic offsets around real pincode centroids
 * (never invented arbitrary GPS); rows are marked `syntheticSeed` and are
 * never counted as live verified supply.
 */
export function buildRidePilotSupplySeedRecords(
  input: RidePilotSupplySeedInput,
): RidePilotSupplySeedRecords {
  const companyId = clean(input?.companyId);
  if (!companyId) throw new BadRequestException('companyId is required');
  const zone = input?.zone && typeof input.zone === 'object' ? input.zone : {};
  const zoneId = clean(zone.zoneId);
  if (!zoneId) throw new BadRequestException('zone.zoneId is required');
  const pincodes = Array.isArray(zone.pincodes)
    ? [...new Set(zone.pincodes.map((pin: any) => clean(pin)).filter((pin: string) => /^[1-9][0-9]{5}$/.test(pin)))].sort()
    : [];
  if (!pincodes.length) throw new BadRequestException('zone.pincodes must contain at least one valid pincode');
  const classes = (Array.isArray(zone.enabledVehicleClasses) ? zone.enabledVehicleClasses : [])
    .map((value: any) => clean(value).toUpperCase())
    .filter((value: string) => (RIDE_VEHICLE_CLASSES as readonly string[]).includes(value)) as RideVehicleClass[];
  if (!classes.length) throw new BadRequestException('zone.enabledVehicleClasses must contain at least one valid class');
  const now = input.now instanceof Date && Number.isFinite(input.now.getTime()) ? input.now : new Date();
  const rawSupply = zone.minimumSupply && typeof zone.minimumSupply === 'object' ? zone.minimumSupply : {};
  const minOnlineRiders = nonNegativeSafeInt(rawSupply.minOnlineRiders, RIDE_PILOT_DEFAULTS.minOnlineRiders);
  const minVerifiedVehicles = nonNegativeSafeInt(
    rawSupply.minVerifiedVehicles,
    RIDE_PILOT_DEFAULTS.minVerifiedVehicles,
  );
  const minRidersPerPincode = nonNegativeSafeInt(
    rawSupply.minRidersPerPincode,
    RIDE_PILOT_DEFAULTS.minRidersPerPincode,
  );
  const minVehiclesPerPincode = Math.max(
    1,
    nonNegativeSafeInt(
      rawSupply.minVerifiedVehiclesPerPincode,
      Math.max(minRidersPerPincode, RIDE_PILOT_DEFAULTS.minVerifiedVehiclesPerPincode),
    ),
  );
  const perPinNeeded = Math.max(1, minRidersPerPincode, minVehiclesPerPincode);
  const total = Math.max(
    1,
    minOnlineRiders,
    minVerifiedVehicles,
    pincodes.length * perPinNeeded,
  );
  const maxRiders = positiveSafeInt(input.maxRiders, RIDE_PILOT_DEFAULTS.maxSupplySeedRiders);
  if (total > maxRiders) {
    throw new BadRequestException(`Pilot seed rider count ${total} exceeds maxRiders ${maxRiders}`);
  }

  const locations = input.pincodeLocations ?? {};
  for (const pin of pincodes) {
    const point = locations[pin];
    const lat = Number(point?.lat);
    const lng = Number(point?.lng);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
      throw new BadRequestException(`Pincode centroid location missing for ${pin}`);
    }
  }

  const synthetic = input.synthetic !== false;
  const idPrefix = clean(input.idPrefix) || 'pilot_w1_';
  const seedSource = 'rides-pilot-launch:wave1';
  const expiresAt = new Date(now.getTime() + 365 * 24 * 3600 * 1000);
  const riders: Array<Record<string, any>> = [];
  const vehicles: Array<Record<string, any>> = [];
  const documents: Array<Record<string, any>> = [];
  const availabilities: Array<Record<string, any>> = [];
  const pincodeCounts: Record<string, { riders: number; vehicles: number; documents: number }> = {};
  const commonSeed = {
    ...(synthetic ? { syntheticSeed: true, seedSource, seededAt: now } : { seedSource, seededAt: now }),
  };

  for (let index = 0; index < total; index += 1) {
    const pincode = pincodes[index % pincodes.length];
    const point = locations[pincode];
    const lat = roundCoord(point.lat + (((index % 5) - 2) * 0.0004));
    const lng = roundCoord(point.lng + (((Math.floor(index / 5) % 5) - 2) * 0.0004));
    const vehicleClass = classes[index % classes.length];
    const riderId = `${idPrefix}rider_${pincode}_${String(index + 1).padStart(3, '0')}`;
    const vehicleId = `${idPrefix}veh_${pincode}_${String(index + 1).padStart(3, '0')}`;
    const phone = syntheticPhone(index, '9');
    const emergencyPhone = syntheticPhone(index, '8');
    const docTypes = [
      ...RIDE_DEFAULT_REQUIRED_RIDER_DOCUMENTS,
      ...RIDE_DEFAULT_REQUIRED_VEHICLE_DOCUMENTS,
      'aadhaar',
      'pan',
      'selfie',
    ].filter((type, pos, arr) => arr.indexOf(type) === pos);
    const documentIds: string[] = [];
    for (const type of docTypes) {
      const vehicleDoc = (RIDE_DEFAULT_REQUIRED_VEHICLE_DOCUMENTS as readonly string[]).includes(type);
      const documentId = `${idPrefix}doc_${pincode}_${String(index + 1).padStart(3, '0')}_${type}`;
      documentIds.push(documentId);
      documents.push({
        documentId,
        riderId,
        companyId,
        ...(vehicleDoc ? { vehicleId } : {}),
        type,
        status: 'approved',
        fileReference: `pilot-seed://${companyId}/${riderId}/${type}`,
        expiresAt,
        verifiedAt: now,
        uploadedAt: now,
        verificationProvider: 'pilot-seed-fixture',
        manualReview: false,
        ...commonSeed,
      });
    }
    vehicles.push({
      vehicleId,
      riderId,
      companyId,
      vehicleClass,
      registrationNumber: `TS09PS${String(1000 + index)}`,
      capacityKg: 150,
      capacityCbm: 0.5,
      make: 'PilotSeed',
      model: 'Wave1',
      status: 'active',
      documentIds,
      verifiedAt: now,
      seats: RIDE_CLASS_MIN_SEATS[vehicleClass],
      isAC: false,
      documentsVerified: true,
      documentsExpireAt: expiresAt,
      ...commonSeed,
    });
    riders.push({
      riderId,
      companyId,
      phone,
      phoneVerifiedAt: now,
      fullName: `Pilot Seed Rider ${String(index + 1).padStart(2, '0')}`,
      city: clean(zone.city) || RIDE_PILOT_DEFAULTS.anchorCity,
      emergencyContact: {
        name: `Pilot Seed Contact ${String(index + 1).padStart(2, '0')}`,
        phone: emergencyPhone,
      },
      status: 'active',
      onboardingStatus: 'active',
      kycStatus: 'approved',
      kycVerifiedAt: now,
      kycReviewedAt: now,
      kycReviewedBy: 'seed:rides-pilot',
      kycReviewNote: 'Synthetic local pilot supply fixture (P8.8); not a real KYC approval',
      documentsVerified: true,
      documentsExpireAt: expiresAt,
      activeVehicleId: vehicleId,
      vehicleClasses: [vehicleClass],
      zoneIds: [zoneId],
      suspended: false,
      supportBlocked: false,
      subscriptionStatus: 'none',
      rating: 4.8,
      ratingCount: 0,
      acceptanceRate: 100,
      completionRate: 100,
      completedJobs: 0,
      ...commonSeed,
    });
    const h3 = h3CellPair(lat, lng);
    availabilities.push({
      riderId,
      companyId,
      status: 'ONLINE',
      acceptingJobs: true,
      since: now,
      lastHeartbeatAt: now,
      lastLocationAt: now,
      lat,
      lng,
      geo: { type: 'Point', coordinates: [lng, lat] },
      h3r8: h3.h3r8,
      h3r9: h3.h3r9,
      accuracyM: 8,
      platform: 'pwa',
      stale: false,
      mockLocationFlagged: false,
      lastSeq: null,
      version: 0,
      ...commonSeed,
    });
    if (!pincodeCounts[pincode]) pincodeCounts[pincode] = { riders: 0, vehicles: 0, documents: 0 };
    pincodeCounts[pincode].riders += 1;
    pincodeCounts[pincode].vehicles += 1;
    pincodeCounts[pincode].documents += docTypes.length;
  }

  return {
    riders,
    vehicles,
    documents,
    availabilities,
    summary: {
      synthetic,
      seedSource,
      zoneId,
      companyId,
      pincodeCounts,
      riderCount: riders.length,
      vehicleCount: vehicles.length,
      documentCount: documents.length,
      availabilityCount: availabilities.length,
      generatedAt: now.toISOString(),
      disclosure:
        'Deterministic LOCAL/STAGING synthetic pilot supply fixture near pincode centroids; never real KYC/availability evidence and never counted as live supply.',
    },
  };
}

export interface RidePilotSupplyDocumentInput {
  documentId?: string;
  type: string;
  status?: string;
  expiresAt?: Date | string | number | null;
  vehicleId?: string;
  companyId?: string;
}

export interface RidePilotSupplyVehicleInput {
  vehicleId?: string;
  vehicleClass?: string;
  status?: string;
  documentsVerified?: boolean;
  verifiedAt?: Date | string | null;
  documentsExpireAt?: Date | string | null;
  seats?: number;
  isAC?: boolean;
  synthetic?: boolean;
  seedSource?: string;
}

export interface RidePilotSupplyRowInput {
  riderId?: string;
  pincode?: string;
  zoneIds?: string[];
  riderStatus?: string;
  kycStatus?: string;
  documentsVerified?: boolean;
  documentsExpireAt?: Date | string | null;
  suspended?: boolean;
  supportBlocked?: boolean;
  availabilityStatus?: string;
  acceptingJobs?: boolean;
  lastHeartbeatAt?: Date | string | null;
  stale?: boolean;
  mockLocationFlagged?: boolean;
  lat?: number;
  lng?: number;
  location?: { lat?: number; lng?: number } | null;
  vehicle?: RidePilotSupplyVehicleInput | null;
  documents?: RidePilotSupplyDocumentInput[] | null;
  synthetic?: boolean;
  seedSource?: string;
}

export interface RidePilotPincodeReadiness {
  pincode: string;
  verifiedRiders: number;
  onlineVerifiedRiders: number;
  verifiedVehicles: number;
  minRiders: number;
  minVehicles: number;
  riderShortfall: number;
  vehicleShortfall: number;
  ok: boolean;
}

export interface RidePilotSupplyReadiness {
  ok: boolean;
  liveSupplyReady: boolean;
  blockers: string[];
  configOk: boolean;
  zoneConfig: RidePilotZoneConfigEvaluation;
  zoneActive: boolean;
  thresholds: RideZoneSupplyThresholds;
  supportWindow: RidePilotSupportWindowEvaluation;
  enabledVehicleClasses: RideVehicleClass[];
  paymentMethods: RidePaymentMode[];
  perPincode: RidePilotPincodeReadiness[];
  counts: {
    rows: number;
    verifiedRiders: number;
    onlineVerifiedRiders: number;
    verifiedVehicles: number;
    syntheticRows: number;
    syntheticVerifiedRiders: number;
    syntheticVerifiedVehicles: number;
    skippedSyntheticRows: number;
    otherZoneRows: number;
    unassignedPincodeRows: number;
  };
  includesSyntheticSupply: boolean;
  allowSyntheticSupply: boolean;
  heartbeatMaxAgeSec: number;
  checkedAt: string;
  disclosure: string;
}

function documentIsValid(doc: RidePilotSupplyDocumentInput, now: Date): boolean {
  const status = clean(doc?.status).toLowerCase();
  if (!(RIDE_VALID_DOCUMENT_STATUSES as readonly string[]).includes(status)) return false;
  const expiresAt = parseDate(doc?.expiresAt);
  return !expiresAt || expiresAt.getTime() > now.getTime();
}

function hasRequiredDocuments(
  requiredTypes: readonly string[],
  documents: RidePilotSupplyDocumentInput[],
  now: Date,
  vehicleId?: string,
): boolean {
  for (const type of requiredTypes) {
    const valid = documents.some((doc) => {
      if (!doc || clean(doc.type) !== type) return false;
      if (vehicleId && doc.vehicleId && clean(doc.vehicleId) !== vehicleId) return false;
      return documentIsValid(doc, now);
    });
    if (!valid) return false;
  }
  return true;
}

export function evaluateZoneSupplyReadiness(
  input: {
    zone: Record<string, any> | null | undefined;
    supply: RidePilotSupplyRowInput[];
    now?: Date;
    env?: NodeJS.ProcessEnv;
  },
  options: {
    allowSyntheticSupply?: boolean;
    requireActive?: boolean;
    requireSupportWindowOpen?: boolean;
    maxHeartbeatAgeSec?: number;
    env?: NodeJS.ProcessEnv;
    now?: Date;
  } = {},
): RidePilotSupplyReadiness {
  const zone = input?.zone && typeof input.zone === 'object' ? input.zone : {};
  const env = options.env ?? input?.env ?? process.env;
  const now =
    input?.now instanceof Date && Number.isFinite(input.now.getTime())
      ? input.now
      : options.now instanceof Date && Number.isFinite(options.now.getTime())
        ? options.now
        : new Date();
  const allowSyntheticSupply = options.allowSyntheticSupply === true;
  const requireActive = options.requireActive === true;
  const requireSupportWindowOpen = options.requireSupportWindowOpen !== false;
  const heartbeatMaxAgeSec = positiveSafeInt(
    options.maxHeartbeatAgeSec,
    resolveRideHeartbeatMaxAgeSeconds(env),
  );
  const config = evaluateRidePilotZoneConfig(zone, { env, now });
  const blockers: string[] = [...config.blockers];
  if (requireActive && zone.active !== true) blockers.push('ZONE_NOT_ACTIVE');
  if (config.supportWindow.valid && requireSupportWindowOpen && !config.supportWindow.openNow) {
    blockers.push('SUPPORT_WINDOW_CLOSED_NOW');
  }
  const pincodeSet = new Set(config.pincodes);
  const rows = Array.isArray(input?.supply) ? input.supply : [];
  const perPincodeMap = new Map<string, RidePilotPincodeReadiness>();
  for (const pincode of config.pincodes) {
    perPincodeMap.set(pincode, {
      pincode,
      verifiedRiders: 0,
      onlineVerifiedRiders: 0,
      verifiedVehicles: 0,
      minRiders: config.thresholds.minRidersPerPincode,
      minVehicles: config.thresholds.minVerifiedVehiclesPerPincode,
      riderShortfall: config.thresholds.minRidersPerPincode,
      vehicleShortfall: config.thresholds.minVerifiedVehiclesPerPincode,
      ok: false,
    });
  }
  const counts = {
    rows: rows.length,
    verifiedRiders: 0,
    onlineVerifiedRiders: 0,
    verifiedVehicles: 0,
    syntheticRows: 0,
    syntheticVerifiedRiders: 0,
    syntheticVerifiedVehicles: 0,
    skippedSyntheticRows: 0,
    otherZoneRows: 0,
    unassignedPincodeRows: 0,
  };

  for (const row of rows) {
    if (!row || typeof row !== 'object' || !clean(row.riderId)) continue;
    const synthetic =
      row.synthetic === true ||
      row.vehicle?.synthetic === true ||
      clean(row.seedSource).startsWith('rides-pilot') ||
      clean(row.vehicle?.seedSource).startsWith('rides-pilot');
    if (synthetic) counts.syntheticRows += 1;
    const zoneIds = Array.isArray(row.zoneIds) ? row.zoneIds.map((entry) => clean(entry)).filter(Boolean) : [];
    if (zoneIds.length > 0 && !zoneIds.includes(clean(zone.zoneId))) {
      counts.otherZoneRows += 1;
      continue;
    }
    const pincode = clean(row.pincode);
    if (!pincode || !pincodeSet.has(pincode)) {
      counts.unassignedPincodeRows += 1;
      continue;
    }
    const docs = Array.isArray(row.documents) ? row.documents : null;
    const riderDocsExpire = parseDate(row.documentsExpireAt);
    const riderProfileOk =
      clean(row.riderStatus).toLowerCase() === 'active' &&
      clean(row.kycStatus).toLowerCase() === 'approved' &&
      row.suspended !== true &&
      row.supportBlocked !== true &&
      !(riderDocsExpire && riderDocsExpire.getTime() <= now.getTime());
    const riderDocsOk = docs
      ? hasRequiredDocuments(RIDE_DEFAULT_REQUIRED_RIDER_DOCUMENTS, docs, now)
      : row.documentsVerified === true;
    const riderVerified = riderProfileOk && riderDocsOk;

    const vehicle = row.vehicle && typeof row.vehicle === 'object' ? row.vehicle : null;
    let vehicleVerified = false;
    if (vehicle && riderVerified) {
      const klass = clean(vehicle.vehicleClass).toUpperCase() as RideVehicleClass;
      const vehicleDocsExpire = parseDate(vehicle.documentsExpireAt);
      const validClass = (RIDE_VEHICLE_CLASSES as readonly string[]).includes(klass);
      const classEnabled = validClass && config.enabledVehicleClasses.includes(klass);
      const permitKey = validClass ? RIDE_CLASS_PERMIT_KEYS[klass] : '';
      const permitOk = Boolean(permitKey) && config.permitFlags[permitKey] === true;
      const seats = Number(vehicle.seats);
      const seatsOk = validClass && Number.isFinite(seats) && seats >= RIDE_CLASS_MIN_SEATS[klass];
      const docsOk = docs
        ? hasRequiredDocuments(
            RIDE_DEFAULT_REQUIRED_VEHICLE_DOCUMENTS,
            docs,
            now,
            clean(vehicle.vehicleId) || undefined,
          )
        : vehicle.documentsVerified === true || Boolean(parseDate(vehicle.verifiedAt));
      vehicleVerified =
        clean(vehicle.status).toLowerCase() === 'active' &&
        classEnabled &&
        permitOk &&
        seatsOk &&
        docsOk &&
        !(vehicleDocsExpire && vehicleDocsExpire.getTime() <= now.getTime());
    }

    const lat = Number(row.lat ?? row.location?.lat);
    const lng = Number(row.lng ?? row.location?.lng);
    const coordsOk =
      Number.isFinite(lat) && Number.isFinite(lng) && lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180;
    const heartbeatAt = parseDate(row.lastHeartbeatAt);
    const heartbeatOk =
      Boolean(heartbeatAt) &&
      heartbeatAt!.getTime() <= now.getTime() + 60_000 &&
      now.getTime() - heartbeatAt!.getTime() <= heartbeatMaxAgeSec * 1000;
    const online =
      riderVerified &&
      vehicleVerified &&
      coordsOk &&
      ['ONLINE', 'IDLE'].includes(clean(row.availabilityStatus).toUpperCase()) &&
      row.acceptingJobs === true &&
      row.stale !== true &&
      row.mockLocationFlagged !== true &&
      heartbeatOk;

    if (synthetic) {
      if (riderVerified) counts.syntheticVerifiedRiders += 1;
      if (vehicleVerified) counts.syntheticVerifiedVehicles += 1;
      if (!allowSyntheticSupply) {
        counts.skippedSyntheticRows += 1;
        continue;
      }
    }

    const pin = perPincodeMap.get(pincode)!;
    if (riderVerified) {
      counts.verifiedRiders += 1;
      pin.verifiedRiders += 1;
    }
    if (vehicleVerified) {
      counts.verifiedVehicles += 1;
      pin.verifiedVehicles += 1;
    }
    if (online) {
      counts.onlineVerifiedRiders += 1;
      pin.onlineVerifiedRiders += 1;
    }
  }

  if (counts.onlineVerifiedRiders < config.thresholds.minOnlineRiders) {
    blockers.push(
      `MIN_ONLINE_RIDERS_NOT_MET:${counts.onlineVerifiedRiders}<${config.thresholds.minOnlineRiders}`,
    );
  }
  if (counts.verifiedVehicles < config.thresholds.minVerifiedVehicles) {
    blockers.push(
      `MIN_VERIFIED_VEHICLES_NOT_MET:${counts.verifiedVehicles}<${config.thresholds.minVerifiedVehicles}`,
    );
  }
  const perPincode: RidePilotPincodeReadiness[] = [];
  for (const pincode of config.pincodes) {
    const pin = perPincodeMap.get(pincode)!;
    pin.riderShortfall = Math.max(0, pin.minRiders - pin.verifiedRiders);
    pin.vehicleShortfall = Math.max(0, pin.minVehicles - pin.verifiedVehicles);
    pin.ok = pin.riderShortfall === 0 && pin.vehicleShortfall === 0;
    if (pin.riderShortfall > 0) {
      blockers.push(`MIN_RIDERS_PER_PINCODE_NOT_MET:${pincode}:${pin.verifiedRiders}<${pin.minRiders}`);
    }
    if (pin.vehicleShortfall > 0) {
      blockers.push(
        `MIN_VERIFIED_VEHICLES_PER_PINCODE_NOT_MET:${pincode}:${pin.verifiedVehicles}<${pin.minVehicles}`,
      );
    }
    perPincode.push({ ...pin });
  }

  const includesSyntheticSupply =
    allowSyntheticSupply &&
    (counts.syntheticVerifiedRiders > 0 || counts.syntheticVerifiedVehicles > 0);
  const unique = uniqueBlockers(blockers);
  const ok = unique.length === 0;
  const liveSupplyReady = ok && !includesSyntheticSupply;
  return {
    ok,
    liveSupplyReady,
    blockers: unique,
    configOk: config.ok,
    zoneConfig: config,
    zoneActive: zone.active === true,
    thresholds: config.thresholds,
    supportWindow: config.supportWindow,
    enabledVehicleClasses: config.enabledVehicleClasses,
    paymentMethods: config.paymentMethods,
    perPincode,
    counts,
    includesSyntheticSupply,
    allowSyntheticSupply,
    heartbeatMaxAgeSec,
    checkedAt: now.toISOString(),
    disclosure: includesSyntheticSupply
      ? 'Synthetic local pilot seed included; NOT live verified supply. Production launch requires real onboarded verified riders/vehicles.'
      : 'Counts are computed only from supplied rows allowed by options; synthetic rows are excluded unless explicitly allowed.',
  };
}

// ---------------------------------------------------------------------------
// Staged ramp plan (config only)
// ---------------------------------------------------------------------------

export interface RidePilotRampZoneInput {
  zoneId: string;
  tier: RideZoneTier | string;
  active: boolean;
  ready: boolean;
  liveSupplyReady?: boolean;
  blockers?: string[];
}

export interface RidePilotRampStagePlan {
  stage: number;
  id: string;
  label: string;
  tiers: RideZoneTier[];
  configured: boolean;
  complete: boolean;
  zoneIds: string[];
  activeZoneIds: string[];
  inactiveZoneIds: string[];
  readyInactiveZoneIds: string[];
  notReadyZoneIds: string[];
  activatableZoneIds: string[];
  blockers: string[];
}

export interface RidePilotRampPlan {
  anchorZoneId: string;
  stages: RidePilotRampStagePlan[];
  nextActivatableZoneIds: string[];
  allConfiguredZonesActiveAndReady: boolean;
  blockers: string[];
  configOnly: true;
  disclosure: string;
}

/**
 * Plan config-only staged ramp:
 *  Wave 1 anchor (explicit anchorZoneId) -> Wave 2 next tier_1 zones ->
 *  Wave 3 tier_2 -> Wave 4 tier_3. A zone can activate only when its own
 *  readiness passes and every zone in earlier stages is active + ready.
 */
export function planRidePilotRamp(input: {
  zones: RidePilotRampZoneInput[];
  anchorZoneId: string;
  requireLiveSupply?: boolean;
}): RidePilotRampPlan {
  const zones = (Array.isArray(input?.zones) ? input.zones : [])
    .filter((zone) => zone && clean(zone.zoneId))
    .map((zone) => ({
      zoneId: clean(zone.zoneId),
      tier: clean(zone.tier).toLowerCase(),
      active: zone.active === true,
      ready:
        zone.ready === true &&
        (input.requireLiveSupply === true ? zone.liveSupplyReady === true : true),
      liveSupplyReady: zone.liveSupplyReady === true,
      blockers: Array.isArray(zone.blockers) ? [...zone.blockers] : [],
    }));
  const anchorZoneId = clean(input?.anchorZoneId);
  const globalBlockers: string[] = [];
  const anchor = zones.find((zone) => zone.zoneId === anchorZoneId);
  if (!anchor) globalBlockers.push('ANCHOR_ZONE_NOT_CONFIGURED');
  else {
    if (!anchor.active) globalBlockers.push('ANCHOR_NOT_ACTIVE');
    if (!anchor.ready) globalBlockers.push('ANCHOR_SUPPLY_NOT_READY');
  }

  const stageZones = RIDE_PILOT_RAMP_STAGES.map((stage) => {
    if (stage.stage === 1) {
      return zones.filter((zone) => zone.zoneId === anchorZoneId);
    }
    if (stage.stage === 2) {
      return zones.filter((zone) => zone.tier === 'tier_1' && zone.zoneId !== anchorZoneId);
    }
    return zones.filter((zone) => zone.tier === stage.tiers[0] && zone.zoneId !== anchorZoneId);
  });

  const stages: RidePilotRampStagePlan[] = [];
  let priorStagesSatisfied = true;
  const anchorActiveAndReady = Boolean(anchor?.active && anchor?.ready);
  for (let index = 0; index < RIDE_PILOT_RAMP_STAGES.length; index += 1) {
    const definition = RIDE_PILOT_RAMP_STAGES[index];
    const stageList = stageZones[index].slice().sort((a, b) => a.zoneId.localeCompare(b.zoneId));
    const configured = stageList.length > 0;
    const activeZoneIds = stageList.filter((zone) => zone.active).map((zone) => zone.zoneId);
    const inactiveZoneIds = stageList.filter((zone) => !zone.active).map((zone) => zone.zoneId);
    const readyInactiveZoneIds = stageList
      .filter((zone) => !zone.active && zone.ready)
      .map((zone) => zone.zoneId);
    const notReadyZoneIds = stageList.filter((zone) => !zone.ready).map((zone) => zone.zoneId);
    const blockers: string[] = [];
    let activatableZoneIds: string[] = [];

    if (definition.stage === 1) {
      if (!anchor) {
        blockers.push('ANCHOR_ZONE_NOT_CONFIGURED');
      } else {
        if (anchor.active && !anchor.ready) blockers.push('ANCHOR_SUPPLY_NOT_READY');
        if (!anchor.active && anchor.ready) activatableZoneIds = [anchor.zoneId];
        if (!anchor.active && !anchor.ready) blockers.push('ANCHOR_SUPPLY_NOT_READY');
        if (!anchor.active) blockers.push('ANCHOR_NOT_ACTIVE');
        for (const blocker of anchor.blockers) blockers.push(blocker);
      }
    } else {
      if (!priorStagesSatisfied) {
        blockers.push('PRIOR_STAGE_INCOMPLETE');
      }
      if (!anchorActiveAndReady) {
        if (!anchor) blockers.push('ANCHOR_ZONE_NOT_CONFIGURED');
        else if (!anchor.active) blockers.push('ANCHOR_NOT_ACTIVE');
        else if (!anchor.ready) blockers.push('ANCHOR_SUPPLY_NOT_READY');
      }
      if (priorStagesSatisfied && anchorActiveAndReady) {
        activatableZoneIds = readyInactiveZoneIds;
      }
      for (const zone of stageList) {
        if (!zone.ready) blockers.push(`ZONE_NOT_READY:${zone.zoneId}`);
      }
    }
    const complete = configured ? stageList.every((zone) => zone.active && zone.ready) : false;
    const stageSatisfied = !configured || complete;
    stages.push({
      stage: definition.stage,
      id: definition.id,
      label: definition.label,
      tiers: [...definition.tiers],
      configured,
      complete,
      zoneIds: stageList.map((zone) => zone.zoneId),
      activeZoneIds,
      inactiveZoneIds,
      readyInactiveZoneIds,
      notReadyZoneIds,
      activatableZoneIds,
      blockers: uniqueBlockers(blockers),
    });
    if (definition.stage === 1) {
      priorStagesSatisfied = stageSatisfied && anchorActiveAndReady;
    } else {
      priorStagesSatisfied = priorStagesSatisfied && stageSatisfied;
    }
  }

  const nextActivatableZoneIds = stages
    .filter((stage) => stage.activatableZoneIds.length > 0)
    .flatMap((stage) => stage.activatableZoneIds)
    .filter((zoneId, pos, arr) => arr.indexOf(zoneId) === pos);
  const allConfiguredZonesActiveAndReady =
    zones.length > 0 && zones.every((zone) => zone.active && zone.ready);
  return {
    anchorZoneId,
    stages,
    nextActivatableZoneIds,
    allConfiguredZonesActiveAndReady,
    blockers: uniqueBlockers(globalBlockers),
    configOnly: true,
    disclosure: RIDE_PILOT_RAMP_DISCLOSURE,
  };
}

// ---------------------------------------------------------------------------
// UAT evidence hash + sign-off rules
// ---------------------------------------------------------------------------

function stableStringify(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map((item) => stableStringify(item)).join(',')}]`;
  const object = value as Record<string, unknown>;
  return `{${Object.keys(object)
    .sort()
    .map((key) => `${JSON.stringify(key)}:${stableStringify(object[key])}`)
    .join(',')}}`;
}

export function computeRidePilotUatEvidenceHash(evidence: Record<string, any> | null | undefined): string {
  const src = evidence && typeof evidence === 'object' ? evidence : {};
  const payload = {
    gate: clean(src.gate),
    pilotId: clean(src.pilotId),
    companyId: clean(src.companyId),
    zoneId: clean(src.zoneId),
    generatedAt: clean(src.generatedAt),
    technicalOk: src.technicalOk === true,
    passed: Math.trunc(Number(src.passed) || 0),
    failed: Math.trunc(Number(src.failed) || 0),
    syntheticSupplyIncluded: src.syntheticSupplyIncluded === true,
    liveSupplyReady: src.liveSupplyReady === true,
    checks: Array.isArray(src.checks) ? src.checks : [],
  };
  return createHash('sha256').update(stableStringify(payload)).digest('hex');
}

export interface RidePilotUatSignoffInput {
  role?: unknown;
  decision?: unknown;
  signerName?: unknown;
  signerTitle?: unknown;
  signedAt?: unknown;
  technicalEvidenceHash?: unknown;
  conditions?: unknown;
}

export interface RidePilotUatSignoffEvaluated {
  role: string;
  signed: boolean;
  approved: boolean;
  decision: string | null;
  signerName: string | null;
  signerTitle: string | null;
  signedAt: string | null;
  conditions: string[];
  hashMatches: boolean;
  issues: string[];
}

export interface RidePilotUatSignoffEvaluation {
  ok: boolean;
  blockers: string[];
  expectedTechnicalEvidenceHash: string | null;
  evidenceOk: boolean;
  requiredRoles: string[];
  approvedRoles: string[];
  missingRoles: string[];
  rejectedRoles: string[];
  staleRoles: string[];
  signoffs: RidePilotUatSignoffEvaluated[];
}

function signerTextValid(value: unknown): boolean {
  const text = clean(value);
  if (text.length < 2 || text.length > 120) return false;
  return !RIDE_PILOT_UAT_PLACEHOLDER_RE.test(text);
}

export interface RidePilotUatEvidenceEvaluation {
  ok: boolean;
  blockers: string[];
  expectedTechnicalEvidenceHash: string | null;
  generatedAt: string | null;
  ageMs: number | null;
  maxAgeDays: number;
}

export function evaluateRidePilotUatEvidence(
  evidence: Record<string, any> | null | undefined,
  now: Date = new Date(),
  options: { maxAgeDays?: number } = {},
): RidePilotUatEvidenceEvaluation {
  const at = now instanceof Date && Number.isFinite(now.getTime()) ? now : new Date();
  const maxAgeDays =
    Number.isFinite(Number(options?.maxAgeDays)) && Number(options.maxAgeDays) > 0
      ? Math.trunc(Number(options.maxAgeDays))
      : RIDE_PILOT_UAT_EVIDENCE_MAX_AGE_DAYS;
  const blockers: string[] = [];
  if (!evidence || typeof evidence !== 'object') {
    blockers.push('UAT_EVIDENCE_MISSING');
    return {
      ok: false,
      blockers,
      expectedTechnicalEvidenceHash: null,
      generatedAt: null,
      ageMs: null,
      maxAgeDays,
    };
  }
  const expectedHash = computeRidePilotUatEvidenceHash(evidence);
  const generatedAt = parseDate(evidence.generatedAt);
  const evidenceHashOk = clean(evidence.technicalEvidenceHash) === expectedHash;
  if (clean(evidence.gate) !== 'RIDES-PILOT-UAT') blockers.push('UAT_EVIDENCE_GATE_INVALID');
  if (evidence.technicalOk !== true || Math.trunc(Number(evidence.failed) || 0) > 0) {
    blockers.push('UAT_TECHNICAL_FAILED');
  }
  if (Math.trunc(Number(evidence.passed) || 0) <= 0) blockers.push('UAT_NO_CHECKS_PASSED');
  if (!generatedAt || generatedAt.getTime() > at.getTime() + 5 * 60 * 1000) {
    blockers.push('UAT_EVIDENCE_TIMESTAMP_INVALID');
  }
  if (!clean(evidence.technicalEvidenceHash)) blockers.push('UAT_TECHNICAL_HASH_MISSING');
  else if (!evidenceHashOk) blockers.push('UAT_TECHNICAL_HASH_MISMATCH');
  const ageMs = generatedAt ? at.getTime() - generatedAt.getTime() : null;
  if (generatedAt && ageMs !== null && ageMs > maxAgeDays * 86_400_000) {
    blockers.push('UAT_EVIDENCE_STALE');
  }
  const unique = uniqueBlockers(blockers);
  return {
    ok: unique.length === 0,
    blockers: unique,
    expectedTechnicalEvidenceHash: expectedHash,
    generatedAt: generatedAt ? generatedAt.toISOString() : null,
    ageMs,
    maxAgeDays,
  };
}

export function evaluateRidePilotUatSignoff(
  input: {
    evidence?: Record<string, any> | null;
    signoffs?: unknown;
    requiredRoles?: readonly string[];
    maxEvidenceAgeDays?: number;
  },
  now: Date = new Date(),
): RidePilotUatSignoffEvaluation {
  const evidence = input?.evidence && typeof input.evidence === 'object' ? input.evidence : null;
  const requiredRoles = [...new Set((input?.requiredRoles ?? RIDE_PILOT_UAT_REQUIRED_ROLES).map((role) => clean(role)).filter(Boolean))];
  const blockers: string[] = [];
  let expectedHash: string | null = null;
  let evidenceOk = false;
  let evidenceGeneratedAt: Date | null = null;
  const evidenceEval = evaluateRidePilotUatEvidence(evidence, now, {
    maxAgeDays: input?.maxEvidenceAgeDays,
  });
  expectedHash = evidenceEval.expectedTechnicalEvidenceHash;
  evidenceOk = evidenceEval.ok;
  evidenceGeneratedAt = parseDate(evidenceEval.generatedAt);
  blockers.push(...evidenceEval.blockers);

  const rawSignoffs = Array.isArray(input?.signoffs)
    ? input.signoffs
    : input?.signoffs &&
        typeof input.signoffs === 'object' &&
        Array.isArray((input.signoffs as Record<string, any>).signoffs)
      ? (input.signoffs as Record<string, any>).signoffs
      : [];
  if (!rawSignoffs.length) blockers.push('UAT_SIGNOFFS_MISSING');
  const byRole = new Map<string, Array<Record<string, any>>>();
  for (const raw of rawSignoffs) {
    if (!raw || typeof raw !== 'object') continue;
    const role = clean((raw as Record<string, any>).role).toLowerCase();
    if (!role) continue;
    const list = byRole.get(role) ?? [];
    list.push(raw as Record<string, any>);
    byRole.set(role, list);
  }

  const signoffs: RidePilotUatSignoffEvaluated[] = [];
  const approvedRoles: string[] = [];
  const rejectedRoles: string[] = [];
  const staleRoles: string[] = [];
  const missingRoles: string[] = [];
  const signerRoles = new Map<string, string>();
  for (const role of requiredRoles) {
    const roleRows = byRole.get(role) ?? [];
    const rows = roleRows.slice().sort((a, b) => {
      const at = parseDate(a.signedAt)?.getTime() ?? 0;
      const bt = parseDate(b.signedAt)?.getTime() ?? 0;
      return bt - at;
    });
    const row = rows[0];
    if (!row) {
      missingRoles.push(role);
      blockers.push(`UAT_SIGNOFF_MISSING:${role}`);
      continue;
    }
    const issues: string[] = [];
    if (roleRows.length > 1) {
      issues.push('DUPLICATE_ROLE');
      blockers.push(`UAT_SIGNOFF_DUPLICATE_ROLE:${role}`);
    }
    const decision = clean(row.decision).toLowerCase() || null;
    const signerName = clean(row.signerName) || null;
    const signerTitle = clean(row.signerTitle) || null;
    const signedAtDate = parseDate(row.signedAt);
    const conditions = Array.isArray(row.conditions)
      ? row.conditions.map((entry: unknown) => clean(entry)).filter(Boolean)
      : [];
    const allowedDecision =
      decision !== null && (RIDE_PILOT_UAT_ALLOWED_DECISIONS as readonly string[]).includes(decision);
    if (!allowedDecision) {
      issues.push('REJECTED');
      rejectedRoles.push(role);
      blockers.push(
        decision === 'rejected' ? `UAT_SIGNOFF_REJECTED:${role}` : `UAT_SIGNOFF_DECISION_INVALID:${role}`,
      );
    }
    if (!signerTextValid(signerName)) {
      issues.push('SIGNER_INVALID');
      blockers.push(`UAT_SIGNOFF_SIGNER_INVALID:${role}`);
    } else {
      const normalizedSigner = signerName.toLowerCase();
      const priorRole = signerRoles.get(normalizedSigner);
      if (priorRole) {
        issues.push('DUPLICATE_SIGNER');
        blockers.push(`UAT_SIGNOFF_DUPLICATE_SIGNER:${role}:${priorRole}`);
      } else {
        signerRoles.set(normalizedSigner, role);
      }
    }
    if (!signerTextValid(signerTitle)) {
      issues.push('SIGNER_TITLE_INVALID');
      blockers.push(`UAT_SIGNOFF_SIGNER_TITLE_INVALID:${role}`);
    }
    if (!signedAtDate || signedAtDate.getTime() > now.getTime() + 5 * 60 * 1000) {
      issues.push('SIGNED_AT_INVALID');
      blockers.push(`UAT_SIGNOFF_TIMESTAMP_INVALID:${role}`);
    } else if (evidenceGeneratedAt && signedAtDate.getTime() < evidenceGeneratedAt.getTime()) {
      issues.push('SIGNED_BEFORE_EVIDENCE');
      blockers.push(`UAT_SIGNOFF_SIGNED_BEFORE_EVIDENCE:${role}`);
    }
    const hashMatches = Boolean(expectedHash) && clean(row.technicalEvidenceHash) === expectedHash;
    if (!hashMatches) {
      issues.push('STALE_HASH');
      staleRoles.push(role);
      blockers.push(`UAT_SIGNOFF_STALE_HASH:${role}`);
    }
    if (decision === 'approved_with_conditions' && conditions.length === 0) {
      issues.push('CONDITIONS_REQUIRED');
      blockers.push(`UAT_SIGNOFF_CONDITIONS_REQUIRED:${role}`);
    }
    const approved = allowedDecision && issues.length === 0;
    if (approved) approvedRoles.push(role);
    signoffs.push({
      role,
      signed: true,
      approved,
      decision,
      signerName,
      signerTitle,
      signedAt: signedAtDate ? signedAtDate.toISOString() : null,
      conditions,
      hashMatches,
      issues,
    });
  }
  const unique = uniqueBlockers(blockers);
  const ok =
    evidenceOk &&
    unique.length === 0 &&
    approvedRoles.length === requiredRoles.length &&
    missingRoles.length === 0 &&
    rejectedRoles.length === 0 &&
    staleRoles.length === 0;
  return {
    ok,
    blockers: unique,
    expectedTechnicalEvidenceHash: expectedHash,
    evidenceOk,
    requiredRoles,
    approvedRoles,
    missingRoles,
    rejectedRoles,
    staleRoles,
    signoffs,
  };
}

export function evaluateRidePilotLaunchGate(input: {
  supply: RidePilotSupplyReadiness;
  uat: RidePilotUatSignoffEvaluation;
  requireLiveSupply?: boolean;
}): {
  ok: boolean;
  supplyReady: boolean;
  liveSupplyReady: boolean;
  uatSignedOff: boolean;
  blockers: string[];
  disclosure: string;
} {
  const requireLiveSupply = input?.requireLiveSupply === true;
  const supply = input?.supply;
  const uat = input?.uat;
  const blockers: string[] = [];
  if (!supply) blockers.push('SUPPLY_READINESS_MISSING');
  else blockers.push(...(supply.blockers ?? []));
  if (!uat) blockers.push('UAT_SIGNOFF_EVALUATION_MISSING');
  else blockers.push(...(uat.blockers ?? []));
  if (requireLiveSupply && supply && !supply.liveSupplyReady) blockers.push('LIVE_SUPPLY_REQUIRED');
  const unique = uniqueBlockers(blockers);
  const supplyReady = Boolean(supply?.ok);
  const liveSupplyReady = Boolean(supply?.liveSupplyReady);
  const uatSignedOff = Boolean(uat?.ok);
  return {
    ok: supplyReady && uatSignedOff && unique.length === 0 && (!requireLiveSupply || liveSupplyReady),
    supplyReady,
    liveSupplyReady,
    uatSignedOff,
    blockers: unique,
    disclosure:
      'Local pilot launch gate combines supply readiness + technical UAT sign-offs; external security/legal/finance/DPDP/state approvals remain separate OPEN gates.',
  };
}
