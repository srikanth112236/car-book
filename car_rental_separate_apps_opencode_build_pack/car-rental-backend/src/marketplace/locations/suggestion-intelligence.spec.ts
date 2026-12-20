import { MarketplaceCatalogService } from '../catalog/marketplace-catalog.service';
import { allLocationCities, searchLocationCatalog } from './location-catalog';
import { searchPincodeCatalog } from './pincode-catalog';
import { resolveAliasIntent } from './suggestion-intelligence';
import { damerauLevenshtein, matchTextScore } from './suggestion-matching';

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

function suggestService(options: {
  listings?: any[];
  vehicleFallback?: any[];
  cities?: string[];
  areas?: string[];
} = {}) {
  const svc: any = Object.create(MarketplaceCatalogService.prototype);
  svc.sellers = { find: jest.fn(() => chain([{ sellerId: 'S1' }])) };
  svc.tenants = { findOne: jest.fn(() => chain(null)) };
  let findCalls = 0;
  svc.listings = {
    find: jest.fn(() => {
      findCalls += 1;
      if (findCalls === 1) return chain(options.listings ?? []);
      return chain(options.vehicleFallback ?? []);
    }),
    distinct: jest.fn(async (field: string) => (field.endsWith('city') ? options.cities ?? [] : options.areas ?? [])),
  };
  return svc;
}

describe('suggestions intelligence primitives (Chunk 1.8)', () => {
  it('supports alias/synonym matching and single-edit typos including transpositions', () => {
    expect(damerauLevenshtein('mubmai', 'mumbai', 1)).toBe(1);
    expect(damerauLevenshtein('bengalru', 'bengaluru', 1)).toBe(1);
    expect(damerauLevenshtein('zzzzz', 'mumbai', 1)).toBe(2);

    const carAlias = matchTextScore('Car', ['cars', 'cab'], 'cars');
    expect(carAlias).toEqual(expect.objectContaining({ matchType: 'alias', matchedAlias: 'cars', score: 0.2 }));
    const truckTypo = matchTextScore('Truck / lorry', ['trucks', 'lorry'], 'truk');
    expect(truckTypo).toEqual(expect.objectContaining({ matchType: 'fuzzy' }));
    const hydAlias = matchTextScore('Hyderabad', ['Secunderabad', 'Cyberabad', 'Hyd'], 'hyd');
    expect(hydAlias).toEqual(expect.objectContaining({ matchType: 'alias', matchedAlias: 'Hyd' }));
  });

  it('resolves English, typo and Hindi/regional aliases to canonical cities', () => {
    const cities = allLocationCities();
    const cases: Array<[string, string, string?]> = [
      ['Bangalore', 'Bengaluru', 'Bangalore'],
      ['bangalre', 'Bengaluru', 'Bangalore'],
      ['Bombay', 'Mumbai', 'Bombay'],
      ['Vizag', 'Visakhapatnam', 'Vizag'],
      ['Trivandrum', 'Thiruvananthapuram', 'Trivandrum'],
      ['बेंगलुरु', 'Bengaluru', 'बेंगलुरु'],
      ['बेंग', 'Bengaluru', 'बेंगलुरु'],
      ['मुंबई', 'Mumbai', 'मुंबई'],
      ['गुरुग्राम', 'Gurugram', 'गुरुग्राम'],
    ];
    for (const [query, canonical, matchedAlias] of cases) {
      const intent = resolveAliasIntent(query, cities);
      expect(intent.matchedCity?.name).toBe(canonical);
      expect(intent.matchedCity?.matchedAlias).toBe(matchedAlias);
      expect(intent.expandedTerms).toContain(canonical.toLowerCase());
      expect(intent.didYouMean).toBe(canonical);
    }
    expect(resolveAliasIntent('Mumbai', cities).didYouMean).toBeUndefined();
  });
});

describe('catalog + pincode suggestions intelligence (Chunk 1.8)', () => {
  it('returns ranked alias suggestions for Bangalore/Bombay/Vizag/Trivandrum with metadata', () => {
    const blr = searchLocationCatalog('Bangalore');
    expect(blr.cities[0]).toEqual(
      expect.objectContaining({
        name: 'Bengaluru',
        matchedAlias: 'Bangalore',
        matchType: 'alias',
        state: 'Karnataka',
        match: 'name',
      }),
    );
    expect(searchLocationCatalog('bangalre').cities[0]).toEqual(
      expect.objectContaining({ name: 'Bengaluru', matchType: 'fuzzy', matchedAlias: 'Bangalore' }),
    );
    expect(searchLocationCatalog('Bombay').cities[0]).toEqual(expect.objectContaining({ name: 'Mumbai', matchType: 'alias' }));
    expect(searchLocationCatalog('Vizag').cities[0]).toEqual(
      expect.objectContaining({ name: 'Visakhapatnam', matchedAlias: 'Vizag' }),
    );
    expect(searchLocationCatalog('Trivandrum').cities[0]).toEqual(
      expect.objectContaining({ name: 'Thiruvananthapuram', matchedAlias: 'Trivandrum' }),
    );
    expect(searchLocationCatalog('बेंगलुरु').cities[0]).toEqual(
      expect.objectContaining({ name: 'Bengaluru', matchType: 'alias', matchedAlias: 'बेंगलुरु' }),
    );
  });

  it('finds localities and outskirts with typo tolerance and keeps city context', () => {
    const local = searchLocationCatalog('gachiboli');
    expect(local.localities[0]).toEqual(
      expect.objectContaining({ name: 'Gachibowli', city: 'Hyderabad', matchType: 'fuzzy' }),
    );
    expect(local.cities.some((city) => city.name === 'Hyderabad' && city.match === 'local')).toBe(true);
    const outskirt = searchLocationCatalog('shamshabd');
    expect(outskirt.outskirts[0]).toEqual(
      expect.objectContaining({ name: 'Shamshabad', city: 'Hyderabad', matchType: 'fuzzy' }),
    );
  });

  it('finds PIN codes and post offices via aliases, typos and post-office names', () => {
    expect(searchPincodeCatalog('560001')[0]).toEqual(
      expect.objectContaining({ pincode: '560001', city: 'Bengaluru', state: 'Karnataka' }),
    );
    const byAlias = searchPincodeCatalog('bangalore');
    expect(byAlias[0]).toEqual(
      expect.objectContaining({ city: 'Bengaluru', matchNote: 'Matched: Bangalore', matchType: 'alias' }),
    );
    const byTypo = searchPincodeCatalog('bangalre');
    expect(byTypo[0]).toEqual(
      expect.objectContaining({ city: 'Bengaluru', matchType: 'fuzzy', matchNote: 'Matched: Bangalore' }),
    );
    const postOffice = searchPincodeCatalog('gachiboli');
    const gachibowliPin = postOffice.find((row) => row.pincode === '500032');
    expect(gachibowliPin).toBeTruthy();
    expect(gachibowliPin?.matchType).toBe('fuzzy');
    expect(gachibowliPin?.places.join(' ')).toContain('Gachibowli');
    expect(gachibowliPin?.matchNote).toContain('Post office:');
    const directPlace = searchPincodeCatalog('Cyberabad');
    expect(directPlace[0].pincode).toBe('500081');
    const regional = searchPincodeCatalog('बेंगलुरु');
    expect(regional.length).toBeGreaterThan(0);
    expect(regional.every((row) => row.city === 'Bengaluru')).toBe(true);
  });
});

describe('marketplace suggest endpoint intelligence (Chunk 1.8)', () => {
  it('keeps the short-query legacy shape', async () => {
    const svc = suggestService();
    await expect(svc.suggest('i', 'comp_tenant')).resolves.toEqual({ vehicles: [], categories: [], places: [] });
  });

  it('returns ranked alias/PIN/city suggestions with didYouMean', async () => {
    const svc = suggestService({ cities: ['Bengaluru'] });
    const result = await svc.suggest('Bangalore', 'comp_tenant');
    expect(result.didYouMean).toBe('Bengaluru');
    expect(result.cities[0]).toEqual(expect.objectContaining({ name: 'Bengaluru', matchedAlias: 'Bangalore' }));
    expect(result.pincodes[0]).toEqual(expect.objectContaining({ city: 'Bengaluru' }));
    expect(result.places).toContain('Bengaluru');
    expect(result.ranked[0]).toEqual(expect.objectContaining({ kind: 'city', label: 'Bengaluru', matchType: 'alias' }));
    expect(result.ranked.some((item: any) => item.kind === 'pincode' && item.value === '560001')).toBe(true);
    // Alias-expanded regex reaches live cities stored under the canonical spelling.
    const regex = svc.listings.distinct.mock.calls[0][1]['location.city'].$regex;
    expect(regex).toContain('bengaluru');
    expect(regex).toContain('bangalore');
  });

  it('ranks alias/typo category suggestions (truk -> Truck / lorry, suv -> Car)', async () => {
    const svc = suggestService();
    const truck = await svc.suggest('truk', 'comp_tenant');
    expect(truck.categories[0]).toEqual(
      expect.objectContaining({ code: 'truck', label: 'Truck / lorry', matchType: 'fuzzy' }),
    );
    expect(truck.ranked.some((item: any) => item.kind === 'category' && item.value === 'truck')).toBe(true);
    const suv = await svc.suggest('suv', 'comp_tenant');
    expect(suv.categories[0]).toEqual(expect.objectContaining({ code: 'car', label: 'Car', matchedAlias: 'suv' }));
  });

  it('finds vehicle typo matches through the bounded fallback and ranks them', async () => {
    const svc = suggestService({
      listings: [],
      vehicleFallback: [
        { _id: 'l1', title: 'Innova Crysta', assetClass: 'car', location: { city: 'Hyderabad' } },
        { _id: 'l2', title: 'Swift Dzire', assetClass: 'car', location: { city: 'Pune' } },
      ],
    });
    const result = await svc.suggest('inova', 'comp_tenant');
    expect(result.vehicles[0]).toEqual(
      expect.objectContaining({
        title: 'Innova Crysta',
        matchType: 'fuzzy',
        matchedText: 'Innova Crysta',
      }),
    );
    expect(result.vehicles.some((vehicle: any) => vehicle.title === 'Swift Dzire')).toBe(false);
    expect(result.ranked.some((item: any) => item.kind === 'vehicle' && item.label === 'Innova Crysta')).toBe(true);
  });

  it('meets the p95 < 200 ms target across alias, typo, PIN and post-office queries', () => {
    const queries = [
      'Bangalore', 'Bombay', 'Vizag', 'Trivandrum', 'Bengaluru', 'Mumbai', 'Hyderabad', 'Gurugram', 'Kochi',
      'bangalre', 'mubmai', 'trivandrm', 'gachiboli', 'shamshabd', 'banjara hils', 'jubile hils', 'madhipur',
      '560001', '500081', '400001', '110001', '504273', 'बेंगलुरु', 'मुंबई', 'Gachibowli', 'Shamshabad',
      'Cyberabad', 'Telangana', 'Karnataka', 'Whitefield', 'Koramangala', 'Hitech City', 'Auto', 'Truck',
      'Innova', 'Fortuner', 'Baleno', 'KIA', 'Honda', 'Tata',
    ];
    // Warm up JIT + lazy fuzzy index before measuring (server warm p95).
    searchLocationCatalog('warmup', 8);
    searchPincodeCatalog('gachiboli', 8);
    searchPincodeCatalog('warmup', 8);
    const samples: number[] = [];
    for (let round = 0; round < 3; round += 1) {
      for (const base of queries) {
        // Trailing punctuation normalises to the same query while producing a
        // fresh cache key, so p95 reflects cold ranking cost rather than cache hits.
        const ascii = /^[\u0020-\u007e]+$/.test(base) && !/^\d+$/.test(base);
        const query = round === 0 || !ascii ? base : `${base}${round === 1 ? '.' : '!'}`;
        const start = performance.now();
        searchLocationCatalog(query, 8);
        searchPincodeCatalog(query, 8);
        samples.push(performance.now() - start);
      }
    }
    samples.sort((a, b) => a - b);
    const p95 = samples[Math.min(samples.length - 1, Math.ceil(samples.length * 0.95) - 1)];
    console.log(`suggest catalog p95=${p95.toFixed(2)}ms (n=${samples.length}, max=${samples[samples.length - 1].toFixed(2)}ms)`);
    expect(p95).toBeLessThan(200);
  });
});
