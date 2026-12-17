import { describe, expect, it } from 'vitest';
import {
  ASSET_CLASSES,
  ASSET_CLASS_OPTIONS,
  ASSET_CLASS_SELECT_OPTIONS,
  BOOKING_TYPES,
  RATE_UNITS,
  RATE_UNIT_OPTIONS,
  RENTAL_MODELS,
  RENTAL_MODEL_OPTIONS,
  TRIP_TYPES,
  TRIP_TYPE_CODES,
  WIZARD_BOOKING_TYPE_OPTIONS,
  assetClassLabel,
  assetClassOnboardingLabel,
  bookingTypeForTripType,
  defaultCategoryForAssetClass,
  defaultEnabledOfferingModels,
  defaultOfferingAssetClasses,
  defaultOfferingDefaults,
  defaultOfferingTripTypes,
  isAssetClass,
  isBookingMode,
  isBookingType,
  isRentalModel,
  isTripType,
  legacyTripTypeLabel,
  modeForRentalModel,
  normalizeAssetClass,
  normalizeBookingMode,
  normalizeBookingType,
  normalizeRentalModel,
  normalizeTripType,
  rateUnitsForTripType,
  rentalModelLabel,
  tripTypeForBookingType,
  tripTypeLabel,
  tripTypesForRentalModel,
} from './taxonomy';

describe('service-catalogue taxonomy', () => {
  it('defines unique codes and exposes onboarding-compatible option lists', () => {
    expect(new Set(ASSET_CLASSES.map((entry) => entry.code)).size).toBe(10);
    expect(new Set(RENTAL_MODELS.map((entry) => entry.code)).size).toBe(10);
    expect(new Set(TRIP_TYPES.map((entry) => entry.code)).size).toBe(TRIP_TYPES.length);
    expect(TRIP_TYPE_CODES.length).toBeGreaterThanOrEqual(19);

    expect(ASSET_CLASS_OPTIONS).toHaveLength(10);
    expect(ASSET_CLASS_OPTIONS[0]).toEqual({
      code: 'car',
      label: 'Cars & SUVs',
      hint: 'Hatchbacks, sedans, SUVs, luxury cars',
    });
    expect(ASSET_CLASS_SELECT_OPTIONS.find((option) => option.value === 'threeWheeler')?.label).toBe('Auto / 3W');
    expect(RENTAL_MODEL_OPTIONS).toHaveLength(10);
    expect(RENTAL_MODEL_OPTIONS.find((option) => option.code === 'monthlySubscription')?.hint).toBe('Car-as-a-Service monthly plans');
    expect(WIZARD_BOOKING_TYPE_OPTIONS.map((option) => option.value)).toEqual([
      'one-way', 'round-trip', 'local package', 'hourly', 'outstation', 'airport transfer', 'manual/custom',
    ]);
  });

  it('keeps rental model and trip type metadata consistent', () => {
    for (const model of RENTAL_MODELS) {
      expect(isBookingMode(model.mode)).toBe(true);
      expect(modeForRentalModel(model.code)).toBe(model.mode);
      expect(tripTypesForRentalModel(model.code)).toEqual(model.defaultTripTypes);
      for (const tripType of model.defaultTripTypes) expect(isTripType(tripType)).toBe(true);
      for (const assetClass of model.assetClasses) expect(isAssetClass(assetClass)).toBe(true);
    }
    for (const tripType of TRIP_TYPES) {
      expect(tripType.rateUnits.length).toBeGreaterThan(0);
      expect(rateUnitsForTripType(tripType.code)).toEqual(tripType.rateUnits);
      for (const model of tripType.models) expect(isRentalModel(model)).toBe(true);
    }
  });

  it('normalises legacy asset-class labels and keeps booking-wizard labels stable', () => {
    expect(normalizeAssetClass('Cars & SUVs')).toBe('car');
    expect(normalizeAssetClass('Bike / scooter')).toBe('bike');
    expect(normalizeAssetClass('Auto / 3W')).toBe('threeWheeler');
    expect(normalizeAssetClass('Tempo / traveller')).toBe('tempo');
    expect(normalizeAssetClass('Bus / coach')).toBe('bus');
    expect(normalizeAssetClass('Truck / lorry')).toBe('truck');
    expect(normalizeAssetClass('JCB / excavator')).toBe('jcb');
    expect(normalizeAssetClass('Other equipment')).toBe('equipment');
    expect(normalizeAssetClass('spaceship')).toBeUndefined();
    expect(assetClassLabel('bus')).toBe('Bus / coach');
    expect(assetClassOnboardingLabel('bus')).toBe('Buses & Coaches');
    expect(defaultCategoryForAssetClass('threeWheeler')).toBe('Auto');
    expect(defaultCategoryForAssetClass('car')).toBe('Sedan');
  });

  it('normalises rental models, modes and legacy labels', () => {
    expect(normalizeRentalModel('self-drive')).toBe('selfDrive');
    expect(normalizeRentalModel('With chauffeur')).toBe('chauffeur');
    expect(normalizeRentalModel('Subscription')).toBe('monthlySubscription');
    expect(normalizeRentalModel('wedding / event')).toBe('wedding');
    expect(normalizeRentalModel('nope')).toBeUndefined();
    expect(rentalModelLabel('airportTransfer')).toBe('Airport transfers');

    expect(normalizeBookingMode('self drive')).toBe('self-drive');
    expect(normalizeBookingMode('with driver')).toBe('chauffeur');
    expect(normalizeBookingMode('caas')).toBe('subscription');
    expect(normalizeBookingMode('nope')).toBeUndefined();
  });

  it('normalises every legacy package/lead trip label without changing wire labels', () => {
    expect(normalizeTripType('Local Rental (Hourly)')).toBe('local-hourly');
    expect(normalizeTripType('Outstation One Way')).toBe('outstation-oneway');
    expect(normalizeTripType('Outstation Roundtrip')).toBe('outstation-roundtrip');
    expect(normalizeTripType('Airport Transfer')).toBe('airport-transfer');
    expect(normalizeTripType('Monthly Subscription')).toBe('monthly');
    expect(normalizeTripType('Wedding & Events')).toBe('event');
    for (const code of TRIP_TYPE_CODES) expect(normalizeTripType(code)).toBe(code);
    expect(normalizeTripType('hourly')).toBe('local-hourly');
    expect(normalizeTripType('local package')).toBe('local-package');
    expect(normalizeTripType('outstation')).toBe('outstation-roundtrip');
    expect(normalizeTripType('manual/custom')).toBe('custom');
    expect(normalizeTripType('not-a-trip-type')).toBeUndefined();

    expect(legacyTripTypeLabel('local-hourly')).toBe('Local Rental (Hourly)');
    expect(legacyTripTypeLabel('outstation-oneway')).toBe('Outstation One Way');
    expect(legacyTripTypeLabel('outstation-roundtrip')).toBe('Outstation Roundtrip');
    expect(legacyTripTypeLabel('airport-transfer')).toBe('Airport Transfer');
    expect(legacyTripTypeLabel('monthly')).toBe('Monthly Subscription');
    expect(legacyTripTypeLabel('unknown')).toBeUndefined();
    expect(tripTypeLabel('event')).toBe('Wedding & Events');
  });

  it('reproduces both legacy tripType → bookingType mappings', () => {
    // useBookingWizard behaviour (local/package checked before airport/outstation)
    expect(bookingTypeForTripType('Outstation Roundtrip')).toBe('round-trip');
    expect(bookingTypeForTripType('Outstation One Way')).toBe('outstation');
    expect(bookingTypeForTripType('Local Rental (Hourly)')).toBe('hourly');
    expect(bookingTypeForTripType('Airport Transfer')).toBe('airport transfer');
    expect(bookingTypeForTripType('', { fallbackLocal: true })).toBe('local package');
    expect(bookingTypeForTripType('Corporate')).toBe('one-way');
    // ExpressBookingModal behaviour (no local/package check, isLocal fallback)
    expect(bookingTypeForTripType('Corporate', { fallbackLocal: true, localCheck: false })).toBe('local package');
    expect(bookingTypeForTripType('Local Package', { fallbackLocal: false, localCheck: false })).toBe('one-way');
  });

  it('normalises legacy booking tokens and maps them to trip types', () => {
    for (const token of ['one-way', 'round-trip', 'local package', 'hourly', 'outstation', 'airport transfer', 'manual/custom', 'self-drive', 'chauffeur', 'relay-chauffeur']) {
      expect(normalizeBookingType(token)).toBe(token);
      expect(isBookingType(token)).toBe(true);
    }
    expect(normalizeBookingType('airport')).toBe('airport transfer');
    expect(normalizeBookingType('Outstation One Way')).toBe('outstation');
    expect(tripTypeForBookingType('hourly')).toBe('local-hourly');
    expect(tripTypeForBookingType('airport transfer')).toBe('airport-transfer');
    expect(tripTypeForBookingType('self-drive')).toBeUndefined();
    expect(tripTypeForBookingType('nope')).toBeUndefined();
    expect(BOOKING_TYPES.some((entry) => entry.code === 'relay-chauffeur')).toBe(true);
  });

  it('exposes built-in offering defaults consistent with the backend catalogue', () => {
    expect(RATE_UNITS).toEqual(['hour', 'day', 'week', 'month', 'km', 'trip', 'ton', 'lift']);
    expect(RATE_UNIT_OPTIONS).toHaveLength(8);
    for (const model of RENTAL_MODELS) {
      const defaults = defaultOfferingDefaults(model.code);
      expect(defaults.minUnits).toBeGreaterThan(0);
      expect(defaults.includedKm).toBeGreaterThan(0);
      expect(defaults.deposit).toBeGreaterThanOrEqual(0);
      expect(defaults.gstRate).toBeGreaterThanOrEqual(0);
      const classes = defaultOfferingAssetClasses(model.code, ['car', 'bike']);
      expect(classes.length).toBeGreaterThan(0);
      for (const code of classes) expect(isAssetClass(code)).toBe(true);
      for (const trip of defaultOfferingTripTypes(model.code)) expect(isTripType(trip)).toBe(true);
      // clones are isolated per call
      defaults.deposit = 123;
      expect(defaultOfferingDefaults(model.code).deposit).not.toBe(123);
    }
    expect(defaultOfferingDefaults('selfDrive')).toEqual(expect.objectContaining({
      rateUnit: 'day', minUnits: 1, includedKm: 300, deposit: 5000, driverIncluded: false,
    }));
    expect(defaultOfferingDefaults('monthlySubscription').rateUnit).toBe('month');
    expect(defaultOfferingAssetClasses('selfDrive', ['car'])).toEqual(['car']);
    expect(defaultOfferingAssetClasses('selfDrive', ['bus'])).toEqual(['car', 'bike']);
    expect(defaultOfferingAssetClasses('outstation', ['car', 'tempo', 'bus'])).toEqual(['car', 'tempo', 'bus']);
    expect(defaultEnabledOfferingModels(['self-drive', 'With chauffeur'])).toEqual(['selfDrive', 'chauffeur']);
    expect(defaultEnabledOfferingModels([])).toHaveLength(10);
    expect(defaultEnabledOfferingModels(undefined)).toHaveLength(10);
  });
});
