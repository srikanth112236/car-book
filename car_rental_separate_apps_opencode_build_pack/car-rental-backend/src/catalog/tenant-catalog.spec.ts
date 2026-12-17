import {
  BUILTIN_TRIP_TYPE_DEFINITIONS,
  buildTripTypeCatalog,
  collectTripTypeDefinitions,
  generateCustomCode,
  offeringForModel,
  offeringLabel,
  resolveRentalModelInOfferings,
  resolveTripTypeInCatalog,
  tripTypeDefinitionFor,
  tripTypeDisplayLabel,
} from './tenant-catalog';

const customRows = [
  { code: 'custom_drone-show', label: 'Drone Show', shortLabel: 'Drone show' },
  { code: 'custom_bad', label: '' },
  { code: 'daily', label: 'Duplicate built-in' },
];

const offerings = [
  {
    rentalModel: 'selfDrive',
    label: 'Self-drive rentals',
    custom: false,
    assetClasses: ['car'],
    tripTypes: ['daily'],
    tripTypeDetails: [BUILTIN_TRIP_TYPE_DEFINITIONS.find((entry) => entry.code === 'daily')!],
  },
  {
    rentalModel: 'custom_drone-shows',
    label: 'Drone Shows',
    custom: true,
    assetClasses: ['car', 'tempo'],
    tripTypes: ['custom_drone-show'],
    tripTypeDetails: [{ code: 'custom_drone-show', label: 'Drone Show', shortLabel: 'Drone show', custom: true }],
  },
];

describe('tenant catalogue helpers (P5)', () => {
  it('builds the trip-type catalog from built-ins plus valid custom rows', () => {
    const catalog = buildTripTypeCatalog(customRows);
    expect(catalog.length).toBe(BUILTIN_TRIP_TYPE_DEFINITIONS.length + 1);
    expect(catalog.map((entry) => entry.code)).toContain('custom_drone-show');
    expect(catalog.find((entry) => entry.code === 'daily')).toEqual(
      expect.objectContaining({ label: 'Daily Rental', custom: false }),
    );
    expect(catalog.filter((entry) => entry.code === 'daily')).toHaveLength(1);
    expect(catalog.some((entry) => entry.code === 'custom_bad')).toBe(false);
  });

  it('resolves built-in and custom trip types by code, label, short label or alias', () => {
    const catalog = buildTripTypeCatalog(customRows);
    expect(resolveTripTypeInCatalog(catalog, 'Daily Rental')).toBe('daily');
    expect(resolveTripTypeInCatalog(catalog, 'drone show')).toBe('custom_drone-show');
    expect(resolveTripTypeInCatalog(catalog, 'Drone Show')).toBe('custom_drone-show');
    expect(resolveTripTypeInCatalog(catalog, 'custom_drone-show')).toBe('custom_drone-show');
    expect(resolveTripTypeInCatalog(catalog, 'moon-tour')).toBeUndefined();
    expect(tripTypeDisplayLabel(catalog, 'custom_drone-show')).toBe('Drone Show');
    expect(tripTypeDisplayLabel(catalog, 'custom_drone-show', { short: true })).toBe('Drone show');
    expect(tripTypeDisplayLabel(catalog, 'Daily Rental')).toBe('Daily Rental');
    expect(tripTypeDisplayLabel(catalog, 'unknown-value')).toBe('unknown-value');
    expect(tripTypeDefinitionFor(catalog, 'Drone Show')?.custom).toBe(true);
  });

  it('resolves custom rental models by code or label and keeps built-in aliases working', () => {
    expect(resolveRentalModelInOfferings(offerings, 'self-drive')).toBe('selfDrive');
    expect(resolveRentalModelInOfferings(offerings, 'custom_drone-shows')).toBe('custom_drone-shows');
    expect(resolveRentalModelInOfferings(offerings, 'Drone Shows')).toBe('custom_drone-shows');
    expect(resolveRentalModelInOfferings(offerings, 'drone shows')).toBe('custom_drone-shows');
    expect(resolveRentalModelInOfferings(offerings, 'spaceship')).toBeUndefined();
    expect(offeringForModel(offerings, 'Drone Shows')?.label).toBe('Drone Shows');
    expect(offeringLabel(offerings, 'custom_drone-shows')).toBe('Drone Shows');
    expect(offeringLabel(offerings, 'unknown')).toBe('unknown');
  });

  it('collects built-in plus offering-carried trip-type details', () => {
    const defs = collectTripTypeDefinitions(offerings as any);
    expect(defs.map((entry) => entry.code)).toEqual(
      expect.arrayContaining(['daily', 'custom_drone-show']),
    );
    expect(defs.find((entry) => entry.code === 'custom_drone-show')).toEqual(
      expect.objectContaining({ label: 'Drone Show', custom: true }),
    );
  });

  it('generates readable unique custom codes', () => {
    expect(generateCustomCode('Drone Shows', [], 'custom')).toBe('custom_drone-shows');
    expect(generateCustomCode('Drone Shows', ['custom_drone-shows'], 'custom')).toBe('custom_drone-shows-2');
    expect(generateCustomCode('  Café / Night  ', ['custom_cafe-night'], 'custom')).toBe('custom_cafe-night-2');
    expect(generateCustomCode('***', [], 'custom')).toBe('custom_service');
  });
});
