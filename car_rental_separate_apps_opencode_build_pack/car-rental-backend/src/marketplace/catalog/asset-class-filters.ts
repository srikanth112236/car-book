import { BadRequestException } from '@nestjs/common';
import { ASSET_CLASSES, type AssetClassCode } from '../../catalog/taxonomy';
import { ASSET_CLASS_SPECS } from './asset-class-specs';

/**
 * Schema-driven search filters per asset class (Chunk 1.4).
 *
 * One canonical query parameter `specs` carries key:value pairs validated
 * against the selected asset class definition:
 *   /public/marketplace/listings?assetClass=truck&specs=tonnage:7.5,bodyType:Open
 *
 * Legacy convenience params (seats, fuel, transmission) remain supported in
 * MarketplaceCatalogQueryDto for existing clients; the UI uses `specs`.
 */
export type AssetClassFilterType = 'minNumber' | 'maxNumber' | 'enum' | 'boolean' | 'text';

export interface AssetClassFilterDefinition {
  key: string;
  label: string;
  type: AssetClassFilterType;
  /** Spec field path under listing.specs. */
  specKey: string;
  options?: readonly string[];
  min?: number;
  max?: number;
  maxLength?: number;
  unit?: string;
  placeholder?: string;
  hint?: string;
}

function optionsOf(assetClass: AssetClassCode, specKey: string): readonly string[] {
  const field = ASSET_CLASS_SPECS[assetClass].fields.find((entry) => entry.key === specKey);
  return field?.options ?? [];
}

function boundsOf(assetClass: AssetClassCode, specKey: string): { min?: number; max?: number; placeholder?: string } {
  const field = ASSET_CLASS_SPECS[assetClass].fields.find((entry) => entry.key === specKey);
  return {
    ...(field?.min !== undefined ? { min: field.min } : {}),
    ...(field?.max !== undefined ? { max: field.max } : {}),
    ...(field ? { placeholder: `e.g. ${field.min ?? 1}` } : {}),
  };
}

const FUEL_ROAD = optionsOf('car', 'fuelType');
const TRANSMISSION_CAR = optionsOf('car', 'transmission');
const TRANSMISSION_BASIC = optionsOf('bike', 'transmission');

export const ASSET_CLASS_FILTERS: Record<AssetClassCode, AssetClassFilterDefinition[]> = {
  car: [
    { key: 'seats', label: 'Minimum seats', type: 'minNumber', specKey: 'seats', unit: 'seats', ...boundsOf('car', 'seats') },
    { key: 'fuelType', label: 'Fuel type', type: 'enum', specKey: 'fuelType', options: FUEL_ROAD },
    { key: 'transmission', label: 'Transmission', type: 'enum', specKey: 'transmission', options: TRANSMISSION_CAR },
    { key: 'ac', label: 'Air conditioned', type: 'boolean', specKey: 'ac' },
  ],
  bike: [
    { key: 'engineCc', label: 'Minimum engine', type: 'minNumber', specKey: 'engineCc', unit: 'cc', ...boundsOf('bike', 'engineCc') },
    { key: 'fuelType', label: 'Fuel type', type: 'enum', specKey: 'fuelType', options: optionsOf('bike', 'fuelType') },
    { key: 'transmission', label: 'Transmission', type: 'enum', specKey: 'transmission', options: TRANSMISSION_BASIC },
    { key: 'helmetIncluded', label: 'Helmet included', type: 'boolean', specKey: 'helmetIncluded' },
  ],
  threeWheeler: [
    { key: 'seats', label: 'Minimum seats', type: 'minNumber', specKey: 'seats', unit: 'seats', ...boundsOf('threeWheeler', 'seats') },
    { key: 'fuelType', label: 'Fuel type', type: 'enum', specKey: 'fuelType', options: optionsOf('threeWheeler', 'fuelType') },
    { key: 'bodyType', label: 'Body type', type: 'enum', specKey: 'bodyType', options: optionsOf('threeWheeler', 'bodyType') },
  ],
  tempo: [
    { key: 'seats', label: 'Minimum seats', type: 'minNumber', specKey: 'seats', unit: 'seats', ...boundsOf('tempo', 'seats') },
    { key: 'fuelType', label: 'Fuel type', type: 'enum', specKey: 'fuelType', options: optionsOf('tempo', 'fuelType') },
    { key: 'transmission', label: 'Transmission', type: 'enum', specKey: 'transmission', options: TRANSMISSION_BASIC },
    { key: 'ac', label: 'Air conditioned', type: 'boolean', specKey: 'ac' },
  ],
  bus: [
    { key: 'seats', label: 'Minimum seats', type: 'minNumber', specKey: 'seats', unit: 'seats', ...boundsOf('bus', 'seats') },
    { key: 'fuelType', label: 'Fuel type', type: 'enum', specKey: 'fuelType', options: optionsOf('bus', 'fuelType') },
    { key: 'bodyType', label: 'Body type', type: 'enum', specKey: 'bodyType', options: optionsOf('bus', 'bodyType') },
    { key: 'ac', label: 'Air conditioned', type: 'boolean', specKey: 'ac' },
    { key: 'permit', label: 'Commercial permit', type: 'boolean', specKey: 'permit' },
  ],
  truck: [
    { key: 'tonnage', label: 'Minimum payload (tonnage)', type: 'minNumber', specKey: 'tonnage', unit: 't', ...boundsOf('truck', 'tonnage') },
    { key: 'bodyType', label: 'Body type', type: 'enum', specKey: 'bodyType', options: optionsOf('truck', 'bodyType') },
    { key: 'bodyLengthFt', label: 'Minimum body length', type: 'minNumber', specKey: 'bodyLengthFt', unit: 'ft', ...boundsOf('truck', 'bodyLengthFt') },
    { key: 'fuelType', label: 'Fuel type', type: 'enum', specKey: 'fuelType', options: optionsOf('truck', 'fuelType') },
    { key: 'transmission', label: 'Transmission', type: 'enum', specKey: 'transmission', options: TRANSMISSION_BASIC },
  ],
  trailer: [
    { key: 'capacityTons', label: 'Minimum capacity', type: 'minNumber', specKey: 'capacityTons', unit: 't', ...boundsOf('trailer', 'capacityTons') },
    { key: 'axles', label: 'Minimum axles', type: 'minNumber', specKey: 'axles', unit: 'axles', ...boundsOf('trailer', 'axles') },
    { key: 'trailerType', label: 'Trailer type', type: 'enum', specKey: 'trailerType', options: optionsOf('trailer', 'trailerType') },
  ],
  jcb: [
    { key: 'bucketCapacity', label: 'Minimum bucket capacity', type: 'minNumber', specKey: 'bucketCapacity', unit: 'm³', ...boundsOf('jcb', 'bucketCapacity') },
    { key: 'maxLiftHeight', label: 'Minimum lift height', type: 'minNumber', specKey: 'maxLiftHeight', unit: 'm', ...boundsOf('jcb', 'maxLiftHeight') },
    { key: 'shiftHours', label: 'Minimum shift hours', type: 'minNumber', specKey: 'shiftHours', unit: 'hrs', ...boundsOf('jcb', 'shiftHours') },
    { key: 'operatorIncluded', label: 'Operator included', type: 'boolean', specKey: 'operatorIncluded' },
    { key: 'attachment', label: 'Attachment', type: 'text', specKey: 'attachment', maxLength: 80, placeholder: 'Breaker, auger, grapple…' },
  ],
  crane: [
    { key: 'boomLength', label: 'Minimum boom length', type: 'minNumber', specKey: 'boomLength', unit: 'm', ...boundsOf('crane', 'boomLength') },
    { key: 'maxLiftTons', label: 'Minimum max lift', type: 'minNumber', specKey: 'maxLiftTons', unit: 't', ...boundsOf('crane', 'maxLiftTons') },
    { key: 'craneType', label: 'Crane type', type: 'enum', specKey: 'craneType', options: optionsOf('crane', 'craneType') },
    { key: 'operatorIncluded', label: 'Operator included', type: 'boolean', specKey: 'operatorIncluded' },
  ],
  equipment: [
    { key: 'attachment', label: 'Equipment / attachment', type: 'text', specKey: 'attachment', maxLength: 80, placeholder: 'Generator, compressor…' },
    { key: 'powerRating', label: 'Power rating', type: 'text', specKey: 'powerRating', maxLength: 40, placeholder: 'e.g. 5 kVA, 10 HP' },
    { key: 'operatorIncluded', label: 'Operator included', type: 'boolean', specKey: 'operatorIncluded' },
  ],
};

export function assetClassFiltersFor(assetClass: string): AssetClassFilterDefinition[] {
  return ASSET_CLASS_FILTERS[assetClass as AssetClassCode] ?? [];
}

export function assetClassFilterCatalog() {
  return {
    assetClasses: ASSET_CLASSES.map((entry) => ({
      assetClass: entry.code,
      label: ASSET_CLASS_SPECS[entry.code].label,
      filters: ASSET_CLASS_FILTERS[entry.code].map((filter) => ({ ...filter })),
    })),
  };
}

/** Validate one raw spec-filter value; throws BadRequestException when invalid. */
export function normalizeSpecFilterValue(def: AssetClassFilterDefinition, raw: string): string {
  const value = String(raw ?? '').trim();
  if (!value) throw new BadRequestException(`${def.label} filter cannot be empty`);
  if (def.type === 'minNumber' || def.type === 'maxNumber') {
    const n = Number(value);
    if (!Number.isFinite(n)) throw new BadRequestException(`${def.label} must be a number`);
    if (def.min !== undefined && n < def.min) throw new BadRequestException(`${def.label} must be at least ${def.min}`);
    if (def.max !== undefined && n > def.max) throw new BadRequestException(`${def.label} must be at most ${def.max}`);
    return String(n);
  }
  if (def.type === 'enum') {
    if (!(def.options ?? []).includes(value)) {
      throw new BadRequestException(`${def.label} must be one of: ${(def.options ?? []).join(', ')}`);
    }
    return value;
  }
  if (def.type === 'boolean') {
    const lower = value.toLowerCase();
    if (['true', '1', 'yes'].includes(lower)) return 'true';
    if (['false', '0', 'no'].includes(lower)) return 'false';
    throw new BadRequestException(`${def.label} must be true or false`);
  }
  const maxLength = def.maxLength ?? 80;
  if (value.length > maxLength) throw new BadRequestException(`${def.label} must be ${maxLength} characters or fewer`);
  return value;
}

/**
 * Parse comma-separated `key:value` pairs for an asset class. Each value may be
 * URI-encoded (the serializer encodes delimiters inside text values). Unknown
 * keys, wrong-class keys and invalid values are rejected with 400.
 */
export function parseSpecFilters(assetClass: string | undefined, raw: unknown): Array<{ def: AssetClassFilterDefinition; value: string }> {
  if (raw === undefined || raw === null || String(raw).trim() === '') return [];
  const code = String(assetClass || '').trim();
  if (!code || !ASSET_CLASS_FILTERS[code as AssetClassCode]) {
    throw new BadRequestException('assetClass is required when specs filters are used');
  }
  const defs = ASSET_CLASS_FILTERS[code as AssetClassCode];
  const byKey = new Map(defs.map((def) => [def.key, def]));
  const out: Array<{ def: AssetClassFilterDefinition; value: string }> = [];
  const seen = new Set<string>();
  for (const part of String(raw).split(',')) {
    const piece = part.trim();
    if (!piece) continue;
    const idx = piece.indexOf(':');
    if (idx <= 0) throw new BadRequestException(`Invalid specs filter "${piece}" (expected key:value)`);
    const key = piece.slice(0, idx).trim();
    const rawValue = piece.slice(idx + 1);
    const def = byKey.get(key);
    if (!def) throw new BadRequestException(`'${key}' is not a valid ${code} filter`);
    if (seen.has(key)) throw new BadRequestException(`Duplicate specs filter '${key}'`);
    seen.add(key);
    let decoded = rawValue;
    try {
      decoded = decodeURIComponent(rawValue);
    } catch {
      throw new BadRequestException(`Invalid encoding in specs filter '${key}'`);
    }
    out.push({ def, value: normalizeSpecFilterValue(def, decoded) });
  }
  return out;
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Build MongoDB filter clauses for the validated `specs` query param. */
export function buildSpecFilterClauses(assetClass: string | undefined, raw: unknown): Record<string, any>[] {
  const parsed = parseSpecFilters(assetClass, raw);
  const clauses: Record<string, any>[] = [];
  for (const { def, value } of parsed) {
    const path = `specs.${def.specKey}`;
    if (def.type === 'minNumber' || def.type === 'maxNumber') {
      const amount = Number(value);
      const comparison = def.type === 'minNumber' ? { $gte: amount } : { $lte: amount };
      if (def.key === 'seats') {
        clauses.push({ $or: [{ [path]: comparison }, { 'vehicleSnapshot.seats': comparison }] });
      } else {
        clauses.push({ [path]: comparison });
      }
    } else if (def.type === 'enum') {
      const pattern = { $regex: `^${escapeRegex(value)}$`, $options: 'i' };
      if (def.specKey === 'fuelType') {
        clauses.push({ $or: [{ 'specs.fuelType': pattern }, { 'vehicleSnapshot.fuelType': pattern }] });
      } else if (def.specKey === 'transmission') {
        clauses.push({ $or: [{ 'specs.transmission': pattern }, { 'vehicleSnapshot.transmission': pattern }] });
      } else {
        clauses.push({ [path]: pattern });
      }
    } else if (def.type === 'boolean') {
      clauses.push({ [path]: value === 'true' });
    } else {
      clauses.push({ [path]: { $regex: escapeRegex(value), $options: 'i' } });
    }
  }
  return clauses;
}
