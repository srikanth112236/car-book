import {
  ASSET_CLASSES,
  ASSET_CLASS_CODES,
  BOOKING_MODES,
  BOOKING_TYPES,
  RENTAL_MODELS,
  RENTAL_MODEL_CODES,
  TRIP_TYPES,
  TRIP_TYPE_CODES,
  assetClassLabel,
  bookingTypeForTripType,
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
  it('defines unique, non-empty codes for every axis', () => {
    for (const list of [ASSET_CLASSES, RENTAL_MODELS, BOOKING_MODES, TRIP_TYPES, BOOKING_TYPES]) {
      const codes = list.map((entry) => entry.code);
      expect(new Set(codes).size).toBe(codes.length);
      for (const entry of list) {
        expect(entry.code.trim().length).toBeGreaterThan(0);
        expect(entry.label.trim().length).toBeGreaterThan(0);
      }
    }
    expect(ASSET_CLASS_CODES).toHaveLength(10);
    expect(RENTAL_MODEL_CODES).toHaveLength(10);
    expect(TRIP_TYPE_CODES.length).toBeGreaterThanOrEqual(19);
  });

  it('keeps the built-in rental model defaults consistent', () => {
    for (const model of RENTAL_MODELS) {
      expect(isBookingMode(model.mode)).toBe(true);
      expect(model.defaultTripTypes.length).toBeGreaterThan(0);
      for (const tripType of model.defaultTripTypes) {
        expect(isTripType(tripType)).toBe(true);
      }
      for (const assetClass of model.assetClasses) {
        expect(isAssetClass(assetClass)).toBe(true);
      }
      expect(modeForRentalModel(model.code)).toBe(model.mode);
      expect(tripTypesForRentalModel(model.code)).toEqual(model.defaultTripTypes);
    }
  });

  it('keeps trip type metadata consistent', () => {
    for (const tripType of TRIP_TYPES) {
      expect(tripType.models.length).toBeGreaterThan(0);
      for (const model of tripType.models) expect(isRentalModel(model)).toBe(true);
      expect(tripType.rateUnits.length).toBeGreaterThan(0);
      expect(rateUnitsForTripType(tripType.code)).toEqual(tripType.rateUnits);
    }
  });

  it('normalises legacy asset-class labels from onboarding, settings and the booking wizard', () => {
    expect(normalizeAssetClass('car')).toBe('car');
    expect(normalizeAssetClass('Cars & SUVs')).toBe('car');
    expect(normalizeAssetClass('Bike / scooter')).toBe('bike');
    expect(normalizeAssetClass('threeWheeler')).toBe('threeWheeler');
    expect(normalizeAssetClass('Auto / 3W')).toBe('threeWheeler');
    expect(normalizeAssetClass('Tempo / traveller')).toBe('tempo');
    expect(normalizeAssetClass('Bus / coach')).toBe('bus');
    expect(normalizeAssetClass('Truck / lorry')).toBe('truck');
    expect(normalizeAssetClass('JCB / excavator')).toBe('jcb');
    expect(normalizeAssetClass('Other equipment')).toBe('equipment');
    expect(normalizeAssetClass('spaceship')).toBeUndefined();
    expect(assetClassLabel('threeWheeler')).toBe('Auto / 3W');
  });

  it('normalises rental model codes and legacy labels', () => {
    expect(normalizeRentalModel('selfDrive')).toBe('selfDrive');
    expect(normalizeRentalModel('self-drive')).toBe('selfDrive');
    expect(normalizeRentalModel('Self-drive')).toBe('selfDrive');
    expect(normalizeRentalModel('With chauffeur')).toBe('chauffeur');
    expect(normalizeRentalModel('Airport transfer')).toBe('airportTransfer');
    expect(normalizeRentalModel('Subscription')).toBe('monthlySubscription');
    expect(normalizeRentalModel('Wedding / event')).toBe('wedding');
    expect(normalizeRentalModel('Outstation')).toBe('outstation');
    expect(normalizeRentalModel('unknown-service')).toBeUndefined();
    expect(rentalModelLabel('busStaff')).toBe('Bus & staff transport');
  });

  it('normalises booking modes', () => {
    expect(normalizeBookingMode('self-drive')).toBe('self-drive');
    expect(normalizeBookingMode('with driver')).toBe('chauffeur');
    expect(normalizeBookingMode('Subscription')).toBe('subscription');
    expect(normalizeBookingMode('wedding')).toBe('event');
    expect(normalizeBookingMode('shuttle')).toBe('shuttle');
    expect(normalizeBookingMode('nope')).toBeUndefined();
  });

  it('normalises every legacy package/lead trip label to a canonical code', () => {
    expect(normalizeTripType('Local Rental (Hourly)')).toBe('local-hourly');
    expect(normalizeTripType('Outstation One Way')).toBe('outstation-oneway');
    expect(normalizeTripType('Outstation Roundtrip')).toBe('outstation-roundtrip');
    expect(normalizeTripType('Airport Transfer')).toBe('airport-transfer');
    expect(normalizeTripType('Monthly Subscription')).toBe('monthly');
    expect(normalizeTripType('Wedding & Events')).toBe('event');
    // canonical codes round-trip
    for (const code of TRIP_TYPE_CODES) {
      expect(normalizeTripType(code)).toBe(code);
    }
    // wizard booking tokens
    expect(normalizeTripType('one-way')).toBe('one-way');
    expect(normalizeTripType('round-trip')).toBe('round-trip');
    expect(normalizeTripType('local package')).toBe('local-package');
    expect(normalizeTripType('hourly')).toBe('local-hourly');
    expect(normalizeTripType('airport transfer')).toBe('airport-transfer');
    expect(normalizeTripType('outstation')).toBe('outstation-roundtrip');
    expect(normalizeTripType('manual/custom')).toBe('custom');
    expect(normalizeTripType('')).toBeUndefined();
    expect(normalizeTripType('not-a-trip-type')).toBeUndefined();
  });

  it('returns the exact legacy wire labels so storage stays unchanged', () => {
    expect(legacyTripTypeLabel('local-hourly')).toBe('Local Rental (Hourly)');
    expect(legacyTripTypeLabel('outstation-oneway')).toBe('Outstation One Way');
    expect(legacyTripTypeLabel('outstation-roundtrip')).toBe('Outstation Roundtrip');
    expect(legacyTripTypeLabel('airport-transfer')).toBe('Airport Transfer');
    expect(legacyTripTypeLabel('monthly')).toBe('Monthly Subscription');
    expect(legacyTripTypeLabel('Local Rental (Hourly)')).toBe('Local Rental (Hourly)');
    expect(legacyTripTypeLabel('unknown')).toBeUndefined();
    expect(tripTypeLabel('outstation-oneway')).toBe('Outstation One Way');
  });

  it('reproduces the legacy lead tripType → bookingType mapping', () => {
    expect(bookingTypeForTripType('Outstation Roundtrip')).toBe('round-trip');
    expect(bookingTypeForTripType('Outstation One Way')).toBe('outstation');
    expect(bookingTypeForTripType('Local Rental (Hourly)')).toBe('hourly');
    expect(bookingTypeForTripType('Airport Transfer')).toBe('airport transfer');
    expect(bookingTypeForTripType('Local Package')).toBe('local package');
    expect(bookingTypeForTripType('', { fallbackLocal: true })).toBe('local package');
    expect(bookingTypeForTripType('')).toBe('one-way');
  });

  it('normalises legacy booking tokens and maps them back to trip types', () => {
    for (const token of ['one-way', 'round-trip', 'local package', 'hourly', 'outstation', 'airport transfer', 'manual/custom', 'self-drive', 'chauffeur', 'relay-chauffeur']) {
      expect(normalizeBookingType(token)).toBe(token);
      expect(isBookingType(token)).toBe(true);
    }
    expect(normalizeBookingType('oneway')).toBe('one-way');
    expect(normalizeBookingType('airport')).toBe('airport transfer');
    expect(normalizeBookingType('Local Rental (Hourly)')).toBe('hourly');
    expect(normalizeBookingType('Outstation One Way')).toBe('outstation');
    expect(tripTypeForBookingType('hourly')).toBe('local-hourly');
    expect(tripTypeForBookingType('airport transfer')).toBe('airport-transfer');
    expect(tripTypeForBookingType('self-drive')).toBeUndefined();
    expect(tripTypeForBookingType('nope')).toBeUndefined();
  });
});
