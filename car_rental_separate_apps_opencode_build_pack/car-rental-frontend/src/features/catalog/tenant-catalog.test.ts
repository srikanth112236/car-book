import { describe, expect, it } from 'vitest';
import type { ServiceOffering } from './api/service-offerings.api';
import {
  BUILTIN_TRIP_TYPE_DEFINITIONS,
  collectTripTypeDefinitions,
  offeringForModel,
  offeringLabel,
  resolvePackageTripType,
  resolveRentalModelInOfferings,
  resolveTripTypeInCatalog,
  slugifyCatalogLabel,
  tripDefinitionsFromResponse,
  tripTypeDefinitionFor,
  tripTypeDisplayLabel,
} from './tenant-catalog';

const customTrip = {
  code: 'custom_drone-show',
  label: 'Drone Show',
  shortLabel: 'Drone show',
  custom: true,
};

const offerings = [
  {
    rentalModel: 'selfDrive',
    label: 'Self-drive rentals',
    custom: false,
    enabled: true,
    assetClasses: ['car'],
    tripTypes: ['daily'],
    tripTypeDetails: [BUILTIN_TRIP_TYPE_DEFINITIONS.find((entry) => entry.code === 'daily')!],
  },
  {
    rentalModel: 'custom_drone-shows',
    label: 'Drone Shows',
    custom: true,
    enabled: true,
    assetClasses: ['car', 'tempo'],
    tripTypes: ['custom_drone-show'],
    tripTypeDetails: [customTrip],
  },
] as ServiceOffering[];

const definitions = [...BUILTIN_TRIP_TYPE_DEFINITIONS, customTrip];

describe('frontend tenant catalogue helpers (P5)', () => {
  it('resolves custom and built-in trip types', () => {
    expect(resolveTripTypeInCatalog(definitions, 'Drone Show')).toBe('custom_drone-show');
    expect(resolveTripTypeInCatalog(definitions, 'custom_drone-show')).toBe('custom_drone-show');
    expect(resolveTripTypeInCatalog(definitions, 'Daily Rental')).toBe('daily');
    expect(resolveTripTypeInCatalog(definitions, 'moon-tour')).toBeUndefined();
    expect(tripTypeDisplayLabel(definitions, 'custom_drone-show')).toBe('Drone Show');
    expect(tripTypeDisplayLabel(definitions, 'custom_drone-show', { short: true })).toBe('Drone show');
    expect(tripTypeDisplayLabel(definitions, 'unknown')).toBe('unknown');
    expect(tripTypeDefinitionFor(definitions, 'Drone Show')?.custom).toBe(true);
  });

  it('resolves custom services by code or label and keeps built-in aliases', () => {
    expect(resolveRentalModelInOfferings(offerings, 'self-drive')).toBe('selfDrive');
    expect(resolveRentalModelInOfferings(offerings, 'custom_drone-shows')).toBe('custom_drone-shows');
    expect(resolveRentalModelInOfferings(offerings, 'drone shows')).toBe('custom_drone-shows');
    expect(resolveRentalModelInOfferings(offerings, 'spaceship')).toBeUndefined();
    expect(offeringForModel(offerings, 'Drone Shows')?.label).toBe('Drone Shows');
    expect(offeringLabel(offerings, 'custom_drone-shows')).toBe('Drone Shows');
  });

  it('collects trip-type details from offerings and resolves stored package labels', () => {
    const collected = collectTripTypeDefinitions(offerings);
    expect(collected.find((entry) => entry.code === 'custom_drone-show')).toEqual(
      expect.objectContaining({ label: 'Drone Show', custom: true }),
    );
    expect(resolvePackageTripType(offerings, 'Drone Show')).toBe('custom_drone-show');
    expect(resolvePackageTripType(offerings, 'custom_drone-show')).toBe('custom_drone-show');
    expect(resolvePackageTripType(offerings, 'Wedding & Events')).toBe('event');
    expect(resolvePackageTripType(offerings, 'Not in catalogue')).toBeUndefined();
    expect(tripDefinitionsFromResponse([...definitions], offerings)).toHaveLength(definitions.length);
    expect(tripDefinitionsFromResponse(undefined, offerings).map((entry) => entry.code)).toContain(
      'custom_drone-show',
    );
  });

  it('slugifies custom labels for generated codes', () => {
    expect(slugifyCatalogLabel('Drone Light Shows')).toBe('drone-light-shows');
    expect(slugifyCatalogLabel('  Café / Night  ')).toBe('cafe-night');
  });
});
