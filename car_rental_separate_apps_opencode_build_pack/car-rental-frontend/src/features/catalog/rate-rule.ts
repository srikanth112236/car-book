import {
  RENTAL_MODELS,
  TRIP_TYPES,
  normalizeRentalModel,
  normalizeTripType,
  rentalModelLabel,
  tripTypesForRentalModel,
} from './taxonomy';
import type { ServiceOffering } from './api/service-offerings.api';
import {
  BUILTIN_TRIP_TYPE_DEFINITIONS,
  collectTripTypeDefinitions,
  offeringForModel,
  resolveRentalModelInOfferings,
  resolveTripTypeInCatalog,
  tripTypeDisplayLabel,
} from './tenant-catalog';

export interface RateRuleTargeting {
  rentalModel?: string;
  tripType?: string;
}

type Offerings = readonly ServiceOffering[] | undefined;

function definitionsFor(offerings?: Offerings) {
  return offerings && offerings.length
    ? collectTripTypeDefinitions(offerings)
    : BUILTIN_TRIP_TYPE_DEFINITIONS;
}

/** Human scope of a rule: "Self-drive rentals · Daily Rental" or "All rental models · All trip types". */
export function rateRuleScopeLabel(rule: RateRuleTargeting, offerings?: Offerings): string {
  const definitions = definitionsFor(offerings);
  const offering = rule?.rentalModel ? offeringForModel(offerings ?? [], rule.rentalModel) : undefined;
  const model = rule?.rentalModel ? offering?.label || rentalModelLabel(rule.rentalModel) : 'All rental models';
  const trip = rule?.tripType ? tripTypeDisplayLabel(definitions, rule.tripType) : 'All trip types';
  return `${model} · ${trip}`;
}

/** One-line summary shown under each rule in the rate-card editor / preview. */
export function rateRuleSummary(
  rule: RateRuleTargeting & { unit?: string; baseRate?: number | string; minUnits?: number | string },
  offerings?: Offerings,
): string {
  const base = Number(rule?.baseRate || 0).toLocaleString('en-IN');
  const unit = String(rule?.unit || '').trim().toLowerCase();
  const min = Number(rule?.minUnits || 0);
  return `Applies to ${rateRuleScopeLabel(rule, offerings)} — ₹${base}${unit ? ` per ${unit}` : ''}${min > 0 ? ` · min ${min}` : ''}`;
}

/** Options for the "Rental model (optional)" rule select (built-in + custom services). */
export function rateRuleRentalModelOptions(offerings?: Offerings): { value: string; label: string }[] {
  if (offerings && offerings.length) {
    return [
      { value: '', label: 'Any rental model' },
      ...offerings.map((offering) => ({ value: offering.rentalModel, label: offering.label })),
    ];
  }
  return [
    { value: '', label: 'Any rental model' },
    ...RENTAL_MODELS.map((model) => ({ value: model.code, label: model.label })),
  ];
}

export function allowedRateRuleTripTypes(rentalModel?: string, offerings?: Offerings): string[] {
  const definitions = definitionsFor(offerings);
  if (!rentalModel) return definitions.map((entry) => entry.code);
  const offering = offerings && offerings.length ? offeringForModel(offerings, rentalModel) : undefined;
  if (offering) {
    return offering.tripTypes.length ? [...offering.tripTypes] : definitions.map((entry) => entry.code);
  }
  const model = normalizeRentalModel(rentalModel);
  if (!model) {
    return offerings && offerings.length
      ? definitions.map((entry) => entry.code)
      : TRIP_TYPES.map((entry) => entry.code);
  }
  const defaults = [...tripTypesForRentalModel(model)];
  return defaults.length ? defaults : TRIP_TYPES.map((entry) => entry.code);
}

/** Trip type options for the rule select, narrowed to the chosen rental model. */
export function rateRuleTripTypeOptions(rentalModel?: string, offerings?: Offerings): { value: string; label: string }[] {
  const definitions = definitionsFor(offerings);
  return [
    { value: '', label: 'Any trip type' },
    ...allowedRateRuleTripTypes(rentalModel, offerings).map((code) => ({
      value: code,
      label: tripTypeDisplayLabel(definitions, code),
    })),
  ];
}

/** Change the rule's rental model; drops a trip type that is no longer valid for the new model. */
export function changeRateRuleRentalModel<R extends RateRuleTargeting>(
  rule: R,
  rentalModel: string,
  offerings?: Offerings,
): R {
  const model = normalizeRentalModel(rentalModel) || resolveRentalModelInOfferings(offerings ?? [], rentalModel);
  const allowed = allowedRateRuleTripTypes(model, offerings);
  const definitions = definitionsFor(offerings);
  const trip =
    normalizeTripType(rule?.tripType) ?? resolveTripTypeInCatalog(definitions, rule?.tripType);
  return {
    ...rule,
    rentalModel: model ?? '',
    tripType: trip && allowed.includes(trip) ? trip : '',
  } as R;
}
