import { describe, expect, it } from 'vitest';
import {
  allowedRateRuleTripTypes,
  changeRateRuleRentalModel,
  rateRuleRentalModelOptions,
  rateRuleScopeLabel,
  rateRuleSummary,
  rateRuleTripTypeOptions,
} from './rate-rule';

describe('rate rule targeting helpers', () => {
  it('labels the scope of generic and targeted rules', () => {
    expect(rateRuleScopeLabel({})).toBe('All rental models · All trip types');
    expect(rateRuleScopeLabel({ rentalModel: 'wedding', tripType: 'event' })).toBe(
      'Wedding & events · Wedding & Events',
    );
    expect(rateRuleScopeLabel({ rentalModel: 'selfDrive' })).toBe('Self-drive rentals · All trip types');
    expect(rateRuleScopeLabel({ tripType: 'daily' })).toBe('All rental models · Daily Rental');
  });

  it('builds a human-readable rule summary', () => {
    expect(rateRuleSummary({ unit: 'day', baseRate: 8999, minUnits: 2, rentalModel: 'wedding', tripType: 'event' })).toBe(
      'Applies to Wedding & events · Wedding & Events — ₹8,999 per day · min 2',
    );
    expect(rateRuleSummary({ unit: 'km', baseRate: 22 })).toBe('Applies to All rental models · All trip types — ₹22 per km');
  });

  it('offers every built-in rental model plus "Any"', () => {
    const options = rateRuleRentalModelOptions();
    expect(options[0]).toEqual({ value: '', label: 'Any rental model' });
    expect(options.map((o) => o.value)).toContain('wedding');
    expect(options.map((o) => o.value)).toContain('selfDrive');
    expect(options).toHaveLength(11);
  });

  it('narrows trip type options to the selected rental model', () => {
    expect(allowedRateRuleTripTypes('wedding')).toEqual(['event']);
    expect(rateRuleTripTypeOptions('wedding')).toEqual([
      { value: '', label: 'Any trip type' },
      { value: 'event', label: 'Wedding & Events' },
    ]);
    expect(allowedRateRuleTripTypes('')).toContain('daily');
    expect(allowedRateRuleTripTypes('')).toContain('event');
    expect(allowedRateRuleTripTypes('chauffeur')).toContain('airport-transfer');
    expect(rateRuleTripTypeOptions('')[0]).toEqual({ value: '', label: 'Any trip type' });
  });

  it('drops a trip type that no longer belongs to the new rental model', () => {
    const weddingRule = { unit: 'day', baseRate: '8999', rentalModel: 'wedding', tripType: 'event' };
    expect(changeRateRuleRentalModel(weddingRule, 'selfDrive')).toEqual({
      unit: 'day',
      baseRate: '8999',
      rentalModel: 'selfDrive',
      tripType: '',
    });
    // daily is valid for chauffeur as well, so it is kept.
    expect(changeRateRuleRentalModel({ rentalModel: 'selfDrive', tripType: 'daily' }, 'chauffeur')).toEqual({
      rentalModel: 'chauffeur',
      tripType: 'daily',
    });
    // clearing the model widens the scope and keeps the trip type.
    expect(changeRateRuleRentalModel({ rentalModel: 'wedding', tripType: 'event' }, '')).toEqual({
      rentalModel: '',
      tripType: 'event',
    });
  });

  it('includes tenant-defined services and trip types in rule options and labels', () => {
    const customOfferings = [
      {
        rentalModel: 'selfDrive',
        label: 'Self-drive rentals',
        custom: false,
        enabled: true,
        assetClasses: ['car'],
        tripTypes: ['daily'],
        tripTypeDetails: [
          { code: 'daily', label: 'Daily Rental', shortLabel: 'Daily', custom: false },
        ],
      },
      {
        rentalModel: 'custom_drone-shows',
        label: 'Drone Shows',
        custom: true,
        enabled: true,
        assetClasses: ['car'],
        tripTypes: ['custom_drone-show'],
        tripTypeDetails: [
          { code: 'custom_drone-show', label: 'Drone Show', shortLabel: 'Drone show', custom: true },
        ],
      },
    ] as any[];
    expect(rateRuleRentalModelOptions(customOfferings)).toEqual([
      { value: '', label: 'Any rental model' },
      { value: 'selfDrive', label: 'Self-drive rentals' },
      { value: 'custom_drone-shows', label: 'Drone Shows' },
    ]);
    expect(allowedRateRuleTripTypes('custom_drone-shows', customOfferings)).toEqual(['custom_drone-show']);
    expect(rateRuleTripTypeOptions('custom_drone-shows', customOfferings)).toEqual([
      { value: '', label: 'Any trip type' },
      { value: 'custom_drone-show', label: 'Drone Show' },
    ]);
    expect(allowedRateRuleTripTypes('', customOfferings)).toEqual(
      expect.arrayContaining(['daily', 'custom_drone-show']),
    );
    expect(
      rateRuleScopeLabel({ rentalModel: 'custom_drone-shows', tripType: 'custom_drone-show' }, customOfferings),
    ).toBe('Drone Shows · Drone Show');
    expect(
      rateRuleSummary(
        { unit: 'day', baseRate: 25000, minUnits: 1, rentalModel: 'custom_drone-shows', tripType: 'custom_drone-show' },
        customOfferings,
      ),
    ).toBe('Applies to Drone Shows · Drone Show — ₹25,000 per day · min 1');
    expect(
      changeRateRuleRentalModel(
        { rentalModel: 'custom_drone-shows', tripType: 'custom_drone-show' },
        'selfDrive',
        customOfferings,
      ),
    ).toEqual({ rentalModel: 'selfDrive', tripType: '' });
    expect(
      changeRateRuleRentalModel(
        { rentalModel: 'selfDrive', tripType: 'daily' },
        'custom_drone-shows',
        customOfferings,
      ),
    ).toEqual({ rentalModel: 'custom_drone-shows', tripType: '' });
  });
});
