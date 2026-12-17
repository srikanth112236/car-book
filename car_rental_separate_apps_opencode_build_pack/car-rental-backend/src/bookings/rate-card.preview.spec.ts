import { BadRequestException } from '@nestjs/common';
import { RateCardService } from './rate-card.service';

function makeCursor(rows: any[]) {
  const cursor: any = {
    sort: jest.fn(() => cursor),
    project: jest.fn(() => cursor),
    limit: jest.fn(() => cursor),
    toArray: jest.fn(async () => rows),
  };
  return cursor;
}

function buildService(data: { packages?: any[]; bookings?: any[] } = {}) {
  const packageCursor = makeCursor(data.packages ?? []);
  const bookingCursor = makeCursor(data.bookings ?? []);
  const collections: Record<string, any> = {
    rentalpackages: { find: jest.fn(() => packageCursor) },
    bookings: { find: jest.fn(() => bookingCursor) },
  };
  const cards: any = {
    db: { collection: jest.fn((name: string) => collections[name]) },
  };
  const svc = new RateCardService(cards, {} as any);
  return { svc, collections, packageCursor, bookingCursor };
}

const actor: any = {
  sub: 'u-owner',
  companyId: 'comp_1',
  permissions: ['*'],
  allBranches: true,
  branchIds: [],
  roleIds: [],
};

const samplePackages = [
  {
    _id: 'p-wedding',
    name: 'Wedding Special Sedan',
    vehicleCategory: 'Sedan',
    rentalModel: 'wedding',
    tripType: 'Wedding & Events',
    assetClass: 'car',
  },
  {
    _id: 'p-self',
    name: 'Self-drive Daily',
    vehicleCategory: 'Sedan',
    rentalModel: 'selfDrive',
    tripType: 'Daily Rental',
    assetClass: 'car',
  },
];
const sampleBookings = [
  {
    _id: 'b-wedding',
    bookingNumber: 'BK-000001',
    status: 'Confirmed',
    scheduledAt: new Date('2026-12-20T04:30:00.000Z'),
    rentalModel: 'wedding',
    tripType: 'event',
    assetClass: 'car',
  },
  {
    _id: 'b-self',
    bookingNumber: 'BK-000002',
    status: 'Confirmed',
    scheduledAt: new Date('2026-12-21T04:30:00.000Z'),
    rentalModel: 'selfDrive',
    tripType: 'daily',
    assetClass: 'car',
  },
];

describe('RateCardService preview (dry run)', () => {
  it('matches packages and bookings against targeted and generic rules', async () => {
    const { svc } = buildService({ packages: samplePackages, bookings: sampleBookings });
    const result: any = await svc.preview(actor, {
      assetClass: 'car',
      rules: [
        { unit: 'day', baseRate: 8999, minUnits: 1, rentalModel: 'wedding', tripType: 'event' },
        { unit: 'km', baseRate: 22 },
      ],
    });

    expect(result.assetClass).toBe('car');
    expect(result.rules).toEqual([
      { index: 0, unit: 'day', rentalModel: 'wedding', tripType: 'event', label: 'Rule 1' },
      { index: 1, unit: 'km', rentalModel: null, tripType: null, label: 'Rule 2' },
    ]);
    const weddingPkg = result.packages.find((p: any) => p._id === 'p-wedding');
    const selfPkg = result.packages.find((p: any) => p._id === 'p-self');
    expect(weddingPkg.ruleIndexes).toEqual([0, 1]);
    expect(selfPkg.ruleIndexes).toEqual([1]);
    const weddingBooking = result.bookings.find((b: any) => b._id === 'b-wedding');
    const selfBooking = result.bookings.find((b: any) => b._id === 'b-self');
    expect(weddingBooking).toEqual(expect.objectContaining({
      bookingNumber: 'BK-000001',
      rentalModel: 'wedding',
      tripType: 'event',
      ruleIndexes: [0, 1],
    }));
    expect(selfBooking.ruleIndexes).toEqual([1]);
    expect(result.counts).toEqual({ packages: 2, bookings: 2 });
    expect(result.branchId).toBeNull();
  });

  it('excludes packages and bookings that no rule targets', async () => {
    const { svc } = buildService({ packages: samplePackages, bookings: sampleBookings });
    const result: any = await svc.preview(actor, {
      assetClass: 'car',
      rules: [{ unit: 'day', baseRate: 8999, rentalModel: 'wedding', tripType: 'event' }],
    });
    expect(result.packages.map((p: any) => p._id)).toEqual(['p-wedding']);
    expect(result.bookings.map((b: any) => b._id)).toEqual(['b-wedding']);
    expect(result.counts).toEqual({ packages: 1, bookings: 1 });
  });

  it('normalises legacy model names and trip labels in the rules', async () => {
    const { svc } = buildService({ packages: samplePackages, bookings: [] });
    const result: any = await svc.preview(actor, {
      assetClass: 'car',
      rules: [{ unit: 'day', rentalModel: 'Wedding & events', tripType: 'Wedding & Events' }],
    });
    expect(result.rules[0]).toEqual(expect.objectContaining({ rentalModel: 'wedding', tripType: 'event' }));
    expect(result.packages.map((p: any) => p._id)).toEqual(['p-wedding']);
  });

  it('scopes by asset class and adds the branch clause only when a branch is chosen', async () => {
    const noBranch = buildService();
    await noBranch.svc.preview(actor, { assetClass: 'car', rules: [{ unit: 'day', baseRate: 100 }] });
    const filterNoBranch: any = noBranch.collections.rentalpackages.find.mock.calls[0][0];
    expect(filterNoBranch.companyId).toBe('comp_1');
    expect(filterNoBranch.$and).toHaveLength(1);
    expect(JSON.stringify(filterNoBranch.$and[0])).toContain('assetClass');

    const withBranch = buildService();
    await withBranch.svc.preview(actor, {
      assetClass: 'bus',
      branchId: 'br-1',
      rules: [{ unit: 'day', baseRate: 100 }],
    });
    const filterBus: any = withBranch.collections.bookings.find.mock.calls[0][0];
    expect(filterBus.$and).toHaveLength(2);
    expect(JSON.stringify(filterBus.$and[0])).toContain('br-1');
    expect(JSON.stringify(filterBus.$and[1])).toContain('"assetClass":"bus"');
  });

  it('rejects empty rules, unknown models, unknown trip types and unknown asset classes', async () => {
    const { svc } = buildService();
    await expect(svc.preview(actor, { assetClass: 'car', rules: [] })).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      svc.preview(actor, { assetClass: 'car', rules: [{ unit: 'day', rentalModel: 'spaceship' }] }),
    ).rejects.toThrow(/Unknown rental model 'spaceship' in rate rule/);
    await expect(
      svc.preview(actor, { assetClass: 'car', rules: [{ unit: 'day', tripType: 'moon-walk' }] }),
    ).rejects.toThrow(/Unknown trip type 'moon-walk' in rate rule/);
    await expect(
      svc.preview(actor, { assetClass: 'hovercraft', rules: [{ unit: 'day', baseRate: 1 }] }),
    ).rejects.toThrow(/Unknown asset class 'hovercraft'/);
  });
});
