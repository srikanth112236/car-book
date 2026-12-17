import {
  RENTAL_MODELS,
  TRIP_TYPES,
  normalizeRentalModel,
  normalizeTripType,
  rentalModelLabel,
  tripTypeLabel,
  tripTypesForRentalModel,
  type RentalModelCode,
  type TripTypeCode,
} from './taxonomy';

export interface RateRuleTargeting {
  rentalModel?: string;
  tripType?: string;
}

/** Human scope of a rule: "Self-drive rentals · Daily Rental" or "All rental models · All trip types". */
export function rateRuleScopeLabel(rule: RateRuleTargeting): string {
  const model = rule?.rentalModel ? rentalModelLabel(rule.rentalModel) : 'All rental models';
  const trip = rule?.tripType ? tripTypeLabel(rule.tripType) : 'All trip types';
  return `${model} · ${trip}`;
}

/** One-line summary shown under each rule in the rate-card editor / preview. */
export function rateRuleSummary(
  rule: RateRuleTargeting & { unit?: string; baseRate?: number | string; minUnits?: number | string },
): string {
  const base = Number(rule?.baseRate || 0).toLocaleString('en-IN');
  const unit = String(rule?.unit || '').trim().toLowerCase();
  const min = Number(rule?.minUnits || 0);
  return `Applies to ${rateRuleScopeLabel(rule)} — ₹${base}${unit ? ` per ${unit}` : ''}${min > 0 ? ` · min ${min}` : ''}`;
}

/** Options for the "Rental model (optional)" rule select. */
export function rateRuleRentalModelOptions(): { value: string; label: string }[] {
  return [
    { value: '', label: 'Any rental model' },
    ...RENTAL_MODELS.map((model) => ({ value: model.code, label: model.label })),
  ];
}

export function allowedRateRuleTripTypes(rentalModel?: string): TripTypeCode[] {
  const model = normalizeRentalModel(rentalModel);
  if (!model) return TRIP_TYPES.map((entry) => entry.code);
  const defaults = [...tripTypesForRentalModel(model)];
  return defaults.length ? defaults : TRIP_TYPES.map((entry) => entry.code);
}

/** Trip type options for the rule select, narrowed to the chosen rental model. */
export function rateRuleTripTypeOptions(rentalModel?: string): { value: string; label: string }[] {
  return [
    { value: '', label: 'Any trip type' },
    ...allowedRateRuleTripTypes(rentalModel).map((code) => ({ value: code, label: tripTypeLabel(code) })),
  ];
}

/** Change the rule's rental model; drops a trip type that is no longer valid for the new model. */
export function changeRateRuleRentalModel<R extends RateRuleTargeting>(rule: R, rentalModel: string): R {
  const model: RentalModelCode | undefined = normalizeRentalModel(rentalModel);
  const allowed = allowedRateRuleTripTypes(model);
  const trip = normalizeTripType(rule?.tripType);
  return {
    ...rule,
    rentalModel: model ?? '',
    tripType: trip && allowed.includes(trip) ? trip : '',
  } as R;
}
