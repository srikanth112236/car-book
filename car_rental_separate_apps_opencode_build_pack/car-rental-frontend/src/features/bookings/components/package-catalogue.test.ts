import { describe, expect, it } from 'vitest';
import type { ServiceOffering } from '@/features/catalog/api/service-offerings.api';
import type { RentalPackage } from '@/features/bookings/types';
import {
  assetClassOptionsForOffering,
  buildPackageCatalogueDefaults,
  changePackageRentalModel,
  packageTripTypeLabel,
  rentalModelSelectOptions,
  tripTypeOptionsForOffering,
  validatePackageCatalogue,
} from './package-catalogue';

function offering(partial: Partial<ServiceOffering> & Pick<ServiceOffering, 'rentalModel' | 'enabled'>): ServiceOffering {
  return {
    label: partial.rentalModel,
    hint: '',
    mode: 'self-drive',
    configured: true,
    assetClasses: ['car'],
    tripTypes: [],
    defaults: {
      rateUnit: 'day', minUnits: 1, includedKm: 100, deposit: 0,
      driverIncluded: false, driverPerDay: 0, nightCharge: 0, gstRate: 0,
    },
    ...partial,
  } as ServiceOffering;
}

const offerings: ServiceOffering[] = [
  offering({
    rentalModel: 'selfDrive', label: 'Self-drive rentals', enabled: true,
    assetClasses: ['car'], tripTypes: ['local-hourly', 'daily'],
  }),
  offering({
    rentalModel: 'wedding', label: 'Wedding & events', enabled: true,
    assetClasses: ['car'], tripTypes: ['event'],
  }),
  offering({
    rentalModel: 'airportTransfer', label: 'Airport transfers', enabled: false,
    assetClasses: ['car'], tripTypes: ['airport-pickup'],
  }),
];

function pkg(partial: Partial<RentalPackage>): RentalPackage {
  return {
    _id: 'pkg-1',
    name: 'Plan',
    vehicleCategory: 'Sedan',
    hours: 8,
    km: 100,
    basePrice: 2000,
    extraKmRate: 15,
    extraHourRate: 200,
    ...partial,
  };
}

describe('package catalogue form helpers', () => {
  it('defaults a new package to the first enabled service', () => {
    const defaults = buildPackageCatalogueDefaults(undefined, offerings);
    expect(defaults).toEqual({
      rentalModel: 'selfDrive',
      assetClass: 'car',
      tripType: '',
      inferred: false,
      warnings: [],
    });
  });

  it('infers rental model and vehicle type for a legacy package and warns the admin', () => {
    const defaults = buildPackageCatalogueDefaults(
      pkg({ name: 'Legacy Local', tripType: 'Local Rental (Hourly)' }),
      offerings,
    );
    expect(defaults.rentalModel).toBe('selfDrive');
    expect(defaults.assetClass).toBe('car');
    expect(defaults.tripType).toBe('local-hourly');
    expect(defaults.inferred).toBe(true);
    expect(defaults.warnings.join(' ')).toMatch(/no rental model saved\. We prefilled “Self-drive rentals” from its trip type/i);
    expect(defaults.warnings.join(' ')).toMatch(/no vehicle type saved\. We prefilled “Car”/i);
  });

  it('prefers the enabled service that covers the stored trip type', () => {
    const defaults = buildPackageCatalogueDefaults(pkg({ tripType: 'Wedding & Events' }), offerings);
    expect(defaults.rentalModel).toBe('wedding');
    expect(defaults.tripType).toBe('event');
    expect(defaults.inferred).toBe(true);
  });

  it('keeps explicit catalogue fields on saved packages without warnings', () => {
    const defaults = buildPackageCatalogueDefaults(
      pkg({ rentalModel: 'wedding', assetClass: 'car', tripType: 'Wedding & Events' }),
      offerings,
    );
    expect(defaults).toEqual({
      rentalModel: 'wedding',
      assetClass: 'car',
      tripType: 'event',
      inferred: false,
      warnings: [],
    });
  });

  it('clears an unknown legacy trip type and tells the admin to pick one from the catalogue', () => {
    const defaults = buildPackageCatalogueDefaults(pkg({ tripType: 'Helicopter Tour' }), offerings);
    expect(defaults.rentalModel).toBe('selfDrive');
    expect(defaults.tripType).toBe('');
    expect(defaults.inferred).toBe(true);
    expect(defaults.warnings.join(' ')).toMatch(/legacy trip type “Helicopter Tour” is not in the catalogue/i);
  });

  it('keeps a stored disabled service selected so the admin sees why the plan is not bookable', () => {
    const defaults = buildPackageCatalogueDefaults(
      pkg({ rentalModel: 'airportTransfer', assetClass: 'car', tripType: 'Airport Pickup' }),
      offerings,
    );
    expect(defaults.rentalModel).toBe('airportTransfer');
    expect(defaults.tripType).toBe('airport-pickup');
    expect(defaults.inferred).toBe(false);
    expect(defaults.warnings.join(' ')).toMatch(/Airport transfers is currently disabled/i);
  });

  it('warns when a saved trip type no longer belongs to the saved rental model', () => {
    const defaults = buildPackageCatalogueDefaults(
      pkg({ rentalModel: 'wedding', assetClass: 'car', tripType: 'Daily Rental' }),
      offerings,
    );
    expect(defaults.tripType).toBe('');
    expect(defaults.warnings.join(' ')).toMatch(/“Daily Rental” is not offered for Wedding & events/i);
  });

  it('validates the selection against the catalogue before saving', () => {
    expect(
      validatePackageCatalogue(
        { rentalModel: 'wedding', assetClass: 'car', tripType: 'event' },
        offerings,
      ),
    ).toBeNull();
    expect(
      validatePackageCatalogue(
        { rentalModel: 'wedding', assetClass: 'car', tripType: '' },
        offerings,
      ),
    ).toBeNull();
    expect(
      validatePackageCatalogue(
        { rentalModel: 'airportTransfer', assetClass: 'car', tripType: '' },
        offerings,
      ),
    ).toMatch(/Airport transfers is disabled for this workspace/i);
    expect(
      validatePackageCatalogue(
        { rentalModel: 'wedding', assetClass: 'car', tripType: 'daily' },
        offerings,
      ),
    ).toMatch(/Daily Rental is not offered for Wedding & events/i);
    expect(
      validatePackageCatalogue(
        { rentalModel: 'wedding', assetClass: 'bus', tripType: '' },
        offerings,
      ),
    ).toMatch(/Bus \/ coach is not enabled for Wedding & events/i);
    expect(
      validatePackageCatalogue(
        { rentalModel: 'spaceship', assetClass: 'car', tripType: '' },
        offerings,
      ),
    ).toMatch(/Unknown rental model/i);
    expect(
      validatePackageCatalogue(
        { rentalModel: 'selfDrive', assetClass: 'car', tripType: '' },
        [offering({ rentalModel: 'selfDrive', label: 'Self-drive rentals', enabled: false })],
      ),
    ).toMatch(/No services are enabled/i);
    expect(validatePackageCatalogue({ rentalModel: 'selfDrive', assetClass: 'car', tripType: '' }, [])).toMatch(
      /has not loaded yet/i,
    );
  });

  it('switching rental model keeps a valid vehicle type and clears the trip type', () => {
    expect(
      changePackageRentalModel(
        { rentalModel: 'selfDrive', assetClass: 'car', tripType: 'daily' },
        'wedding',
        offerings,
      ),
    ).toEqual({ rentalModel: 'wedding', assetClass: 'car', tripType: '' });

    const busOffering = offering({
      rentalModel: 'busStaff', label: 'Bus & staff transport', enabled: true,
      assetClasses: ['bus'], tripTypes: ['staff-route'],
    });
    expect(
      changePackageRentalModel(
        { rentalModel: 'selfDrive', assetClass: 'car', tripType: 'daily' },
        'busStaff',
        [...offerings, busOffering],
      ),
    ).toEqual({ rentalModel: 'busStaff', assetClass: 'bus', tripType: '' });
  });

  it('builds selector options from the catalogue and saves legacy wire labels', () => {
    expect(rentalModelSelectOptions(offerings)).toEqual([
      { value: 'selfDrive', label: 'Self-drive rentals' },
      { value: 'wedding', label: 'Wedding & events' },
      { value: 'airportTransfer', label: 'Airport transfers (disabled)' },
    ]);
    expect(tripTypeOptionsForOffering(offerings[1])).toEqual([
      { value: '', label: 'All trip types (default)' },
      { value: 'event', label: 'Wedding & Events' },
    ]);
    expect(assetClassOptionsForOffering(offerings[0])).toEqual([{ value: 'car', label: 'Car' }]);
    expect(packageTripTypeLabel('local-hourly')).toBe('Local Rental (Hourly)');
    expect(packageTripTypeLabel('event')).toBe('Wedding & Events');
    expect(packageTripTypeLabel('outstation-oneway')).toBe('Outstation One Way');
    expect(packageTripTypeLabel('')).toBe('');
  });

  it('supports tenant-defined services and trip types in the package form', () => {
    const droneOffering = offering({
      rentalModel: 'custom_drone-shows',
      label: 'Drone Shows',
      hint: 'Drone light shows',
      custom: true,
      enabled: true,
      assetClasses: ['car', 'tempo'],
      tripTypes: ['custom_drone-show'],
      tripTypeDetails: [
        { code: 'custom_drone-show', label: 'Drone Show', shortLabel: 'Drone show', custom: true },
      ],
    });
    const withCustom = [...offerings, droneOffering];
    const selectOptions = rentalModelSelectOptions(withCustom);
    expect(selectOptions[selectOptions.length - 1]).toEqual({
      value: 'custom_drone-shows',
      label: 'Drone Shows',
    });
    expect(tripTypeOptionsForOffering(droneOffering)).toEqual([
      { value: '', label: 'All trip types (default)' },
      { value: 'custom_drone-show', label: 'Drone Show' },
    ]);
    expect(packageTripTypeLabel('custom_drone-show', withCustom)).toBe('Drone Show');
    expect(packageTripTypeLabel('Drone Show', withCustom)).toBe('Drone Show');

    const defaults = buildPackageCatalogueDefaults(
      pkg({ rentalModel: 'custom_drone-shows', tripType: 'Drone Show', assetClass: 'car' }),
      withCustom,
    );
    expect(defaults).toEqual({
      rentalModel: 'custom_drone-shows',
      assetClass: 'car',
      tripType: 'custom_drone-show',
      inferred: false,
      warnings: [],
    });
    expect(
      validatePackageCatalogue(
        { rentalModel: 'custom_drone-shows', assetClass: 'car', tripType: 'custom_drone-show' },
        withCustom,
      ),
    ).toBeNull();
    expect(
      validatePackageCatalogue(
        { rentalModel: 'custom_drone-shows', assetClass: 'car', tripType: 'daily' },
        withCustom,
      ),
    ).toMatch(/Daily Rental is not offered for Drone Shows/);
    expect(
      validatePackageCatalogue(
        { rentalModel: 'custom_drone-shows', assetClass: 'bus', tripType: 'custom_drone-show' },
        withCustom,
      ),
    ).toMatch(/Bus \/ coach is not enabled for Drone Shows/);
  });
});
