import { isRangeAvailable, blockedDatesBetween, rangesOverlap } from './listing-availability';
import { MarketplaceListingsService } from './marketplace-listings.service';

const vendorUser = {
  sub: 'user-vendor-1',
  companyId: 'comp_tenant',
  role: 'VENDOR_ADMIN',
  isPlatformSuperAdmin: false,
  permissions: [],
  branchIds: [],
  allBranches: true,
} as any;

const platformUser = {
  sub: 'user-super-1',
  companyId: 'platform_global',
  role: 'SUPERADMIN',
  isPlatformSuperAdmin: true,
  permissions: ['*'],
  branchIds: [],
  allBranches: true,
} as any;

function chain(result: any) {
  const q: any = { sort: () => q, skip: () => q, limit: () => q, select: () => q, lean: async () => result };
  return q;
}

function service(overrides: Record<string, any> = {}) {
  const svc: any = Object.create(MarketplaceListingsService.prototype);
  svc.listings = {
    findById: jest.fn(async () => null),
    find: jest.fn(() => chain([])),
    create: jest.fn(async (doc: any) => ({ _id: 'new-listing', ...doc })),
    deleteOne: jest.fn(async () => undefined),
    ...overrides.listings,
  };
  svc.sellers = { findOne: jest.fn(() => chain(null)), find: jest.fn(() => chain([])), ...overrides.sellers };
  svc.vehicles = { findOne: jest.fn(() => chain(null)), ...overrides.vehicles };
  svc.bookings = { find: jest.fn(() => chain([])), ...overrides.bookings };
  svc.audit = { write: jest.fn(async () => undefined) };
  return svc;
}

describe('listing availability helpers', () => {
  it('treats intervals as half-open so back-to-back bookings are allowed', () => {
    const a = { from: new Date('2026-12-17T10:00:00Z'), to: new Date('2026-12-18T10:00:00Z') };
    const b = { from: new Date('2026-12-18T10:00:00Z'), to: new Date('2026-12-19T10:00:00Z') };
    expect(rangesOverlap(a.from, a.to, b.from, b.to)).toBe(false);
    const c = { from: new Date('2026-12-18T09:00:00Z'), to: new Date('2026-12-19T10:00:00Z') };
    expect(rangesOverlap(a.from, a.to, c.from, c.to)).toBe(true);
  });

  it('reports blocked days and overlapping busy intervals', () => {
    const result = isRangeAvailable({
      blockedDates: ['2026-12-18', '2026-12-30'],
      busy: [{ from: new Date('2026-12-17T12:00:00Z'), to: new Date('2026-12-17T18:00:00Z'), ref: 'BK-1' }],
      from: new Date('2026-12-17T00:00:00Z'),
      to: new Date('2026-12-18T23:00:00Z'),
    });
    expect(result.available).toBe(false);
    expect(result.blocked).toEqual(['2026-12-18']);
    expect(result.busy).toEqual([expect.objectContaining({ ref: 'BK-1' })]);
  });

  it('is available for a clean window', () => {
    const result = isRangeAvailable({
      blockedDates: ['2026-12-25'],
      busy: [],
      from: new Date('2026-12-17T00:00:00Z'),
      to: new Date('2026-12-18T00:00:00Z'),
    });
    expect(result).toEqual({ available: true, blocked: [], busy: [] });
    expect(blockedDatesBetween(['2026-12-25', '2026-12-17'], '2026-12-16', '2026-12-18')).toEqual(['2026-12-17']);
  });
});

describe('marketplace listings lifecycle', () => {
  const approvedSeller = { sellerId: 'SEL-1', ownerCompanyId: 'comp_tenant', status: 'approved', marketplaceEnabled: true, vendorUserIds: ['user-vendor-1'] };

  it('creates a draft for an approved seller in any asset class', async () => {
    const svc = service({ sellers: { findOne: jest.fn(() => chain(approvedSeller)) } });
    const listing = await svc.create(vendorUser, {
      title: 'Tata 407 truck',
      assetClass: 'truck',
      location: { city: 'Hyderabad' },
      ratePlan: { dailyRate: 4500 },
    } as any);
    expect(listing.status).toBe('draft');
    expect(listing.sellerId).toBe('SEL-1');
    expect(svc.audit.write).toHaveBeenCalledWith(expect.objectContaining({ action: 'marketplace.listing.create' }));
  });

  it('rejects an unknown asset class and a non-approved seller', async () => {
    const svc = service({ sellers: { findOne: jest.fn(() => chain(approvedSeller)) } });
    await expect(
      svc.create(vendorUser, { title: 'X', assetClass: 'spaceship', location: {}, ratePlan: { dailyRate: 1 } } as any),
    ).rejects.toThrow("Unknown asset class 'spaceship'");

    const pending = service({ sellers: { findOne: jest.fn(() => chain({ ...approvedSeller, status: 'under_review' })) } });
    await expect(
      pending.create(vendorUser, { title: 'X', assetClass: 'car', location: {}, ratePlan: { dailyRate: 1 } } as any),
    ).rejects.toThrow('under_review');
  });

  it('blocks publish without insurance, with expired insurance, or without a positive rate', async () => {
    const base = {
      _id: 'l1', listingId: 'LST-1', sellerId: 'SEL-1', status: 'draft',
      documents: [{ type: 'rc', fileId: 'f1' }],
      ratePlan: { dailyRate: 2500 },
      save: jest.fn(async () => undefined),
    };
    const withSeller = { sellers: { findOne: jest.fn(() => chain(approvedSeller)) } };

    let doc: any = { ...base };
    let svc = service({ ...withSeller, listings: { findById: jest.fn(async () => doc) } });
    await expect(svc.submit(vendorUser, 'l1')).rejects.toThrow('Add the insurance document');

    doc = { ...base, documents: [{ type: 'rc' }, { type: 'insurance', expiry: '2020-01-01' }] };
    svc = service({ ...withSeller, listings: { findById: jest.fn(async () => doc) } });
    await expect(svc.submit(vendorUser, 'l1')).rejects.toThrow('insurance document has expired');

    doc = { ...base, documents: [{ type: 'rc' }, { type: 'insurance', expiry: '2030-01-01' }], ratePlan: { dailyRate: 0 } };
    svc = service({ ...withSeller, listings: { findById: jest.fn(async () => doc) } });
    await expect(svc.submit(vendorUser, 'l1')).rejects.toThrow('positive rate');

    doc = { ...base, documents: [{ type: 'rc' }, { type: 'insurance', expiry: '2030-01-01' }] };
    svc = service({ ...withSeller, listings: { findById: jest.fn(async () => doc) } });
    await svc.submit(vendorUser, 'l1');
    expect(doc.status).toBe('pending_review');
  });

  it('approves a pending listing with computed trust flags and requires a reject reason', async () => {
    const listing: any = {
      _id: 'l2', listingId: 'LST-2', sellerId: 'SEL-1', status: 'pending_review',
      documents: [{ type: 'rc' }, { type: 'insurance', expiry: '2030-01-01' }],
      ratePlan: { dailyRate: 1500 },
      save: jest.fn(async () => undefined),
    };
    const svc = service({ listings: { findById: jest.fn(async () => listing) } });
    svc.sellers.findOne = jest.fn(() => chain({ ...approvedSeller, rating: 4.8 }));

    await svc.moderate(platformUser, 'l2', 'approve');
    expect(listing.status).toBe('live');
    expect(listing.trustFlags).toEqual(expect.arrayContaining(['verified_seller', 'insured', 'top_rated']));

    const rejected: any = { _id: 'l3', listingId: 'LST-3', sellerId: 'SEL-1', status: 'pending_review', save: jest.fn() };
    svc.listings.findById = jest.fn(async () => rejected);
    await expect(svc.moderate(platformUser, 'l3', 'reject')).rejects.toThrow('rejection reason');
  });

  it('refuses writes from another seller workspace', async () => {
    const listing: any = { _id: 'l4', listingId: 'LST-4', sellerId: 'SEL-OTHER', status: 'draft', save: jest.fn() };
    const svc = service({
      listings: { findById: jest.fn(async () => listing) },
      sellers: { findOne: jest.fn(() => chain({ sellerId: 'SEL-OTHER', vendorUserIds: ['someone-else'] })) },
    });
    await expect(svc.update(vendorUser, 'l4', { title: 'Hijacked' } as any)).rejects.toThrow('belongs to another seller');
  });

  it('publishes listing.created on create and listing.updated on update and moderation', async () => {
    const svc = service({ sellers: { findOne: jest.fn(() => chain(approvedSeller)) } });
    svc.events = { publish: jest.fn() };
    const created = await svc.create(vendorUser, {
      title: 'JCB 3DX',
      assetClass: 'jcb',
      location: { city: 'Hyderabad' },
      ratePlan: { hourlyRate: 1200 },
    } as any);
    expect(created.status).toBe('draft');
    expect(svc.events.publish).toHaveBeenCalledWith(
      'marketplace.listing.created',
      'comp_tenant',
      expect.objectContaining({
        listingId: 'new-listing',
        sellerId: 'SEL-1',
        assetClass: 'jcb',
        status: 'draft',
        city: 'Hyderabad',
      }),
    );

    svc.events.publish.mockClear();
    const draft: any = {
      _id: 'l9',
      listingId: 'LST-9',
      sellerId: 'SEL-1',
      ownerCompanyId: 'comp_tenant',
      status: 'draft',
      location: { city: 'Hyderabad' },
      save: jest.fn(async () => undefined),
    };
    svc.listings.findById = jest.fn(async () => draft);
    await svc.update(vendorUser, 'l9', { title: 'JCB 3DX Pro' } as any);
    expect(svc.events.publish).toHaveBeenCalledWith(
      'marketplace.listing.updated',
      'comp_tenant',
      expect.objectContaining({ listingId: 'l9', sellerId: 'SEL-1', status: 'draft' }),
    );

    svc.events.publish.mockClear();
    const pending: any = {
      _id: 'l10',
      listingId: 'LST-10',
      sellerId: 'SEL-1',
      ownerCompanyId: 'comp_tenant',
      status: 'pending_review',
      documents: [{ type: 'rc' }, { type: 'insurance', expiry: '2030-01-01' }],
      ratePlan: { weeklyRate: 14000 },
      save: jest.fn(async () => undefined),
    };
    svc.listings.findById = jest.fn(async () => pending);
    svc.sellers.findOne = jest.fn(() => chain({ ...approvedSeller, rating: 4.6 }));
    await svc.moderate(platformUser, 'l10', 'approve');
    expect(svc.events.publish).toHaveBeenCalledWith(
      'marketplace.listing.updated',
      'comp_tenant',
      expect.objectContaining({ listingId: 'l10', status: 'live', decision: 'approve' }),
    );
  });

  it('validates and stores per-class specs on create and rejects another class\u2019s fields', async () => {
    const svc = service({ sellers: { findOne: jest.fn(() => chain(approvedSeller)) } });
    const truck = await svc.create(vendorUser, {
      title: 'Tata 407',
      assetClass: 'truck',
      location: { city: 'Hyderabad' },
      ratePlan: { dailyRate: 4500 },
      specs: { tonnage: 7.5, bodyType: 'Open', fuelType: 'Diesel', transmission: 'Manual' },
    } as any);
    expect(truck.specs).toEqual({ tonnage: 7.5, bodyType: 'Open', fuelType: 'Diesel', transmission: 'Manual' });

    await expect(
      svc.create(vendorUser, {
        title: 'Bad car',
        assetClass: 'car',
        location: { city: 'Hyderabad' },
        ratePlan: { dailyRate: 2000 },
        specs: { tonnage: 7.5 },
      } as any),
    ).rejects.toThrow(/tonnage.*not a valid Car spec field/);

    await expect(
      svc.create(vendorUser, {
        title: 'Bad jcb',
        assetClass: 'jcb',
        location: { city: 'Hyderabad' },
        ratePlan: { hourlyRate: 900 },
        specs: { seats: 4 },
      } as any),
    ).rejects.toThrow(/seats.*not a valid JCB/);
  });

  it('re-validates specs on update, including when the asset class changes', async () => {
    const seller = { ...approvedSeller, sellerId: 'SEL-1' };
    const listing: any = {
      _id: 'l-spec',
      listingId: 'LST-SPEC',
      sellerId: 'SEL-1',
      ownerCompanyId: 'comp_tenant',
      status: 'draft',
      assetClass: 'truck',
      specs: { tonnage: 7.5, bodyType: 'Open' },
      save: jest.fn(async () => undefined),
    };
    const svc = service({
      sellers: { findOne: jest.fn(() => chain(seller)) },
      listings: { findById: jest.fn(async () => listing) },
    });

    await svc.update(vendorUser, 'l-spec', { specs: { tonnage: 12, bodyType: 'Container' } } as any);
    expect(listing.specs).toEqual({ tonnage: 12, bodyType: 'Container' });

    await expect(
      svc.update(vendorUser, 'l-spec', { specs: { seats: 4 } } as any),
    ).rejects.toThrow(/seats.*not a valid Truck/);

    // Switching class requires compatible specs (old truck tonnage is invalid for a JCB).
    await expect(
      svc.update(vendorUser, 'l-spec', { assetClass: 'jcb' } as any),
    ).rejects.toThrow(/not a valid JCB/);

    await svc.update(vendorUser, 'l-spec', {
      assetClass: 'jcb',
      specs: { bucketCapacity: 0.9, maxLiftHeight: 4.2, operatorIncluded: true },
    } as any);
    expect(listing.assetClass).toBe('jcb');
    expect(listing.specs).toEqual({ bucketCapacity: 0.9, maxLiftHeight: 4.2, operatorIncluded: true });
  });

  it('does not fail listing writes when no event bus is injected', async () => {
    const svc = service({ sellers: { findOne: jest.fn(() => chain(approvedSeller)) } });
    expect(svc.events).toBeUndefined();
    const created = await svc.create(vendorUser, {
      title: 'Tempo traveller',
      assetClass: 'tempo',
      location: { city: 'Hyderabad' },
      ratePlan: { dailyRate: 3200 },
    } as any);
    expect(created.status).toBe('draft');
  });

  it('only deletes draft or rejected listings', async () => {
    const live: any = { _id: 'l5', sellerId: 'SEL-1', status: 'live', ownerCompanyId: 'comp_tenant' };
    const svc = service({ listings: { findById: jest.fn(async () => live) } });
    await expect(svc.remove(platformUser, 'l5')).rejects.toThrow('Only draft or rejected');
  });
});
