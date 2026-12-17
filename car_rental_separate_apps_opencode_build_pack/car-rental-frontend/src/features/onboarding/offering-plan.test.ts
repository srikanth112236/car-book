import { describe, expect, it } from 'vitest';
import { RENTAL_MODELS } from '@/features/catalog/taxonomy';
import {
  buildOfferingPlan,
  defaultRentalModelForTripType,
  defaultTripTypeOption,
  fillOfferingDefaults,
  findOfferingEntry,
  offeringAdvisories,
  serializeOfferingPlan,
  starterPackagesForPlan,
  syncOfferingPlanAssetClasses,
  toggleOfferingAssetClass,
  toggleOfferingTripType,
  tripTypeOptionsForOffering,
  updateOfferingDefaults,
  validateOfferingPlan,
  visibleTripTypesForOffering,
} from './offering-plan';

describe('onboarding offering plan', () => {
  it('builds all 10 built-ins from taxonomy defaults narrowed to the selected fleet types', () => {
    const plan = buildOfferingPlan(['car'], ['selfDrive', 'chauffeur']);
    expect(plan.map((entry) => entry.rentalModel)).toEqual(RENTAL_MODELS.map((model) => model.code));
    const selfDrive = findOfferingEntry(plan, 'selfDrive')!;
    expect(selfDrive.assetClasses).toEqual(['car']);
    expect(selfDrive.tripTypes).toEqual(['local-hourly', 'local-package', 'one-way', 'daily', 'weekly']);
    expect(selfDrive.defaults).toEqual(expect.objectContaining({
      rateUnit: 'day', minUnits: '1', includedKm: '300', deposit: '5000', driverIncluded: false, driverPerDay: '0',
    }));
    const outstation = findOfferingEntry(plan, 'outstation')!;
    expect(outstation.assetClasses).toEqual(['car']);
    expect(outstation.tripTypes).toEqual(['outstation-oneway', 'outstation-roundtrip']);
  });

  it('merges autosaved draft values, normalising legacy labels and dropping unknown codes', () => {
    const plan = buildOfferingPlan(['car', 'bike'], ['selfDrive'], [
      {
        rentalModel: 'selfDrive',
        assetClasses: ['Cars & SUVs', 'spaceship'],
        tripTypes: ['Local Rental (Hourly)', 'daily', 'moon-tour'],
        defaults: { rateUnit: 'week', minUnits: '2', deposit: '9000', driverIncluded: 'nope' },
      },
      { rentalModel: 'unknown', assetClasses: ['bus'], tripTypes: ['tour'] },
    ]);
    const selfDrive = findOfferingEntry(plan, 'selfDrive')!;
    expect(selfDrive.assetClasses).toEqual(['car']);
    expect(selfDrive.tripTypes).toEqual(['local-hourly', 'daily']);
    expect(selfDrive.defaults).toEqual(expect.objectContaining({
      rateUnit: 'week', minUnits: '2', deposit: '9000', driverIncluded: false,
    }));
    expect(plan).toHaveLength(10);
  });

  it('syncs asset classes when the fleet selection changes', () => {
    let plan = buildOfferingPlan(['car', 'bus'], ['chauffeur', 'busStaff']);
    plan = syncOfferingPlanAssetClasses(plan, ['car']);
    expect(findOfferingEntry(plan, 'chauffeur')!.assetClasses).toEqual(['car']);
    // bus-only model cannot keep any class; it refills with its own recommendation
    expect(findOfferingEntry(plan, 'busStaff')!.assetClasses).toEqual(['bus', 'tempo']);
    // clearing vehicle selections toggles chips and can be refilled when re-enabled
    plan = toggleOfferingAssetClass(plan, 'chauffeur', 'car');
    expect(findOfferingEntry(plan, 'chauffeur')!).toMatchObject({ assetClasses: [] });
    const refilled = fillOfferingDefaults(findOfferingEntry(plan, 'chauffeur')!, ['car']);
    expect(refilled.assetClasses).toEqual(['car']);
    plan = toggleOfferingTripType(plan, 'chauffeur', 'tour');
    expect(findOfferingEntry(plan, 'chauffeur')!.tripTypes).toContain('tour');
    plan = toggleOfferingTripType(plan, 'chauffeur', 'tour');
    expect(findOfferingEntry(plan, 'chauffeur')!.tripTypes).not.toContain('tour');

    // adding a fleet type extends services that commonly use it, while unrelated ones stay unchanged
    const base = buildOfferingPlan(['car'], ['selfDrive']);
    const extended = syncOfferingPlanAssetClasses(base, ['car', 'bus'], ['bus']);
    expect(findOfferingEntry(extended, 'selfDrive')!.assetClasses).toEqual(['car']);
    expect(findOfferingEntry(extended, 'airportTransfer')!.assetClasses).toEqual(['car', 'bus']);
    expect(findOfferingEntry(extended, 'wedding')!.assetClasses).toEqual(['car', 'bus']);
    expect(findOfferingEntry(extended, 'busStaff')!.assetClasses).toEqual(['bus']);
  });

  it('shows recommended trip types plus selected extras, or all built-ins on demand', () => {
    const plan = buildOfferingPlan(['car'], ['outstation']);
    let entry = findOfferingEntry(plan, 'outstation')!;
    const recommended = visibleTripTypesForOffering(entry, false).map((item) => item.code);
    expect(recommended).toEqual(['outstation-oneway', 'outstation-roundtrip']);
    expect(visibleTripTypesForOffering(entry, true).length).toBeGreaterThanOrEqual(19);

    const withExtra = toggleOfferingTripType(plan, 'outstation', 'daily');
    entry = findOfferingEntry(withExtra, 'outstation')!;
    expect(visibleTripTypesForOffering(entry, false).map((item) => item.code)).toContain('daily');
  });

  it('marks unusual asset-class combinations as advisory only', () => {
    // self-drive recommends cars/bikes; adding a bus alone is unusual but not blocked
    let plan = buildOfferingPlan(['car', 'bus'], ['selfDrive']);
    plan = toggleOfferingAssetClass(plan, 'selfDrive', 'bus');
    expect(findOfferingEntry(plan, 'selfDrive')!.assetClasses).toEqual(['car', 'bus']);
    expect(offeringAdvisories(findOfferingEntry(plan, 'selfDrive')!)).toEqual([]);
    plan = toggleOfferingAssetClass(plan, 'selfDrive', 'car');
    const busOnly = findOfferingEntry(plan, 'selfDrive')!;
    expect(busOnly.assetClasses).toEqual(['bus']);
    expect(offeringAdvisories(busOnly)[0]).toMatch(/Advisory:/);
    expect(validateOfferingPlan(plan, ['selfDrive'])).toBeNull();

    // wedding recommends cars/tempos/buses; restricting it to bikes is advisory only
    let odd = buildOfferingPlan(['car', 'bike'], ['wedding']);
    odd = toggleOfferingAssetClass(odd, 'wedding', 'car');
    odd = toggleOfferingAssetClass(odd, 'wedding', 'bike');
    const weddingEntry = findOfferingEntry(odd, 'wedding')!;
    expect(weddingEntry.assetClasses).toEqual(['bike']);
    expect(offeringAdvisories(weddingEntry)[0]).toMatch(/Advisory:/);
    expect(validateOfferingPlan(odd, ['wedding'])).toBeNull();
  });

  it('validates enabled offerings and serialises them with numeric defaults', () => {
    const plan = buildOfferingPlan(['car'], ['selfDrive', 'chauffeur']);
    expect(validateOfferingPlan(plan, ['selfDrive', 'chauffeur'])).toBeNull();
    expect(validateOfferingPlan(plan, ['selfDrive'])).toBeNull();

    const noAssetClass = plan.map((entry) =>
      entry.rentalModel === 'selfDrive' ? { ...entry, assetClasses: [] } : entry,
    );
    expect(validateOfferingPlan(noAssetClass, ['selfDrive'])).toMatch(/at least one vehicle type for Self-drive rentals/);

    const noTripType = plan.map((entry) =>
      entry.rentalModel === 'selfDrive' ? { ...entry, tripTypes: [] } : entry,
    );
    expect(validateOfferingPlan(noTripType, ['selfDrive'])).toMatch(/at least one trip type/);

    const badUnit = updateOfferingDefaults(plan, 'selfDrive', { rateUnit: 'fortnight' });
    expect(validateOfferingPlan(badUnit, ['selfDrive'])).toMatch(/rate unit/);

    const badGst = updateOfferingDefaults(plan, 'selfDrive', { gstRate: '40' });
    expect(validateOfferingPlan(badGst, ['selfDrive'])).toMatch(/GST for Self-drive rentals must be between 0 and 28/);

    const badDeposit = updateOfferingDefaults(plan, 'selfDrive', { deposit: '-5' });
    expect(validateOfferingPlan(badDeposit, ['selfDrive'])).toMatch(/Security deposit/);

    const tuned = updateOfferingDefaults(plan, 'selfDrive', { deposit: '6500', minUnits: '', driverIncluded: true });
    const payload = serializeOfferingPlan(tuned, ['selfDrive']);
    expect(payload).toHaveLength(10);
    const selfDrive = payload.find((item) => item.rentalModel === 'selfDrive')!;
    expect(selfDrive).toEqual({
      rentalModel: 'selfDrive',
      enabled: true,
      assetClasses: ['car'],
      tripTypes: ['local-hourly', 'local-package', 'one-way', 'daily', 'weekly'],
      defaults: {
        rateUnit: 'day', minUnits: 0, includedKm: 300, deposit: 6500, driverIncluded: true, driverPerDay: 0, nightCharge: 0, gstRate: 0,
      },
    });
    expect(payload.find((item) => item.rentalModel === 'chauffeur')!.enabled).toBe(false);
  });

  it('produces starter packages per rental model × serving vehicle class', () => {
    const plan = buildOfferingPlan(['car'], ['selfDrive', 'chauffeur']);
    const packages = starterPackagesForPlan({ enabledAssetClasses: ['car'], rentalModels: ['selfDrive', 'chauffeur'], offerings: plan });
    expect(packages.map((pkg) => pkg.name)).toEqual([
      'Sedan 8H / 80KM',
      'SUV 8H / 80KM',
      'Sedan Chauffeur 8H / 80KM',
      'SUV Chauffeur 8H / 80KM',
    ]);
    expect(packages[0]).toEqual(expect.objectContaining({
      rentalModel: 'selfDrive', assetClass: 'car', tripType: 'Local Rental (Hourly)', driverPerDay: '0',
    }));
    expect(packages[2]).toEqual(expect.objectContaining({
      rentalModel: 'chauffeur', tripType: 'Local Rental (Hourly)', driverPerDay: '700',
    }));
  });

  it('generates multi-model starter packages with model/trip-qualified names and custom defaults', () => {
    let plan = buildOfferingPlan(['car', 'bus'], ['selfDrive', 'outstation', 'airportTransfer', 'wedding', 'busStaff']);
    plan = updateOfferingDefaults(plan, 'outstation', { includedKm: '260', driverPerDay: '900' });
    const packages = starterPackagesForPlan({
      enabledAssetClasses: ['car', 'bus'],
      rentalModels: ['selfDrive', 'outstation', 'airportTransfer', 'wedding', 'busStaff'],
      offerings: plan,
    });
    const names = packages.map((pkg) => pkg.name);
    expect(names).toContain('Sedan 8H / 80KM');
    expect(names).toContain('Sedan Outstation One Way');
    expect(names).toContain('Bus Outstation One Way');
    expect(names).toContain('Sedan Airport Pickup');
    expect(names).toContain('Bus Airport Pickup');
    expect(names).toContain('Sedan Wedding & Events');
    expect(names).toContain('Bus Staff Route');
    const outstationSedan = packages.find((pkg) => pkg.name === 'Sedan Outstation One Way')!;
    expect(outstationSedan).toEqual(expect.objectContaining({
      rentalModel: 'outstation', tripType: 'Outstation One Way', km: '260', driverPerDay: '900',
    }));
    // limit caps onboarding drafts
    const capped = starterPackagesForPlan({
      enabledAssetClasses: ['car', 'bus'],
      rentalModels: ['selfDrive', 'outstation'],
      offerings: plan,
      limit: 2,
    });
    expect(capped).toHaveLength(2);
    // Primary trip type follows the model's recommended order, not the order chips were clicked.
    const airportEntry = findOfferingEntry(plan, 'airportTransfer')!;
    const reordered = {
      ...airportEntry,
      tripTypes: ['airport-transfer', 'airport-pickup', 'airport-drop'],
    };
    const reorderedPlan = plan.map((entry) => (entry.rentalModel === 'airportTransfer' ? reordered : entry));
    const airportPackages = starterPackagesForPlan({
      enabledAssetClasses: ['car'],
      rentalModels: ['airportTransfer'],
      offerings: reorderedPlan,
    });
    expect(airportPackages[0].name).toBe('Sedan Airport Pickup');
    expect(airportPackages[0].tripType).toBe('Airport Pickup');

    // no enabled models yields nothing
    expect(starterPackagesForPlan({ enabledAssetClasses: ['car'], rentalModels: [], offerings: plan })).toEqual([]);
  });

  it('builds monthly subscription starter plans and maps trip-type options', () => {
    const plan = buildOfferingPlan(['car'], ['monthlySubscription', 'wedding']);
    const monthly = starterPackagesForPlan({
      enabledAssetClasses: ['car'],
      rentalModels: ['monthlySubscription'],
      offerings: plan,
    });
    expect(monthly).toHaveLength(2);
    expect(monthly[0]).toEqual(expect.objectContaining({
      name: 'Sedan Monthly Subscription', hours: '720', km: '1000', basePrice: '49980', tripType: 'Monthly Subscription',
    }));

    const wedding = findOfferingEntry(plan, 'wedding')!;
    expect(tripTypeOptionsForOffering(wedding)).toEqual([
      { code: 'event', value: 'Wedding & Events', label: 'Wedding & events' },
    ]);
    expect(defaultTripTypeOption(wedding)).toBe('Wedding & Events');
    expect(tripTypeOptionsForOffering(undefined)).toEqual([]);
    expect(defaultRentalModelForTripType('Outstation Roundtrip', ['selfDrive', 'outstation'])).toBe('outstation');
    expect(defaultRentalModelForTripType('Local Rental (Hourly)', ['chauffeur', 'selfDrive'])).toBe('selfDrive');
    expect(defaultRentalModelForTripType('Weekly Rental', ['wedding', 'chauffeur'])).toBe('chauffeur');
    expect(defaultRentalModelForTripType('Wedding & Events', ['chauffeur', 'wedding'])).toBe('wedding');
  });
});
