import { BadRequestException } from '@nestjs/common';
import {
  assetClassLabel,
  normalizeAssetClass,
  normalizeRentalModel,
  normalizeTripType,
  rentalModelLabel,
  tripTypeLabel,
  type AssetClassCode,
} from './taxonomy';
import type { ServiceOfferingView } from './service-offerings.service';
import {
  collectTripTypeDefinitions,
  resolveRentalModelInOfferings,
  resolveTripTypeInCatalog,
  tripTypeDisplayLabel,
} from './tenant-catalog';

export interface BookabilityInput {
  rentalModel?: unknown;
  tripType?: unknown;
  assetClass?: unknown;
  bookingType?: unknown;
}

export interface BookabilityResolution {
  rentalModel?: string;
  tripType?: string;
  assetClass?: AssetClassCode;
}

/** Only unambiguous wizard tokens map to a rental model without explicit input. */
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
 * package and booking creation path. Built-in and tenant-defined services /
 * trip types resolve through the tenant catalogue; legacy callers that omit
 * the model and an inferable trip type keep working.
 */
export function resolveBookable(
  input: { offerings: readonly ServiceOfferingView[] } & BookabilityInput,
): BookabilityResolution {
  const assetClass = normalizeAssetClass(input.assetClass);
  const definitions = collectTripTypeDefinitions(input.offerings);
  const rawTrip = input.tripType;
  let tripType: string | undefined = normalizeTripType(rawTrip);
  if (!tripType && rawTrip !== undefined && rawTrip !== null && String(rawTrip).trim() !== '') {
    tripType = resolveTripTypeInCatalog(definitions, rawTrip);
  }

  let rentalModel: string | undefined;
  const rawModel = input.rentalModel;
  if (rawModel !== undefined && rawModel !== null && String(rawModel).trim() !== '') {
    rentalModel =
      normalizeRentalModel(rawModel) ?? resolveRentalModelInOfferings(input.offerings, rawModel);
    if (!rentalModel) throw new BadRequestException(`Unknown rental model '${String(rawModel)}'`);
  }
  if (!rentalModel) rentalModel = modelFromBookingToken(input.bookingType);

  // With only a trip type, resolve to an enabled offering that covers it.
  if (!rentalModel && tripType) {
    const candidates = input.offerings.filter(
      (offering) => offering.enabled && offering.tripTypes.includes(tripType),
    );
    if (!candidates.length) {
      const label = definitions.some((definition) => definition.code === tripType)
        ? tripTypeDisplayLabel(definitions, tripType)
        : tripTypeLabel(tripType);
      throw new BadRequestException(
        `Trip type '${label}' is not offered by any enabled service. Enable it in Settings → Services & pricing.`,
      );
    }
    const preferred = assetClass
      ? candidates.filter((offering) => offering.assetClasses.includes(assetClass))
      : candidates;
    rentalModel = (preferred[0] ?? candidates[0]).rentalModel;
  }

  if (rentalModel) {
    const offering = input.offerings.find((entry) => entry.rentalModel === rentalModel);
    const modelLabel = offering?.label || rentalModelLabel(rentalModel);
    if (!offering || !offering.enabled) {
      throw new BadRequestException(
        `${modelLabel} is disabled for this workspace. Enable it in Settings → Services & pricing.`,
      );
    }
    if (tripType && !offering.tripTypes.includes(tripType)) {
      throw new BadRequestException(
        `${tripTypeDisplayLabel(definitions, tripType)} is not offered for ${modelLabel}. Enable the trip type or choose another service in Settings → Services & pricing.`,
      );
    }
    if (assetClass && !offering.assetClasses.includes(assetClass)) {
      throw new BadRequestException(
        `${assetClassLabel(assetClass)} is not enabled for ${modelLabel}. Add the vehicle type to this service in Settings → Services & pricing.`,
      );
    }
  }

  return { rentalModel, tripType, assetClass };
}
