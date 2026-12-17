import { BadRequestException } from '@nestjs/common';
import { bookabilityIssue, isBookable, resolveBookable } from './bookability';

type OfferingLike = {
  rentalModel: string;
  enabled: boolean;
  assetClasses: string[];
  tripTypes: string[];
};

function offering(rentalModel: string, enabled: boolean, assetClasses: string[], tripTypes: string[]): OfferingLike {
  return { rentalModel, enabled, assetClasses, tripTypes } as any;
}

const OFFERINGS = [
  offering('selfDrive', true, ['car', 'bike'], ['local-hourly', 'local-package', 'one-way', 'daily', 'weekly']),
  offering('chauffeur', true, ['car', 'tempo'], ['local-hourly', 'one-way', 'round-trip', 'daily', 'weekly', 'airport-transfer']),
  offering('airportTransfer', true, ['car', 'tempo', 'bus'], ['airport-pickup', 'airport-drop', 'airport-transfer']),
  offering('wedding', false, ['car', 'bus'], ['event']),
  offering('busStaff', true, ['bus'], ['staff-route', 'employee-shuttle', 'tour']),
] as any[];

describe('service catalogue bookability', () => {
  it('resolves enabled combinations and normalises legacy labels', () => {
    expect(resolveBookable({
      offerings: OFFERINGS,
      rentalModel: 'self-drive',
      tripType: 'Daily Rental',
      assetClass: 'Cars & SUVs',
    })).toEqual({ rentalModel: 'selfDrive', tripType: 'daily', assetClass: 'car' });
    expect(resolveBookable({
      offerings: OFFERINGS,
      rentalModel: 'chauffeur',
      tripType: 'Airport Transfer',
      assetClass: 'tempo',
    })).toEqual({ rentalModel: 'chauffeur', tripType: 'airport-transfer', assetClass: 'tempo' });
    expect(isBookable(OFFERINGS, { rentalModel: 'selfDrive', tripType: 'weekly', assetClass: 'bike' })).toBe(true);
  });

  it('rejects a disabled rental model with an actionable message', () => {
    expect(() => resolveBookable({
      offerings: OFFERINGS,
      rentalModel: 'wedding',
      tripType: 'event',
      assetClass: 'car',
    })).toThrow(BadRequestException);
    expect(() => resolveBookable({
      offerings: OFFERINGS,
      rentalModel: 'wedding',
      tripType: 'event',
      assetClass: 'car',
    })).toThrow(/Wedding & events is disabled.*Settings → Services & pricing/);
  });

  it('rejects trip types and vehicle classes the service does not offer', () => {
    expect(() => resolveBookable({
      offerings: OFFERINGS,
      rentalModel: 'selfDrive',
      tripType: 'airport-pickup',
      assetClass: 'car',
    })).toThrow(/Airport Pickup is not offered for Self-drive rentals/);
    expect(() => resolveBookable({
      offerings: OFFERINGS,
      rentalModel: 'selfDrive',
      tripType: 'daily',
      assetClass: 'bus',
    })).toThrow(/Bus \/ coach is not enabled for Self-drive rentals/);
    expect(() => resolveBookable({
      offerings: OFFERINGS,
      rentalModel: 'spaceship',
    })).toThrow(/Unknown rental model 'spaceship'/);
  });

  it('infers the rental model from a trip type across enabled services', () => {
    // airport-pickup is only offered by airportTransfer
    expect(resolveBookable({
      offerings: OFFERINGS,
      tripType: 'airport-pickup',
      assetClass: 'bus',
    })).toEqual({ rentalModel: 'airportTransfer', tripType: 'airport-pickup', assetClass: 'bus' });
    // daily is offered by selfDrive and chauffeur; the bus request only matches neither, car matches first enabled in order
    expect(resolveBookable({
      offerings: OFFERINGS,
      tripType: 'daily',
      assetClass: 'car',
    }).rentalModel).toBe('selfDrive');
    // when selfDrive is disabled, infer falls through to chauffeur
    const limited = OFFERINGS.map((entry) => (entry.rentalModel === 'selfDrive' ? { ...entry, enabled: false } : entry));
    expect(resolveBookable({ offerings: limited, tripType: 'daily', assetClass: 'car' }).rentalModel).toBe('chauffeur');
    // a trip type no enabled service offers is rejected
    const noBus = OFFERINGS.map((entry) => (entry.rentalModel === 'busStaff' ? { ...entry, enabled: false } : entry));
    expect(() => resolveBookable({ offerings: noBus, tripType: 'staff-route', assetClass: 'bus' }))
      .toThrow(/Staff Route' is not offered by any enabled service/);
  });

  it('maps unambiguous wizard booking tokens to rental models', () => {
    expect(resolveBookable({ offerings: OFFERINGS, bookingType: 'self-drive', assetClass: 'car' }).rentalModel).toBe('selfDrive');
    expect(resolveBookable({ offerings: OFFERINGS, bookingType: 'relay-chauffeur', assetClass: 'car' }).rentalModel).toBe('chauffeur');
    expect(() => resolveBookable({
      offerings: OFFERINGS.map((entry) => (entry.rentalModel === 'chauffeur' ? { ...entry, enabled: false } : entry)),
      bookingType: 'chauffeur',
      assetClass: 'car',
    })).toThrow(/Chauffeur-driven is disabled/);
    // ambiguous legacy tokens without model/trip info are left to the legacy path
    expect(resolveBookable({ offerings: OFFERINGS, bookingType: 'one-way', assetClass: 'car' })).toEqual({
      rentalModel: undefined, tripType: undefined, assetClass: 'car',
    });
  });

  it('exposes non-throwing helpers for filtering lists', () => {
    expect(bookabilityIssue(OFFERINGS, { rentalModel: 'wedding', tripType: 'event', assetClass: 'car' })).toMatch(/disabled/);
    expect(bookabilityIssue(OFFERINGS, { rentalModel: 'selfDrive', tripType: 'daily', assetClass: 'car' })).toBeNull();
    expect(isBookable(OFFERINGS, { rentalModel: 'selfDrive', tripType: 'daily', assetClass: 'bus' })).toBe(false);
  });

  it('resolves tenant-defined rental models and trip types through the offering catalogue', () => {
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
    } as any;
    const catalog = [...OFFERINGS, custom];
    expect(resolveBookable({
      offerings: catalog,
      rentalModel: 'custom_drone-shows',
      tripType: 'Drone Show',
      assetClass: 'car',
    })).toEqual({ rentalModel: 'custom_drone-shows', tripType: 'custom_drone-show', assetClass: 'car' });
    expect(resolveBookable({
      offerings: catalog,
      rentalModel: 'Drone Shows',
      tripType: 'custom_drone-show',
      assetClass: 'tempo',
    })).toEqual({ rentalModel: 'custom_drone-shows', tripType: 'custom_drone-show', assetClass: 'tempo' });
    // Inference from a custom trip type picks the enabled service that offers it.
    expect(resolveBookable({
      offerings: catalog,
      tripType: 'Drone Show',
      assetClass: 'car',
    }).rentalModel).toBe('custom_drone-shows');
    expect(() => resolveBookable({
      offerings: catalog,
      rentalModel: 'custom_drone-shows',
      tripType: 'Drone Show',
      assetClass: 'bus',
    })).toThrow(/Bus \/ coach is not enabled for Drone Shows/);
    expect(() => resolveBookable({
      offerings: catalog,
      rentalModel: 'Drone Shows',
      tripType: 'daily',
      assetClass: 'car',
    })).toThrow(/Daily Rental is not offered for Drone Shows/);
    const disabled = catalog.map((entry) => (entry.rentalModel === 'custom_drone-shows' ? { ...entry, enabled: false } : entry));
    expect(() => resolveBookable({
      offerings: disabled,
      rentalModel: 'Drone Shows',
      assetClass: 'car',
    })).toThrow(/Drone Shows is disabled/);
  });
});
