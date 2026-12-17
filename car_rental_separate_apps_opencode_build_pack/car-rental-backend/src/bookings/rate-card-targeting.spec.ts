import { BadRequestException } from '@nestjs/common';
import { RateCardService } from './rate-card.service';
import { PricingService } from './pricing.service';

const user: any = { companyId: 'c1', sub: 'u1', allBranches: true, branchIds: [] };

function rule(unit: string, baseRate: number, extra: Record<string, any> = {}) {
  return {
    unit, baseRate, minUnits: 0, includedUnits: 0, extraKmRate: 0, extraHourRate: 0,
    overtimeRate: 0, nightHalt: 0, driverBatta: 0, mobilisation: 0, permitFee: 0,
    perStopRate: 0, routeKmRate: 0, ...extra,
  };
}

function buildSvc(cards: any[] = []) {
  const store = cards.map((card) => ({ ...card }));
  const model: any = {
    find: jest.fn(() => ({ lean: async () => store.filter((card) => !card.companyId || card.companyId === 'c1') })),
    findOne: jest.fn(async () => null),
    deleteOne: jest.fn(async () => ({ deletedCount: 1 })),
    create: jest.fn(async (doc: any) => {
      const created = { _id: `card-${store.length + 1}`, ...doc };
      store.push(created);
      return created;
    }),
  };
  const svc = new RateCardService(model, new PricingService());
  return { svc, model, store };
}

describe('rate-card rules targeting rental models and trip types', () => {
  it('stores normalised model/trip targeting and rejects unknown codes', async () => {
    const { svc, model } = buildSvc();
    await svc.create(user, {
      assetClass: 'car',
      name: 'Self-drive daily',
      rules: [{ unit: 'day', baseRate: 1800, rentalModel: 'self-drive', tripType: 'Daily Rental' }, { unit: 'hour', baseRate: 300 }],
    });
    const created = await model.create.mock.calls[0][0];
    expect(created.rules[0]).toEqual(expect.objectContaining({ unit: 'day', baseRate: 1800, rentalModel: 'selfDrive', tripType: 'daily' }));
    expect(created.rules[1].rentalModel).toBeUndefined();

    await expect(svc.create(user, {
      assetClass: 'car', name: 'Bad model', rules: [{ unit: 'day', baseRate: 100, rentalModel: 'spaceship' }],
    })).rejects.toThrow(/Unknown rental model 'spaceship' in rate rule/);
    await expect(svc.create(user, {
      assetClass: 'car', name: 'Bad trip', rules: [{ unit: 'day', baseRate: 100, tripType: 'moon-tour' }],
    })).rejects.toThrow(/Unknown trip type 'moon-tour' in rate rule/);
  });

  it('selects the most specific rule for the resolved service and trip type', () => {
    const card = {
      _id: 'card-1', companyId: 'c1', taxInclusive: false,
      rules: [
        rule('day', 1000),
        rule('day', 800, { rentalModel: 'selfDrive' }),
        rule('day', 850, { rentalModel: 'selfDrive', tripType: 'daily' }),
        rule('trip', 1500, { rentalModel: 'airportTransfer', tripType: 'airport-transfer' }),
        rule('day', 5000, { rentalModel: 'wedding' }),
      ],
    };
    const { svc } = buildSvc();
    const selfDrive = svc.quote({ companyId: 'c1', assetClass: 'car', rateUnit: 'day', rentalModel: 'selfDrive', tripType: 'daily', taxRate: 0 }, card);
    expect(selfDrive.ruleUnit).toBe('day');
    expect(selfDrive.lineItems[0].amount).toBe(850);

    const selfDriveNoTrip = svc.quote({ companyId: 'c1', assetClass: 'car', rateUnit: 'day', rentalModel: 'selfDrive', taxRate: 0 }, card);
    expect(selfDriveNoTrip.lineItems[0].amount).toBe(800);

    const airport = svc.quote({ companyId: 'c1', assetClass: 'car', rateUnit: 'trip', rentalModel: 'airportTransfer', tripType: 'airport-transfer', taxRate: 0 }, card);
    expect(airport.ruleUnit).toBe('trip');
    expect(airport.lineItems[0].amount).toBe(1500);

    const wedding = svc.quote({ companyId: 'c1', assetClass: 'car', rateUnit: 'day', rentalModel: 'wedding', tripType: 'event', taxRate: 0 }, card);
    expect(wedding.lineItems[0].amount).toBe(5000);

    // chauffeur has no targeted rule so it falls back to the generic rule
    const chauffeur = svc.quote({ companyId: 'c1', assetClass: 'car', rateUnit: 'day', rentalModel: 'chauffeur', taxRate: 0 }, card);
    expect(chauffeur.lineItems[0].amount).toBe(1000);

    // unknown unit on a scoped match falls back to the pool's best rule
    const fallbackUnit = svc.quote({ companyId: 'c1', assetClass: 'car', rateUnit: 'week', rentalModel: 'airportTransfer', tripType: 'airport-transfer', taxRate: 0 }, card);
    expect(fallbackUnit.ruleUnit).toBe('trip');
    expect(fallbackUnit.lineItems[0].amount).toBe(1500);
  });

  it('rejects when a card has no rule compatible with the requested service', () => {
    const { svc } = buildSvc();
    const hotelOnly = {
      _id: 'card-2', companyId: 'c1', rules: [rule('day', 5000, { rentalModel: 'wedding' })],
    };
    expect(() => svc.quote({ companyId: 'c1', assetClass: 'car', rateUnit: 'day', rentalModel: 'selfDrive', taxRate: 0 }, hotelOnly))
      .toThrow(BadRequestException);
    // legacy callers without model info still use the first rule
    const legacy = svc.quote({ companyId: 'c1', assetClass: 'car', rateUnit: 'day', taxRate: 0 }, hotelOnly);
    expect(legacy.lineItems[0].amount).toBe(5000);
  });

  it('prefers rate cards with rules targeting the requested service', async () => {
    const { svc } = buildSvc([
      { _id: 'generic', companyId: 'c1', assetClass: 'car', active: true, rules: [rule('day', 2000)] },
      { _id: 'self', companyId: 'c1', assetClass: 'car', active: true, rules: [rule('day', 1500, { rentalModel: 'selfDrive' })] },
    ]);
    const selfCard = await svc.findFor({ companyId: 'c1', assetClass: 'car', rentalModel: 'selfDrive' });
    expect(selfCard._id).toBe('self');
    const genericCard = await svc.findFor({ companyId: 'c1', assetClass: 'car', rentalModel: 'chauffeur' });
    expect(genericCard._id).toBe('generic');
  });
});
