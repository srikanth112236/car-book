import {
  RENTAL_MODELS,
  TRIP_TYPES,
  catalogLookupKey,
  normalizeRentalModel,
  normalizeTripType,
  type RateUnit,
} from './taxonomy';
import type { ServiceOffering } from './api/service-offerings.api';

/** Built-in or tenant-defined trip type (mirror of backend catalog/tenant-catalog.ts). */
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

export function buildTripTypeCatalog(
  customDefinitions: ReadonlyArray<{ code?: string; label?: string; shortLabel?: string }>,
): TripTypeDefinition[] {
  const seen = new Set(BUILTIN_TRIP_TYPE_DEFINITIONS.map((entry) => entry.code));
  const custom: TripTypeDefinition[] = [];
  for (const row of customDefinitions ?? []) {
    const code = String(row?.code ?? '').trim();
    const label = String(row?.label ?? '').trim();
    if (!code || !label || seen.has(code) || normalizeTripType(code)) continue;
    seen.add(code);
    custom.push({ code, label, shortLabel: String(row?.shortLabel ?? '').trim() || label, custom: true });
  }
  return [...BUILTIN_TRIP_TYPE_DEFINITIONS, ...custom];
}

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

export function resolveRentalModelInOfferings(
  offerings: readonly Pick<ServiceOffering, 'rentalModel' | 'label' | 'custom'>[],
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

export function offeringForModel<T extends Pick<ServiceOffering, 'rentalModel' | 'label' | 'custom'>>(
  offerings: readonly T[],
  value: unknown,
): T | undefined {
  const code = resolveRentalModelInOfferings(offerings, value);
  if (!code) return undefined;
  return offerings.find((offering) => offering.rentalModel === code);
}

export function offeringLabel(
  offerings: readonly Pick<ServiceOffering, 'rentalModel' | 'label' | 'custom'>[],
  value: unknown,
): string {
  const offering = offeringForModel(offerings, value);
  return offering?.label || (value === undefined || value === null ? '' : String(value).trim());
}

/** Flatten built-in trip types plus any custom details carried by offerings. */
export function collectTripTypeDefinitions(
  offerings: readonly Pick<ServiceOffering, 'tripTypeDetails'>[],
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

/** Resolve a stored package trip type (canonical code or legacy/custom label) against the catalogue. */
export function resolvePackageTripType(
  offerings: readonly Pick<ServiceOffering, 'tripTypeDetails'>[],
  value: unknown,
): string | undefined {
  const builtIn = normalizeTripType(value);
  if (builtIn) return builtIn;
  return resolveTripTypeInCatalog(collectTripTypeDefinitions(offerings), value);
}

/** Resolve the tenant trip-type definitions from the API response (fallback: built-ins). */
export function tripDefinitionsFromResponse(
  tripTypes: readonly TripTypeDefinition[] | undefined,
  offerings: readonly Pick<ServiceOffering, 'tripTypeDetails'>[] = [],
): TripTypeDefinition[] {
  if (Array.isArray(tripTypes) && tripTypes.length) return [...tripTypes];
  return collectTripTypeDefinitions(offerings);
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
