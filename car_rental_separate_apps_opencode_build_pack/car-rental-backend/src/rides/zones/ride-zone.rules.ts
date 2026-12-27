import { BadRequestException } from '@nestjs/common';
import {
  geoJsonContainsPoint,
  normalizeZonePincodes,
  normalizeZonePolygon,
  zonesOverlap,
  type GeoBbox,
} from '../../delivery/admin/zone-geometry';
import { RIDE_PAYMENT_MODES, RIDE_VEHICLE_CLASSES } from '../contracts/ride-domain';

/**
 * Pure Local Rides zone rules - Phase 1.1.
 *
 * All admin zone input is normalized/validated here so service + tests share
 * one contract. Geometry/pincode primitives are reused from the existing
 * delivery zone-geometry module (single source of validation).
 */
export const RIDE_ZONE_TIERS = ['tier_1', 'tier_2', 'tier_3'] as const;
export type RideZoneTier = (typeof RIDE_ZONE_TIERS)[number];

export const RIDE_ZONE_DEFAULT_MAX_ROAD_KM = 60;
export const RIDE_ZONE_MAX_ROAD_KM_LIMIT = 200;
export const RIDE_ZONE_DEFAULT_COMMISSION_RULE_REF = 'marginal_15_12_10_v1';
export const RIDE_ZONE_DEFAULT_TIMEZONE = 'Asia/Kolkata';

const HHMM_RE = /^([01][0-9]|2[0-3]):[0-5][0-9]$/;
const PERMIT_KEY_RE = /^[a-zA-Z][a-zA-Z0-9_.-]{0,39}$/;

export interface RideZoneScheduleWindow {
  allDay: boolean;
  start: string;
  end: string;
  timezone: string;
}

export interface RideCustomerFeeMatrixVehicleOverride {
  afterAssignBeforeArrivalPaise: number;
  arrivedPickupNoShowPaise: number;
}

export interface RideCustomerFeeMatrix {
  afterAssignBeforeArrivalPaise: number;
  arrivedPickupNoShowPaise: number;
  perVehicleClass: Partial<Record<string, RideCustomerFeeMatrixVehicleOverride>>;
}

export interface RideDriverPenaltyPolicy {
  postAcceptCancelPenaltyPaise: number;
  postAcceptCancelCooldownMinutes: number;
  noShowPenaltyPaise: number;
  noShowCooldownMinutes: number;
  appealWindowHours: number;
  exemptReasonCodes: string[];
}

export interface RideZoneCancellationPolicy {
  freeWindowMinutes: number;
  freeIfDriverNotMovedMinutes: number;
  customerFeePaise: number;
  driverPenaltyPaise: number;
  noShowFeePaise: number;
  wrongWayWaiverEnabled: boolean;
  wrongWayHeadingThresholdDegrees: number;
  wrongWayMinSpeedKmh: number;
  customerFeeMatrix: RideCustomerFeeMatrix;
  driverPenaltyPolicy: RideDriverPenaltyPolicy;
}

export interface RideZoneSupplyThresholds {
  minOnlineRiders: number;
  minVerifiedVehicles: number;
  minRidersPerPincode: number;
  minVerifiedVehiclesPerPincode: number;
}

export const RIDE_ZONE_DEFAULT_SCHEDULE: RideZoneScheduleWindow = {
  allDay: true,
  start: '00:00',
  end: '23:59',
  timezone: RIDE_ZONE_DEFAULT_TIMEZONE,
};

export const RIDE_ZONE_DEFAULT_DRIVER_PENALTY_POLICY: RideDriverPenaltyPolicy = {
  postAcceptCancelPenaltyPaise: 0,
  postAcceptCancelCooldownMinutes: 0,
  noShowPenaltyPaise: 0,
  noShowCooldownMinutes: 0,
  appealWindowHours: 48,
  exemptReasonCodes: [],
};

export const RIDE_ZONE_DEFAULT_CANCELLATION_POLICY: RideZoneCancellationPolicy = {
  freeWindowMinutes: 3,
  freeIfDriverNotMovedMinutes: 3,
  customerFeePaise: 0,
  driverPenaltyPaise: 0,
  noShowFeePaise: 0,
  wrongWayWaiverEnabled: true,
  wrongWayHeadingThresholdDegrees: 120,
  wrongWayMinSpeedKmh: 5,
  customerFeeMatrix: {
    afterAssignBeforeArrivalPaise: 0,
    arrivedPickupNoShowPaise: 0,
    perVehicleClass: {},
  },
  driverPenaltyPolicy: { ...RIDE_ZONE_DEFAULT_DRIVER_PENALTY_POLICY, exemptReasonCodes: [] },
};

export const RIDE_ZONE_DEFAULT_SUPPLY_THRESHOLDS: RideZoneSupplyThresholds = {
  minOnlineRiders: 0,
  minVerifiedVehicles: 0,
  minRidersPerPincode: 0,
  minVerifiedVehiclesPerPincode: 0,
};

const SCHEDULE_KEYS = new Set(['allDay', 'start', 'end', 'timezone']);
const CANCELLATION_KEYS = new Set([
  'freeWindowMinutes',
  'freeIfDriverNotMovedMinutes',
  'customerFeePaise',
  'driverPenaltyPaise',
  'noShowFeePaise',
  'wrongWayWaiverEnabled',
  'wrongWayHeadingThresholdDegrees',
  'wrongWayMinSpeedKmh',
  'customerFeeMatrix',
  'driverPenaltyPolicy',
]);
const CUSTOMER_FEE_MATRIX_KEYS = new Set([
  'afterAssignBeforeArrivalPaise',
  'arrivedPickupNoShowPaise',
  'perVehicleClass',
]);
const CUSTOMER_FEE_CLASS_KEYS = new Set([
  'afterAssignBeforeArrivalPaise',
  'arrivedPickupNoShowPaise',
]);
const DRIVER_PENALTY_POLICY_KEYS = new Set([
  'postAcceptCancelPenaltyPaise',
  'postAcceptCancelCooldownMinutes',
  'noShowPenaltyPaise',
  'noShowCooldownMinutes',
  'appealWindowHours',
  'exemptReasonCodes',
]);
const SUPPLY_KEYS = new Set([
  'minOnlineRiders',
  'minVerifiedVehicles',
  'minRidersPerPincode',
  'minVerifiedVehiclesPerPincode',
]);

function isPlainObject(value: unknown): value is Record<string, any> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function rejectUnknownKeys(input: Record<string, any>, allowed: Set<string>, label: string): void {
  for (const key of Object.keys(input)) {
    if (!allowed.has(key)) throw new BadRequestException(`${label} has unknown field '${key}'`);
  }
}

function boundedNumber(value: unknown, label: string, min: number, max: number, integer = false): number {
  const num = Number(value);
  if (!Number.isFinite(num) || num < min || num > max || (integer && !Number.isInteger(num))) {
    throw new BadRequestException(`${label} must be ${integer ? 'an integer ' : ''}between ${min} and ${max}`);
  }
  return num;
}

function normalizeHHmm(value: unknown, label: string): string {
  const text = String(value ?? '').trim();
  if (!HHMM_RE.test(text)) throw new BadRequestException(`${label} must be HH:mm (24-hour)`);
  return text;
}

export function normalizeRideZoneTier(value: unknown): RideZoneTier {
  const tier = String(value ?? '').trim().toLowerCase();
  if (!(RIDE_ZONE_TIERS as readonly string[]).includes(tier)) {
    throw new BadRequestException(`tier must be one of ${RIDE_ZONE_TIERS.join(', ')}`);
  }
  return tier as RideZoneTier;
}

export function normalizeRideZonePincodes(values: unknown): string[] {
  return normalizeZonePincodes(values);
}

export function normalizeRideZonePolygon(input: unknown): { polygonGeoJson: Record<string, unknown>; bbox: GeoBbox } | null {
  return normalizeZonePolygon(input);
}

export function normalizeRideZoneClasses(input: unknown, fallback: string[] = ['BIKE', 'AUTO']): string[] {
  if (input === undefined) return [...fallback];
  if (!Array.isArray(input)) throw new BadRequestException('enabledVehicleClasses must be an array');
  const out = new Set<string>();
  for (const raw of input) {
    const value = String(raw ?? '').trim().toUpperCase();
    if (!(RIDE_VEHICLE_CLASSES as readonly string[]).includes(value)) {
      throw new BadRequestException(`Unknown vehicle class '${raw}' (allowed: ${RIDE_VEHICLE_CLASSES.join(', ')})`);
    }
    out.add(value);
  }
  if (out.size === 0) throw new BadRequestException('enabledVehicleClasses must contain at least one vehicle class');
  return [...out];
}

export function normalizeRideZonePaymentMethods(input: unknown, fallback: string[] = ['online']): string[] {
  if (input === undefined) return [...fallback];
  if (!Array.isArray(input)) throw new BadRequestException('paymentMethods must be an array');
  const out = new Set<string>();
  for (const raw of input) {
    const value = String(raw ?? '').trim().toLowerCase();
    if (!(RIDE_PAYMENT_MODES as readonly string[]).includes(value)) {
      throw new BadRequestException(`Unknown payment method '${raw}' (allowed: ${RIDE_PAYMENT_MODES.join(', ')})`);
    }
    out.add(value);
  }
  if (out.size === 0) throw new BadRequestException('paymentMethods must contain at least one payment mode');
  return [...out];
}

export function normalizeRideZoneMaxRoadKm(value: unknown): number {
  if (value === undefined || value === null || value === '') return RIDE_ZONE_DEFAULT_MAX_ROAD_KM;
  return boundedNumber(value, 'maxRoadKm', 1, RIDE_ZONE_MAX_ROAD_KM_LIMIT, false);
}

export function normalizeRideZoneCommissionRuleRef(value: unknown): string {
  if (value === undefined || value === null || String(value).trim() === '') {
    return RIDE_ZONE_DEFAULT_COMMISSION_RULE_REF;
  }
  const ref = String(value).trim();
  if (ref.length > 120) throw new BadRequestException('commissionRuleRef must be 120 characters or fewer');
  return ref;
}

export function normalizeRideZoneSchedule(input: unknown, label: string): RideZoneScheduleWindow {
  if (input === undefined || input === null) return { ...RIDE_ZONE_DEFAULT_SCHEDULE };
  if (!isPlainObject(input)) throw new BadRequestException(`${label} must be an object`);
  rejectUnknownKeys(input, SCHEDULE_KEYS, label);
  const allDay = input.allDay === true;
  const timezoneRaw = input.timezone === undefined ? RIDE_ZONE_DEFAULT_TIMEZONE : String(input.timezone).trim();
  if (!timezoneRaw || timezoneRaw.length > 60) throw new BadRequestException(`${label}.timezone must be 1-60 characters`);
  if (allDay) {
    return {
      allDay: true,
      start: input.start === undefined ? RIDE_ZONE_DEFAULT_SCHEDULE.start : normalizeHHmm(input.start, `${label}.start`),
      end: input.end === undefined ? RIDE_ZONE_DEFAULT_SCHEDULE.end : normalizeHHmm(input.end, `${label}.end`),
      timezone: timezoneRaw,
    };
  }
  if (input.start === undefined || input.end === undefined) {
    throw new BadRequestException(`${label}.start and ${label}.end are required unless allDay=true`);
  }
  const start = normalizeHHmm(input.start, `${label}.start`);
  const end = normalizeHHmm(input.end, `${label}.end`);
  if (start === end) throw new BadRequestException(`${label}.start and ${label}.end must differ`);
  return { allDay: false, start, end, timezone: timezoneRaw };
}

export function normalizeRideZonePermitFlags(input: unknown): Record<string, boolean> {
  if (input === undefined || input === null) return {};
  if (!isPlainObject(input)) throw new BadRequestException('permitFlags must be an object of boolean flags');
  const entries = Object.entries(input);
  if (entries.length > 30) throw new BadRequestException('permitFlags cannot exceed 30 entries');
  const out: Record<string, boolean> = {};
  for (const [key, value] of entries) {
    if (!PERMIT_KEY_RE.test(key)) throw new BadRequestException(`permitFlags key '${key}' is invalid`);
    if (typeof value !== 'boolean') throw new BadRequestException(`permitFlags.${key} must be a boolean`);
    out[key] = value;
  }
  return out;
}

function normalizeRideDriverPenaltyPolicy(input: unknown): RideDriverPenaltyPolicy {
  const out: RideDriverPenaltyPolicy = {
    ...RIDE_ZONE_DEFAULT_DRIVER_PENALTY_POLICY,
    exemptReasonCodes: [],
  };
  if (input === undefined || input === null) return out;
  if (!isPlainObject(input)) throw new BadRequestException('cancellationPolicy.driverPenaltyPolicy must be an object');
  rejectUnknownKeys(input, DRIVER_PENALTY_POLICY_KEYS, 'cancellationPolicy.driverPenaltyPolicy');
  if (input.postAcceptCancelPenaltyPaise !== undefined) {
    out.postAcceptCancelPenaltyPaise = boundedNumber(
      input.postAcceptCancelPenaltyPaise,
      'cancellationPolicy.driverPenaltyPolicy.postAcceptCancelPenaltyPaise',
      0,
      10_000_000,
      true,
    );
  }
  if (input.postAcceptCancelCooldownMinutes !== undefined) {
    out.postAcceptCancelCooldownMinutes = boundedNumber(
      input.postAcceptCancelCooldownMinutes,
      'cancellationPolicy.driverPenaltyPolicy.postAcceptCancelCooldownMinutes',
      0,
      10_080,
      true,
    );
  }
  if (input.noShowPenaltyPaise !== undefined) {
    out.noShowPenaltyPaise = boundedNumber(
      input.noShowPenaltyPaise,
      'cancellationPolicy.driverPenaltyPolicy.noShowPenaltyPaise',
      0,
      10_000_000,
      true,
    );
  }
  if (input.noShowCooldownMinutes !== undefined) {
    out.noShowCooldownMinutes = boundedNumber(
      input.noShowCooldownMinutes,
      'cancellationPolicy.driverPenaltyPolicy.noShowCooldownMinutes',
      0,
      10_080,
      true,
    );
  }
  if (input.appealWindowHours !== undefined) {
    out.appealWindowHours = boundedNumber(
      input.appealWindowHours,
      'cancellationPolicy.driverPenaltyPolicy.appealWindowHours',
      1,
      168,
      true,
    );
  }
  if (input.exemptReasonCodes !== undefined) {
    if (!Array.isArray(input.exemptReasonCodes)) {
      throw new BadRequestException(
        'cancellationPolicy.driverPenaltyPolicy.exemptReasonCodes must be an array',
      );
    }
    if (input.exemptReasonCodes.length > 30) {
      throw new BadRequestException(
        'cancellationPolicy.driverPenaltyPolicy.exemptReasonCodes cannot exceed 30 entries',
      );
    }
    const seen = new Set<string>();
    for (const raw of input.exemptReasonCodes) {
      if (typeof raw !== 'string') {
        throw new BadRequestException(
          'cancellationPolicy.driverPenaltyPolicy.exemptReasonCodes must contain strings',
        );
      }
      const code = raw.trim().toLowerCase();
      if (!code || code.length > 64) {
        throw new BadRequestException(
          'cancellationPolicy.driverPenaltyPolicy.exemptReasonCodes entries must be 1-64 characters',
        );
      }
      if (!seen.has(code)) {
        seen.add(code);
        out.exemptReasonCodes.push(code);
      }
    }
  }
  return out;
}

export function normalizeRideCustomerFeeMatrix(
  input: unknown,
  fallback: { customerFeePaise: number; noShowFeePaise: number },
): RideCustomerFeeMatrix {
  const legacyAfter = fallback.customerFeePaise;
  const legacyNoShow = fallback.noShowFeePaise > 0 ? fallback.noShowFeePaise : fallback.customerFeePaise;
  const out: RideCustomerFeeMatrix = {
    afterAssignBeforeArrivalPaise: legacyAfter,
    arrivedPickupNoShowPaise: legacyNoShow,
    perVehicleClass: {},
  };
  if (input === undefined || input === null) return out;
  if (!isPlainObject(input)) throw new BadRequestException('cancellationPolicy.customerFeeMatrix must be an object');
  rejectUnknownKeys(input, CUSTOMER_FEE_MATRIX_KEYS, 'cancellationPolicy.customerFeeMatrix');
  if (input.afterAssignBeforeArrivalPaise !== undefined) {
    out.afterAssignBeforeArrivalPaise = boundedNumber(
      input.afterAssignBeforeArrivalPaise,
      'cancellationPolicy.customerFeeMatrix.afterAssignBeforeArrivalPaise',
      0,
      10_000_000,
      true,
    );
  }
  if (input.arrivedPickupNoShowPaise !== undefined) {
    out.arrivedPickupNoShowPaise = boundedNumber(
      input.arrivedPickupNoShowPaise,
      'cancellationPolicy.customerFeeMatrix.arrivedPickupNoShowPaise',
      0,
      10_000_000,
      true,
    );
  }
  if (input.perVehicleClass !== undefined && input.perVehicleClass !== null) {
    if (!isPlainObject(input.perVehicleClass)) {
      throw new BadRequestException(
        'cancellationPolicy.customerFeeMatrix.perVehicleClass must be an object',
      );
    }
    for (const [rawClass, rawOverride] of Object.entries(input.perVehicleClass)) {
      const vehicleClass = String(rawClass ?? '').trim().toUpperCase();
      if (!(RIDE_VEHICLE_CLASSES as readonly string[]).includes(vehicleClass)) {
        throw new BadRequestException(
          `cancellationPolicy.customerFeeMatrix.perVehicleClass has unknown vehicle class '${rawClass}'`,
        );
      }
      if (!isPlainObject(rawOverride)) {
        throw new BadRequestException(
          `cancellationPolicy.customerFeeMatrix.perVehicleClass.${vehicleClass} must be an object`,
        );
      }
      rejectUnknownKeys(
        rawOverride,
        CUSTOMER_FEE_CLASS_KEYS,
        `cancellationPolicy.customerFeeMatrix.perVehicleClass.${vehicleClass}`,
      );
      out.perVehicleClass[vehicleClass] = {
        afterAssignBeforeArrivalPaise:
          rawOverride.afterAssignBeforeArrivalPaise !== undefined
            ? boundedNumber(
                rawOverride.afterAssignBeforeArrivalPaise,
                `cancellationPolicy.customerFeeMatrix.perVehicleClass.${vehicleClass}.afterAssignBeforeArrivalPaise`,
                0,
                10_000_000,
                true,
              )
            : out.afterAssignBeforeArrivalPaise,
        arrivedPickupNoShowPaise:
          rawOverride.arrivedPickupNoShowPaise !== undefined
            ? boundedNumber(
                rawOverride.arrivedPickupNoShowPaise,
                `cancellationPolicy.customerFeeMatrix.perVehicleClass.${vehicleClass}.arrivedPickupNoShowPaise`,
                0,
                10_000_000,
                true,
              )
            : out.arrivedPickupNoShowPaise,
      };
    }
  }
  return out;
}

export function normalizeRideZoneCancellationPolicy(input: unknown): RideZoneCancellationPolicy {
  if (input === undefined || input === null) {
    return {
      ...RIDE_ZONE_DEFAULT_CANCELLATION_POLICY,
      customerFeeMatrix: {
        ...RIDE_ZONE_DEFAULT_CANCELLATION_POLICY.customerFeeMatrix,
        perVehicleClass: {},
      },
      driverPenaltyPolicy: {
        ...RIDE_ZONE_DEFAULT_CANCELLATION_POLICY.driverPenaltyPolicy,
        exemptReasonCodes: [],
      },
    };
  }
  if (!isPlainObject(input)) throw new BadRequestException('cancellationPolicy must be an object');
  rejectUnknownKeys(input, CANCELLATION_KEYS, 'cancellationPolicy');
  const out: RideZoneCancellationPolicy = {
    ...RIDE_ZONE_DEFAULT_CANCELLATION_POLICY,
    customerFeeMatrix: {
      ...RIDE_ZONE_DEFAULT_CANCELLATION_POLICY.customerFeeMatrix,
      perVehicleClass: {},
    },
    driverPenaltyPolicy: {
      ...RIDE_ZONE_DEFAULT_CANCELLATION_POLICY.driverPenaltyPolicy,
      exemptReasonCodes: [],
    },
  };
  if (input.freeWindowMinutes !== undefined) {
    out.freeWindowMinutes = boundedNumber(input.freeWindowMinutes, 'cancellationPolicy.freeWindowMinutes', 0, 240, true);
  }
  if (input.freeIfDriverNotMovedMinutes !== undefined) {
    out.freeIfDriverNotMovedMinutes = boundedNumber(
      input.freeIfDriverNotMovedMinutes,
      'cancellationPolicy.freeIfDriverNotMovedMinutes',
      0,
      240,
      true,
    );
  }
  const moneyFields: Array<[keyof Pick<RideZoneCancellationPolicy, 'customerFeePaise' | 'driverPenaltyPaise' | 'noShowFeePaise'>, string]> = [
    ['customerFeePaise', 'cancellationPolicy.customerFeePaise'],
    ['driverPenaltyPaise', 'cancellationPolicy.driverPenaltyPaise'],
    ['noShowFeePaise', 'cancellationPolicy.noShowFeePaise'],
  ];
  for (const [field, label] of moneyFields) {
    if (input[field] !== undefined) {
      out[field] = boundedNumber(input[field], label, 0, 10_000_000, true);
    }
  }
  if (input.wrongWayWaiverEnabled !== undefined) {
    if (typeof input.wrongWayWaiverEnabled !== 'boolean') {
      throw new BadRequestException('cancellationPolicy.wrongWayWaiverEnabled must be a boolean');
    }
    out.wrongWayWaiverEnabled = input.wrongWayWaiverEnabled;
  }
  if (input.wrongWayHeadingThresholdDegrees !== undefined) {
    out.wrongWayHeadingThresholdDegrees = boundedNumber(
      input.wrongWayHeadingThresholdDegrees,
      'cancellationPolicy.wrongWayHeadingThresholdDegrees',
      60,
      180,
      true,
    );
  }
  if (input.wrongWayMinSpeedKmh !== undefined) {
    out.wrongWayMinSpeedKmh = boundedNumber(
      input.wrongWayMinSpeedKmh,
      'cancellationPolicy.wrongWayMinSpeedKmh',
      0,
      200,
      false,
    );
  }
  out.customerFeeMatrix = normalizeRideCustomerFeeMatrix(input.customerFeeMatrix, {
    customerFeePaise: out.customerFeePaise,
    noShowFeePaise: out.noShowFeePaise,
  });
  out.driverPenaltyPolicy = normalizeRideDriverPenaltyPolicy(input.driverPenaltyPolicy);
  return out;
}

export function normalizeRideZoneSupplyThresholds(input: unknown): RideZoneSupplyThresholds {
  if (input === undefined || input === null) return { ...RIDE_ZONE_DEFAULT_SUPPLY_THRESHOLDS };
  if (!isPlainObject(input)) throw new BadRequestException('minimumSupply must be an object');
  rejectUnknownKeys(input, SUPPLY_KEYS, 'minimumSupply');
  const out: RideZoneSupplyThresholds = { ...RIDE_ZONE_DEFAULT_SUPPLY_THRESHOLDS };
  for (const key of SUPPLY_KEYS) {
    const field = key as keyof RideZoneSupplyThresholds;
    if (input[field] !== undefined) {
      out[field] = boundedNumber(input[field], `minimumSupply.${field}`, 0, 1_000_000, true);
    }
  }
  return out;
}

export interface RideZoneLocation {
  pincode?: string;
  lat?: number;
  lng?: number;
}

/**
 * Coverage check used by serviceability: a pincode must be listed in the zone;
 * if coordinates are supplied and the zone has a polygon, the point must also
 * fall inside the polygon. Coordinates without a polygon (and without a pincode)
 * cannot be verified and are treated as not covered (no fabricated coverage).
 */
export function zoneCoversLocation(zone: any, location: RideZoneLocation): boolean {
  const hasPincode = location.pincode !== undefined && location.pincode !== null && String(location.pincode).trim() !== '';
  const hasCoords = typeof location.lat === 'number' && typeof location.lng === 'number';
  if (!hasPincode && !hasCoords) return false;
  if (hasPincode) {
    const pincode = String(location.pincode).trim();
    if (!Array.isArray(zone?.pincodes) || !zone.pincodes.includes(pincode)) return false;
  }
  if (hasCoords) {
    if (zone?.polygonGeoJson) {
      if (!geoJsonContainsPoint(zone.polygonGeoJson, { lat: location.lat as number, lng: location.lng as number })) {
        return false;
      }
    } else if (!hasPincode) {
      return false;
    }
  }
  return true;
}

export const RIDE_ZONE_RESOLUTION_REASONS = {
  pickupOutsideZone: 'PICKUP_OUTSIDE_ZONE',
  dropOutsideZone: 'DROP_OUTSIDE_ZONE',
  differentZones: 'DIFFERENT_ZONES',
} as const;
export type RideZoneResolutionReason =
  (typeof RIDE_ZONE_RESOLUTION_REASONS)[keyof typeof RIDE_ZONE_RESOLUTION_REASONS];

export const RIDE_SERVICEABILITY_REASONS = {
  ...RIDE_ZONE_RESOLUTION_REASONS,
  outsideServiceHours: 'OUTSIDE_SERVICE_HOURS',
  vehicleClassNotEnabled: 'VEHICLE_CLASS_NOT_ENABLED',
  routingUnavailable: 'ROUTING_UNAVAILABLE',
  maxRoadKmExceeded: 'MAX_ROAD_KM_EXCEEDED',
} as const;

/**
 * Evaluate whether a zone's configured `serviceHours` window is open at `now`.
 * Uses fixed IST (UTC+05:30) for `Asia/Kolkata` and supports overnight wrap.
 * Zones with missing schedule or `allDay: true` are always open.
 */
export function isRideZoneOpenAt(
  serviceHours: Partial<RideZoneScheduleWindow> | Record<string, any> | null | undefined,
  now: Date = new Date(),
): boolean {
  if (!serviceHours || typeof serviceHours !== 'object') return true;
  if (serviceHours.allDay !== false) return true;
  const startText = String(serviceHours.start ?? '').trim();
  const endText = String(serviceHours.end ?? '').trim();
  if (!HHMM_RE.test(startText) || !HHMM_RE.test(endText)) return true;
  const [sh, sm] = startText.split(':').map(Number);
  const [eh, em] = endText.split(':').map(Number);
  const startMin = sh * 60 + sm;
  const endMin = eh * 60 + em;
  if (startMin === endMin) return true;
  const utcMinutes = now.getUTCHours() * 60 + now.getUTCMinutes();
  const istMinutes = (utcMinutes + 330) % 1440;
  return startMin < endMin
    ? istMinutes >= startMin && istMinutes < endMin
    : istMinutes >= startMin || istMinutes < endMin;
}

export interface RideZoneResolutionSuccess<T> {
  ok: true;
  zone: T;
  pickupZone: T;
  dropZone: T;
}

export interface RideZoneResolutionFailure<T> {
  ok: false;
  reasonCode: RideZoneResolutionReason;
  pickupZone?: T;
  dropZone?: T;
}

export type RideZoneResolution<T> = RideZoneResolutionSuccess<T> | RideZoneResolutionFailure<T>;

export function isRideZoneResolutionFailure<T>(
  resolution: RideZoneResolution<T>,
): resolution is RideZoneResolutionFailure<T> {
  return resolution.ok === false;
}

/**
 * Resolve one active zone covering BOTH pickup and drop (local rides are
 * zone-local). Fails clearly with PICKUP_OUTSIDE_ZONE / DROP_OUTSIDE_ZONE /
 * DIFFERENT_ZONES (pickup and drop are each in active zones of the same
 * company but not the same zone).
 */
export function resolveRideZoneForLocations<T extends Record<string, any>>(
  zones: T[],
  pickup: RideZoneLocation,
  drop: RideZoneLocation,
): RideZoneResolution<T> {
  const active = (zones ?? [])
    .filter((zone) => zone && zone.active !== false)
    .sort(
      (a, b) =>
        String(a.zoneId ?? '').localeCompare(String(b.zoneId ?? '')) ||
        String(a.companyId ?? '').localeCompare(String(b.companyId ?? '')),
    );
  const pickupMatches = active.filter((zone) => zoneCoversLocation(zone, pickup));
  if (pickupMatches.length === 0) {
    return { ok: false, reasonCode: RIDE_ZONE_RESOLUTION_REASONS.pickupOutsideZone };
  }
  for (const pickupZone of pickupMatches) {
    if (zoneCoversLocation(pickupZone, drop)) {
      return { ok: true, zone: pickupZone, pickupZone, dropZone: pickupZone };
    }
  }
  const pickupZone = pickupMatches[0];
  const dropZoneOther = active.find(
    (zone) =>
      String(zone.companyId ?? '') === String(pickupZone.companyId ?? '') && zoneCoversLocation(zone, drop),
  );
  if (dropZoneOther) {
    return {
      ok: false,
      reasonCode: RIDE_ZONE_RESOLUTION_REASONS.differentZones,
      pickupZone,
      dropZone: dropZoneOther,
    };
  }
  return { ok: false, reasonCode: RIDE_ZONE_RESOLUTION_REASONS.dropOutsideZone, pickupZone };
}

/** Find one active zone covering both pickup and drop (same zone). */
export function findServiceableRideZone<T extends Record<string, any>>(
  zones: T[],
  pickup: RideZoneLocation,
  drop: RideZoneLocation,
): T | null {
  const resolved = resolveRideZoneForLocations(zones, pickup, drop);
  return resolved.ok ? resolved.zone : null;
}

export function rideZonesOverlap(
  a: { zoneId?: string; pincodes: string[]; polygonGeoJson?: any; bbox?: any },
  b: { zoneId?: string; pincodes: string[]; polygonGeoJson?: any; bbox?: any },
): { overlap: boolean; reason?: string } {
  return zonesOverlap(a as any, b as any);
}

/** Great-circle distance in km rounded to 2 decimals (explicitly approximate, never road distance). */
export function haversineKm(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const earthKm = 6371;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const lat1 = toRad(a.lat);
  const lat2 = toRad(b.lat);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) ** 2;
  const km = 2 * earthKm * Math.asin(Math.min(1, Math.sqrt(h)));
  return Math.round(km * 100) / 100;
}
