import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { MarketplaceRidesService } from './marketplace-rides.service';

function chain(result: any) {
  const q: any = { sort: () => q, skip: () => q, limit: () => q, select: () => q, lean: async () => result };
  return q;
}

const vendorUser: any = {
  sub: 'user-vendor-1',
  companyId: 'comp_tenant',
  role: 'VENDOR_ADMIN',
  isPlatformSuperAdmin: false,
  permissions: ['marketplace.listings.manage'],
  branchIds: [],
  allBranches: true,
};
const platformUser: any = {
  sub: 'user-super-1',
  companyId: 'platform_global',
  role: 'SUPERADMIN',
  isPlatformSuperAdmin: true,
  permissions: ['*'],
  branchIds: [],
  allBranches: true,
};
const tenantAdminOther: any = {
  sub: 'user-other-admin',
  companyId: 'comp_other',
  role: 'TENANT_ADMIN',
  isPlatformSuperAdmin: false,
  permissions: ['*'],
  branchIds: [],
  allBranches: true,
};
const approvedSeller: any = {
  sellerId: 'SEL-1',
  ownerCompanyId: 'comp_tenant',
  displayName: 'Demo Fleet Co',
  type: 'tenant',
  rating: 4.6,
  status: 'approved',
  marketplaceEnabled: true,
  vendorUserIds: ['user-vendor-1'],
};

function sampleRide(overrides: Record<string, any> = {}) {
  return {
    _id: 'ride-doc-1',
    rideId: 'ride_1',
    sellerId: 'SEL-1',
    ownerCompanyId: 'comp_tenant',
    title: 'Hyderabad → Vijayawada express',
    assetClass: 'car',
    route: { start: 'Hyderabad', end: 'Vijayawada' },
    departureAt: new Date('2028-02-15T03:30:00.000Z'),
    seats: 4,
    seatsBooked: 1,
    basePrice: 800,
    stops: [
      { place: 'Suryapet', arriveAt: '11:00', cost: 100, breakMinutes: 15 },
      { place: 'Guntur', cost: 50, breakMinutes: 10 },
    ],
    luggage: { allowanceKg: 20, carryOn: true },
    extras: [{ name: 'Water bottle', price: 50 }],
    cancellationPolicy: { freeHours: 24, partialHours: 6, partialPct: 50 },
    stopsTotal: 150,
    totalPerSeat: 950,
    status: 'draft',
    save: jest.fn(async () => undefined),
    ...overrides,
  };
}

function service(overrides: Record<string, any> = {}) {
  const svc: any = Object.create(MarketplaceRidesService.prototype);
  svc.rides = {
    create: jest.fn(async (doc: any) => ({ _id: 'ride-doc-new', ...doc })),
    find: jest.fn(() => chain([])),
    findOne: jest.fn(() => chain(null)),
    findById: jest.fn(async () => null),
    deleteOne: jest.fn(async () => undefined),
    updateOne: jest.fn(async () => undefined),
    ...overrides.rides,
  };
  svc.sellers = {
    findOne: jest.fn(() => chain(approvedSeller)),
    find: jest.fn(() => chain([approvedSeller])),
    ...overrides.sellers,
  };
  svc.audit = { write: jest.fn(async () => undefined) };
  svc.events = { publish: jest.fn() };
  return svc;
}

const validCreate = {
  title: 'Hyderabad → Vijayawada express',
  assetClass: 'car',
  route: { start: 'Hyderabad', end: 'Vijayawada' },
  departureAt: '2028-02-15T09:00:00+05:30',
  seats: 4,
  basePrice: 800,
  status: 'published',
  stops: [
    { place: 'Suryapet', arriveAt: '11:00', cost: 100, breakMinutes: 15 },
    { place: 'Guntur', arriveAt: '12:30', cost: 50, breakMinutes: 10 },
  ],
  luggage: { allowanceKg: 20, carryOn: true },
  extras: [{ name: 'Water bottle', price: 50 }],
  cancellationPolicy: { freeHours: 24, partialHours: 6, partialPct: 50 },
};

describe('MarketplaceRidesService (Phase 4)', () => {
  it('lets a vendor create a published ride with two stops and totals per-seat fare', async () => {
    const svc = service();
    const ride = await svc.create(vendorUser, validCreate as any);
    expect(ride.rideId).toMatch(/^ride_/);
    expect(ride.sellerId).toBe('SEL-1');
    expect(ride.status).toBe('published');
    expect(ride.stops).toHaveLength(2);
    expect(ride.stops[0]).toEqual(expect.objectContaining({ place: 'Suryapet', cost: 100, breakMinutes: 15 }));
    expect(ride.stopsTotal).toBe(150);
    expect(ride.totalPerSeat).toBe(950);
    expect(ride.onBehalfOf).toBeUndefined();
    expect(svc.audit.write).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'marketplace.ride.create', entity: 'marketplace.ride' }),
    );
    expect(svc.events.publish).toHaveBeenCalledWith(
      'marketplace.ride.created',
      'comp_tenant',
      expect.objectContaining({ rideId: ride.rideId, sellerId: 'SEL-1', totalPerSeat: 950, stops: 2 }),
    );
    expect(ride.departureAt).toBeInstanceOf(Date);
    expect(ride.publishedAt).toBeInstanceOf(Date);
  });

  it('saves drafts without emitting rides.created until published', async () => {
    const svc = service();
    const ride = await svc.create(vendorUser, { ...validCreate, status: 'draft' } as any);
    expect(ride.status).toBe('draft');
    expect(svc.events.publish).not.toHaveBeenCalled();
  });

  it('lets a moderator create on behalf of a seller with an audited on-behalf action', async () => {
    const svc = service();
    const ride = await svc.create(platformUser, { ...validCreate, sellerId: 'SEL-1' } as any);
    expect(ride.sellerId).toBe('SEL-1');
    expect(ride.onBehalfOf).toBe('SEL-1');
    expect(svc.audit.write).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'marketplace.ride.create-on-behalf', entityId: 'ride-doc-new' }),
    );

    const otherTenant = service();
    await expect(
      otherTenant.create(tenantAdminOther, { ...validCreate, sellerId: 'SEL-1' } as any),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('rejects invalid rides: base price 0, same endpoints, unknown class, unapproved seller', async () => {
    const svc = service();
    await expect(svc.create(vendorUser, { ...validCreate, basePrice: 0 } as any)).rejects.toThrow(
      'Base price must be greater than 0',
    );
    await expect(
      svc.create(vendorUser, { ...validCreate, route: { start: 'Hyderabad', end: 'hyderabad' } } as any),
    ).rejects.toThrow('Route start and end must be different places');
    await expect(svc.create(vendorUser, { ...validCreate, assetClass: 'spaceship' } as any)).rejects.toThrow(
      "Unknown asset class 'spaceship'",
    );

    const pendingSeller = service({
      sellers: { findOne: jest.fn(() => chain({ ...approvedSeller, status: 'under_review' })) },
    });
    await expect(pendingSeller.create(vendorUser, validCreate as any)).rejects.toThrow('under_review');
  });

  it('re-totals on stop edits during update and blocks editing published rides for non-platform users', async () => {
    const draft = sampleRide();
    const svc = service({ rides: { findById: jest.fn(async () => draft) } });
    await svc.update(vendorUser, 'ride-doc-1', {
      stops: [
        { place: 'Suryapet', cost: 200 },
        { place: 'Guntur', cost: 25 },
      ],
    } as any);
    expect(draft.stops.map((s: any) => s.cost)).toEqual([200, 25]);
    expect(draft.stopsTotal).toBe(225);
    expect(draft.totalPerSeat).toBe(1025);
    expect(draft.save).toHaveBeenCalled();

    const published = sampleRide({ status: 'published' });
    const locked = service({ rides: { findById: jest.fn(async () => published) } });
    await expect(locked.update(vendorUser, 'ride-doc-1', { basePrice: 900 } as any)).rejects.toBeInstanceOf(
      BadRequestException,
    );

    const otherSeller = sampleRide({ status: 'draft', sellerId: 'SEL-OTHER' });
    const foreign = service({
      rides: { findById: jest.fn(async () => otherSeller) },
      sellers: { findOne: jest.fn(() => chain({ ...approvedSeller, sellerId: 'SEL-OTHER', vendorUserIds: ['someone-else'] })) },
    });
    await expect(foreign.update(vendorUser, 'ride-doc-1', { basePrice: 900 } as any)).rejects.toThrow(
      'belongs to another seller',
    );
  });

  it('publishes, pauses and deletes rides with lifecycle rules', async () => {
    const draft = sampleRide({ status: 'draft' });
    const svc = service({ rides: { findById: jest.fn(async () => draft) } });
    const published = await svc.publish(vendorUser, 'ride-doc-1');
    expect(published.status).toBe('published');
    expect(svc.events.publish).toHaveBeenCalledWith('marketplace.ride.created', 'comp_tenant', expect.objectContaining({ rideId: 'ride_1' }));

    const live = sampleRide({ status: 'published' });
    const pauser = service({ rides: { findById: jest.fn(async () => live) } });
    await expect(pauser.remove(vendorUser, 'ride-doc-1')).rejects.toThrow('Only draft or paused rides can be deleted');
    await pauser.pause(vendorUser, 'ride-doc-1');
    expect(live.status).toBe('paused');
    await pauser.remove(vendorUser, 'ride-doc-1');
    expect(pauser.rides.deleteOne).toHaveBeenCalled();
  });

  it('searches published rides by origin, destination, date and seats left', async () => {
    const ride1 = sampleRide({ status: 'published', seatsBooked: 1 }); // 3 seats left
    const ride2 = sampleRide({ _id: 'ride-doc-2', rideId: 'ride_2', status: 'published', seats: 2, seatsBooked: 2 }); // 0 left
    const find = jest.fn((_filter: any) => chain([ride1, ride2]));
    const svc = service({
      rides: { find },
      sellers: {
        findOne: jest.fn(() => chain(approvedSeller)),
        find: jest.fn((filter: any) => chain(filter.sellerId?.$in ? [approvedSeller] : [{ sellerId: 'SEL-1' }])),
      },
    });
    const result = await svc.searchPublic({
      companyId: 'comp_tenant',
      origin: 'Hyderabad',
      destination: 'Vijayawada',
      date: '2028-02-15',
      passengers: 2,
    });
    const [filter] = find.mock.calls[0];
    expect(filter.status).toBe('published');
    expect(filter['route.start']).toEqual({ $regex: 'Hyderabad', $options: 'i' });
    expect(filter['route.end']).toEqual({ $regex: 'Vijayawada', $options: 'i' });
    expect(filter.departureAt.$gte).toEqual(new Date('2028-02-15T00:00:00.000Z'));
    expect(filter.departureAt.$lt).toEqual(new Date('2028-02-16T00:00:00.000Z'));
    expect(result.total).toBe(1);
    expect(result.rows[0]).toEqual(
      expect.objectContaining({
        rideId: 'ride_1',
        title: 'Hyderabad → Vijayawada express',
        seatsLeft: 3,
        totalPerSeat: 950,
        stopsTotal: 150,
        route: { start: 'Hyderabad', end: 'Vijayawada' },
      }),
    );
    expect(result.rows[0].stops).toHaveLength(2);
    expect(result.rows[0].seller).toEqual(expect.objectContaining({ displayName: 'Demo Fleet Co' }));
  });

  it('returns public ride detail with pricing breakdown and hides non-published rides', async () => {
    const ride = sampleRide({ status: 'published' });
    const svc = service({ rides: { findOne: jest.fn(() => chain(ride)) } });
    const detail = await svc.detailPublic('ride_1');
    expect(detail.pricing).toEqual({
      basePrice: 800,
      stopCosts: [100, 50],
      stopsTotal: 150,
      totalPerSeat: 950,
      extrasTotal: 50,
    });
    expect(detail).toEqual(
      expect.objectContaining({
        title: 'Hyderabad → Vijayawada express',
        seatsLeft: 3,
        luggage: { allowanceKg: 20, carryOn: true },
        extras: [{ name: 'Water bottle', price: 50 }],
      }),
    );

    const hidden = service({ rides: { findOne: jest.fn(() => chain(null)) } });
    await expect(hidden.detailPublic('ride_missing')).rejects.toThrow('Ride not found');
  });
});
