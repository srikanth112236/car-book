import {
  assetClassOnboardingLabel,
  normalizeAssetClass,
  normalizeRentalModel,
  normalizeTripType,
  rentalModelLabel,
  type AssetClassCode,
} from './taxonomy';
import type { ServiceOffering } from './api/service-offerings.api';
import {
  collectTripTypeDefinitions,
  resolveRentalModelInOfferings,
  resolveTripTypeInCatalog,
  tripTypeDisplayLabel,
} from './tenant-catalog';

export interface BookabilityCheckInput {
  rentalModel?: unknown;
  tripType?: unknown;
  assetClass?: unknown;
  bookingType?: unknown;
}

export interface BookabilityCheckResult {
  bookable: boolean;
  reason: string | null;
  rentalModel?: string;
  tripType?: string;
  assetClass?: AssetClassCode;
}

function modelFromBookingToken(value: unknown): string | undefined {
  const token = String(value ?? '').trim().toLowerCase();
  if (!token) return undefined;
  if (token === 'self-drive' || token === 'self drive' || token === 'selfdrive') return 'selfDrive';
  if (
    token === 'chauffeur' ||
    token === 'relay-chauffeur' ||
    token === 'relay chauffeur' ||
    token === 'with driver' ||
    token === 'with chauffeur'
  ) {
    return 'chauffeur';
  }
  return undefined;
}

/**
 * Mirror of `car-rental-backend/src/catalog/bookability.ts` for UI filtering.
 * Understands built-in and tenant-defined services / trip types via the
 * offerings list. Never throws: returns a human-readable reason when the
 * combination is not offered.
 */
export function checkBookable(
  offerings: readonly ServiceOffering[],
  input: BookabilityCheckInput,
): BookabilityCheckResult {
  const assetClass = normalizeAssetClass(input.assetClass);
  const definitions = collectTripTypeDefinitions(offerings);
  const rawTrip = input.tripType;
  let tripType: string | undefined = normalizeTripType(rawTrip);
  if (!tripType && rawTrip !== undefined && rawTrip !== null && String(rawTrip).trim() !== '') {
    tripType = resolveTripTypeInCatalog(definitions, rawTrip);
  }
  let rentalModel: string | undefined;

  const rawModel = input.rentalModel;
  if (rawModel !== undefined && rawModel !== null && String(rawModel).trim() !== '') {
    rentalModel = normalizeRentalModel(rawModel) ?? resolveRentalModelInOfferings(offerings, rawModel);
    if (!rentalModel) {
      return { bookable: false, reason: `Unknown rental model '${String(rawModel)}'`, tripType, assetClass };
    }
  }
  if (!rentalModel) rentalModel = modelFromBookingToken(input.bookingType);

  if (!rentalModel && tripType) {
    const candidates = offerings.filter(
      (offering) => offering.enabled && offering.tripTypes.includes(tripType),
    );
    if (!candidates.length) {
      const label = definitions.some((definition) => definition.code === tripType)
        ? tripTypeDisplayLabel(definitions, tripType)
        : tripType;
      const reason = `Trip type '${label}' is not offered by any enabled service. Enable it in Settings → Services & pricing.`;
      return { bookable: false, reason, tripType, assetClass };
    }
    const preferred = assetClass
      ? candidates.filter((offering) => offering.assetClasses.includes(assetClass))
      : candidates;
    rentalModel = (preferred[0] ?? candidates[0]).rentalModel;
  }

  if (rentalModel) {
    const offering = offerings.find((entry) => entry.rentalModel === rentalModel);
    const modelLabel = offering?.label || rentalModelLabel(rentalModel);
    if (!offering || !offering.enabled) {
      return {
        bookable: false,
        rentalModel,
        tripType,
        assetClass,
        reason: `${modelLabel} is disabled for this workspace. Enable it in Settings → Services & pricing.`,
      };
    }
    if (tripType && !offering.tripTypes.includes(tripType)) {
      return {
        bookable: false,
        rentalModel,
        tripType,
        assetClass,
        reason: `${tripTypeDisplayLabel(definitions, tripType)} is not offered for ${modelLabel}. Enable the trip type or choose another service in Settings → Services & pricing.`,
      };
    }
    if (assetClass && !offering.assetClasses.includes(assetClass)) {
      return {
        bookable: false,
        rentalModel,
        tripType,
        assetClass,
        reason: `${assetClassOnboardingLabel(assetClass)} is not enabled for ${modelLabel}. Add the vehicle type to this service in Settings → Services & pricing.`,
      };
    }
  }

  return { bookable: true, reason: null, rentalModel, tripType, assetClass };
}

export function packageBookability(
  pkg: { rentalModel?: string; tripType?: string; assetClass?: string },
  offerings: readonly ServiceOffering[],
): BookabilityCheckResult {
  return checkBookable(offerings, {
    rentalModel: pkg.rentalModel,
    tripType: pkg.tripType,
    assetClass: pkg.assetClass ?? 'car',
  });
}
