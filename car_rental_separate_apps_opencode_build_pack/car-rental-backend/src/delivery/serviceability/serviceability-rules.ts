import { BadRequestException } from '@nestjs/common';
import { DELIVERY_VEHICLE_CLASSES, type DeliveryVehicleClass } from '../contracts/common.dto';

export interface VehicleCapacityLimit {
  maxWeightKg: number;
  maxVolumeCbm: number;
  maxDimensionCm: number;
}

/**
 * Provisional vehicle-class capacity limits for Chunk 2.3 serviceability.
 * Vehicle-class enablement is still controlled by serviceZones.vehicleClasses;
 * these limits only reject parcels that physically cannot fit the class.
 * (Rider-vehicle capacity checks arrive with Track 3.)
 */
export const DELIVERY_VEHICLE_CAPACITY: Record<DeliveryVehicleClass, VehicleCapacityLimit> = {
  '2W': { maxWeightKg: 20, maxVolumeCbm: 0.12, maxDimensionCm: 120 },
  '3W': { maxWeightKg: 300, maxVolumeCbm: 1.5, maxDimensionCm: 240 },
  TEMPO: { maxWeightKg: 750, maxVolumeCbm: 4, maxDimensionCm: 300 },
  MINI_TRUCK: { maxWeightKg: 1500, maxVolumeCbm: 8, maxDimensionCm: 450 },
  TRUCK: { maxWeightKg: 7500, maxVolumeCbm: 25, maxDimensionCm: 600 },
};

const DEFAULT_PROHIBITED_KEYWORDS = [
  'explosive',
  'explosives',
  'firearm',
  'weapon',
  'ammunition',
  'narcotic',
  'narcotics',
  'illegal drug',
  'flammable',
  'hazardous chemical',
  'corrosive acid',
  'live animal',
];

export interface ParcelForServiceability {
  category?: string;
  description?: string;
  weightKg: number;
  dimensionsCm: { lengthCm: number; widthCm: number; heightCm: number };
  prohibitedAttestation?: boolean;
}

export interface ParcelMeasurements {
  weightKg: number;
  volumeCbm: number;
  maxDimensionCm: number;
}

export function assertValidParcelForServiceability(parcel: any): ParcelForServiceability {
  if (!parcel || typeof parcel !== 'object') {
    throw new BadRequestException('parcel is required');
  }
  const weightKg = Number(parcel.weightKg);
  if (!Number.isFinite(weightKg) || weightKg <= 0 || weightKg > 2000) {
    throw new BadRequestException('parcel.weightKg must be between 0.01 and 2000');
  }
  const dims = parcel.dimensionsCm;
  if (!dims || typeof dims !== 'object') {
    throw new BadRequestException('parcel.dimensionsCm with lengthCm, widthCm, heightCm is required');
  }
  for (const key of ['lengthCm', 'widthCm', 'heightCm'] as const) {
    const value = Number(dims[key]);
    if (!Number.isFinite(value) || value < 1 || value > 500) {
      throw new BadRequestException(`parcel.dimensionsCm.${key} must be between 1 and 500 cm`);
    }
  }
  return {
    category: parcel.category,
    description: parcel.description,
    weightKg,
    dimensionsCm: {
      lengthCm: Number(dims.lengthCm),
      widthCm: Number(dims.widthCm),
      heightCm: Number(dims.heightCm),
    },
    prohibitedAttestation: parcel.prohibitedAttestation,
  };
}

export function parcelMeasurements(parcel: ParcelForServiceability): ParcelMeasurements {
  const { lengthCm, widthCm, heightCm } = parcel.dimensionsCm;
  return {
    weightKg: parcel.weightKg,
    volumeCbm: Number(((lengthCm * widthCm * heightCm) / 1_000_000).toFixed(4)),
    maxDimensionCm: Math.max(lengthCm, widthCm, heightCm),
  };
}

export function vehicleClassCapacityFits(vehicleClass: DeliveryVehicleClass, parcel: ParcelForServiceability): boolean {
  const limit = DELIVERY_VEHICLE_CAPACITY[vehicleClass];
  if (!limit) return false;
  const measurements = parcelMeasurements(parcel);
  return (
    measurements.weightKg <= limit.maxWeightKg &&
    measurements.volumeCbm <= limit.maxVolumeCbm &&
    measurements.maxDimensionCm <= limit.maxDimensionCm
  );
}

/**
 * Intersect vehicle classes enabled by the pickup/drop zones and keep only
 * classes whose physical capacity fits the parcel, preserving canonical class
 * order for deterministic responses.
 */
export function eligibleDeliveryVehicleClasses(
  pickupZoneClasses: string[] | undefined,
  dropZoneClasses: string[] | undefined,
  parcel: ParcelForServiceability,
): DeliveryVehicleClass[] {
  const pickupEnabled = new Set((pickupZoneClasses ?? []).map((value) => String(value).toUpperCase()));
  const dropEnabled = dropZoneClasses ? new Set(dropZoneClasses.map((value) => String(value).toUpperCase())) : null;
  return DELIVERY_VEHICLE_CLASSES.filter((vehicleClass) => {
    if (!pickupEnabled.has(vehicleClass)) return false;
    if (dropEnabled && !dropEnabled.has(vehicleClass)) return false;
    return vehicleClassCapacityFits(vehicleClass, parcel);
  });
}

/**
 * Prohibited-item guard. D8 final legal list is still pending; this baseline
 * checks the mandatory attestation plus an explicitly provisional, env-
 * overrideable description keyword list (`DELIVERY_PROHIBITED_KEYWORDS`).
 * It never claims to be the final legal prohibited-items schedule.
 */
export function checkProhibitedParcel(
  parcel: ParcelForServiceability,
  env: NodeJS.ProcessEnv = process.env,
): { allowed: boolean; flags: string[] } {
  const flags: string[] = [];
  if (parcel.prohibitedAttestation !== true) flags.push('ATTESTATION_REQUIRED');
  const envKeywords = String(env?.DELIVERY_PROHIBITED_KEYWORDS || '')
    .split(',')
    .map((word) => word.trim().toLowerCase())
    .filter(Boolean);
  const keywords = envKeywords.length ? envKeywords : DEFAULT_PROHIBITED_KEYWORDS;
  const description = String(parcel.description || '').toLowerCase();
  if (description && keywords.some((keyword) => description.includes(keyword))) {
    flags.push('PROHIBITED_DESCRIPTION');
  }
  return { allowed: flags.length === 0, flags };
}
