/**
 * Frontend mirror of backend schema-driven per-asset-class filters
 * (`marketplace/catalog/asset-class-filters.ts`, Chunk 1.4).
 *
 * State stores a plain string map (`specs`) that serialises to the canonical
 * URL/API param `specs=key:value,key:value` (values URI-encoded inside the
 * pair). Values are validated against the selected asset class; invalid or
 * cross-class keys are dropped/never sent.
 */
export type AssetFilterType = 'minNumber' | 'maxNumber' | 'enum' | 'boolean' | 'text';

export interface AssetFilterFieldDefinition {
  key: string;
  label: string;
  type: AssetFilterType;
  specKey: string;
  options?: readonly string[];
  min?: number;
  max?: number;
  maxLength?: number;
  unit?: string;
  placeholder?: string;
}

const FUEL_ROAD = ['Petrol', 'Diesel', 'CNG', 'Electric', 'Hybrid', 'LPG'] as const;
const FUEL_HEAVY = ['Diesel', 'CNG', 'Electric', 'Petrol'] as const;
const TRANSMISSION_CAR = ['Manual', 'Automatic', 'AMT', 'CVT', 'DCT'] as const;
const TRANSMISSION_BASIC = ['Manual', 'Automatic'] as const;

export const ASSET_CLASS_FILTERS: Record<string, AssetFilterFieldDefinition[]> = {
  car: [
    { key: 'seats', label: 'Minimum seats', type: 'minNumber', specKey: 'seats', min: 1, max: 100, unit: 'seats', placeholder: 'e.g. 5' },
    { key: 'fuelType', label: 'Fuel type', type: 'enum', specKey: 'fuelType', options: FUEL_ROAD },
    { key: 'transmission', label: 'Transmission', type: 'enum', specKey: 'transmission', options: TRANSMISSION_CAR },
    { key: 'ac', label: 'Air conditioned', type: 'boolean', specKey: 'ac' },
  ],
  bike: [
    { key: 'engineCc', label: 'Minimum engine', type: 'minNumber', specKey: 'engineCc', min: 50, max: 3000, unit: 'cc', placeholder: 'e.g. 150' },
    { key: 'fuelType', label: 'Fuel type', type: 'enum', specKey: 'fuelType', options: ['Petrol', 'Electric'] },
    { key: 'transmission', label: 'Transmission', type: 'enum', specKey: 'transmission', options: TRANSMISSION_BASIC },
    { key: 'helmetIncluded', label: 'Helmet included', type: 'boolean', specKey: 'helmetIncluded' },
  ],
  threeWheeler: [
    { key: 'seats', label: 'Minimum seats', type: 'minNumber', specKey: 'seats', min: 1, max: 12, unit: 'seats', placeholder: 'e.g. 3' },
    { key: 'fuelType', label: 'Fuel type', type: 'enum', specKey: 'fuelType', options: FUEL_ROAD },
    { key: 'bodyType', label: 'Body type', type: 'enum', specKey: 'bodyType', options: ['Passenger', 'Cargo'] },
  ],
  tempo: [
    { key: 'seats', label: 'Minimum seats', type: 'minNumber', specKey: 'seats', min: 5, max: 40, unit: 'seats', placeholder: 'e.g. 12' },
    { key: 'fuelType', label: 'Fuel type', type: 'enum', specKey: 'fuelType', options: ['Petrol', 'Diesel', 'CNG', 'Electric'] },
    { key: 'transmission', label: 'Transmission', type: 'enum', specKey: 'transmission', options: TRANSMISSION_BASIC },
    { key: 'ac', label: 'Air conditioned', type: 'boolean', specKey: 'ac' },
  ],
  bus: [
    { key: 'seats', label: 'Minimum seats', type: 'minNumber', specKey: 'seats', min: 10, max: 100, unit: 'seats', placeholder: 'e.g. 40' },
    { key: 'fuelType', label: 'Fuel type', type: 'enum', specKey: 'fuelType', options: FUEL_HEAVY },
    { key: 'bodyType', label: 'Body type', type: 'enum', specKey: 'bodyType', options: ['Staff', 'Tourist', 'School', 'Sleeper', 'Seater'] },
    { key: 'ac', label: 'Air conditioned', type: 'boolean', specKey: 'ac' },
    { key: 'permit', label: 'Commercial permit', type: 'boolean', specKey: 'permit' },
  ],
  truck: [
    { key: 'tonnage', label: 'Minimum payload (tonnage)', type: 'minNumber', specKey: 'tonnage', min: 0.5, max: 100, unit: 't', placeholder: 'e.g. 7.5' },
    { key: 'bodyType', label: 'Body type', type: 'enum', specKey: 'bodyType', options: ['Open', 'Closed', 'Container', 'Tanker', 'Flatbed', 'Refrigerated'] },
    { key: 'bodyLengthFt', label: 'Minimum body length', type: 'minNumber', specKey: 'bodyLengthFt', min: 4, max: 60, unit: 'ft', placeholder: 'e.g. 20' },
    { key: 'fuelType', label: 'Fuel type', type: 'enum', specKey: 'fuelType', options: FUEL_HEAVY },
    { key: 'transmission', label: 'Transmission', type: 'enum', specKey: 'transmission', options: TRANSMISSION_BASIC },
  ],
  trailer: [
    { key: 'capacityTons', label: 'Minimum capacity', type: 'minNumber', specKey: 'capacityTons', min: 1, max: 100, unit: 't', placeholder: 'e.g. 20' },
    { key: 'axles', label: 'Minimum axles', type: 'minNumber', specKey: 'axles', min: 1, max: 12, unit: 'axles', placeholder: 'e.g. 3' },
    { key: 'trailerType', label: 'Trailer type', type: 'enum', specKey: 'trailerType', options: ['Flatbed', 'Box', 'Tanker', 'Lowboy', 'Car Carrier'] },
  ],
  jcb: [
    { key: 'bucketCapacity', label: 'Minimum bucket capacity', type: 'minNumber', specKey: 'bucketCapacity', min: 0.1, max: 10, unit: 'm³', placeholder: 'e.g. 0.9' },
    { key: 'maxLiftHeight', label: 'Minimum lift height', type: 'minNumber', specKey: 'maxLiftHeight', min: 1, max: 30, unit: 'm', placeholder: 'e.g. 4' },
    { key: 'shiftHours', label: 'Minimum shift hours', type: 'minNumber', specKey: 'shiftHours', min: 1, max: 24, unit: 'hrs', placeholder: 'e.g. 8' },
    { key: 'operatorIncluded', label: 'Operator included', type: 'boolean', specKey: 'operatorIncluded' },
    { key: 'attachment', label: 'Attachment', type: 'text', specKey: 'attachment', maxLength: 80, placeholder: 'Breaker, auger, grapple…' },
  ],
  crane: [
    { key: 'boomLength', label: 'Minimum boom length', type: 'minNumber', specKey: 'boomLength', min: 5, max: 120, unit: 'm', placeholder: 'e.g. 24' },
    { key: 'maxLiftTons', label: 'Minimum max lift', type: 'minNumber', specKey: 'maxLiftTons', min: 0.5, max: 500, unit: 't', placeholder: 'e.g. 20' },
    { key: 'craneType', label: 'Crane type', type: 'enum', specKey: 'craneType', options: ['Mobile', 'Tower', 'Crawler', 'Pick & Carry'] },
    { key: 'operatorIncluded', label: 'Operator included', type: 'boolean', specKey: 'operatorIncluded' },
  ],
  equipment: [
    { key: 'attachment', label: 'Equipment / attachment', type: 'text', specKey: 'attachment', maxLength: 80, placeholder: 'Generator, compressor…' },
    { key: 'powerRating', label: 'Power rating', type: 'text', specKey: 'powerRating', maxLength: 40, placeholder: 'e.g. 5 kVA, 10 HP' },
    { key: 'operatorIncluded', label: 'Operator included', type: 'boolean', specKey: 'operatorIncluded' },
  ],
};

export type SpecFilterMap = Record<string, string>;

export function assetFiltersFor(assetClass?: string | null): AssetFilterFieldDefinition[] {
  return assetClass ? ASSET_CLASS_FILTERS[assetClass] ?? [] : [];
}

/** Canonical string value for a raw filter input, or undefined when invalid. */
export function validateSpecFilterValue(def: AssetFilterFieldDefinition, raw: unknown): string | undefined {
  const value = String(raw ?? '').trim();
  if (!value) return undefined;
  if (def.type === 'minNumber' || def.type === 'maxNumber') {
    const n = Number(value);
    if (!Number.isFinite(n)) return undefined;
    if (def.min !== undefined && n < def.min) return undefined;
    if (def.max !== undefined && n > def.max) return undefined;
    return String(n);
  }
  if (def.type === 'enum') {
    return (def.options ?? []).includes(value) ? value : undefined;
  }
  if (def.type === 'boolean') {
    const lower = value.toLowerCase();
    if (['true', '1', 'yes'].includes(lower)) return 'true';
    if (['false', '0', 'no'].includes(lower)) return 'false';
    return undefined;
  }
  if (value.length > (def.maxLength ?? 80)) return undefined;
  return value;
}

/** Keep only filters valid for the class, canonicalised in schema order. */
export function normalizeSpecFiltersForClass(
  assetClass: string | undefined,
  specs: SpecFilterMap | undefined | null,
): SpecFilterMap | undefined {
  const defs = assetFiltersFor(assetClass);
  if (!defs.length || !specs || typeof specs !== 'object') return undefined;
  const out: SpecFilterMap = {};
  for (const def of defs) {
    if (!(def.key in specs)) continue;
    const value = validateSpecFilterValue(def, specs[def.key]);
    if (value !== undefined) out[def.key] = value;
  }
  return Object.keys(out).length ? out : undefined;
}

/** Parse the URL/API `specs=key:value,...` param (inner values URI-encoded). */
export function parseSpecFiltersParam(assetClass: string | undefined, raw: string | null | undefined): SpecFilterMap | undefined {
  if (!raw) return undefined;
  const defs = assetFiltersFor(assetClass);
  if (!defs.length) return undefined;
  const byKey = new Map(defs.map((def) => [def.key, def]));
  const map: SpecFilterMap = {};
  for (const part of String(raw).split(',')) {
    const piece = part.trim();
    if (!piece) continue;
    const idx = piece.indexOf(':');
    if (idx <= 0) continue;
    const key = piece.slice(0, idx).trim();
    const def = byKey.get(key);
    if (!def) continue;
    let decoded = piece.slice(idx + 1);
    try {
      decoded = decodeURIComponent(decoded);
    } catch {
      continue;
    }
    const value = validateSpecFilterValue(def, decoded);
    if (value !== undefined) map[key] = value;
  }
  const canonical = normalizeSpecFiltersForClass(assetClass, map);
  return canonical;
}

/** Serialise in schema order as `key:encodedValue,...`; undefined when empty. */
export function serializeSpecFilters(assetClass: string | undefined, specs: SpecFilterMap | undefined | null): string | undefined {
  const normalized = normalizeSpecFiltersForClass(assetClass, specs);
  if (!normalized) return undefined;
  const parts: string[] = [];
  for (const def of assetFiltersFor(assetClass)) {
    const value = normalized[def.key];
    if (value === undefined) continue;
    parts.push(`${def.key}:${encodeURIComponent(value)}`);
  }
  return parts.length ? parts.join(',') : undefined;
}

export function specFilterShortValue(def: AssetFilterFieldDefinition, value: string): string {
  if (def.type === 'boolean') return value === 'true' ? 'Yes' : 'No';
  if (def.type === 'minNumber' || def.type === 'maxNumber') {
    const prefix = def.type === 'minNumber' ? '≥ ' : '≤ ';
    return `${prefix}${value}${def.unit ? ` ${def.unit}` : ''}`;
  }
  return value;
}

export interface SpecFilterChip {
  key: string;
  label: string;
  nextSpecs: SpecFilterMap | undefined;
}

/** Active-filter chips for the canonical search state (Page renders these). */
export function specFilterChips(assetClass: string | undefined, specs: SpecFilterMap | undefined | null): SpecFilterChip[] {
  const normalized = normalizeSpecFiltersForClass(assetClass, specs);
  if (!normalized) return [];
  const chips: SpecFilterChip[] = [];
  for (const def of assetFiltersFor(assetClass)) {
    const value = normalized[def.key];
    if (value === undefined) continue;
    const remaining: SpecFilterMap = { ...normalized };
    delete remaining[def.key];
    chips.push({
      key: def.key,
      label: `${def.label}: ${specFilterShortValue(def, value)}`,
      nextSpecs: Object.keys(remaining).length ? remaining : undefined,
    });
  }
  return chips;
}
