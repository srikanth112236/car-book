import { MarketplaceCatalogService } from './marketplace-catalog.service';
import {
  DEFAULT_RANKING_WEIGHTS,
  buildDistanceBands,
  computeRankingScore,
  fallbackGeoMetrics,
  rankingWeights,
  resolveGeoMetrics,
  responseSlaScore,
  roadFallbackOptions,
} from './marketplace-ranking';
import {
  MarketplaceSearchCache,
  canonicalSearchCacheKey,
  invalidateMarketplaceSearchCache,
  marketplaceSearchCacheInvalidationCount,
} from './marketplace-search-cache';
import { MarketplaceListingsService } from '../listings/marketplace-listings.service';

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

const HYDERABAD = { lat: 12.9716, lng: 77.5946 };
const SELLERS = [
  {
    sellerId: 'S1',
    displayName: 'Near Seller',
    type: 'tenant',
    rating: 3.0,
    stats: { responseMinutes: 120 },
    cancellationPolicy: { freeHours: 0, partialHours: 0, partialPct: 0 },
  },
  {
    sellerId: 'S2',
    displayName: 'Far Star',
    type: 'tenant',
    rating: 5.0,
    stats: { responseMinutes: 0 },
  },
  {
    sellerId: 'S3',
    displayName: 'Far Star Two',
    type: 'tenant',
    rating: 5.0,
    stats: { responseMinutes: 0 },
  },
];

function listing(overrides: Record<string, any> = {}) {
  return {
    _id: 'l1',
    listingId: 'L1',
    title: 'Near Budget',
    assetClass: 'car',
    sellerId: 'S1',
    status: 'live',
    location: { city: 'Hyderabad', area: 'Gachibowli' },
    lat: 12.9816,
    lng: 77.5946,
    ratePlan: { dailyRate: 5000, withDriver: false },
    effectiveDailyRate: 5000,
    depositAmount: 5000,
    documents: [],
    trustFlags: [],
    blockedDates: [],
    ...overrides,
  };
}

const NEAR_LOW_RANK = listing({ _id: 'l1', listingId: 'L1', title: 'Near Budget' });
const FAR_HIGH_RANK = listing({
  _id: 'l2',
  listingId: 'L2',
  title: 'Far Star',
  sellerId: 'S2',
  lat: 13.0816,
  lng: 77.5946,
  ratePlan: { dailyRate: 2000, withDriver: false },
  effectiveDailyRate: 2000,
  depositAmount: 0,
  documents: [{ type: 'rc' }, { type: 'insurance', expiry: '2030-01-01' }],
  trustFlags: ['live_gps_tracked'],
  instantBook: true,
});
const FAR_TIE = listing({
  ...FAR_HIGH_RANK,
  _id: 'l3',
  listingId: 'L3',
  title: 'Far Star Tie',
  sellerId: 'S3',
});

function catalogService(options: { rows?: any[]; sellers?: any[]; aggregate?: any[] } = {}) {
  const rows = options.rows ?? [NEAR_LOW_RANK, FAR_HIGH_RANK];
  const svc: any = Object.create(MarketplaceCatalogService.prototype);
  svc.sellers = {
    find: jest.fn(() => chain(options.sellers ?? SELLERS)),
    findOne: jest.fn(() => chain(null)),
  };
  svc.listings = {
    find: jest.fn(() => chain(rows)),
    findOne: jest.fn(() => chain(null)),
    countDocuments: jest.fn(async () => rows.length),
    aggregate: jest.fn(async () => options.aggregate ?? [{ _id: 'car', count: rows.length, minPrice: 2000, maxPrice: 5000 }]),
    distinct: jest.fn(async () => ['Hyderabad']),
  };
  svc.bookings = { find: jest.fn(() => chain([])) };
  svc.tenants = { findOne: jest.fn(() => chain(null)) };
  svc.reviews = { aggregate: jest.fn(async () => []) };
  return svc;
}

describe('geo / road-ETA ranking primitives (Chunk 1.9)', () => {
  it('computes labelled Haversine road-ETA fallback and respects env overrides', () => {
    const close = fallbackGeoMetrics(HYDERABAD, { lat: 12.9816, lng: 77.5946 });
    expect(close).toEqual(
      expect.objectContaining({
        approximate: true,
        source: 'haversine-road-estimate',
        basis: 'road-estimate',
      }),
    );
    expect(close.roadKm).toBeGreaterThan(close.straightLineKm);
    expect(close.roadKm).toBeCloseTo(close.straightLineKm * 1.25, 1);
    expect(close.etaMinutes).toBeGreaterThanOrEqual(3);

    const same = fallbackGeoMetrics(HYDERABAD, HYDERABAD);
    expect(same.roadKm).toBe(0);
    expect(same.etaMinutes).toBe(0);

    const options = roadFallbackOptions({ MARKETPLACE_ROAD_ETA_FACTOR: '1.4', MARKETPLACE_ROAD_ETA_SPEED_KPH: '30' });
    expect(options).toEqual({ roadFactor: 1.4, avgSpeedKph: 30 });
    const faster = fallbackGeoMetrics(HYDERABAD, { lat: 13.0816, lng: 77.5946 }, options);
    expect(faster.roadKm).toBeCloseTo(faster.straightLineKm * 1.4, 1);
    // Invalid env values fall back safely instead of producing negative/zero ETA.
    expect(roadFallbackOptions({ MARKETPLACE_ROAD_ETA_FACTOR: '0', MARKETPLACE_ROAD_ETA_SPEED_KPH: '1' })).toEqual({
      roadFactor: 1.25,
      avgSpeedKph: 22,
    });
  });

  it('supports tenant-configurable weights normalized to 1 with safe defaults', () => {
    const defaults = rankingWeights({});
    expect(Object.values(defaults).reduce((sum, value) => sum + value, 0)).toBeCloseTo(1, 8);
    expect(defaults).toEqual(DEFAULT_RANKING_WEIGHTS);

    const custom = rankingWeights({
      MARKETPLACE_RANK_WEIGHT_ETA: '6',
      MARKETPLACE_RANK_WEIGHT_PRICE_FIT: '2',
      MARKETPLACE_RANK_WEIGHT_AVAILABILITY: '1',
      MARKETPLACE_RANK_WEIGHT_RATING: '1',
      MARKETPLACE_RANK_WEIGHT_TRUST: '0',
      MARKETPLACE_RANK_WEIGHT_INSTANT_BOOK: '0',
      MARKETPLACE_RANK_WEIGHT_RESPONSE_SLA: '0',
    });
    expect(custom.eta).toBeCloseTo(0.6, 6);
    expect(custom.priceFit).toBeCloseTo(0.2, 6);
    expect(custom.trust).toBe(0);
    expect(Object.values(custom).reduce((sum, value) => sum + value, 0)).toBeCloseTo(1, 8);
    // All-zero env falls back to defaults.
    expect(
      rankingWeights({
        MARKETPLACE_RANK_WEIGHT_ETA: '0',
        MARKETPLACE_RANK_WEIGHT_PRICE_FIT: '0',
        MARKETPLACE_RANK_WEIGHT_AVAILABILITY: '0',
        MARKETPLACE_RANK_WEIGHT_RATING: '0',
        MARKETPLACE_RANK_WEIGHT_TRUST: '0',
        MARKETPLACE_RANK_WEIGHT_INSTANT_BOOK: '0',
        MARKETPLACE_RANK_WEIGHT_RESPONSE_SLA: '0',
      }),
    ).toEqual(DEFAULT_RANKING_WEIGHTS);
  });

  it('scores factors deterministically and rewards nearer/cheaper/trusted/instant/rated listings', () => {
    const geo = fallbackGeoMetrics(HYDERABAD, { lat: 12.9816, lng: 77.5946 });
    const base = {
      price: 3000,
      priceMin: 2000,
      priceMax: 5000,
      geo,
      radiusKm: 20,
      available: 1,
      rating: 5,
      trustCount: 5,
      instantBook: true,
      responseSla: 1,
      weights: DEFAULT_RANKING_WEIGHTS,
    };
    const strong = computeRankingScore(base);
    const weak = computeRankingScore({
      ...base,
      price: 5000,
      geo: fallbackGeoMetrics(HYDERABAD, { lat: 13.0816, lng: 77.5946 }),
      available: 0,
      rating: 2,
      trustCount: 0,
      instantBook: false,
      responseSla: 0,
    });
    expect(strong.score).toBeGreaterThan(weak.score);
    expect(strong.score).toBeLessThanOrEqual(1);
    expect(strong.factors).toEqual(
      expect.objectContaining({ eta: expect.any(Number), priceFit: 0.6667, availability: 1, rating: 1, trust: 1, instantBook: 1, responseSla: 1 }),
    );
    expect(computeRankingScore(base)).toEqual(strong);
    // Without geo, ETA contributes 0 rather than fabricating a distance.
    expect(computeRankingScore({ ...base, geo: null }).factors.eta).toBe(0);

    expect(responseSlaScore({ stats: { responseSlaScore: 0.8 } })).toBe(0.8);
    expect(responseSlaScore({ stats: { responseMinutes: 15 } })).toBe(0.75);
    expect(responseSlaScore({})).toBe(0);
  });

  it('refines only the nearest top 24 candidates with a live routing provider and keeps fallback on errors', async () => {
    const targets = Array.from({ length: 30 }, (_, i) => ({
      id: `t${String(i).padStart(2, '0')}`,
      coords: { lat: HYDERABAD.lat + (i + 1) * 0.005, lng: HYDERABAD.lng },
    }));
    const route = jest.fn(async ({ destination }: any) => {
      if (destination.lat > HYDERABAD.lat + 0.02) throw new Error('provider down for far candidate');
      return { distanceKm: 4.2, durationMin: 13, approximate: false, provider: 'fake-road' };
    });
    const provider: any = { name: 'fake-provider', live: true, devMode: false, route };
    const metrics = await resolveGeoMetrics(HYDERABAD, targets, provider);
    expect(route).toHaveBeenCalledTimes(24); // capped top-N provider calls
    // Nearest candidate got provider road metrics.
    expect(metrics.get('t00')).toEqual(
      expect.objectContaining({ roadKm: 4.2, etaMinutes: 13, approximate: false, source: 'fake-road', basis: 'provider-road' }),
    );
    // A far candidate outside top 24 keeps the labelled fallback.
    const far = metrics.get('t29');
    expect(far).toEqual(
      expect.objectContaining({ approximate: true, source: 'haversine-road-estimate', basis: 'road-estimate' }),
    );

    // Provider error on one candidate keeps that candidate's fallback.
    const failingProvider: any = {
      name: 'failing',
      live: true,
      devMode: false,
      route: jest.fn(async () => {
        throw new Error('timeout');
      }),
    };
    const fallback = await resolveGeoMetrics(HYDERABAD, [targets[0]], failingProvider);
    expect(fallback.get('t00')).toEqual(
      expect.objectContaining({ approximate: true, source: 'haversine-road-estimate', basis: 'road-estimate' }),
    );
    // Dev/non-live provider is not called at all.
    const devProvider: any = { name: 'dev', live: false, devMode: true, route: jest.fn() };
    await resolveGeoMetrics(HYDERABAD, [targets[0]], devProvider);
    expect(devProvider.route).not.toHaveBeenCalled();
  });

  it('builds distance bands with approximate labels', () => {
    const bands = buildDistanceBands([1.2, 2, 4.5, 7, 15, 39, 41]);
    expect(bands.map((band) => band.id)).toEqual(['0-2', '2-5', '5-10', '10-20', '20-40']);
    expect(bands.map((band) => band.count)).toEqual([1, 2, 1, 1, 1]);
    expect(bands.every((band) => band.approximate === true)).toBe(true);
  });
});

describe('catalog list road-ETA ranking integration (Chunk 1.9)', () => {
  it('ranks recommended geo search by weighted score (road ETA + price/rating/trust/instant/SLA) and exposes labelled metadata', async () => {
    const svc = catalogService();
    const result = await svc.list({ companyId: 'comp_tenant', lat: HYDERABAD.lat, lng: HYDERABAD.lng, radiusKm: 20 });
    expect(result.rows.map((row: any) => row.listingId)).toEqual(['L2', 'L1']);
    expect(result.total).toBe(2);
    expect(result.rankingMeta).toEqual(
      expect.objectContaining({
        strategy: 'recommended',
        approximate: true,
        etaBasis: 'road-estimate',
        origin: expect.objectContaining({ lat: HYDERABAD.lat, lng: HYDERABAD.lng, radiusKm: 20 }),
      }),
    );
    expect(Object.values(result.rankingMeta.weights).reduce((sum: number, value: any) => sum + value, 0)).toBeCloseTo(1, 6);
    const top = result.rows[0];
    expect(top).toEqual(
      expect.objectContaining({
        listingId: 'L2',
        etaApproximate: true,
        etaSource: 'haversine-road-estimate',
        distanceBasis: 'road-estimate',
      }),
    );
    expect(top.distanceKm).toBeGreaterThan(top.straightLineKm);
    expect(top.etaMinutes).toBeGreaterThan(0);
    expect(top.ranking.score).toBeGreaterThan(result.rows[1].ranking.score);
    expect(top.ranking.factors).toEqual(
      expect.objectContaining({ priceFit: 1, rating: 1, trust: 1, instantBook: 1, responseSla: 1, availability: 1 }),
    );
    // Movement from cheapest baseline: listing 1 is much nearer but loses on other weighted factors.
    expect(result.rows[1].ranking.factors.eta).toBeGreaterThan(top.ranking.factors.eta);
    // Underlying mongo filter carries the geo circle and ranked path bypasses DB pagination.
    const filter = svc.listings.find.mock.calls[0][0];
    expect(JSON.stringify(filter.$and)).toContain('$centerSphere');
  });

  it('supports nearby distance sort, pagination totals, and deterministic tie breaks', async () => {
    const svc = catalogService({ rows: [NEAR_LOW_RANK, FAR_HIGH_RANK, FAR_TIE] });
    const nearby = await svc.list({ companyId: 'comp_tenant', lat: HYDERABAD.lat, lng: HYDERABAD.lng, radiusKm: 20, sort: 'nearby' });
    expect(nearby.rows.map((row: any) => row.listingId)).toEqual(['L1', 'L2', 'L3']);
    expect(nearby.rankingMeta.strategy).toBe('nearby');

    const tied = await svc.list({ companyId: 'comp_tenant', lat: HYDERABAD.lat, lng: HYDERABAD.lng, radiusKm: 20, limit: 2, page: 1 });
    expect(tied.total).toBe(3);
    expect(tied.rows.map((row: any) => row.listingId)).toEqual(['L2', 'L3']);
    const page2 = await svc.list({ companyId: 'comp_tenant', lat: HYDERABAD.lat, lng: HYDERABAD.lng, radiusKm: 20, limit: 2, page: 2 });
    expect(page2.rows.map((row: any) => row.listingId)).toEqual(['L1']);
    expect(page2.page).toBe(2);
    expect(page2.limit).toBe(2);
  });

  it('ranks recommended without geo by non-geo factors and preserves explicit price sorting with geo labels', async () => {
    const svc = catalogService({ rows: [NEAR_LOW_RANK, FAR_HIGH_RANK] });
    const recommended = await svc.list({ companyId: 'comp_tenant', sort: 'recommended' });
    expect(recommended.rows[0].listingId).toBe('L2');
    expect(recommended.rows[0].distanceKm).toBeUndefined();
    expect(recommended.rows[0].etaMinutes).toBeUndefined();
    expect(recommended.rows[0].ranking.score).toBeGreaterThan(0);
    expect(recommended.rankingMeta.etaBasis).toBe('none');
    expect(recommended.rankingMeta.approximate).toBe(false);

    const priceSorted = await svc.list({
      companyId: 'comp_tenant',
      lat: HYDERABAD.lat,
      lng: HYDERABAD.lng,
      radiusKm: 20,
      sort: 'price_asc',
    });
    expect(priceSorted.rows).toHaveLength(2);
    expect(priceSorted.rows.every((row: any) => row.distanceKm !== undefined && row.etaApproximate === true)).toBe(true);
    expect(priceSorted.rows.every((row: any) => row.ranking === undefined)).toBe(true);
    expect(svc.listings.countDocuments).toHaveBeenCalled();
  });

  it('returns geo distance bands in facets only when a geo origin is supplied', async () => {
    const svc = catalogService({ rows: [NEAR_LOW_RANK, FAR_HIGH_RANK] });
    const geoFacets = await svc.facets({ companyId: 'comp_tenant', lat: HYDERABAD.lat, lng: HYDERABAD.lng, radiusKm: 20 });
    expect(geoFacets.distanceApproximate).toBe(true);
    expect(geoFacets.distanceBasis).toBe('haversine-road-estimate');
    expect(geoFacets.distanceBands.map((b: any) => b.id)).toEqual(['0-2', '2-5', '5-10', '10-20', '20-40']);
    expect(geoFacets.distanceBands.map((b: any) => b.count)).toEqual([1, 0, 0, 1, 0]);

    const plainSvc = catalogService();
    const plain = await plainSvc.facets({ companyId: 'comp_tenant' });
    expect(plain.distanceBands).toBeUndefined();
  });

  it('keeps list p95 under the 500 ms search target across 300 geo candidates', async () => {
    const bigRows = Array.from({ length: 300 }, (_, i) =>
      listing({
        _id: `l${i}`,
        listingId: `LST-${String(i).padStart(3, '0')}`,
        title: `Car ${i}`,
        sellerId: SELLERS[i % SELLERS.length].sellerId,
        lat: HYDERABAD.lat + ((i % 50) - 25) * 0.004,
        lng: HYDERABAD.lng + (Math.floor(i / 50) - 3) * 0.004,
        ratePlan: { dailyRate: 1500 + (i % 20) * 150, withDriver: false },
        effectiveDailyRate: 1500 + (i % 20) * 150,
        depositAmount: i % 3 === 0 ? 0 : 5000,
        documents: i % 4 === 0 ? [{ type: 'rc' }, { type: 'insurance', expiry: '2030-01-01' }] : [],
        instantBook: i % 5 === 0,
      }),
    );
    const svc = catalogService({ rows: bigRows });
    const params = { companyId: 'comp_tenant', lat: HYDERABAD.lat, lng: HYDERABAD.lng, radiusKm: 40, limit: 24 };
    // warmup
    for (let i = 0; i < 3; i += 1) await svc.list(params);
    const samples: number[] = [];
    for (let i = 0; i < 25; i += 1) {
      const start = performance.now();
      await svc.list(params);
      samples.push(performance.now() - start);
    }
    samples.sort((a, b) => a - b);
    const p95 = samples[Math.min(samples.length - 1, Math.ceil(samples.length * 0.95) - 1)];
    console.log(`ranked search p95=${p95.toFixed(2)}ms (n=${samples.length}, max=${samples[samples.length - 1].toFixed(2)}ms)`);
    expect(p95).toBeLessThan(500);
  });
});

describe('suggestions/facets cache + invalidation (Chunk 1.9)', () => {
  it('expires entries by TTL and builds stable canonical keys', () => {
    let now = 1_000;
    const cache = new MarketplaceSearchCache({ ttlMs: 1_000, maxEntries: 2, now: () => now });
    cache.set('a', 1);
    expect(cache.get<number>('a')).toBe(1);
    now += 999;
    expect(cache.get<number>('a')).toBe(1);
    now += 2;
    expect(cache.get<number>('a')).toBeUndefined();
    expect(cache.stats()).toEqual(expect.objectContaining({ hits: 2, misses: 1, ttlMs: 1_000 }));

    cache.set('b', 2);
    cache.set('c', 3);
    cache.set('d', 4); // evicts oldest
    expect(cache.get<number>('b')).toBeUndefined();
    expect(cache.get<number>('c')).toBe(3);
    expect(canonicalSearchCacheKey('facets', { city: 'Pune', assetClass: 'car', page: undefined })).toBe(
      canonicalSearchCacheKey('facets', { assetClass: 'car', city: 'Pune' }),
    );
  });

  it('serves cached facets/suggestions and recomputes after invalidation or listing mutation', async () => {
    const svc = catalogService({ rows: [NEAR_LOW_RANK] });
    const cache = new MarketplaceSearchCache({ ttlMs: 60_000 });
    svc.searchCacheInstance = cache;

    // Facets cache hit.
    const firstFacets = await svc.facets({ companyId: 'comp_tenant' });
    expect(svc.listings.aggregate).toHaveBeenCalledTimes(1);
    const secondFacets = await svc.facets({ companyId: 'comp_tenant' });
    expect(secondFacets).toEqual(firstFacets);
    expect(svc.listings.aggregate).toHaveBeenCalledTimes(1);
    expect(cache.stats().hits).toBeGreaterThan(0);

    // Suggestion cache hit.
    const firstSuggest = await svc.suggest('hyd', 'comp_tenant');
    const findCallsAfterFirst = svc.listings.find.mock.calls.length;
    const secondSuggest = await svc.suggest('hyd', 'comp_tenant');
    expect(secondSuggest).toEqual(firstSuggest);
    expect(svc.listings.find.mock.calls.length).toBe(findCallsAfterFirst);

    // Cache invalidation epoch flushes both caches lazily.
    invalidateMarketplaceSearchCache('test.facets');
    svc.listings.aggregate.mockResolvedValue([{ _id: 'car', count: 1, minPrice: 2100, maxPrice: 2100 }]);
    await svc.facets({ companyId: 'comp_tenant' });
    expect(svc.listings.aggregate).toHaveBeenCalledTimes(2);
    const findCallsBeforeSuggestAfterInvalidate = svc.listings.find.mock.calls.length;
    await svc.suggest('hyd', 'comp_tenant');
    expect(svc.listings.find.mock.calls.length).toBeGreaterThan(findCallsBeforeSuggestAfterInvalidate);

    // Listing mutations call invalidation too (blockedDates write path).
    const versionBefore = marketplaceSearchCacheInvalidationCount();
    const listingDoc: any = {
      _id: 'l1',
      listingId: 'LST-1',
      sellerId: 'SEL-1',
      ownerCompanyId: 'comp_x',
      blockedDates: [],
      save: jest.fn(async () => undefined),
    };
    const listingsSvc: any = Object.create(MarketplaceListingsService.prototype);
    listingsSvc.listings = { findById: jest.fn(async () => listingDoc) };
    listingsSvc.sellers = { findOne: jest.fn(() => ({ lean: async () => ({ sellerId: 'SEL-1', ownerCompanyId: 'comp_x' }) })) };
    await listingsSvc.updateBlockedDates(
      { sub: 'u1', companyId: 'comp_x', role: 'TENANT_ADMIN' } as any,
      'l1',
      { dates: ['2027-01-01'], action: 'add' },
    );
    expect(listingDoc.save).toHaveBeenCalledTimes(1);
    expect(marketplaceSearchCacheInvalidationCount()).toBe(versionBefore + 1);
  });
});
