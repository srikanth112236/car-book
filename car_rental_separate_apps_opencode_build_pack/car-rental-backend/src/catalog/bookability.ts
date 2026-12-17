import { BadRequestException } from '@nestjs/common';
import {
  assetClassLabel,
  normalizeAssetClass,
  normalizeRentalModel,
  normalizeTripType,
  rentalModelLabel,
  tripTypeLabel,
  type AssetClassCode,
  type RentalModelCode,
  type TripTypeCode,
} from './taxonomy';
import type { ServiceOfferingView } from './service-offerings.service';

export interface BookabilityInput {
  rentalModel?: unknown;
  tripType?: unknown;
  assetClass?: unknown;
  bookingType?: unknown;
}

export interface BookabilityResolution {
  rentalModel?: RentalModelCode;
  tripType?: TripTypeCode;
  assetClass?: AssetClassCode;
}

/** Only unambiguous wizard tokens map to a rental model without explicit input. */
function modelFromBookingToken(value: unknown): RentalModelCode | undefined {
  const token = String(value ?? '').trim().toLowerCase();
  if (!token) return undefined;
  if (token === 'self-drive' || token === 'self drive' || token === 'selfdrive') return 'selfDrive';
  if (token === 'chauffeur' || token === 'relay-chauffeur' || token === 'relay chauffeur' || token === 'with driver' || token === 'with chauffeur') {
    return 'chauffeur';
  }
  return undefined;
}

/** Human-readable, actionable reason when a combination is not offered (or null when bookable). */
export function bookabilityIssue(
  offerings: readonly ServiceOfferingView[],
  input: BookabilityInput,
): string | null {
  try {
    resolveBookable({ offerings, ...input });
    return null;
  } catch (error: any) {
    return String(error?.message || 'This service combination is not available.');
  }
}

export function isBookable(
  offerings: readonly ServiceOfferingView[],
  input: BookabilityInput,
): boolean {
  return bookabilityIssue(offerings, input) === null;
}

/**
 * Strict asset-class × rental-model × trip-type rule used by every quote,
 * package and booking creation path. Legacy callers that omit the model and an
 * inferable trip type keep working; anything determinable is enforced.
 */
export function resolveBookable(
  input: { offerings: readonly ServiceOfferingView[] } & BookabilityInput,
): BookabilityResolution {
  const assetClass = normalizeAssetClass(input.assetClass);
  const tripType = normalizeTripType(input.tripType);

  let rentalModel: RentalModelCode | undefined;
  const rawModel = input.rentalModel;
  if (rawModel !== undefined && rawModel !== null && String(rawModel).trim() !== '') {
    rentalModel = normalizeRentalModel(rawModel);
    if (!rentalModel) throw new BadRequestException(`Unknown rental model '${String(rawModel)}'`);
  }
  if (!rentalModel) rentalModel = modelFromBookingToken(input.bookingType);

  // With only a trip type, resolve to an enabled offering that covers it.
  if (!rentalModel && tripType) {
    const candidates = input.offerings.filter(
      (offering) => offering.enabled && offering.tripTypes.includes(tripType),
    );
    const preferred = assetClass
      ? candidates.filter((offering) => offering.assetClasses.includes(assetClass))
      : candidates;
    const chosen = preferred[0] ?? candidates[0];
    if (!chosen) {
      throw new BadRequestException(
        `Trip type '${tripTypeLabel(tripType)}' is not offered by any enabled service. Enable it in Settings → Services & pricing.`,
      );
    }
    rentalModel = chosen.rentalModel;
  }

  if (rentalModel) {
    const offering = input.offerings.find((entry) => entry.rentalModel === rentalModel);
    if (!offering || !offering.enabled) {
      throw new BadRequestException(
        `${rentalModelLabel(rentalModel)} is disabled for this workspace. Enable it in Settings → Services & pricing.`,
      );
    }
    if (tripType && !offering.tripTypes.includes(tripType)) {
      throw new BadRequestException(
        `${tripTypeLabel(tripType)} is not offered for ${rentalModelLabel(rentalModel)}. Enable the trip type or choose another service in Settings → Services & pricing.`,
      );
    }
    if (assetClass && !offering.assetClasses.includes(assetClass)) {
      throw new BadRequestException(
        `${assetClassLabel(assetClass)} is not enabled for ${rentalModelLabel(rentalModel)}. Add the vehicle type to this service in Settings → Services & pricing.`,
      );
    }
  }

  return { rentalModel, tripType, assetClass };
}
