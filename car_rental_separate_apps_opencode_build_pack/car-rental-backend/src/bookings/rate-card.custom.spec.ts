import { BadRequestException } from '@nestjs/common';
import { RateCardService } from './rate-card.service';
import { PricingService } from './pricing.service';
import { BUILTIN_TRIP_TYPE_DEFINITIONS } from '../catalog/tenant-catalog';

const customOffering = {
  rentalModel: 'custom_drone-shows',
  label: 'Drone Shows',
  hint: 'Drone light shows',
  mode: 'event',
  configured: true,
  custom: true,
  enabled: true,
  assetClasses: ['car'],
  tripTypes: ['custom_drone-show'],
  tripTypeDetails: [
    { code: 'custom_drone-show', label: 'Drone Show', shortLabel: 'Drone show', custom: true },
  ],
  defaults: {},
};
const selfDrive = {
  rentalModel: 'selfDrive',
  label: 'Self-drive rentals',
  mode: 'self-drive',
  configured: true,
  custom: false,
  enabled: true,
  assetClasses: ['car'],
  tripTypes: ['daily'],
  tripTypeDetails: [BUILTIN_TRIP_TYPE_DEFINITIONS.find((entry) => entry.code === 'daily')!],
  defaults: {},
};
const customCatalog = {
  offerings: [selfDrive, customOffering],
  tripTypes: [
    ...BUILTIN_TRIP_TYPE_DEFINITIONS,
    { code: 'custom_drone-show', label: 'Drone Show', shortLabel: 'Drone show', custom: true },
  ],
};

const actor: any = { sub: 'u-1', companyId: 'comp-1', permissions: ['*'], allBranches: true };

function makeCursor(rows: any[]) {
  const cursor: any = {
    sort: jest.fn(() => cursor),
    project: jest.fn(() => cursor),
    limit: jest.fn(() => cursor),
    toArray: jest.fn(async () => rows),
  };
  return cursor;
}

describe('RateCardService tenant-defined targeting (P5)', () => {
  function buildService(data: { packages?: any[]; bookings?: any[] } = {}) {
    const packageCursor = makeCursor(data.packages ?? []);
    const bookingCursor = makeCursor(data.bookings ?? []);
    const cards: any = {
      create: jest.fn(async (doc: any) => ({ ...doc, _id: 'card-1' })),
      updateOne: jest.fn(async () => ({ acknowledged: true })),
      findOne: jest.fn(async () => ({ _id: 'card-1', companyId: 'comp-1', save: jest.fn() })),
      db: {
        collection: jest.fn((name: string) =>
          name === 'rentalpackages' ? { find: jest.fn(() => packageCursor) } : { find: jest.fn(() => bookingCursor) },
        ),
      },
    };
    const serviceOfferings: any = {
      list: jest.fn(async () => JSON.parse(JSON.stringify(customCatalog))),
    };
    const svc = new RateCardService(cards, new PricingService(), serviceOfferings);
    return { svc, cards, serviceOfferings, packageCursor, bookingCursor };
  }

  it('saves custom rental model and trip type targets as canonical codes', async () => {
    const { svc, cards } = buildService();
    await svc.create(actor, {
      name: 'Drone night rate',
      assetClass: 'car',
      rules: [
        { unit: 'day', baseRate: 25000, rentalModel: 'Drone Shows', tripType: 'Drone Show' },
      ],
    });
    expect(cards.create).toHaveBeenCalledWith(
      expect.objectContaining({
        rules: [
          expect.objectContaining({
            unit: 'day',
            baseRate: 25000,
            rentalModel: 'custom_drone-shows',
            tripType: 'custom_drone-show',
          }),
        ],
      }),
    );
    await expect(
      svc.create(actor, {
        name: 'Bad target',
        assetClass: 'car',
        rules: [{ unit: 'day', rentalModel: 'spaceship', tripType: 'Drone Show' }],
      }),
    ).rejects.toThrow(/Unknown rental model 'spaceship' in rate rule/);
    await expect(
      svc.create(actor, {
        name: 'Bad trip',
        assetClass: 'car',
        rules: [{ unit: 'day', rentalModel: 'custom_drone-shows', tripType: 'moon-walk' }],
      }),
    ).rejects.toThrow(/Unknown trip type 'moon-walk' in rate rule/);
  });

  it('previews matching custom packages and bookings using the tenant catalogue', async () => {
    const { svc } = buildService({
      packages: [
        {
          _id: 'pkg-drone',
          name: 'Drone Show Night',
          vehicleCategory: 'Sedan',
          rentalModel: 'custom_drone-shows',
          tripType: 'Drone Show',
          assetClass: 'car',
        },
        {
          _id: 'pkg-drive',
          name: 'Self-drive Daily',
          vehicleCategory: 'Sedan',
          rentalModel: 'selfDrive',
          tripType: 'Daily Rental',
          assetClass: 'car',
        },
      ],
      bookings: [
        {
          _id: 'bk-drone',
          bookingNumber: 'BK-000900',
          status: 'Confirmed',
          rentalModel: 'custom_drone-shows',
          tripType: 'custom_drone-show',
        },
      ],
    });
    const result: any = await svc.preview(actor, {
      assetClass: 'car',
      rules: [
        { unit: 'day', baseRate: 25000, rentalModel: 'Drone Shows', tripType: 'Drone Show' },
        { unit: 'km', baseRate: 25 },
      ],
    });
    expect(result.rules[0]).toEqual(
      expect.objectContaining({ rentalModel: 'custom_drone-shows', tripType: 'custom_drone-show' }),
    );
    const dronePkg = result.packages.find((entry: any) => entry._id === 'pkg-drone');
    expect(dronePkg).toEqual(
      expect.objectContaining({
        rentalModel: 'custom_drone-shows',
        tripType: 'custom_drone-show',
        ruleIndexes: [0, 1],
      }),
    );
    const drivePkg = result.packages.find((entry: any) => entry._id === 'pkg-drive');
    expect(drivePkg.ruleIndexes).toEqual([1]);
    expect(result.bookings.find((entry: any) => entry._id === 'bk-drone')).toEqual(
      expect.objectContaining({
        rentalModel: 'custom_drone-shows',
        tripType: 'custom_drone-show',
        ruleIndexes: [0, 1],
      }),
    );
  });

  it('prefers targeted rules for canonical custom codes in quotes', () => {
    const { svc } = buildService();
    const card = {
      _id: 'card-1',
      taxInclusive: false,
      rules: [
        { unit: 'day', baseRate: 25000, minUnits: 1, rentalModel: 'custom_drone-shows', tripType: 'custom_drone-show' },
        { unit: 'day', baseRate: 4000, minUnits: 1 },
        { unit: 'km', baseRate: 25 },
      ],
    };
    const targeted: any = svc.quote(
      {
        companyId: 'comp-1',
        assetClass: 'car',
        rateUnit: 'day',
        units: 1,
        rentalModel: 'custom_drone-shows',
        tripType: 'custom_drone-show',
        taxRate: 0,
      },
      card,
    );
    expect(targeted.ruleUnit).toBe('day');
    expect(targeted.subtotal).toBe(25000);
    const fallback: any = svc.quote(
      {
        companyId: 'comp-1',
        assetClass: 'car',
        rateUnit: 'day',
        units: 1,
        rentalModel: 'selfDrive',
        tripType: 'daily',
        taxRate: 0,
      },
      card,
    );
    expect(fallback.subtotal).toBe(4000);
  });

  it('rejects malformed preview rules with a BadRequestException', async () => {
    const { svc } = buildService();
    await expect(svc.preview(actor, { assetClass: 'car', rules: [] })).rejects.toBeInstanceOf(
      BadRequestException,
    );
    await expect(
      svc.preview(actor, { assetClass: 'car', rules: [{ unit: 'day', rentalModel: 'nope' }] }),
    ).rejects.toThrow(/Unknown rental model 'nope' in rate rule/);
  });
});
