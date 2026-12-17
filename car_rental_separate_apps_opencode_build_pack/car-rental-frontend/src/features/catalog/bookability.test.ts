import { describe, expect, it } from 'vitest';
import { checkBookable, packageBookability } from './bookability';
import type { ServiceOffering } from './api/service-offerings.api';

function offering(rentalModel: string, enabled: boolean, assetClasses: string[], tripTypes: string[]): ServiceOffering {
  return { rentalModel, enabled, assetClasses, tripTypes } as any;
}

const OFFERINGS: ServiceOffering[] = [
  offering('selfDrive', true, ['car', 'bike'], ['local-hourly', 'local-package', 'one-way', 'daily', 'weekly']),
  offering('chauffeur', true, ['car', 'tempo'], ['local-hourly', 'one-way', 'round-trip', 'daily', 'weekly', 'airport-transfer']),
  offering('airportTransfer', true, ['car', 'tempo', 'bus'], ['airport-pickup', 'airport-drop', 'airport-transfer']),
  offering('wedding', false, ['car', 'bus'], ['event']),
  offering('busStaff', true, ['bus'], ['staff-route', 'employee-shuttle', 'tour']),
];

describe('frontend catalogue bookability helper', () => {
  it('accepts enabled combinations with legacy labels', () => {
    expect(checkBookable(OFFERINGS, { rentalModel: 'self-drive', tripType: 'Daily Rental', assetClass: 'Cars & SUVs' })).toEqual({
      bookable: true,
      reason: null,
      rentalModel: 'selfDrive',
      tripType: 'daily',
      assetClass: 'car',
    });
  });

  it('reports actionable reasons for disabled services, trip types and vehicles', () => {
    const disabled = checkBookable(OFFERINGS, { rentalModel: 'wedding', tripType: 'event', assetClass: 'car' });
    expect(disabled.bookable).toBe(false);
    expect(disabled.reason).toMatch(/Wedding & events is disabled/);
    const trip = checkBookable(OFFERINGS, { rentalModel: 'selfDrive', tripType: 'airport-pickup', assetClass: 'car' });
    expect(trip.reason).toMatch(/Airport Pickup is not offered for Self-drive rentals/);
    const vehicle = checkBookable(OFFERINGS, { rentalModel: 'selfDrive', tripType: 'daily', assetClass: 'bus' });
    expect(vehicle.reason).toMatch(/Buses & Coaches is not enabled for Self-drive rentals/);
  });

  it('infers a rental model from the trip type and maps wizard booking tokens', () => {
    expect(checkBookable(OFFERINGS, { tripType: 'airport-pickup', assetClass: 'bus' }).rentalModel).toBe('airportTransfer');
    expect(checkBookable(OFFERINGS, { bookingType: 'self-drive', assetClass: 'car' }).rentalModel).toBe('selfDrive');
    expect(checkBookable(OFFERINGS, { tripType: 'staff-route', assetClass: 'car' }).bookable).toBe(false);
    // ambiguous legacy token without trip/model info is allowed (server legacy path)
    expect(checkBookable(OFFERINGS, { bookingType: 'one-way', assetClass: 'car' }).bookable).toBe(true);
  });

  it('checks packages for the packages pages and booking wizard', () => {
    expect(packageBookability({ rentalModel: 'selfDrive', tripType: 'Local Rental (Hourly)', assetClass: 'car' }, OFFERINGS).bookable).toBe(true);
    expect(packageBookability({ rentalModel: 'selfDrive', tripType: 'Local Rental (Hourly)', assetClass: 'bus' }, OFFERINGS).bookable).toBe(false);
    expect(packageBookability({ rentalModel: 'wedding', tripType: 'Wedding & Events', assetClass: 'bus' }, OFFERINGS).bookable).toBe(false);
    expect(packageBookability({ tripType: 'Airport Pickup', assetClass: 'car' }, OFFERINGS).bookable).toBe(true);
    expect(packageBookability({}, OFFERINGS).bookable).toBe(true);
  });

  it('resolves tenant-defined services and trip types from offering details', () => {
    const custom = {
      rentalModel: 'custom_drone-shows',
      label: 'Drone Shows',
      custom: true,
      enabled: true,
      assetClasses: ['car', 'tempo'],
      tripTypes: ['custom_drone-show'],
      tripTypeDetails: [
        { code: 'custom_drone-show', label: 'Drone Show', shortLabel: 'Drone show', custom: true },
      ],
    } as ServiceOffering;
    const catalog = [...OFFERINGS, custom];
    expect(
      checkBookable(catalog, { rentalModel: 'custom_drone-shows', tripType: 'Drone Show', assetClass: 'car' }),
    ).toEqual({
      bookable: true,
      reason: null,
      rentalModel: 'custom_drone-shows',
      tripType: 'custom_drone-show',
      assetClass: 'car',
    });
    expect(
      checkBookable(catalog, { rentalModel: 'Drone Shows', tripType: 'custom_drone-show', assetClass: 'tempo' })
        .bookable,
    ).toBe(true);
    expect(checkBookable(catalog, { tripType: 'Drone Show', assetClass: 'car' }).rentalModel).toBe(
      'custom_drone-shows',
    );
    const wrongClass = checkBookable(catalog, {
      rentalModel: 'custom_drone-shows',
      tripType: 'Drone Show',
      assetClass: 'bus',
    });
    expect(wrongClass.bookable).toBe(false);
    expect(wrongClass.reason).toMatch(/Buses & Coaches is not enabled for Drone Shows/);
    const wrongTrip = packageBookability(
      { rentalModel: 'custom_drone-shows', tripType: 'Daily Rental', assetClass: 'car' },
      catalog,
    );
    expect(wrongTrip.reason).toMatch(/Daily Rental is not offered for Drone Shows/);
  });
});
