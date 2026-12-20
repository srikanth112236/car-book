import { BadRequestException } from '@nestjs/common';
import {
  TRUST_READINESS_KEYS,
  computeTrustReadiness,
  hasActiveTrustFilters,
  matchesTrustFilters,
  parseTrustFilterValue,
  readinessTrustFlags,
} from './marketplace-trust-readiness';
import { MarketplaceCatalogService } from './marketplace-catalog.service';

const now = new Date('2026-12-19T00:00:00Z');
const sellerDefault = { sellerId: 'SEL-1', displayName: 'Demo Fleet', type: 'tenant', rating: 4.6, cancellationPolicy: undefined };
const sellerNoFreeCancel = { ...sellerDefault, sellerId: 'SEL-2', cancellationPolicy: { freeHours: 0, partialHours: 0, partialPct: 0 } };
const validDocs = [
  { type: 'rc', fileId: 'rc-1' },
  { type: 'insurance', expiry: '2027-12-31', fileId: 'ins-1' },
];

function chain(result: any) {
  const q: any = {
    sort: () => q,
    skip: () => q,
    limit: () => q,
    select: () => q,
    lean: async () => result,
  };
  return q;
}

describe('trust/readiness derivation + source mapping (Chunk 1.7)', () => {
  it('derives rcVerified from valid RC + insurance documents only', () => {
    expect(computeTrustReadiness({ documents: validDocs }, sellerDefault, now).rcVerified).toBe(true);
    expect(
      computeTrustReadiness({ documents: [{ type: 'rc' }, { type: 'insurance', expiry: '2025-01-01' }] }, sellerDefault, now).rcVerified,
    ).toBe(false);
    expect(computeTrustReadiness({ documents: [{ type: 'rc' }] }, sellerDefault, now).rcVerified).toBe(false);
    expect(computeTrustReadiness({ documents: [{ type: 'insurance' }] }, sellerDefault, now).rcVerified).toBe(false);
    expect(computeTrustReadiness({ documents: [] }, sellerDefault, now).rcVerified).toBe(false);
    // invalid expiry is not treated as valid
    expect(computeTrustReadiness({ documents: [{ type: 'rc' }, { type: 'insurance', expiry: 'soon' }] }, sellerDefault, now).rcVerified).toBe(false);
  });

  it('derives zeroDeposit, freeCancellation, liveGps and instantBook from explicit sources', () => {
    expect(computeTrustReadiness({ depositAmount: 0 }, sellerDefault, now).zeroDeposit).toBe(true);
    expect(computeTrustReadiness({}, sellerDefault, now).zeroDeposit).toBe(true);
    expect(computeTrustReadiness({ depositAmount: 5000 }, sellerDefault, now).zeroDeposit).toBe(false);

    expect(computeTrustReadiness({}, sellerDefault, now).freeCancellation).toBe(true); // default policy freeHours 48
    expect(computeTrustReadiness({}, sellerNoFreeCancel, now).freeCancellation).toBe(false);
    expect(computeTrustReadiness({ trustFlags: ['free_cancellation'] }, null, now).freeCancellation).toBe(true);

    expect(computeTrustReadiness({ trustFlags: ['live_gps_tracked'] }, sellerDefault, now).liveGps).toBe(true);
    expect(computeTrustReadiness({ trustFlags: ['LIVE_GPS'] }, sellerDefault, now).liveGps).toBe(true);
    expect(computeTrustReadiness({ vehicleSnapshot: { telematics: { enabled: true } } }, sellerDefault, now).liveGps).toBe(true);
    expect(computeTrustReadiness({ vehicleSnapshot: { telematics: { status: 'active' } } }, sellerDefault, now).liveGps).toBe(true);
    expect(computeTrustReadiness({ gpsTracked: true }, sellerDefault, now).liveGps).toBe(true);
    expect(computeTrustReadiness({}, sellerDefault, now).liveGps).toBe(false);

    expect(computeTrustReadiness({ instantBook: true }, sellerDefault, now).instantBook).toBe(true);
    expect(computeTrustReadiness({ instantBook: false }, sellerDefault, now).instantBook).toBe(false);
  });

  it('maps readiness booleans to trust flag codes and parses filter values strictly', () => {
    const readiness = computeTrustReadiness(
      { documents: validDocs, depositAmount: 0, instantBook: true, trustFlags: ['verified_seller', 'live_gps_tracked'] },
      sellerDefault,
      now,
    );
    expect(readiness).toEqual({ rcVerified: true, zeroDeposit: true, freeCancellation: true, liveGps: true, instantBook: true });
    expect(readinessTrustFlags(readiness)).toEqual(['rc_insurance_verified', 'zero_deposit', 'free_cancellation', 'live_gps_tracked', 'instant_book']);
    expect(TRUST_READINESS_KEYS).toEqual(['rcVerified', 'zeroDeposit', 'freeCancellation', 'liveGps', 'instantBook']);

    expect(parseTrustFilterValue('1')).toBe(true);
    expect(parseTrustFilterValue('true')).toBe(true);
    expect(parseTrustFilterValue('0')).toBe(false);
    expect(parseTrustFilterValue(undefined)).toBeUndefined();
    expect(() => parseTrustFilterValue('maybe', 'rcVerified')).toThrow(BadRequestException);
    expect(hasActiveTrustFilters({ rcVerified: '1', zeroDeposit: '0' })).toBe(true);
    expect(hasActiveTrustFilters({ rcVerified: '0' })).toBe(false);
    expect(matchesTrustFilters(readiness, { rcVerified: '1', liveGps: 'true' })).toBe(true);
    expect(matchesTrustFilters({ ...readiness, liveGps: false }, { liveGps: '1' })).toBe(false);
  });
});

describe('catalog trust filters + facets + projection (Chunk 1.7)', () => {
  function service(rows: any[] = [], sellers: any[] = [sellerDefault]) {
    const svc: any = Object.create(MarketplaceCatalogService.prototype);
    svc.tenants = { findOne: jest.fn(() => chain(null)) };
    svc.sellers = {
      find: jest.fn(() => chain(sellers)),
      findOne: jest.fn(() => chain(sellers[0])),
    };
    svc.listings = {
      find: jest.fn(() => chain(rows)),
      findOne: jest.fn(() => chain(rows[0] ?? null)),
      countDocuments: jest.fn(async () => rows.length),
      aggregate: jest.fn(async () => [{ _id: 'car', count: rows.length, minPrice: 1000, maxPrice: 4000 }]),
      distinct: jest.fn(async () => ['Hyderabad']),
    };
    svc.bookings = { find: jest.fn(() => chain([])) };
    return svc;
  }

  const rows = [
    {
      _id: 'l1', listingId: 'LST-1', title: 'Fully ready car', assetClass: 'car', sellerId: 'SEL-1',
      status: 'live', location: { city: 'Hyderabad' }, ratePlan: { dailyRate: 2500 }, effectiveDailyRate: 2500,
      documents: validDocs, depositAmount: 0, instantBook: true, trustFlags: ['live_gps_tracked'],
    },
    {
      _id: 'l2', listingId: 'LST-2', title: 'Deposit car', assetClass: 'car', sellerId: 'SEL-2',
      status: 'live', location: { city: 'Hyderabad' }, ratePlan: { dailyRate: 3000 }, effectiveDailyRate: 3000,
      documents: [{ type: 'rc' }], depositAmount: 5000, instantBook: false, trustFlags: [],
    },
  ];

  it('adds explicit clauses for each trust filter and rejects invalid values', async () => {
    const svc = service(rows);
    const filter: any = await svc.buildPublicFilter(
      { city: 'Hyderabad', rcVerified: '1', zeroDeposit: '1', liveGps: '1', freeCancellation: '1', instantBook: '1' },
      ['SEL-1', 'SEL-2'],
    );
    expect(filter.instantBook).toBe(true);
    const clauses = JSON.stringify(filter.$and ?? []);
    expect(clauses).toContain('documents');
    expect(clauses).toContain('rc');
    expect(clauses).toContain('insurance');
    expect(clauses).toContain('depositAmount');
    expect(clauses).toContain('live_gps_tracked');
    // SEL-2 has freeHours 0 -> excluded; SEL-1 eligible
    expect(JSON.stringify(filter.$and)).toContain('"sellerId":{"$in":["SEL-1"]}');

    expect(await svc.buildPublicFilter({ rcVerified: '0' }, ['SEL-1'])).not.toHaveProperty('$and');
    await expect(svc.buildPublicFilter({ rcVerified: 'maybe' }, ['SEL-1'])).rejects.toBeInstanceOf(BadRequestException);
    await expect(svc.buildPublicFilter({ freeCancellation: 'nope' }, ['SEL-1'])).rejects.toBeInstanceOf(BadRequestException);
  });

  it('blocks freeCancellation when no seller has a free window', async () => {
    const svc = service([rows[1]], [sellerNoFreeCancel]);
    const filter: any = await svc.buildPublicFilter({ freeCancellation: '1' }, ['SEL-2']);
    expect(JSON.stringify(filter.$and)).toContain('"_id":{"$in":[]}');
  });

  it('facets returns accurate trust counts respecting other filters but ignoring trust filters', async () => {
    const svc = service(rows, [sellerDefault, sellerNoFreeCancel]);
    const facets = await svc.facets({ companyId: 'comp_tenant', city: 'Hyderabad', rcVerified: '1', freeCancellation: '1', assetClass: 'car' });
    // l1 ready for all flags; l2 freeCancellation true (sellerNoFreeCancel freeHours 0 -> false) and instant false
    expect(facets.trust).toEqual({ rcVerified: 1, zeroDeposit: 1, freeCancellation: 1, liveGps: 1, instantBook: 1 });
    // trust-base filter passed to the trust query must not include trust filters,
    // while the price-band query keeps the active trust filter.
    const findCalls = svc.listings.find.mock.calls.map(([filter]: any[]) => filter);
    const sellerEligibilityCalls = findCalls.filter((f: any) => JSON.stringify(f).includes('"sellerId":{"$in":["SEL-1"]}'));
    const trustQuery = findCalls.find(
      (f: any) => f['location.city'] && !JSON.stringify(f).includes('documents') && !f['ratePlan.hourlyRate'],
    );
    const priceBandQuery = findCalls.find(
      (f: any) => f['location.city'] && JSON.stringify(f).includes('documents'),
    );
    expect(trustQuery).toBeTruthy();
    expect(priceBandQuery).toBeTruthy();
    expect(trustQuery.instantBook).toBeUndefined();
    expect(sellerEligibilityCalls.length).toBeGreaterThan(0);
    // aggregate (category counts) keeps the active trust filter
    const aggMatch = svc.listings.aggregate.mock.calls[0][0][0].$match;
    expect(JSON.stringify(aggMatch.$and)).toContain('documents');
  });

  it('public projections include readiness and mapped trust flags (badges) with seller data', async () => {
    const svc = service(rows, [sellerDefault, sellerNoFreeCancel]);
    const result = await svc.list({ companyId: 'comp_tenant' });
    const ready = result.rows.find((row: any) => row.listingId === 'LST-1');
    expect(ready.readiness).toEqual({ rcVerified: true, zeroDeposit: true, freeCancellation: true, liveGps: true, instantBook: true });
    expect(ready.trustFlags).toEqual(
      expect.arrayContaining(['live_gps_tracked', 'rc_insurance_verified', 'zero_deposit', 'free_cancellation', 'instant_book']),
    );
    const deposit = result.rows.find((row: any) => row.listingId === 'LST-2');
    expect(deposit.readiness).toEqual({ rcVerified: false, zeroDeposit: false, freeCancellation: false, liveGps: false, instantBook: false });
    expect(deposit.trustFlags).toEqual([]);
    // seller bank/KYC/cancellationPolicy internals never leak in public projection
    expect(JSON.stringify(result.rows)).not.toContain('cancellationPolicy');
  });
});
