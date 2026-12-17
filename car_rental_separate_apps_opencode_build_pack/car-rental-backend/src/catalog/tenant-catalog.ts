import {
  RENTAL_MODELS,
  TRIP_TYPES,
  catalogLookupKey,
  normalizeRentalModel,
  normalizeTripType,
  type RateUnit,
} from './taxonomy';

/**
 * A trip-type definition exposed by the tenant catalogue: the 19 built-ins
 * plus any trip types the tenant has defined (P5). `code` is what packages,
 * quotes, bookings and rate-card rules store (packages keep the label as their
 * legacy wire value, which resolves back to the code through this catalogue).
 */
export interface TripTypeDefinition {
  code: string;
  label: string;
  shortLabel: string;
  legacyLabel?: string;
  custom: boolean;
  rateUnits?: readonly RateUnit[];
}

export const BUILTIN_TRIP_TYPE_DEFINITIONS: readonly TripTypeDefinition[] = TRIP_TYPES.map((entry) => ({
  code: entry.code,
  label: entry.label,
  shortLabel: entry.shortLabel,
  ...('legacyLabel' in entry ? { legacyLabel: entry.legacyLabel } : {}),
  custom: false,
  rateUnits: entry.rateUnits,
}));

export function isBuiltInRentalModelCode(value: unknown): boolean {
  return RENTAL_MODELS.some((entry) => entry.code === value);
}

/** Built-in trip types first, then valid custom rows in creation order. */
export function buildTripTypeCatalog(
  customRows: ReadonlyArray<{ code?: unknown; label?: unknown; shortLabel?: unknown }>,
): TripTypeDefinition[] {
  const seen = new Set(BUILTIN_TRIP_TYPE_DEFINITIONS.map((entry) => entry.code));
  const custom: TripTypeDefinition[] = [];
  for (const row of customRows ?? []) {
    const code = String(row?.code ?? '').trim();
    const label = String(row?.label ?? '').trim();
    if (!code || !label || seen.has(code) || normalizeTripType(code)) continue;
    seen.add(code);
    const shortLabel = String(row?.shortLabel ?? '').trim() || label;
    custom.push({ code, label, shortLabel, custom: true });
  }
  return [...BUILTIN_TRIP_TYPE_DEFINITIONS, ...custom];
}

/** Resolve a canonical code, built-in label/alias or custom code/label to a trip-type code. */
export function resolveTripTypeInCatalog(
  definitions: readonly TripTypeDefinition[],
  value: unknown,
): string | undefined {
  const builtIn = normalizeTripType(value);
  if (builtIn) return builtIn;
  const key = catalogLookupKey(value);
  if (!key) return undefined;
  const match = definitions.find(
    (definition) =>
      catalogLookupKey(definition.code) === key ||
      catalogLookupKey(definition.label) === key ||
      (definition.shortLabel && catalogLookupKey(definition.shortLabel) === key) ||
      (definition.legacyLabel && catalogLookupKey(definition.legacyLabel) === key),
  );
  return match?.code;
}

export function tripTypeDefinitionFor(
  definitions: readonly TripTypeDefinition[],
  value: unknown,
): TripTypeDefinition | undefined {
  const code = resolveTripTypeInCatalog(definitions, value);
  if (!code) return undefined;
  return (
    definitions.find((definition) => definition.code === code) ??
    BUILTIN_TRIP_TYPE_DEFINITIONS.find((definition) => definition.code === code)
  );
}

export function tripTypeDisplayLabel(
  definitions: readonly TripTypeDefinition[],
  value: unknown,
  opts: { short?: boolean } = {},
): string {
  const definition = tripTypeDefinitionFor(definitions, value);
  if (definition) return opts.short ? definition.shortLabel || definition.label : definition.label;
  const builtIn = normalizeTripType(value);
  const builtInDef = builtIn
    ? BUILTIN_TRIP_TYPE_DEFINITIONS.find((definition) => definition.code === builtIn)
    : undefined;
  if (builtInDef) return opts.short ? builtInDef.shortLabel : builtInDef.label;
  return value === undefined || value === null ? '' : String(value).trim();
}

export interface CatalogueOfferingLike {
  rentalModel: string;
  label: string;
  enabled?: boolean;
  custom?: boolean;
  assetClasses: readonly string[];
  tripTypes: readonly string[];
  tripTypeDetails?: readonly TripTypeDefinition[];
}

/**
 * Resolve a rental model code, built-in alias/label or a tenant-defined custom
 * service code/label to the canonical code stored on the offering.
 */
export function resolveRentalModelInOfferings(
  offerings: readonly CatalogueOfferingLike[],
  value: unknown,
): string | undefined {
  const builtIn = normalizeRentalModel(value);
  if (builtIn) return builtIn;
  const key = catalogLookupKey(value);
  if (!key) return undefined;
  const match = offerings.find(
    (offering) =>
      catalogLookupKey(offering.rentalModel) === key ||
      (offering.custom && catalogLookupKey(offering.label) === key),
  );
  return match?.rentalModel;
}

export function offeringForModel(
  offerings: readonly CatalogueOfferingLike[],
  value: unknown,
): CatalogueOfferingLike | undefined {
  const code = resolveRentalModelInOfferings(offerings, value);
  if (!code) return undefined;
  return offerings.find((offering) => offering.rentalModel === code);
}

export function offeringLabel(
  offerings: readonly CatalogueOfferingLike[],
  value: unknown,
): string {
  const offering = offeringForModel(offerings, value);
  if (offering) return offering.label;
  return value === undefined || value === null ? '' : String(value).trim();
}

/** Flatten built-ins plus any custom trip-type details carried by offerings. */
export function collectTripTypeDefinitions(
  offerings: readonly CatalogueOfferingLike[],
): TripTypeDefinition[] {
  const map = new Map<string, TripTypeDefinition>();
  for (const base of BUILTIN_TRIP_TYPE_DEFINITIONS) map.set(base.code, base);
  for (const offering of offerings ?? []) {
    for (const definition of offering?.tripTypeDetails ?? []) {
      if (!definition?.code || !definition?.label || map.has(definition.code)) continue;
      map.set(definition.code, {
        code: definition.code,
        label: definition.label,
        shortLabel: definition.shortLabel || definition.label,
        ...(definition.legacyLabel ? { legacyLabel: definition.legacyLabel } : {}),
        custom: Boolean(definition.custom),
        ...(definition.rateUnits ? { rateUnits: definition.rateUnits } : {}),
      });
    }
  }
  return Array.from(map.values());
}

export function slugifyCatalogLabel(value: unknown): string {
  return String(value ?? '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40)
    .replace(/-+$/g, '');
}

/** Unique generated custom code, e.g. `custom_drone-shows`, `custom_drone-shows-2`. */
export function generateCustomCode(
  label: unknown,
  existingCodes: Iterable<string>,
  prefix = 'custom',
): string {
  const slug = slugifyCatalogLabel(label) || 'service';
  const taken = new Set(Array.from(existingCodes, (code) => String(code ?? '').trim().toLowerCase()));
  const base = `${prefix}_${slug}`;
  let code = base;
  let suffix = 2;
  while (taken.has(code.toLowerCase())) {
    code = `${base}-${suffix}`;
    suffix += 1;
  }
  return code;
}
