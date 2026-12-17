import {
  RENTAL_MODELS,
  TRIP_TYPES,
  assetClassOnboardingLabel,
  defaultOfferingAssetClasses,
  defaultOfferingDefaults,
  defaultOfferingTripTypes,
  isRateUnit,
  legacyTripTypeLabel,
  normalizeAssetClass,
  normalizeRentalModel,
  normalizeTripType,
  rentalModelLabel,
  tripTypeLabel,
  type AssetClassCode,
  type OfferingDefaults,
  type RateUnit,
  type RentalModelCode,
  type TripTypeCode,
} from '@/features/catalog/taxonomy';

export type OfferingDefaultsDraft = {
  rateUnit: string;
  minUnits: string;
  includedKm: string;
  deposit: string;
  driverIncluded: boolean;
  driverPerDay: string;
  nightCharge: string;
  gstRate: string;
};

export type OfferingPlanEntry = {
  rentalModel: string;
  assetClasses: string[];
  tripTypes: string[];
  defaults: OfferingDefaultsDraft;
};

export type OfferingInputPayload = {
  rentalModel: string;
  enabled: boolean;
  assetClasses: string[];
  tripTypes: string[];
  defaults: OfferingDefaults;
};

export type PackageDraft = {
  name: string;
  vehicleCategory: string;
  assetClass: string;
  rentalModel: string;
  tripType: string;
  hours: string;
  km: string;
  basePrice: string;
  extraKmRate: string;
  extraHourRate: string;
  driverAllowance: string;
  driverPerDay: string;
};

const FALLBACK_DEFAULTS: OfferingDefaults = {
  rateUnit: 'day', minUnits: 1, includedKm: 0, deposit: 0, driverIncluded: false, driverPerDay: 0, nightCharge: 0, gstRate: 0,
};

const NUMERIC_DEFAULT_LIMITS: Array<[keyof OfferingDefaultsDraft, string, number, number]> = [
  ['minUnits', 'Minimum units', 0, 10000],
  ['includedKm', 'Included km', 0, 1000000],
  ['deposit', 'Security deposit', 0, 10000000],
  ['driverPerDay', 'Driver per day', 0, 1000000],
  ['nightCharge', 'Night charge', 0, 1000000],
  ['gstRate', 'GST', 0, 28],
];

function numText(value: unknown, fallback: number): string {
  if (value === undefined || value === null || value === '') return String(fallback);
  const numeric = Number(value);
  return Number.isFinite(numeric) && numeric >= 0 ? String(numeric) : String(fallback);
}

function numberOrZero(value: string): number {
  const numeric = Number(String(value ?? '').trim());
  return Number.isFinite(numeric) && numeric >= 0 ? numeric : 0;
}

function dedupe<T>(values: T[]): T[] {
  return Array.from(new Set(values));
}

export function defaultsToDraft(
  source?: Partial<OfferingDefaults> | null,
  fallback: OfferingDefaults = FALLBACK_DEFAULTS,
): OfferingDefaultsDraft {
  const src: Partial<OfferingDefaults> = source && typeof source === 'object' ? source : {};
  return {
    rateUnit: isRateUnit(src.rateUnit) ? src.rateUnit : fallback.rateUnit,
    minUnits: numText(src.minUnits, fallback.minUnits),
    includedKm: numText(src.includedKm, fallback.includedKm),
    deposit: numText(src.deposit, fallback.deposit),
    driverIncluded: typeof src.driverIncluded === 'boolean' ? src.driverIncluded : fallback.driverIncluded,
    driverPerDay: numText(src.driverPerDay, fallback.driverPerDay),
    nightCharge: numText(src.nightCharge, fallback.nightCharge),
    gstRate: numText(src.gstRate, fallback.gstRate),
  };
}

function validAssetClasses(values: unknown): AssetClassCode[] | null {
  if (!Array.isArray(values)) return null;
  return dedupe(
    values
      .map((value) => normalizeAssetClass(value))
      .filter((value): value is AssetClassCode => Boolean(value)),
  );
}

function validTripTypes(values: unknown): TripTypeCode[] | null {
  if (!Array.isArray(values)) return null;
  return dedupe(
    values
      .map((value) => normalizeTripType(value))
      .filter((value): value is TripTypeCode => Boolean(value)),
  );
}

/**
 * Builds the 10-entry offering plan for the wizard, merging any autosaved draft
 * values over the built-in defaults derived from the selected fleet types.
 */
export function buildOfferingPlan(
  enabledAssetClasses: readonly string[],
  _rentalModels: readonly string[] | undefined,
  saved?: readonly any[] | null,
): OfferingPlanEntry[] {
  const classes = (Array.isArray(enabledAssetClasses) ? enabledAssetClasses : [])
    .map((code) => normalizeAssetClass(code))
    .filter((code): code is AssetClassCode => Boolean(code));
  const savedByModel = new Map<string, any>();
  for (const item of Array.isArray(saved) ? saved : []) {
    const code = normalizeRentalModel(item?.rentalModel);
    if (code && !savedByModel.has(code)) savedByModel.set(code, item);
  }
  return RENTAL_MODELS.map((model) => {
    const base = defaultOfferingDefaults(model.code);
    const item = savedByModel.get(model.code);
    if (!item) {
      return {
        rentalModel: model.code,
        assetClasses: defaultOfferingAssetClasses(model.code, classes),
        tripTypes: defaultOfferingTripTypes(model.code),
        defaults: defaultsToDraft(base, base),
      };
    }
    return {
      rentalModel: model.code,
      assetClasses: validAssetClasses(item.assetClasses) ?? defaultOfferingAssetClasses(model.code, classes),
      tripTypes: validTripTypes(item.tripTypes) ?? defaultOfferingTripTypes(model.code),
      defaults: defaultsToDraft(item.defaults, base),
    };
  });
}

export function findOfferingEntry(
  plan: readonly OfferingPlanEntry[],
  rentalModel: string,
): OfferingPlanEntry | undefined {
  return plan.find((entry) => entry.rentalModel === rentalModel);
}

/** When a model is newly enabled, refill any blank vehicle/trip selection from defaults. */
export function fillOfferingDefaults(
  entry: OfferingPlanEntry,
  enabledAssetClasses: readonly string[],
): OfferingPlanEntry {
  const code = normalizeRentalModel(entry.rentalModel);
  if (!code) return entry;
  const assetClasses = entry.assetClasses.length
    ? entry.assetClasses
    : defaultOfferingAssetClasses(code, enabledAssetClasses);
  const tripTypes = entry.tripTypes.length ? entry.tripTypes : defaultOfferingTripTypes(code);
  return { ...entry, assetClasses: [...assetClasses], tripTypes: [...tripTypes] };
}

export function syncOfferingPlanAssetClasses(
  plan: readonly OfferingPlanEntry[],
  enabledAssetClasses: readonly string[],
  addedAssetClasses: readonly string[] = [],
): OfferingPlanEntry[] {
  const allowed = new Set(
    enabledAssetClasses.map((code) => normalizeAssetClass(code)).filter((code): code is AssetClassCode => Boolean(code)),
  );
  const added = new Set(
    addedAssetClasses.map((code) => normalizeAssetClass(code)).filter((code): code is AssetClassCode => Boolean(code)),
  );
  return plan.map((entry) => {
    const code = normalizeRentalModel(entry.rentalModel);
    const recommended = code
      ? (RENTAL_MODELS.find((model) => model.code === code)?.assetClasses as readonly string[] | undefined) ?? []
      : [];
    const result = new Set(
      entry.assetClasses
        .map((assetClass) => normalizeAssetClass(assetClass))
        .filter((assetClass): assetClass is AssetClassCode => assetClass !== undefined && allowed.has(assetClass)),
    );
    // Newly added fleet types become available to services that commonly use them.
    for (const assetClass of added) {
      if (allowed.has(assetClass) && recommended.includes(assetClass)) result.add(assetClass);
    }
    if (result.size) return { ...entry, assetClasses: Array.from(result) };
    if (!code) return { ...entry, assetClasses: [] };
    return { ...entry, assetClasses: defaultOfferingAssetClasses(code, enabledAssetClasses) };
  });
}

export function toggleOfferingAssetClass(
  plan: readonly OfferingPlanEntry[],
  rentalModel: string,
  assetClass: string,
): OfferingPlanEntry[] {
  const normalized = normalizeAssetClass(assetClass);
  if (!normalized) return [...plan];
  return plan.map((entry) => {
    if (entry.rentalModel !== rentalModel) return entry;
    const selected = entry.assetClasses.includes(normalized);
    return {
      ...entry,
      assetClasses: selected
        ? entry.assetClasses.filter((code) => code !== normalized)
        : [...entry.assetClasses, normalized],
    };
  });
}

export function toggleOfferingTripType(
  plan: readonly OfferingPlanEntry[],
  rentalModel: string,
  tripType: string,
): OfferingPlanEntry[] {
  const normalized = normalizeTripType(tripType);
  if (!normalized) return [...plan];
  return plan.map((entry) => {
    if (entry.rentalModel !== rentalModel) return entry;
    const selected = entry.tripTypes.includes(normalized);
    return {
      ...entry,
      tripTypes: selected
        ? entry.tripTypes.filter((code) => code !== normalized)
        : [...entry.tripTypes, normalized],
    };
  });
}

export function updateOfferingDefaults(
  plan: readonly OfferingPlanEntry[],
  rentalModel: string,
  patch: Partial<OfferingDefaultsDraft>,
): OfferingPlanEntry[] {
  return plan.map((entry) =>
    entry.rentalModel === rentalModel
      ? { ...entry, defaults: { ...entry.defaults, ...patch } }
      : entry,
  );
}

/** Trip types shown for a model: recommended + selected, optionally all built-ins. */
export function visibleTripTypesForOffering(
  entry: OfferingPlanEntry,
  showAll: boolean,
): Array<{ code: TripTypeCode; label: string }> {
  const code = normalizeRentalModel(entry.rentalModel);
  const recommended = code ? defaultOfferingTripTypes(code) : [];
  const selected = entry.tripTypes
    .map((value) => normalizeTripType(value))
    .filter((value): value is TripTypeCode => Boolean(value));
  const codes = showAll
    ? TRIP_TYPES.map((item) => item.code)
    : dedupe([...recommended, ...selected]);
  return codes.map((tripCode) => {
    const def = TRIP_TYPES.find((item) => item.code === tripCode)!;
    return { code: tripCode, label: def.shortLabel };
  });
}

/** Non-blocking guidance: the asset-class × rental-model matrix is advisory in onboarding. */
export function offeringAdvisories(entry: OfferingPlanEntry): string[] {
  const code = normalizeRentalModel(entry.rentalModel);
  if (!code) return [];
  const model = RENTAL_MODELS.find((item) => item.code === code)!;
  const recommended = new Set<string>(model.assetClasses);
  if (entry.assetClasses.length && !entry.assetClasses.some((assetClass) => recommended.has(assetClass))) {
    return [
      `Advisory: none of the chosen vehicle types are typical for ${model.label}. You can still continue — new bookings for this combination may be limited.`,
    ];
  }
  return [];
}

export function validateOfferingPlan(
  plan: readonly OfferingPlanEntry[],
  enabledModels: readonly string[],
): string | null {
  for (const rawCode of enabledModels) {
    const code = normalizeRentalModel(rawCode);
    if (!code) continue;
    const label = rentalModelLabel(code);
    const entry = findOfferingEntry(plan, code);
    if (!entry) return `Choose a vehicle type and trip type for ${label}.`;
    if (!entry.assetClasses.length) return `Select at least one vehicle type for ${label}.`;
    if (!entry.tripTypes.length) return `Select at least one trip type for ${label}.`;
    if (!isRateUnit(entry.defaults.rateUnit)) return `Choose a rate unit for ${label}.`;
    for (const [key, name, min, max] of NUMERIC_DEFAULT_LIMITS) {
      const raw = String(entry.defaults[key] ?? '').trim();
      if (!raw) continue;
      const value = Number(raw);
      if (!Number.isFinite(value) || value < min || value > max) {
        return `${name} for ${label} must be between ${min} and ${max}.`;
      }
    }
  }
  return null;
}

export function serializeOfferingPlan(
  plan: readonly OfferingPlanEntry[],
  enabledModels: readonly string[],
): OfferingInputPayload[] {
  const enabled = new Set(
    enabledModels
      .map((code) => normalizeRentalModel(code))
      .filter((code): code is RentalModelCode => Boolean(code)),
  );
  return RENTAL_MODELS.map((model) => {
    const fallback = defaultOfferingDefaults(model.code);
    const entry = findOfferingEntry(plan, model.code);
    const draft = entry?.defaults ?? defaultsToDraft(fallback, fallback);
    return {
      rentalModel: model.code,
      enabled: enabled.has(model.code),
      assetClasses: entry ? [...entry.assetClasses] : [],
      tripTypes: entry ? [...entry.tripTypes] : [],
      defaults: {
        rateUnit: (isRateUnit(draft.rateUnit) ? draft.rateUnit : fallback.rateUnit) as RateUnit,
        minUnits: numberOrZero(draft.minUnits),
        includedKm: numberOrZero(draft.includedKm),
        deposit: numberOrZero(draft.deposit),
        driverIncluded: Boolean(draft.driverIncluded),
        driverPerDay: numberOrZero(draft.driverPerDay),
        nightCharge: numberOrZero(draft.nightCharge),
        gstRate: numberOrZero(draft.gstRate),
      },
    };
  });
}

export type TripTypeOption = { code: TripTypeCode; value: string; label: string };

/** Legacy-wire-value options for the package editor, limited to a model's offered trip types. */
export function tripTypeOptionsForOffering(entry: OfferingPlanEntry | undefined): TripTypeOption[] {
  if (!entry) return [];
  const codes = dedupe(
    entry.tripTypes
      .map((value) => normalizeTripType(value))
      .filter((value): value is TripTypeCode => Boolean(value)),
  );
  return codes.map((code) => ({
    code,
    value: legacyTripTypeLabel(code) ?? code,
    label: TRIP_TYPES.find((item) => item.code === code)?.shortLabel ?? code,
  }));
}

export function defaultTripTypeOption(entry: OfferingPlanEntry | undefined): string {
  const options = tripTypeOptionsForOffering(entry);
  return options[0]?.value ?? legacyTripTypeLabel('local-hourly') ?? 'Local Rental (Hourly)';
}

export function defaultRentalModelForTripType(tripType: unknown, enabledModels: readonly string[]): string {
  const enabled = enabledModels
    .map((code) => normalizeRentalModel(code))
    .filter((code): code is RentalModelCode => Boolean(code));
  const tripCode = normalizeTripType(tripType);
  if (tripCode) {
    const match = RENTAL_MODELS.find(
      (model) => enabled.includes(model.code) && (model.defaultTripTypes as readonly string[]).includes(tripCode),
    );
    if (match) return match.code;
  }
  return enabled[0] || 'selfDrive';
}

export interface PackageTemplate {
  vehicleCategory: string;
  labelPart: string;
  hours: number;
  km: number;
  basePrice: number;
  extraKmRate: number;
  extraHourRate: number;
}

export function packageTemplatesForAssetClass(assetClass: string): PackageTemplate[] {
  switch (assetClass) {
    case 'car':
      return [
        { vehicleCategory: 'Sedan', labelPart: 'Sedan', hours: 8, km: 80, basePrice: 2499, extraKmRate: 18, extraHourRate: 250 },
        { vehicleCategory: 'SUV', labelPart: 'SUV', hours: 8, km: 80, basePrice: 3499, extraKmRate: 22, extraHourRate: 300 },
      ];
    case 'bike':
      return [{ vehicleCategory: 'Bike', labelPart: 'Bike', hours: 4, km: 40, basePrice: 499, extraKmRate: 5, extraHourRate: 60 }];
    case 'threeWheeler':
      return [{ vehicleCategory: 'Other', labelPart: 'Auto', hours: 4, km: 40, basePrice: 799, extraKmRate: 8, extraHourRate: 90 }];
    case 'tempo':
      return [{ vehicleCategory: 'Tempo', labelPart: 'Tempo', hours: 8, km: 80, basePrice: 2999, extraKmRate: 20, extraHourRate: 250 }];
    case 'bus':
      return [{ vehicleCategory: 'Bus', labelPart: 'Bus', hours: 12, km: 120, basePrice: 6999, extraKmRate: 28, extraHourRate: 450 }];
    case 'truck':
      return [{ vehicleCategory: 'Truck', labelPart: 'Truck', hours: 8, km: 80, basePrice: 3999, extraKmRate: 25, extraHourRate: 350 }];
    default:
      return [{
        vehicleCategory: 'Other',
        labelPart: assetClassOnboardingLabel(assetClass),
        hours: 8,
        km: 80,
        basePrice: 3999,
        extraKmRate: 25,
        extraHourRate: 350,
      }];
  }
}

const MODEL_PACKAGE_TAG: Record<string, string> = {
  chauffeur: 'Chauffeur',
  outstation: 'Outstation',
  airportTransfer: 'Airport',
  monthlySubscription: 'Monthly',
  corporate: 'Corporate',
  wedding: 'Wedding',
  tourPackage: 'Tour',
  busStaff: 'Staff',
  other: 'Custom',
};

/**
 * Generates starter packages per selected rental model × serving vehicle class.
 * A self-drive local-hourly plan keeps its classic name ("Sedan 8H / 80KM");
 * other models get a model/trip-qualified name so every combination is distinct.
 */
export function starterPackagesForPlan(input: {
  enabledAssetClasses: readonly string[];
  rentalModels: readonly string[];
  offerings: readonly OfferingPlanEntry[];
  limit?: number;
}): PackageDraft[] {
  const enabledClasses = dedupe(
    (input.enabledAssetClasses || [])
      .map((code) => normalizeAssetClass(code))
      .filter((code): code is AssetClassCode => Boolean(code)),
  );
  if (!enabledClasses.length) return [];
  const enabledModels = new Set(
    (input.rentalModels || [])
      .map((code) => normalizeRentalModel(code))
      .filter((code): code is RentalModelCode => Boolean(code)),
  );
  const limit = input.limit ?? 12;
  const rows: PackageDraft[] = [];
  const names = new Set<string>();

  for (const model of RENTAL_MODELS) {
    if (!enabledModels.has(model.code)) continue;
    if (rows.length >= limit) break;

    const entry = findOfferingEntry(input.offerings, model.code);
    const entryClasses = dedupe(
      (entry?.assetClasses || [])
        .map((code) => normalizeAssetClass(code))
        .filter((code): code is AssetClassCode => Boolean(code)),
    );
    let servingClasses = entryClasses.filter((code) => enabledClasses.includes(code));
    if (!servingClasses.length) {
      servingClasses = defaultOfferingAssetClasses(model.code, enabledClasses).filter((code) =>
        enabledClasses.includes(code),
      );
    }
    if (!servingClasses.length) continue;

    const selectedTripCodes = (entry?.tripTypes || [])
      .map((value) => normalizeTripType(value))
      .filter((value): value is TripTypeCode => Boolean(value));
    // Primary trip type follows the model's recommended order, not the order chips were clicked.
    const tripCode: TripTypeCode =
      model.defaultTripTypes.find((code) => selectedTripCodes.includes(code)) ??
      selectedTripCodes[0] ??
      model.defaultTripTypes[0];
    const wireTripType = legacyTripTypeLabel(tripCode) ?? legacyTripTypeLabel('local-hourly') ?? 'Local Rental (Hourly)';
    const isLocalHourly = tripCode === 'local-hourly';
    const defaults = entry?.defaults ?? defaultsToDraft(defaultOfferingDefaults(model.code));
    const driverPerDay = defaults.driverIncluded ? String(numberOrZero(defaults.driverPerDay) || 700) : '0';
    const includedKm = numberOrZero(defaults.includedKm);
    const tag = MODEL_PACKAGE_TAG[model.code] ?? '';
    const isMonthly = tripCode === 'monthly' || tripCode === 'monthly-billing';

    for (const assetClass of servingClasses) {
      for (const tpl of packageTemplatesForAssetClass(assetClass)) {
        if (rows.length >= limit) break;
        const name = isLocalHourly
          ? `${tpl.labelPart}${tag ? ` ${tag}` : ''} ${tpl.hours}H / ${tpl.km}KM`
          : `${tpl.labelPart} ${tripTypeLabel(tripCode)}`;
        if (names.has(name)) continue;
        names.add(name);
        rows.push({
          name,
          vehicleCategory: tpl.vehicleCategory,
          assetClass,
          rentalModel: model.code,
          tripType: wireTripType,
          hours: String(isMonthly ? 720 : tpl.hours),
          km: String(isLocalHourly ? tpl.km : includedKm > 0 ? includedKm : tpl.km),
          basePrice: String(isMonthly ? tpl.basePrice * 20 : tpl.basePrice),
          extraKmRate: String(tpl.extraKmRate),
          extraHourRate: String(tpl.extraHourRate),
          driverAllowance: '0',
          driverPerDay,
        });
      }
    }
  }
  return rows;
}
