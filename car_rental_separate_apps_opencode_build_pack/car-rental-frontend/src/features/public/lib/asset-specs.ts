/**
 * Frontend mirror of the backend per-asset-class spec schema
 * (`marketplace/catalog/asset-class-specs.ts`). Used for class-aware compare
 * rows, listing cards, detail spec labels and detail empty states. The vendor
 * listing form loads the live catalogue from `/public/marketplace/asset-specs`
 * and falls back to these definitions.
 */
export type AssetSpecFieldType = 'text' | 'number' | 'boolean' | 'enum';

export interface AssetSpecField {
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

export interface AssetSpecClassDefinition {
  assetClass: string;
  label: string;
  hint: string;
  rateModes: string[];
  requiredFields: string[];
  fields: AssetSpecField[];
}

const FUEL_ROAD = ['Petrol', 'Diesel', 'CNG', 'Electric', 'Hybrid', 'LPG'] as const;
const FUEL_HEAVY = ['Diesel', 'CNG', 'Electric', 'Petrol'] as const;

export const ASSET_SPEC_CLASSES: Record<string, AssetSpecClassDefinition> = {
  car: {
    assetClass: 'car',
    label: 'Car',
    hint: 'Hatchbacks, sedans, SUVs and luxury cars',
    rateModes: ['hourly', 'daily', 'weekly', 'monthly'],
    requiredFields: ['seats', 'fuelType', 'transmission'],
    fields: [
      { key: 'seats', label: 'Seats', type: 'number', required: true, min: 1, max: 100, unit: 'seats', best: 'high', bestLabel: 'Most seats' },
      { key: 'fuelType', label: 'Fuel type', type: 'enum', required: true, options: FUEL_ROAD },
      { key: 'transmission', label: 'Transmission', type: 'enum', required: true, options: ['Manual', 'Automatic', 'AMT', 'CVT', 'DCT'] },
      { key: 'ac', label: 'Air conditioned', type: 'boolean' },
    ],
  },
  bike: {
    assetClass: 'bike',
    label: 'Bike / scooter',
    hint: 'Motorcycles and scooters',
    rateModes: ['hourly', 'daily', 'weekly', 'monthly'],
    requiredFields: ['engineCc', 'fuelType', 'transmission'],
    fields: [
      { key: 'engineCc', label: 'Engine', type: 'number', required: true, min: 50, max: 3000, unit: 'cc' },
      { key: 'fuelType', label: 'Fuel type', type: 'enum', required: true, options: ['Petrol', 'Electric'] },
      { key: 'transmission', label: 'Transmission', type: 'enum', required: true, options: ['Manual', 'Automatic'] },
      { key: 'helmetIncluded', label: 'Helmet included', type: 'boolean' },
    ],
  },
  threeWheeler: {
    assetClass: 'threeWheeler',
    label: 'Auto / 3W',
    hint: 'Auto rickshaws and three-wheelers',
    rateModes: ['hourly', 'daily', 'weekly', 'monthly'],
    requiredFields: ['seats', 'fuelType', 'bodyType'],
    fields: [
      { key: 'seats', label: 'Seats', type: 'number', required: true, min: 1, max: 12, unit: 'seats', best: 'high', bestLabel: 'Most seats' },
      { key: 'fuelType', label: 'Fuel type', type: 'enum', required: true, options: FUEL_ROAD },
      { key: 'bodyType', label: 'Body type', type: 'enum', required: true, options: ['Passenger', 'Cargo'] },
    ],
  },
  tempo: {
    assetClass: 'tempo',
    label: 'Tempo / traveller',
    hint: 'Passenger vans',
    rateModes: ['hourly', 'daily', 'weekly', 'monthly'],
    requiredFields: ['seats', 'fuelType'],
    fields: [
      { key: 'seats', label: 'Seats', type: 'number', required: true, min: 5, max: 40, unit: 'seats', best: 'high', bestLabel: 'Most seats' },
      { key: 'fuelType', label: 'Fuel type', type: 'enum', required: true, options: ['Petrol', 'Diesel', 'CNG', 'Electric'] },
      { key: 'transmission', label: 'Transmission', type: 'enum', options: ['Manual', 'Automatic'] },
      { key: 'ac', label: 'Air conditioned', type: 'boolean' },
    ],
  },
  bus: {
    assetClass: 'bus',
    label: 'Bus / coach',
    hint: 'Staff and tourist buses',
    rateModes: ['hourly', 'daily', 'weekly', 'monthly'],
    requiredFields: ['seats', 'fuelType', 'bodyType'],
    fields: [
      { key: 'seats', label: 'Seats', type: 'number', required: true, min: 10, max: 100, unit: 'seats', best: 'high', bestLabel: 'Most seats' },
      { key: 'fuelType', label: 'Fuel type', type: 'enum', required: true, options: FUEL_HEAVY },
      { key: 'bodyType', label: 'Body type', type: 'enum', required: true, options: ['Staff', 'Tourist', 'School', 'Sleeper', 'Seater'] },
      { key: 'ac', label: 'Air conditioned', type: 'boolean' },
      { key: 'permit', label: 'Commercial permit', type: 'boolean' },
    ],
  },
  truck: {
    assetClass: 'truck',
    label: 'Truck / lorry',
    hint: 'Light and heavy commercial vehicles',
    rateModes: ['hourly', 'daily', 'weekly', 'monthly'],
    requiredFields: ['tonnage', 'bodyType', 'fuelType'],
    fields: [
      { key: 'tonnage', label: 'Tonnage', type: 'number', required: true, min: 0.5, max: 100, unit: 't', best: 'high', bestLabel: 'Highest capacity' },
      { key: 'bodyType', label: 'Body type', type: 'enum', required: true, options: ['Open', 'Closed', 'Container', 'Tanker', 'Flatbed', 'Refrigerated'] },
      { key: 'bodyLengthFt', label: 'Body length', type: 'number', min: 4, max: 60, unit: 'ft' },
      { key: 'fuelType', label: 'Fuel type', type: 'enum', required: true, options: FUEL_HEAVY },
      { key: 'transmission', label: 'Transmission', type: 'enum', options: ['Manual', 'Automatic'] },
    ],
  },
  trailer: {
    assetClass: 'trailer',
    label: 'Trailer',
    hint: 'Trailer units',
    rateModes: ['daily', 'weekly', 'monthly'],
    requiredFields: ['capacityTons', 'trailerType', 'axles'],
    fields: [
      { key: 'capacityTons', label: 'Capacity', type: 'number', required: true, min: 1, max: 100, unit: 't', best: 'high', bestLabel: 'Highest capacity' },
      { key: 'trailerType', label: 'Trailer type', type: 'enum', required: true, options: ['Flatbed', 'Box', 'Tanker', 'Lowboy', 'Car Carrier'] },
      { key: 'axles', label: 'Axles', type: 'number', required: true, min: 1, max: 12, unit: 'axles' },
    ],
  },
  jcb: {
    assetClass: 'jcb',
    label: 'JCB / excavator',
    hint: 'Construction equipment',
    rateModes: ['hourly', 'daily', 'weekly'],
    requiredFields: ['bucketCapacity', 'maxLiftHeight'],
    fields: [
      { key: 'bucketCapacity', label: 'Bucket capacity', type: 'number', required: true, min: 0.1, max: 10, unit: 'm³', best: 'high', bestLabel: 'Largest bucket' },
      { key: 'maxLiftHeight', label: 'Max lift height', type: 'number', required: true, min: 1, max: 30, unit: 'm', best: 'high', bestLabel: 'Highest lift' },
      { key: 'shiftHours', label: 'Shift hours', type: 'number', min: 1, max: 24, unit: 'hrs' },
      { key: 'operatorIncluded', label: 'Operator included', type: 'boolean' },
      { key: 'attachment', label: 'Attachment', type: 'text', maxLength: 80, hint: 'Breaker, auger, grapple…' },
    ],
  },
  crane: {
    assetClass: 'crane',
    label: 'Crane',
    hint: 'Lifting equipment',
    rateModes: ['hourly', 'daily', 'weekly'],
    requiredFields: ['boomLength', 'maxLiftTons'],
    fields: [
      { key: 'boomLength', label: 'Boom length', type: 'number', required: true, min: 5, max: 120, unit: 'm', best: 'high', bestLabel: 'Longest boom' },
      { key: 'maxLiftTons', label: 'Max lift', type: 'number', required: true, min: 0.5, max: 500, unit: 't', best: 'high', bestLabel: 'Highest lift' },
      { key: 'craneType', label: 'Crane type', type: 'enum', options: ['Mobile', 'Tower', 'Crawler', 'Pick & Carry'] },
      { key: 'operatorIncluded', label: 'Operator included', type: 'boolean' },
    ],
  },
  equipment: {
    assetClass: 'equipment',
    label: 'Other equipment',
    hint: 'Specialised machinery',
    rateModes: ['hourly', 'daily', 'weekly', 'monthly'],
    requiredFields: ['attachment'],
    fields: [
      { key: 'attachment', label: 'Equipment / attachment', type: 'text', required: true, maxLength: 80, hint: 'Generator, compressor, concrete mixer…' },
      { key: 'powerRating', label: 'Power rating', type: 'text', maxLength: 40, hint: 'e.g. 5 kVA, 10 HP' },
      { key: 'operatorIncluded', label: 'Operator included', type: 'boolean' },
    ],
  },
};

export const ASSET_SPEC_CATALOG = { assetClasses: Object.values(ASSET_SPEC_CLASSES) };

export function specFieldsForClass(assetClass?: string): AssetSpecField[] {
  return assetClass ? ASSET_SPEC_CLASSES[assetClass]?.fields ?? [] : [];
}

/** Read a class-spec value from either a listing row or a flattened detail payload. */
export function specValueFor(row: any, key: string): unknown {
  const specs = row?.specs;
  if (specs && typeof specs === 'object') {
    const value = specs[key];
    if (value !== undefined && value !== null && value !== '') return value;
  }
  const vehicle = row?.vehicle;
  if (vehicle && typeof vehicle === 'object') {
    if (key === 'seats' && vehicle.seats !== undefined && vehicle.seats !== null) return vehicle.seats;
    if (key === 'fuelType' && vehicle.fuelType) return vehicle.fuelType;
    if (key === 'transmission' && vehicle.transmission) return vehicle.transmission;
  }
  return undefined;
}

/** Format a class-spec value for display ("7.5 t", "Yes", "Open"). */
export function formatSpecValue(field: AssetSpecField, value: unknown): string {
  if (value === undefined || value === null || value === '') return '—';
  if (field.type === 'boolean') return value ? 'Yes' : 'No';
  if (field.type === 'number') {
    const n = Number(value);
    if (!Number.isFinite(n)) return '—';
    return field.unit ? `${n} ${field.unit}` : String(n);
  }
  return String(value);
}

/** Short compact label for chips ("5 seats", "7.5 t", "Open"); booleans use their label. */
export function compactSpecLabel(field: AssetSpecField, value: unknown): string | null {
  if (value === undefined || value === null || value === '') return null;
  if (field.type === 'boolean') return value ? field.label : null;
  if (field.type === 'number') {
    const n = Number(value);
    if (!Number.isFinite(n)) return null;
    return field.unit ? `${n} ${field.unit}` : String(n);
  }
  return String(value);
}

/** Metrics label with unit where meaningful ("Tonnage (t)", "Bucket capacity (m³)"). */
export function specMetricLabel(field: AssetSpecField): string {
  if (field.type === 'number' && field.unit && field.unit !== 'seats' && field.unit !== 'axles') {
    return `${field.label} (${field.unit})`;
  }
  return field.label;
}

const CLASS_EMPTY_HINTS: Record<string, string> = {
  car: 'Try another city or dates, or browse bikes, tempo and buses for the same trip.',
  bike: 'Try another city or dates, or browse cars and autos nearby.',
  threeWheeler: 'Try another city or dates, or browse cars and tempo travellers.',
  tempo: 'Try another city or dates, or browse buses and cars for group travel.',
  bus: 'Try another city or dates, or browse tempo travellers and cars for smaller groups.',
  truck: 'Try another city or drop the tonnage/body filters — trucks are limited by city and dates.',
  trailer: 'Try another city or clear the dates — trailers are booked as units, not hourly.',
  jcb: 'Try another city or clear the dates — JCBs and excavators are usually booked per day or week.',
  crane: 'Try another city or clear the dates — cranes are limited by city and lift requirement.',
  equipment: 'Try another city or clear the dates — equipment listings vary by site and attachment.',
};

export function emptyStateHint(assetClass?: string): string {
  if (assetClass && CLASS_EMPTY_HINTS[assetClass]) return CLASS_EMPTY_HINTS[assetClass];
  return 'Try another city or category, or clear the dates.';
}
