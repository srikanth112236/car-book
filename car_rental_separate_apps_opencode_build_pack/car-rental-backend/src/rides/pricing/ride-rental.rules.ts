import { BadRequestException } from '@nestjs/common';

export const RIDE_TYPES = ['standard', 'rental'] as const;
export type RideType = (typeof RIDE_TYPES)[number];

export const RIDE_RENTAL_PACKAGE_CODES = [
  '1H_10KM',
  '2H_20KM',
  '4H_40KM',
  '6H_60KM',
] as const;
export type RideRentalPackageCode = (typeof RIDE_RENTAL_PACKAGE_CODES)[number];

export const RIDE_RENTAL_ALLOWED_CLASSES = [
  'AUTO',
  'E_AUTO',
  'CAB_ECONOMY',
  'CAB_MINI',
  'CAB_PRIME',
  'CAB_SUV',
] as const;

export interface RideRentalPackageDef {
  code: RideRentalPackageCode;
  label: string;
  includedHours: number;
  includedMinutes: number;
  includedKm: number;
}

export const RIDE_RENTAL_PACKAGES: Record<RideRentalPackageCode, RideRentalPackageDef> = {
  '1H_10KM': {
    code: '1H_10KM',
    label: '1 hr / 10 km',
    includedHours: 1,
    includedMinutes: 60,
    includedKm: 10,
  },
  '2H_20KM': {
    code: '2H_20KM',
    label: '2 hr / 20 km',
    includedHours: 2,
    includedMinutes: 120,
    includedKm: 20,
  },
  '4H_40KM': {
    code: '4H_40KM',
    label: '4 hr / 40 km',
    includedHours: 4,
    includedMinutes: 240,
    includedKm: 40,
  },
  '6H_60KM': {
    code: '6H_60KM',
    label: '6 hr / 60 km',
    includedHours: 6,
    includedMinutes: 360,
    includedKm: 60,
  },
};

export interface RentalRateEntry {
  baseHourlyPaise: number;
  extraKmPaise: number;
  extraMinPaise: number;
}

/** Hourly base rates and overage fees per allowed vehicle class (integer paise). */
const RENTAL_CLASS_RATES: Record<string, RentalRateEntry> = {
  AUTO: { baseHourlyPaise: 14900, extraKmPaise: 1200, extraMinPaise: 200 },
  E_AUTO: { baseHourlyPaise: 13900, extraKmPaise: 1100, extraMinPaise: 200 },
  CAB_ECONOMY: { baseHourlyPaise: 24900, extraKmPaise: 1500, extraMinPaise: 300 },
  CAB_MINI: { baseHourlyPaise: 27900, extraKmPaise: 1600, extraMinPaise: 300 },
  CAB_PRIME: { baseHourlyPaise: 34900, extraKmPaise: 1900, extraMinPaise: 400 },
  CAB_SUV: { baseHourlyPaise: 44900, extraKmPaise: 2200, extraMinPaise: 500 },
};

/** Volume discount in basis points for longer rental packages. */
const PACKAGE_DISCOUNT_BPS: Record<RideRentalPackageCode, number> = {
  '1H_10KM': 0,
  '2H_20KM': 500,
  '4H_40KM': 1000,
  '6H_60KM': 1500,
};

export function normalizeRideType(raw: unknown): RideType {
  if (raw === undefined || raw === null || String(raw).trim() === '') return 'standard';
  const value = String(raw).trim().toLowerCase();
  if ((RIDE_TYPES as readonly string[]).includes(value)) return value as RideType;
  throw new BadRequestException(`rideType must be one of ${RIDE_TYPES.join(', ')}`);
}

export function normalizeRentalPackageCode(raw: unknown): RideRentalPackageCode {
  const value = String(raw ?? '').trim().toUpperCase();
  if ((RIDE_RENTAL_PACKAGE_CODES as readonly string[]).includes(value)) {
    return value as RideRentalPackageCode;
  }
  throw new BadRequestException(
    `rentalPackageCode must be one of ${RIDE_RENTAL_PACKAGE_CODES.join(', ')}`,
  );
}

export function getRentalPackage(code: RideRentalPackageCode): RideRentalPackageDef {
  return RIDE_RENTAL_PACKAGES[code];
}

export function getRentalRateForClass(vehicleClass: string): RentalRateEntry {
  const upper = String(vehicleClass ?? '').trim().toUpperCase();
  const entry = RENTAL_CLASS_RATES[upper];
  if (!entry) {
    throw new BadRequestException(
      `Hourly rentals are only available for ${RIDE_RENTAL_ALLOWED_CLASSES.join(', ')}`,
    );
  }
  return entry;
}

export interface RentalSnapshot {
  packageCode: RideRentalPackageCode;
  label: string;
  includedHours: number;
  includedMinutes: number;
  includedKm: number;
  basePackagePaise: number;
  extraKmPaise: number;
  extraMinPaise: number;
}

export interface CalculateRentalPackageFareInput {
  packageCode: RideRentalPackageCode;
  vehicleClass: string;
  platformFeePaise?: number;
  platformFeeWaived?: boolean;
  taxPct?: number;
}

export interface CalculateRentalPackageFareResult {
  snapshot: RentalSnapshot;
  fare: {
    baseFarePaise: number;
    distanceFarePaise: number;
    timeFarePaise: number;
    nightFarePaise: number;
    waitingFarePaise: number;
    pickupCompensationPaise: number;
    extraStopFarePaise: number;
    fareSubtotalPaise: number;
    platformFeePaise: number;
    platformFeeChargePaise: number;
    taxPaise: number;
    passThroughPaise: number;
    totalChargePaise: number;
    currency: 'INR';
  };
  commissionBasePaise: number;
  applied: {
    rideType: 'rental';
    packageCode: RideRentalPackageCode;
    includedHours: number;
    includedKm: number;
    discountBps: number;
    platformFeeWaived: boolean;
    taxPct: number;
  };
}

export function calculateRentalPackageFare(
  input: CalculateRentalPackageFareInput,
): CalculateRentalPackageFareResult {
  const pkg = getRentalPackage(input.packageCode);
  const rate = getRentalRateForClass(input.vehicleClass);
  const discountBps = PACKAGE_DISCOUNT_BPS[input.packageCode] ?? 0;

  const grossBasePaise = rate.baseHourlyPaise * pkg.includedHours;
  const basePackagePaise = Math.round((grossBasePaise * (10000 - discountBps)) / 10000);
  const platformFeePaise = Math.max(0, Math.trunc(Number(input.platformFeePaise ?? 300)));
  const platformFeeWaived = input.platformFeeWaived === true;
  const platformFeeChargePaise = platformFeeWaived ? 0 : platformFeePaise;
  const taxPct = Math.max(0, Number(input.taxPct ?? 0));
  const taxPaise = Math.round(((basePackagePaise + platformFeeChargePaise) * taxPct) / 100);
  const totalChargePaise = basePackagePaise + platformFeeChargePaise + taxPaise;

  return {
    snapshot: {
      packageCode: pkg.code,
      label: pkg.label,
      includedHours: pkg.includedHours,
      includedMinutes: pkg.includedMinutes,
      includedKm: pkg.includedKm,
      basePackagePaise,
      extraKmPaise: rate.extraKmPaise,
      extraMinPaise: rate.extraMinPaise,
    },
    fare: {
      baseFarePaise: basePackagePaise,
      distanceFarePaise: 0,
      timeFarePaise: 0,
      nightFarePaise: 0,
      waitingFarePaise: 0,
      pickupCompensationPaise: 0,
      extraStopFarePaise: 0,
      fareSubtotalPaise: basePackagePaise,
      platformFeePaise,
      platformFeeChargePaise,
      taxPaise,
      passThroughPaise: 0,
      totalChargePaise,
      currency: 'INR',
    },
    commissionBasePaise: basePackagePaise,
    applied: {
      rideType: 'rental',
      packageCode: pkg.code,
      includedHours: pkg.includedHours,
      includedKm: pkg.includedKm,
      discountBps,
      platformFeeWaived,
      taxPct,
    },
  };
}

export interface CalculateRentalOverageInput {
  snapshot: Pick<RentalSnapshot, 'includedKm' | 'includedMinutes' | 'extraKmPaise' | 'extraMinPaise'>;
  actualKm: number;
  actualMinutes: number;
}

export interface RentalOverageResult {
  extraKm: number;
  extraMinutes: number;
  extraKmChargePaise: number;
  extraMinChargePaise: number;
  totalOveragePaise: number;
}

export function calculateRentalOverage(
  input: CalculateRentalOverageInput,
): RentalOverageResult {
  const actualKm = Math.max(0, Number(input.actualKm) || 0);
  const actualMinutes = Math.max(0, Math.trunc(Number(input.actualMinutes) || 0));
  const includedKm = Math.max(0, Number(input.snapshot.includedKm) || 0);
  const includedMinutes = Math.max(0, Math.trunc(Number(input.snapshot.includedMinutes) || 0));

  const extraKm = Math.max(0, Math.round((actualKm - includedKm) * 100) / 100);
  const extraMinutes = Math.max(0, actualMinutes - includedMinutes);
  const extraKmChargePaise = Math.round(extraKm * Math.max(0, Math.trunc(input.snapshot.extraKmPaise)));
  const extraMinChargePaise = extraMinutes * Math.max(0, Math.trunc(input.snapshot.extraMinPaise));

  return {
    extraKm,
    extraMinutes,
    extraKmChargePaise,
    extraMinChargePaise,
    totalOveragePaise: extraKmChargePaise + extraMinChargePaise,
  };
}
