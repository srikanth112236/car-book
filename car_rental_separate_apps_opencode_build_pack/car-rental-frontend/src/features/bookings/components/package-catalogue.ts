import type { RentalPackage } from '@/features/bookings/types';
import type { ServiceOffering } from '@/features/catalog/api/service-offerings.api';
import {
  assetClassLabel,
  legacyTripTypeLabel,
  normalizeAssetClass,
  normalizeRentalModel,
  normalizeTripType,
  rentalModelLabel,
  tripTypeLabel,
  type AssetClassCode,
} from '@/features/catalog/taxonomy';
import {
  collectTripTypeDefinitions,
  offeringForModel,
  resolveRentalModelInOfferings,
  resolveTripTypeInCatalog,
  tripTypeDefinitionFor,
  tripTypeDisplayLabel,
} from '@/features/catalog/tenant-catalog';

export interface PackageCatalogueDefaults {
  /** Selected rental model code, or '' when the catalogue is empty. */
  rentalModel: string;
  /** Selected asset class code, or '' when the offering has no vehicle types. */
  assetClass: string;
  /** Canonical trip type code, or '' for "All trip types (default)". */
  tripType: string;
  /** True when a legacy package was missing explicit model/class and we inferred them. */
  inferred: boolean;
  /** Visible notes shown above the form: legacy prefill or catalogue problems. */
  warnings: string[];
}

/**
 * Exact wire label saved on packages for a trip type ('' when unknown).
 * Built-ins keep their legacy wire label (e.g. `Wedding & Events`); tenant-defined
 * trip types save their display label and resolve back through the catalogue.
 */
export function packageTripTypeLabel(
  code?: string | null,
  offerings: readonly ServiceOffering[] = [],
): string {
  const definitions = collectTripTypeDefinitions(offerings);
  const canonical = resolveTripTypeInCatalog(definitions, code);
  if (!canonical) return '';
  const builtInLegacy = legacyTripTypeLabel(canonical);
  if (builtInLegacy) return builtInLegacy;
  const definition = tripTypeDefinitionFor(definitions, canonical);
  return definition?.label || tripTypeLabel(canonical) || canonical;
}

export function rentalModelSelectOptions(
  offerings: readonly ServiceOffering[],
): { value: string; label: string }[] {
  return offerings.map((offering) => ({
    value: offering.rentalModel,
    label: offering.enabled ? offering.label : `${offering.label} (disabled)`,
  }));
}

export function tripTypeOptionsForOffering(
  offering: ServiceOffering | undefined,
): { value: string; label: string }[] {
  const definitions = collectTripTypeDefinitions(offering ? [offering] : []);
  return [
    { value: '', label: 'All trip types (default)' },
    ...(offering?.tripTypes ?? []).map((code) => ({
      value: code,
      label: tripTypeDisplayLabel(definitions, code),
    })),
  ];
}

export function assetClassOptionsForOffering(
  offering: ServiceOffering | undefined,
): { value: string; label: string }[] {
  return (offering?.assetClasses ?? []).map((code) => ({ value: code as string, label: assetClassLabel(code) }));
}

/**
 * Initial selector values for the package form.
 * Explicit catalogue fields saved on the package always win. Legacy packages
 * without them get a deterministic prefill (inferred from the stored trip
 * type where possible) plus a visible warning to review before saving.
 */
export function buildPackageCatalogueDefaults(
  pkg: RentalPackage | undefined,
  offerings: readonly ServiceOffering[],
): PackageCatalogueDefaults {
  const warnings: string[] = [];
  if (!offerings.length) {
    return {
      rentalModel: '',
      assetClass: '',
      tripType: '',
      inferred: false,
      warnings: ['Your service catalogue has not loaded yet. Try again in a moment.'],
    };
  }
  const definitions = collectTripTypeDefinitions(offerings);
  const enabled = offerings.filter((offering) => offering.enabled);
  if (!enabled.length) {
    warnings.push(
      'No services are enabled. Enable a service in Settings → Services & pricing before saving a plan.',
    );
  }

  if (!pkg) {
    const first = enabled[0] ?? offerings[0];
    return {
      rentalModel: first?.rentalModel ?? '',
      assetClass: first?.assetClasses[0] ?? 'car',
      tripType: '',
      inferred: false,
      warnings,
    };
  }

  const storedModel =
    resolveRentalModelInOfferings(offerings, pkg.rentalModel) ??
    normalizeRentalModel(pkg.rentalModel);
  const storedTrip =
    normalizeTripType(pkg.tripType) ??
    resolveTripTypeInCatalog(definitions, pkg.tripType);
  const storedAsset = normalizeAssetClass(pkg.assetClass);
  let inferred = false;

  let model: string | undefined = storedModel;
  if (!model) {
    // Legacy inference: prefer an enabled service covering the stored trip/class.
    const candidates = enabled.filter(
      (offering) =>
        (!storedTrip || offering.tripTypes.includes(storedTrip)) &&
        (!storedAsset || offering.assetClasses.includes(storedAsset)),
    );
    const fallback =
      candidates[0] ??
      enabled.find((offering) => !storedTrip || offering.tripTypes.includes(storedTrip)) ??
      enabled[0] ??
      offerings[0];
    model = fallback?.rentalModel;
    if (model) {
      inferred = true;
      const modelLabel = offeringForModel(offerings, model)?.label || rentalModelLabel(model);
      const from = pkg.tripType ? ` from its trip type “${pkg.tripType}”` : '';
      warnings.push(
        `This plan had no rental model saved. We prefilled “${modelLabel}”${from} — review and save to confirm.`,
      );
    }
  }

  const offering = offerings.find((entry) => entry.rentalModel === model);
  if (offering && !offering.enabled) {
    warnings.push(
      `${offering.label} is currently disabled. Enable it in Settings → Services & pricing or choose another rental model — this plan stays not bookable until then.`,
    );
  }

  let asset: AssetClassCode | undefined = storedAsset;
  if (!asset) {
    asset = offering?.assetClasses[0] ?? 'car';
    inferred = true;
    warnings.push(
      `This plan had no vehicle type saved. We prefilled “${assetClassLabel(asset)}” — review and save to confirm.`,
    );
  }
  if (offering && !offering.assetClasses.includes(asset) && offering.assetClasses.length > 0) {
    warnings.push(
      `${assetClassLabel(asset)} is not enabled for ${offering.label}. Choose one of its enabled vehicle types before saving.`,
    );
  }

  let tripType = '';
  if (storedTrip && offering?.tripTypes.includes(storedTrip)) {
    tripType = storedTrip;
  } else if (storedTrip && offering && !offering.tripTypes.includes(storedTrip)) {
    warnings.push(
      `Its trip type “${pkg.tripType}” is not offered for ${offering.label}. Pick a trip type offered by this service or “All trip types”.`,
    );
  } else if (pkg.tripType && !storedTrip) {
    warnings.push(
      `Its legacy trip type “${pkg.tripType}” is not in the catalogue. Pick a trip type offered by this service or “All trip types”.`,
    );
  }

  return {
    rentalModel: model ?? '',
    assetClass: asset ?? '',
    tripType,
    inferred,
    warnings,
  };
}

/** Validate the selected combination against the tenant catalogue before saving. */
export function validatePackageCatalogue(
  selection: { rentalModel: string; assetClass: string; tripType: string },
  offerings: readonly ServiceOffering[],
): string | null {
  if (!offerings.length) return 'Your service catalogue has not loaded yet. Try again in a moment.';
  if (!offerings.some((offering) => offering.enabled)) {
    return 'No services are enabled. Enable a service in Settings → Services & pricing before saving a plan.';
  }
  if (!selection.rentalModel) return 'Choose a rental model from your catalogue.';
  const offering =
    offerings.find((entry) => entry.rentalModel === selection.rentalModel) ??
    offeringForModel(offerings, selection.rentalModel);
  if (!offering) return `Unknown rental model “${selection.rentalModel}”. Choose a rental model from your catalogue.`;
  if (!offering.enabled) {
    return `${offering.label} is disabled for this workspace. Enable it in Settings → Services & pricing, or choose another rental model.`;
  }
  if (!selection.assetClass) return 'Choose a vehicle type for this plan.';
  if (!offering.assetClasses.includes(selection.assetClass as AssetClassCode)) {
    return `${assetClassLabel(selection.assetClass)} is not enabled for ${offering.label}. Add the vehicle type to this service in Settings → Services & pricing.`;
  }
  if (selection.tripType && !offering.tripTypes.includes(selection.tripType)) {
    const definitions = collectTripTypeDefinitions(offerings);
    return `${tripTypeDisplayLabel(definitions, selection.tripType)} is not offered for ${offering.label}. Choose a trip type offered by this service or “All trip types”.`;
  }
  return null;
}

/** Switching rental model keeps the vehicle type when still offered and clears the trip type. */
export function changePackageRentalModel(
  current: { rentalModel: string; assetClass: string; tripType: string },
  nextModel: string,
  offerings: readonly ServiceOffering[],
): { rentalModel: string; assetClass: string; tripType: string } {
  const offering = offerings.find((entry) => entry.rentalModel === nextModel);
  const keepsClass = Boolean(
    offering && offering.assetClasses.includes(current.assetClass as AssetClassCode),
  );
  return {
    rentalModel: nextModel,
    assetClass: keepsClass ? current.assetClass : offering?.assetClasses[0] ?? current.assetClass,
    tripType: '',
  };
}
