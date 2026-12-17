import {
  assetClassOnboardingLabel,
  normalizeAssetClass,
  normalizeRentalModel,
  normalizeTripType,
  rentalModelLabel,
  tripTypeLabel,
  type AssetClassCode,
  type RentalModelCode,
  type TripTypeCode,
} from './taxonomy';
import type { ServiceOffering } from './api/service-offerings.api';

export interface BookabilityCheckInput {
  rentalModel?: unknown;
  tripType?: unknown;
  assetClass?: unknown;
  bookingType?: unknown;
}

export interface BookabilityCheckResult {
  bookable: boolean;
  reason: string | null;
  rentalModel?: RentalModelCode;
  tripType?: TripTypeCode;
  assetClass?: AssetClassCode;
}

function modelFromBookingToken(value: unknown): RentalModelCode | undefined {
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
 * Never throws: returns a human-readable reason when the combination is not offered.
 */
export function checkBookable(
  offerings: readonly ServiceOffering[],
  input: BookabilityCheckInput,
): BookabilityCheckResult {
  const assetClass = normalizeAssetClass(input.assetClass);
  const tripType = normalizeTripType(input.tripType);
  let rentalModel: RentalModelCode | undefined;

  const rawModel = input.rentalModel;
  if (rawModel !== undefined && rawModel !== null && String(rawModel).trim() !== '') {
    rentalModel = normalizeRentalModel(rawModel);
    if (!rentalModel) {
      return { bookable: false, reason: `Unknown rental model '${String(rawModel)}'`, tripType, assetClass };
    }
  }
  if (!rentalModel) rentalModel = modelFromBookingToken(input.bookingType);

  if (!rentalModel && tripType) {
    const candidates = offerings.filter((offering) => offering.enabled && offering.tripTypes.includes(tripType));
    const preferred = assetClass
      ? candidates.filter((offering) => offering.assetClasses.includes(assetClass))
      : candidates;
    const chosen = preferred[0] ?? candidates[0];
    if (!chosen) {
      const reason = `Trip type '${tripTypeLabel(tripType)}' is not offered by any enabled service. Enable it in Settings → Services & pricing.`;
      return { bookable: false, reason, tripType, assetClass };
    }
    rentalModel = chosen.rentalModel;
  }

  if (rentalModel) {
    const offering = offerings.find((entry) => entry.rentalModel === rentalModel);
    if (!offering || !offering.enabled) {
      return {
        bookable: false,
        rentalModel,
        tripType,
        assetClass,
        reason: `${rentalModelLabel(rentalModel)} is disabled for this workspace. Enable it in Settings → Services & pricing.`,
      };
    }
    if (tripType && !offering.tripTypes.includes(tripType)) {
      return {
        bookable: false,
        rentalModel,
        tripType,
        assetClass,
        reason: `${tripTypeLabel(tripType)} is not offered for ${rentalModelLabel(rentalModel)}. Enable the trip type or choose another service in Settings → Services & pricing.`,
      };
    }
    if (assetClass && !offering.assetClasses.includes(assetClass)) {
      return {
        bookable: false,
        rentalModel,
        tripType,
        assetClass,
        reason: `${assetClassOnboardingLabel(assetClass)} is not enabled for ${rentalModelLabel(rentalModel)}. Add the vehicle type to this service in Settings → Services & pricing.`,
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
