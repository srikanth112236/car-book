/**
 * Deep per-class operational rules shared by bookings, dispatch, handover
 * inspections and reports. Kept pure so the rules are easy to unit-test.
 */

export type MeterType = 'km' | 'hours';
export type CapacityMode = 'seats' | 'load' | 'none';

export interface AssetClassOpsProfile {
  code: string;
  meterType: MeterType;
  meterLabel: string;
  capacityMode: CapacityMode;
  capacityLabel: string;
  siteRequired: boolean;
  manifestRequired: boolean;
}

export const ASSET_CLASS_OPS: Record<string, AssetClassOpsProfile> = {
  car: {
    code: 'car',
    meterType: 'km',
    meterLabel: 'odometer reading',
    capacityMode: 'seats',
    capacityLabel: 'seats',
    siteRequired: false,
    manifestRequired: false,
  },
  bike: {
    code: 'bike',
    meterType: 'km',
    meterLabel: 'odometer reading',
    capacityMode: 'seats',
    capacityLabel: 'seats',
    siteRequired: false,
    manifestRequired: false,
  },
  threeWheeler: {
    code: 'threeWheeler',
    meterType: 'km',
    meterLabel: 'odometer reading',
    capacityMode: 'seats',
    capacityLabel: 'seats',
    siteRequired: false,
    manifestRequired: false,
  },
  tempo: {
    code: 'tempo',
    meterType: 'km',
    meterLabel: 'odometer reading',
    capacityMode: 'seats',
    capacityLabel: 'seats',
    siteRequired: false,
    manifestRequired: false,
  },
  bus: {
    code: 'bus',
    meterType: 'km',
    meterLabel: 'odometer reading',
    capacityMode: 'seats',
    capacityLabel: 'seats',
    siteRequired: false,
    manifestRequired: true,
  },
  truck: {
    code: 'truck',
    meterType: 'km',
    meterLabel: 'odometer reading',
    capacityMode: 'load',
    capacityLabel: 'tonnage',
    siteRequired: false,
    manifestRequired: false,
  },
  trailer: {
    code: 'trailer',
    meterType: 'km',
    meterLabel: 'odometer reading',
    capacityMode: 'load',
    capacityLabel: 'trailer capacity',
    siteRequired: false,
    manifestRequired: false,
  },
  jcb: {
    code: 'jcb',
    meterType: 'hours',
    meterLabel: 'engine hours',
    capacityMode: 'none',
    capacityLabel: 'capacity',
    siteRequired: true,
    manifestRequired: false,
  },
  crane: {
    code: 'crane',
    meterType: 'hours',
    meterLabel: 'engine hours',
    capacityMode: 'load',
    capacityLabel: 'lifting capacity',
    siteRequired: true,
    manifestRequired: false,
  },
  equipment: {
    code: 'equipment',
    meterType: 'hours',
    meterLabel: 'engine hours',
    capacityMode: 'none',
    capacityLabel: 'capacity',
    siteRequired: true,
    manifestRequired: false,
  },
};

export function opsProfile(assetClass?: string, vehicleMeterType?: string): AssetClassOpsProfile {
  const code = ASSET_CLASS_OPS[String(assetClass || 'car')]
    ? String(assetClass || 'car')
    : 'car';
  const base = ASSET_CLASS_OPS[code];
  // Hour-metered classes are always metered in hours; km classes only switch
  // when a vehicle explicitly records an engine-hour meter.
  const meterType: MeterType =
    base.meterType === 'hours' || vehicleMeterType === 'hours' ? 'hours' : 'km';
  return {
    ...base,
    meterType,
    meterLabel: meterType === 'hours' ? 'engine hours' : 'odometer reading',
  };
}

function toNum(value: any): number | null {
  if (value === undefined || value === null || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function firstNum(...values: any[]): number | null {
  for (const value of values) {
    const n = toNum(value);
    if (n !== null) return n;
  }
  return null;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

export function vehicleSeats(assetClass: string, vehicle: any): number | null {
  const attrs = vehicle?.attrs || {};
  const seats = firstNum(attrs.seats, vehicle?.seats);
  if (seats !== null && seats > 0) return seats;
  if (assetClass === 'bike') return 2;
  return null;
}

export function vehicleLoadCapacityT(assetClass: string, vehicle: any): number | null {
  const attrs = vehicle?.attrs || {};
  const kg = firstNum(attrs.payloadKg);
  const fromKg = kg !== null && kg > 0 ? kg / 1000 : null;
  const smallest = (...values: Array<number | null>) => {
    const present = values.filter((v): v is number => v !== null && v > 0);
    return present.length ? Math.min(...present) : null;
  };
  if (assetClass === 'truck') {
    // When a truck declares both tonnage and payloadKg, the binding limit is
    // the smaller of the two.
    return smallest(
      firstNum(attrs.tonnage),
      fromKg,
      firstNum(attrs.capacityT, attrs.liftingCapacityT),
    );
  }
  if (assetClass === 'trailer') {
    return firstNum(attrs.capacityT, attrs.tonnage, fromKg);
  }
  if (assetClass === 'crane') {
    return firstNum(attrs.liftingCapacityT, attrs.capacityT, attrs.tonnage);
  }
  return firstNum(attrs.tonnage, attrs.capacityT, attrs.liftingCapacityT, fromKg);
}

export function bookingLoadT(booking: any): number | null {
  const load = booking?.loadDetails || {};
  const trip = booking?.trip || {};
  const kgs = [
    firstNum(load.weightKg),
    firstNum(load.loadWeightKg),
    firstNum(trip.loadWeightKg),
    firstNum(trip.weightKg),
  ].filter((v): v is number => v !== null && v >= 0);
  const tonnes = [
    firstNum(load.weightT),
    firstNum(load.weightTonnes),
    firstNum(load.tonnage),
    firstNum(load.loadWeightT),
    firstNum(load.liftWeightT),
    firstNum(trip.loadWeightT),
    firstNum(trip.liftWeightT),
    firstNum(trip.weightT),
    firstNum(trip.tonnage),
  ].filter((v): v is number => v !== null && v >= 0);
  if (kgs.length) return round2(kgs[0] / 1000);
  if (tonnes.length) return round2(tonnes[0]);
  return null;
}

export interface VehicleFitResult {
  allowed: boolean;
  reasons: string[];
  details: {
    assetClass: string;
    meterType: MeterType;
    seats: number | null;
    passengers: number | null;
    manifestCount: number;
    capacityT: number | null;
    loadT: number | null;
  };
}

/**
 * Class-aware dispatch/assignment gate: the vehicle must be the same class,
 * carry the declared passengers/manifest and load, and cover project classes.
 */
export function evaluateVehicleFit(booking: any, vehicle: any): VehicleFitResult {
  const bookingClass = String(booking?.assetClass || 'car');
  const vehicleClass = String(vehicle?.assetClass || bookingClass);
  const profile = opsProfile(bookingClass, vehicle?.meterType);
  const reasons: string[] = [];

  const trip = booking?.trip || {};
  const manifestList = Array.isArray(booking?.manifest)
    ? booking.manifest
    : Array.isArray(trip?.manifest)
      ? trip.manifest
      : [];
  const manifestCount = manifestList.length;
  const declaredPassengers = firstNum(trip.passengers, trip.pax);
  const seats = profile.capacityMode === 'seats' ? vehicleSeats(bookingClass, vehicle) : null;
  const capacityT = profile.capacityMode === 'load'
    ? vehicleLoadCapacityT(bookingClass, vehicle)
    : null;
  const loadT = profile.capacityMode === 'load' ? bookingLoadT(booking) : null;

  if (vehicle?.assetClass && vehicleClass !== bookingClass) {
    reasons.push(
      `Selected vehicle is a ${vehicleClass}, but the booking is for ${bookingClass}`,
    );
  } else {
    if (profile.capacityMode === 'seats' && seats !== null) {
      if (declaredPassengers !== null && declaredPassengers > seats) {
        reasons.push(
          `Vehicle seats (${seats}) cannot carry ${declaredPassengers} passenger(s)`,
        );
      }
      if (manifestCount > seats) {
        reasons.push(
          `Passenger manifest (${manifestCount}) exceeds vehicle seats (${seats})`,
        );
      }
    }
    if (profile.capacityMode === 'load' && capacityT !== null && loadT !== null) {
      if (loadT > capacityT + 1e-9) {
        reasons.push(
          `Declared load (${loadT} T) exceeds vehicle ${profile.capacityLabel} (${capacityT} T)`,
        );
      }
    }
    if (profile.siteRequired) {
      const site =
        booking?.projectSiteId || trip.site || trip.siteName || trip.siteAddress;
      if (!site) reasons.push('Project site is required for this asset class');
    }
  }

  return {
    allowed: reasons.length === 0,
    reasons,
    details: {
      assetClass: bookingClass,
      meterType: profile.meterType,
      seats,
      passengers: declaredPassengers,
      manifestCount,
      capacityT,
      loadT,
    },
  };
}

export function normalizeMeterUnit(value: any): MeterType | null {
  const raw = String(value || '').trim().toLowerCase();
  if (!raw) return null;
  if (['km', 'kilometre', 'kilometer', 'kilometres', 'kilometers', 'odometer'].includes(raw)) {
    return 'km';
  }
  if (['hour', 'hours', 'hr', 'hrs', 'engine hours', 'engine_hours', 'enginehours'].includes(raw)) {
    return 'hours';
  }
  return null;
}

export interface MeterResolution {
  meterType: MeterType;
  reading: number | null;
  odometer?: number;
  error?: string;
}

/**
 * Resolve and validate a handover meter reading for the class/vehicle meter.
 * Rejects a wrong unit, negative readings, pickup rollback against the vehicle
 * record and return rollback against the approved pickup.
 */
export function resolveHandoverMeter(input: {
  meterType: MeterType;
  handoverType: 'pickup' | 'return' | 'kyc';
  meterUnit?: string;
  meterReading?: number | string;
  engineHours?: number | string;
  odometer?: number | string;
  checklist?: Record<string, any>;
  vehicleReading?: number | null;
  pickupReading?: number | null;
}): MeterResolution {
  const expectedBase: MeterType = input.meterType;
  const label = expectedBase === 'hours' ? 'engine hours' : 'odometer reading';
  const suppliedUnit = normalizeMeterUnit(input.meterUnit);
  if (String(input.meterUnit || '').trim() && suppliedUnit !== expectedBase) {
    return {
      meterType: expectedBase,
      reading: null,
      error: `This asset is metered in ${label}, not ${String(input.meterUnit)}`,
    };
  }

  const checklist = input.checklist || {};
  const reading =
    expectedBase === 'hours'
      ? firstNum(input.meterReading, input.engineHours, checklist.meterReading, checklist.odometerKm, input.odometer)
      : firstNum(input.meterReading, input.odometer, checklist.odometerKm, checklist.meterReading);
  if (reading !== null && reading < 0) {
    return {
      meterType: expectedBase,
      reading,
      error: `${label} cannot be negative`,
    };
  }
  if (input.handoverType === 'pickup' && reading !== null) {
    const current = toNum(input.vehicleReading);
    if (current !== null && current > 0 && reading < current) {
      return {
        meterType: expectedBase,
        reading,
        error: `Starting ${label} cannot be lower than the vehicle's recorded ${label} (${current})`,
      };
    }
  }
  if (input.handoverType === 'return' && reading !== null) {
    const start = toNum(input.pickupReading);
    if (start !== null && reading < start) {
      return {
        meterType: expectedBase,
        reading,
        error: `Ending ${label} cannot be lower than the starting ${label} (${start})`,
      };
    }
  }
  return {
    meterType: expectedBase,
    reading,
    ...(expectedBase === 'km' && reading !== null ? { odometer: reading } : {}),
  };
}

export interface UsageSettlement {
  meterType: MeterType;
  unit: MeterType;
  startReading: number;
  endReading: number;
  usedUnits: number;
  includedUnits: number | null;
  extraUnits: number;
  extraRate: number;
  extraAmount: number;
  basis: string;
  status: 'settled' | 'pending_review';
  computedAt: string;
}

/**
 * Post-trip usage from approved pickup/return meter readings. Extra units are
 * priced only when the booking carried explicit usage terms (package or rate
 * card); otherwise the usage is recorded without inventing a charge.
 */
export function computeUsageSettlement(input: {
  meterType: MeterType;
  startReading: number | null | undefined;
  endReading: number | null | undefined;
  usageTerms?: Record<string, any> | null;
  now?: Date;
}): UsageSettlement | null {
  const start = toNum(input.startReading);
  const end = toNum(input.endReading);
  if (start === null || end === null || start < 0 || end < start) return null;
  const terms = input.usageTerms || {};
  const meterType = input.meterType;
  let includedUnits: number | null = null;
  let extraRate = 0;
  if (meterType === 'km') {
    const includedKm = toNum(terms.includedKm);
    if (includedKm !== null) includedUnits = includedKm;
    else if (terms.unit === 'km') {
      const rateIncluded = toNum(terms.includedUnits);
      if (rateIncluded !== null && rateIncluded > 0) includedUnits = rateIncluded;
    }
    extraRate = toNum(terms.extraKmRate) ?? 0;
  } else {
    const includedHours = toNum(terms.includedHours);
    if (includedHours !== null) includedUnits = includedHours;
    else if (terms.unit === 'hour') {
      const rateIncluded = toNum(terms.includedUnits);
      if (rateIncluded !== null && rateIncluded > 0) includedUnits = rateIncluded;
    }
    extraRate = firstNum(terms.extraHourRate, terms.overtimeRate) ?? 0;
  }
  const usedUnits = round2(end - start);
  const extraUnits =
    includedUnits === null ? 0 : round2(Math.max(0, usedUnits - includedUnits));
  const extraAmount = round2(extraUnits * Math.max(0, extraRate));
  return {
    meterType,
    unit: meterType,
    startReading: round2(start),
    endReading: round2(end),
    usedUnits,
    includedUnits,
    extraUnits,
    extraRate,
    extraAmount,
    basis: String(terms.source || 'booking'),
    status: extraUnits > 0 ? 'pending_review' : 'settled',
    computedAt: (input.now || new Date()).toISOString(),
  };
}
