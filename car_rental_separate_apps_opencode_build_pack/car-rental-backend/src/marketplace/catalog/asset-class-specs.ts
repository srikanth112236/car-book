import { ASSET_CLASSES, type AssetClassCode } from '../../catalog/taxonomy';

/**
 * Per-asset-class listing specification schema (Phase 1).
 *
 * Every asset class has its own set of functional spec fields. The listing
 * DTO validator, MarketplaceListingsService and the vendor listing form all
 * read from this single definition, so a car cannot carry truck tonnage and a
 * JCB carries bucket / lift / operator fields instead of passenger seats.
 */
export type AssetSpecFieldType = 'text' | 'number' | 'boolean' | 'enum';
export type AssetRateMode = 'hourly' | 'daily' | 'weekly' | 'monthly' | 'trip';

export interface AssetSpecFieldDefinition {
  key: string;
  label: string;
  type: AssetSpecFieldType;
  required?: boolean;
  min?: number;
  max?: number;
  maxLength?: number;
  options?: readonly string[];
  unit?: string;
  hint?: string;
  best?: 'low' | 'high';
  bestLabel?: string;
}

export interface AssetClassSpecDefinition {
  assetClass: AssetClassCode;
  label: string;
  hint: string;
  fields: AssetSpecFieldDefinition[];
  requiredFields: string[];
  rateModes: AssetRateMode[];
}

const FUEL_ROAD = ['Petrol', 'Diesel', 'CNG', 'Electric', 'Hybrid', 'LPG'] as const;
const FUEL_HEAVY = ['Diesel', 'CNG', 'Electric', 'Petrol'] as const;

export const ASSET_CLASS_SPECS: Record<AssetClassCode, AssetClassSpecDefinition> = {
  car: {
    assetClass: 'car',
    label: 'Car',
    hint: 'Hatchbacks, sedans, SUVs and luxury cars',
    rateModes: ['hourly', 'daily', 'weekly', 'monthly'],
    fields: [
      { key: 'seats', label: 'Seats', type: 'number', required: true, min: 1, max: 100, unit: 'seats', best: 'high', bestLabel: 'Most seats' },
      { key: 'fuelType', label: 'Fuel type', type: 'enum', required: true, options: FUEL_ROAD },
      { key: 'transmission', label: 'Transmission', type: 'enum', required: true, options: ['Manual', 'Automatic', 'AMT', 'CVT', 'DCT'] },
      { key: 'ac', label: 'Air conditioned', type: 'boolean' },
    ],
    requiredFields: ['seats', 'fuelType', 'transmission'],
  },
  bike: {
    assetClass: 'bike',
    label: 'Bike / scooter',
    hint: 'Motorcycles and scooters',
    rateModes: ['hourly', 'daily', 'weekly', 'monthly'],
    fields: [
      { key: 'engineCc', label: 'Engine', type: 'number', required: true, min: 50, max: 3000, unit: 'cc' },
      { key: 'fuelType', label: 'Fuel type', type: 'enum', required: true, options: ['Petrol', 'Electric'] },
      { key: 'transmission', label: 'Transmission', type: 'enum', required: true, options: ['Manual', 'Automatic'] },
      { key: 'helmetIncluded', label: 'Helmet included', type: 'boolean' },
    ],
    requiredFields: ['engineCc', 'fuelType', 'transmission'],
  },
  threeWheeler: {
    assetClass: 'threeWheeler',
    label: 'Auto / 3W',
    hint: 'Auto rickshaws and three-wheelers',
    rateModes: ['hourly', 'daily', 'weekly', 'monthly'],
    fields: [
      { key: 'seats', label: 'Seats', type: 'number', required: true, min: 1, max: 12, unit: 'seats', best: 'high', bestLabel: 'Most seats' },
      { key: 'fuelType', label: 'Fuel type', type: 'enum', required: true, options: FUEL_ROAD },
      { key: 'bodyType', label: 'Body type', type: 'enum', required: true, options: ['Passenger', 'Cargo'] },
    ],
    requiredFields: ['seats', 'fuelType', 'bodyType'],
  },
  tempo: {
    assetClass: 'tempo',
    label: 'Tempo / traveller',
    hint: 'Passenger vans',
    rateModes: ['hourly', 'daily', 'weekly', 'monthly'],
    fields: [
      { key: 'seats', label: 'Seats', type: 'number', required: true, min: 5, max: 40, unit: 'seats', best: 'high', bestLabel: 'Most seats' },
      { key: 'fuelType', label: 'Fuel type', type: 'enum', required: true, options: ['Petrol', 'Diesel', 'CNG', 'Electric'] },
      { key: 'transmission', label: 'Transmission', type: 'enum', options: ['Manual', 'Automatic'] },
      { key: 'ac', label: 'Air conditioned', type: 'boolean' },
    ],
    requiredFields: ['seats', 'fuelType'],
  },
  bus: {
    assetClass: 'bus',
    label: 'Bus / coach',
    hint: 'Staff and tourist buses',
    rateModes: ['hourly', 'daily', 'weekly', 'monthly'],
    fields: [
      { key: 'seats', label: 'Seats', type: 'number', required: true, min: 10, max: 100, unit: 'seats', best: 'high', bestLabel: 'Most seats' },
      { key: 'fuelType', label: 'Fuel type', type: 'enum', required: true, options: FUEL_HEAVY },
      { key: 'bodyType', label: 'Body type', type: 'enum', required: true, options: ['Staff', 'Tourist', 'School', 'Sleeper', 'Seater'] },
      { key: 'ac', label: 'Air conditioned', type: 'boolean' },
      { key: 'permit', label: 'Commercial permit', type: 'boolean' },
    ],
    requiredFields: ['seats', 'fuelType', 'bodyType'],
  },
  truck: {
    assetClass: 'truck',
    label: 'Truck / lorry',
    hint: 'Light and heavy commercial vehicles',
    rateModes: ['hourly', 'daily', 'weekly', 'monthly'],
    fields: [
      { key: 'tonnage', label: 'Tonnage', type: 'number', required: true, min: 0.5, max: 100, unit: 't', best: 'high', bestLabel: 'Highest capacity' },
      { key: 'bodyType', label: 'Body type', type: 'enum', required: true, options: ['Open', 'Closed', 'Container', 'Tanker', 'Flatbed', 'Refrigerated'] },
      { key: 'bodyLengthFt', label: 'Body length', type: 'number', min: 4, max: 60, unit: 'ft' },
      { key: 'fuelType', label: 'Fuel type', type: 'enum', required: true, options: FUEL_HEAVY },
      { key: 'transmission', label: 'Transmission', type: 'enum', options: ['Manual', 'Automatic'] },
    ],
    requiredFields: ['tonnage', 'bodyType', 'fuelType'],
  },
  trailer: {
    assetClass: 'trailer',
    label: 'Trailer',
    hint: 'Trailer units',
    rateModes: ['daily', 'weekly', 'monthly'],
    fields: [
      { key: 'capacityTons', label: 'Capacity', type: 'number', required: true, min: 1, max: 100, unit: 't', best: 'high', bestLabel: 'Highest capacity' },
      { key: 'trailerType', label: 'Trailer type', type: 'enum', required: true, options: ['Flatbed', 'Box', 'Tanker', 'Lowboy', 'Car Carrier'] },
      { key: 'axles', label: 'Axles', type: 'number', required: true, min: 1, max: 12, unit: 'axles' },
    ],
    requiredFields: ['capacityTons', 'trailerType', 'axles'],
  },
  jcb: {
    assetClass: 'jcb',
    label: 'JCB / excavator',
    hint: 'Construction equipment',
    rateModes: ['hourly', 'daily', 'weekly'],
    fields: [
      { key: 'bucketCapacity', label: 'Bucket capacity', type: 'number', required: true, min: 0.1, max: 10, unit: 'm³', best: 'high', bestLabel: 'Largest bucket' },
      { key: 'maxLiftHeight', label: 'Max lift height', type: 'number', required: true, min: 1, max: 30, unit: 'm', best: 'high', bestLabel: 'Highest lift' },
      { key: 'shiftHours', label: 'Shift hours', type: 'number', min: 1, max: 24, unit: 'hrs' },
      { key: 'operatorIncluded', label: 'Operator included', type: 'boolean' },
      { key: 'attachment', label: 'Attachment', type: 'text', maxLength: 80, hint: 'Breaker, auger, grapple…' },
    ],
    requiredFields: ['bucketCapacity', 'maxLiftHeight'],
  },
  crane: {
    assetClass: 'crane',
    label: 'Crane',
    hint: 'Lifting equipment',
    rateModes: ['hourly', 'daily', 'weekly'],
    fields: [
      { key: 'boomLength', label: 'Boom length', type: 'number', required: true, min: 5, max: 120, unit: 'm', best: 'high', bestLabel: 'Longest boom' },
      { key: 'maxLiftTons', label: 'Max lift', type: 'number', required: true, min: 0.5, max: 500, unit: 't', best: 'high', bestLabel: 'Highest lift' },
      { key: 'craneType', label: 'Crane type', type: 'enum', options: ['Mobile', 'Tower', 'Crawler', 'Pick & Carry'] },
      { key: 'operatorIncluded', label: 'Operator included', type: 'boolean' },
    ],
    requiredFields: ['boomLength', 'maxLiftTons'],
  },
  equipment: {
    assetClass: 'equipment',
    label: 'Other equipment',
    hint: 'Specialised machinery',
    rateModes: ['hourly', 'daily', 'weekly', 'monthly'],
    fields: [
      { key: 'attachment', label: 'Equipment / attachment', type: 'text', required: true, maxLength: 80, hint: 'Generator, compressor, concrete mixer…' },
      { key: 'powerRating', label: 'Power rating', type: 'text', maxLength: 40, hint: 'e.g. 5 kVA, 10 HP' },
      { key: 'operatorIncluded', label: 'Operator included', type: 'boolean' },
    ],
    requiredFields: ['attachment'],
  },
};

export const ASSET_CLASS_SPEC_BY_CODE = ASSET_CLASS_SPECS;

export function specFieldsFor(assetClass: string): AssetSpecFieldDefinition[] {
  return ASSET_CLASS_SPECS[assetClass as AssetClassCode]?.fields ?? [];
}

export interface AssetSpecValidationResult {
  valid: boolean;
  errors: string[];
  /** Cleaned object containing only the accepted class fields. */
  value: Record<string, any>;
}

/**
 * Validate and normalise a listing's `specs` object against its asset class.
 * Unknown fields (including fields belonging to another class) are rejected.
 */
export function validateAssetClassSpecs(assetClass: string, input: unknown): AssetSpecValidationResult {
  const def = ASSET_CLASS_SPECS[assetClass as AssetClassCode];
  if (!def) return { valid: false, errors: [`Unknown asset class '${assetClass}'`], value: {} };
  if (input === undefined || input === null) return { valid: true, errors: [], value: {} };
  if (typeof input !== 'object' || Array.isArray(input)) {
    return { valid: false, errors: ['specs must be an object'], value: {} };
  }
  const errors: string[] = [];
  const value: Record<string, any> = {};
  const byKey = new Map(def.fields.map((field) => [field.key, field]));
  for (const [key, raw] of Object.entries(input as Record<string, unknown>)) {
    const field = byKey.get(key);
    if (!field) {
      errors.push(`'${key}' is not a valid ${def.label} spec field`);
      continue;
    }
    if (raw === undefined || raw === null || raw === '') continue;
    if (field.type === 'number') {
      if (typeof raw !== 'number' || !Number.isFinite(raw)) {
        errors.push(`${field.label} must be a number`);
        continue;
      }
      if (field.min !== undefined && raw < field.min) {
        errors.push(`${field.label} must be at least ${field.min}`);
        continue;
      }
      if (field.max !== undefined && raw > field.max) {
        errors.push(`${field.label} must be at most ${field.max}`);
        continue;
      }
      value[key] = raw;
    } else if (field.type === 'boolean') {
      if (typeof raw !== 'boolean') {
        errors.push(`${field.label} must be true or false`);
        continue;
      }
      value[key] = raw;
    } else if (field.type === 'enum') {
      if (typeof raw !== 'string' || !(field.options ?? []).includes(raw)) {
        errors.push(`${field.label} must be one of: ${(field.options ?? []).join(', ')}`);
        continue;
      }
      value[key] = raw;
    } else {
      if (typeof raw !== 'string') {
        errors.push(`${field.label} must be text`);
        continue;
      }
      const trimmed = raw.trim();
      if (field.maxLength && trimmed.length > field.maxLength) {
        errors.push(`${field.label} must be ${field.maxLength} characters or fewer`);
        continue;
      }
      if (trimmed) value[key] = trimmed;
    }
  }
  return { valid: errors.length === 0, errors, value };
}

/** Structured catalogue exposed to the vendor listing form and API clients. */
export function assetClassSpecCatalog() {
  return {
    assetClasses: ASSET_CLASSES.map((entry) => {
      const def = ASSET_CLASS_SPECS[entry.code];
      return {
        assetClass: def.assetClass,
        label: def.label,
        hint: def.hint,
        rateModes: def.rateModes,
        requiredFields: def.requiredFields,
        fields: def.fields.map((field) => ({ ...field })),
      };
    }),
  };
}
