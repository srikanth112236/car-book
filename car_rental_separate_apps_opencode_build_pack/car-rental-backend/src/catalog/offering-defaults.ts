import {
  RENTAL_MODELS,
  normalizeAssetClass,
  normalizeRentalModel,
  type AssetClassCode,
  type RateUnit,
  type RentalModelCode,
  type TripTypeCode,
} from './taxonomy';

/** Tenant-editable defaults stored on each ServiceOffering row. */
export interface ServiceOfferingDefaults {
  rateUnit: RateUnit;
  minUnits: number;
  includedKm: number;
  deposit: number;
  driverIncluded: boolean;
  driverPerDay: number;
  nightCharge: number;
  gstRate: number;
}

export const RATE_UNITS: readonly RateUnit[] = ['hour', 'day', 'week', 'month', 'km', 'trip', 'ton', 'lift'];

export function isRateUnit(value: unknown): value is RateUnit {
  return typeof value === 'string' && (RATE_UNITS as readonly string[]).includes(value);
}

/** Built-in starting values per rental model (rupees / kilometres / hours). */
const DEFAULT_VALUES: Record<RentalModelCode, ServiceOfferingDefaults> = {
  selfDrive: { rateUnit: 'day', minUnits: 1, includedKm: 300, deposit: 5000, driverIncluded: false, driverPerDay: 0, nightCharge: 0, gstRate: 0 },
  chauffeur: { rateUnit: 'day', minUnits: 1, includedKm: 80, deposit: 3000, driverIncluded: true, driverPerDay: 700, nightCharge: 300, gstRate: 0 },
  outstation: { rateUnit: 'day', minUnits: 1, includedKm: 250, deposit: 3000, driverIncluded: true, driverPerDay: 700, nightCharge: 500, gstRate: 0 },
  airportTransfer: { rateUnit: 'trip', minUnits: 1, includedKm: 40, deposit: 0, driverIncluded: true, driverPerDay: 0, nightCharge: 200, gstRate: 0 },
  monthlySubscription: { rateUnit: 'month', minUnits: 1, includedKm: 1000, deposit: 10000, driverIncluded: false, driverPerDay: 0, nightCharge: 0, gstRate: 0 },
  corporate: { rateUnit: 'month', minUnits: 1, includedKm: 1500, deposit: 0, driverIncluded: true, driverPerDay: 700, nightCharge: 500, gstRate: 0 },
  wedding: { rateUnit: 'day', minUnits: 1, includedKm: 100, deposit: 5000, driverIncluded: true, driverPerDay: 700, nightCharge: 500, gstRate: 0 },
  tourPackage: { rateUnit: 'day', minUnits: 1, includedKm: 300, deposit: 3000, driverIncluded: true, driverPerDay: 800, nightCharge: 500, gstRate: 0 },
  busStaff: { rateUnit: 'day', minUnits: 1, includedKm: 120, deposit: 5000, driverIncluded: true, driverPerDay: 800, nightCharge: 300, gstRate: 0 },
  other: { rateUnit: 'day', minUnits: 1, includedKm: 100, deposit: 0, driverIncluded: false, driverPerDay: 0, nightCharge: 0, gstRate: 0 },
};

export function defaultOfferingDefaults(model: RentalModelCode): ServiceOfferingDefaults {
  return { ...DEFAULT_VALUES[model] };
}

export function rentalModelDef(model: RentalModelCode) {
  const def = RENTAL_MODELS.find((entry) => entry.code === model);
  if (!def) throw new Error(`Unknown built-in rental model '${model}'`);
  return def;
}

/**
 * Recommended vehicle classes for a model, narrowed to the tenant's enabled
 * asset classes. When nothing overlaps, the model's own recommendation wins so
 * enabling a new service still produces a usable configuration.
 */
export function defaultOfferingAssetClasses(
  model: RentalModelCode,
  enabledAssetClasses?: readonly string[] | null,
): AssetClassCode[] {
  const recommended = [...rentalModelDef(model).assetClasses] as AssetClassCode[];
  const tenantEnabled = Array.isArray(enabledAssetClasses)
    ? enabledAssetClasses
        .map((code) => normalizeAssetClass(code))
        .filter((code): code is AssetClassCode => Boolean(code))
    : [];
  if (!tenantEnabled.length) return recommended;
  const overlap = recommended.filter((code) => tenantEnabled.includes(code));
  return overlap.length ? overlap : recommended;
}

export function defaultTripTypesForOffering(model: RentalModelCode): TripTypeCode[] {
  return [...rentalModelDef(model).defaultTripTypes] as TripTypeCode[];
}

/**
 * Which built-in models start enabled for a tenant. Legacy tenants with no
 * `settings.rentalModels` were unrestricted, so they keep all 10 enabled;
 * tenants that picked models keep only those.
 */
export function defaultEnabledModels(settingsRentalModels?: readonly string[] | null): RentalModelCode[] {
  const configured = Array.isArray(settingsRentalModels)
    ? Array.from(
        new Set(
          settingsRentalModels
            .map((value) => normalizeRentalModel(value))
            .filter((value): value is RentalModelCode => Boolean(value)),
        ),
      )
    : [];
  if (configured.length) return configured;
  return RENTAL_MODELS.map((entry) => entry.code);
}
