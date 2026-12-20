import { describe, expect, it } from 'vitest';
import {
  applySearchValues,
  countActiveFilters,
  mergeSearchState,
  parseSearchState,
  searchStateToFilters,
  searchStateToQuery,
  serializeSearchState,
  type MarketplaceSearchState,
} from './search-state';

describe('marketplace search state (single source of truth)', () => {
  it('defaults to an empty vehicle browse', () => {
    const state = parseSearchState(new URLSearchParams());
    expect(state).toEqual({ mode: 'vehicle' });
    expect(searchStateToQuery(state)).toBe('?mode=vehicle');
  });

  it('round-trips every canonical key through the URL', () => {
    const full: MarketplaceSearchState = {
      mode: 'oneway',
      q: 'Innova',
      city: 'Hyderabad',
      from: 'Hyderabad',
      to: 'Vijayawada',
      fromDate: '2027-02-10',
      toDate: '2027-02-12',
      fromTime: '09:30',
      passengers: 4,
      assetClass: 'car',
      duration: 'weekly',
      price: { min: 2500, max: 6500 },
      flags: { oneWay: true, instantBook: true, withDriver: false },
      sellerType: 'independent',
      sort: 'price_asc',
      seats: 7,
      fuel: 'Diesel',
      transmission: 'Automatic',
    };

    const params = serializeSearchState(full);
    expect(params.get('mode')).toBe('oneway');
    expect(params.get('from')).toBe('Hyderabad');
    expect(params.get('to')).toBe('Vijayawada');
    expect(params.get('fromDate')).toBe('2027-02-10');
    expect(params.get('toDate')).toBe('2027-02-12');
    expect(params.get('fromTime')).toBe('09:30');
    expect(params.get('passengers')).toBe('4');
    expect(params.get('assetClass')).toBe('car');
    expect(params.get('duration')).toBe('weekly');
    expect(params.get('minPrice')).toBe('2500');
    expect(params.get('maxPrice')).toBe('6500');
    expect(params.get('oneWay')).toBe('1');
    expect(params.get('instantBook')).toBe('1');
    expect(params.get('withDriver')).toBe('0');
    expect(params.get('sort')).toBe('price_asc');

    const parsed = parseSearchState(params);
    expect(parsed).toEqual({ ...full, flags: { ...full.flags, selfDrive: true } });
    expect(parseSearchState(serializeSearchState(parsed))).toEqual(parsed);
  });

  it('round-trips each key individually', () => {
    const cases: Array<Partial<MarketplaceSearchState>> = [
      { mode: 'place' },
      { mode: 'roundtrip' },
      { q: 'Tempo' },
      { city: 'Bengaluru' },
      { from: 'Hyderabad' },
      { to: 'Pune' },
      { fromDate: '2027-03-01' },
      { toDate: '2027-03-04' },
      { fromTime: '18:45' },
      { passengers: 6 },
      { assetClass: 'truck' },
      { duration: 'hourly' },
      { price: { min: 1000 } },
      { price: { max: 9000 } },
      { flags: { oneWay: true, instantBook: true, selfDrive: true } },
      { flags: { withDriver: true } },
      { sellerType: 'rental_company' },
      { sort: 'price_desc' },
      { seats: 4 },
      { fuel: 'Electric' },
      { transmission: 'Manual' },
    ];
    for (const patch of cases) {
      const state = mergeSearchState({ mode: 'vehicle' }, patch);
      const reparsed = parseSearchState(serializeSearchState(state));
      expect(reparsed).toEqual(state);
    }
  });

  it('migrates legacy ?from=&to= date links into fromDate/toDate', () => {
    const state = parseSearchState(new URLSearchParams('from=2027-01-10&to=2027-01-12&assetClass=car'));
    expect(state.fromDate).toBe('2027-01-10');
    expect(state.toDate).toBe('2027-01-12');
    expect(state.from).toBeUndefined();
    expect(state.to).toBeUndefined();

    const query = searchStateToQuery(state);
    expect(query).toContain('fromDate=2027-01-10');
    expect(query).toContain('toDate=2027-01-12');
    expect(query).not.toContain('from=2027');
  });

  it('keeps literal commas and unrelated params such as compare', () => {
    const base = new URLSearchParams('compare=lst_a,lst_b&assetClass=car');
    const state = parseSearchState(base);
    const query = searchStateToQuery({ ...state, city: 'Hyderabad' }, base);
    expect(query).toContain('compare=lst_a,lst_b');
    expect(query).toContain('city=Hyderabad');
    expect(serializeSearchState(state, base).get('compare')).toBe('lst_a,lst_b');
  });

  it('maps withDriver=0 to self drive and drops invalid enum values', () => {
    const selfDrive = parseSearchState(new URLSearchParams('withDriver=0&duration=decade&mode=spaceship'));
    expect(selfDrive.flags).toEqual({ withDriver: false, selfDrive: true });
    expect(selfDrive.duration).toBeUndefined();
    expect(selfDrive.mode).toBe('vehicle');

    const withDriver = parseSearchState(new URLSearchParams('withDriver=1&duration=monthly'));
    expect(withDriver.flags).toEqual({ withDriver: true });
    expect(withDriver.duration).toBe('monthly');
  });

  it('derives the legacy filter shape used by existing components', () => {
    const state = parseSearchState(
      new URLSearchParams(
        'assetClass=car&fromDate=2027-04-01&toDate=2027-04-03&minPrice=2000&maxPrice=8000&oneWay=1&instantBook=1&withDriver=0&withDriverScore=1',
      ),
    );
    const filters = searchStateToFilters(state);
    expect(filters).toMatchObject({
      assetClass: 'car',
      from: '2027-04-01',
      to: '2027-04-03',
      minPrice: 2000,
      maxPrice: 8000,
      oneWay: '1',
      instantBook: '1',
      withDriver: false,
    });
  });

  it('maps trip modes onto origin/destination/passenger/one-way API filters', () => {
    const oneway = parseSearchState(
      new URLSearchParams('mode=oneway&from=Hyderabad&to=Pune&fromDate=2028-02-01&toDate=2028-02-02&passengers=5'),
    );
    const f = searchStateToFilters(oneway);
    expect(f).toMatchObject({
      origin: 'Hyderabad',
      destination: 'Pune',
      passengers: 5,
      seats: 5,
      oneWay: '1',
      from: '2028-02-01',
      to: '2028-02-02',
    });
    expect(f.city).toBeUndefined();

    const roundtrip = searchStateToFilters(
      parseSearchState(new URLSearchParams('mode=roundtrip&from=Hyderabad&to=Pune&passengers=1')),
    );
    expect(roundtrip.origin).toBe('Hyderabad');
    expect(roundtrip.destination).toBeUndefined();
    expect(roundtrip.oneWay).toBeUndefined();
    // A single passenger does not apply a seat-capacity filter (keeps trucks/JCBs eligible).
    expect(roundtrip.seats).toBeUndefined();
  });

  it('counts active filters the same way as before and for new keys', () => {
    expect(countActiveFilters({ mode: 'vehicle' })).toBe(0);
    expect(countActiveFilters({ mode: 'vehicle', city: 'Hyderabad' })).toBe(1);
    expect(countActiveFilters({ mode: 'vehicle', sellerType: 'independent' })).toBe(1);
    expect(countActiveFilters({ mode: 'vehicle', flags: { oneWay: true, instantBook: true } })).toBe(2);
    expect(countActiveFilters({ mode: 'vehicle', price: { min: 2500, max: 6500 } })).toBe(2);
    expect(countActiveFilters({ mode: 'vehicle', fromDate: '2027-01-01', toDate: '2027-01-02' })).toBe(2);
    expect(countActiveFilters({ mode: 'vehicle', q: 'ignored', sort: 'price_asc' })).toBe(1);
    expect(countActiveFilters({ mode: 'oneway', from: 'A', to: 'B', passengers: 4, duration: 'hourly' })).toBe(4);
  });

  it('round-trips area/state/country location catalog filters and maps them to API filters', () => {
  const state = parseSearchState(
    new URLSearchParams('city=Hyderabad&area=Hitech%20City&state=Telangana&country=India'),
  );
  expect(state).toMatchObject({
    city: 'Hyderabad',
    area: 'Hitech City',
    state: 'Telangana',
    country: 'India',
  });
  expect(serializeSearchState(state).get('area')).toBe('Hitech City');
  expect(serializeSearchState(state).get('state')).toBe('Telangana');
  expect(serializeSearchState(state).get('country')).toBe('India');
  expect(parseSearchState(serializeSearchState(state))).toEqual(state);
  expect(searchStateToFilters(state)).toMatchObject({
    city: 'Hyderabad',
    area: 'Hitech City',
    state: 'Telangana',
    country: 'India',
  });
  expect(countActiveFilters(state)).toBe(4);

  const cleared = applySearchValues(state, { area: undefined, state: undefined, country: undefined });
  expect(cleared.area).toBeUndefined();
  expect(cleared.state).toBeUndefined();
  expect(cleared.country).toBeUndefined();
  expect(cleared.city).toBe('Hyderabad');

  const trip = parseSearchState(
    new URLSearchParams('mode=oneway&from=Hyderabad&to=Pune&city=Hyderabad&area=Hitech%20City&state=Telangana&country=India&pincode=500081'),
  );
  const tripFilters = searchStateToFilters(trip);
  expect(tripFilters.origin).toBe('Hyderabad');
  expect(tripFilters.destination).toBe('Pune');
  expect(tripFilters.city).toBeUndefined();
  expect(tripFilters.area).toBeUndefined();
  expect(tripFilters.state).toBeUndefined();
  expect(tripFilters.country).toBeUndefined();
  expect(tripFilters.pincode).toBeUndefined();
});

it('round-trips pincode filters, rejects malformed PINs and counts the filter', () => {
  const state = parseSearchState(new URLSearchParams('pincode=500081'));
  expect(state.pincode).toBe('500081');
  expect(serializeSearchState(state).get('pincode')).toBe('500081');
  expect(parseSearchState(serializeSearchState(state))).toEqual(state);
  expect(searchStateToFilters(state).pincode).toBe('500081');
  expect(countActiveFilters(state)).toBe(1);
  expect(parseSearchState(new URLSearchParams('pincode=abc123')).pincode).toBeUndefined();
  expect(applySearchValues(state, { pincode: undefined }).pincode).toBeUndefined();
});

it('round-trips the 5th mode (local delivery) contract through the URL and saved-search filters', () => {
  const delivery: MarketplaceSearchState = {
    mode: 'delivery',
    pickupPincode: '560001',
    dropPincode: '560034',
    radiusKm: 10,
    lat: 12.9716,
    lng: 77.5946,
    weightKg: 2,
    volumeCbm: 0.05,
    itemType: 'small_parcel',
    declaredValue: 2500,
    flags: { sameDay: true, loadingHelp: true },
    sort: 'price_asc',
  };
  const params = serializeSearchState(delivery);
  expect(params.get('mode')).toBe('delivery');
  expect(params.get('pickupPincode')).toBe('560001');
  expect(params.get('dropPincode')).toBe('560034');
  expect(params.get('radiusKm')).toBe('10');
  expect(params.get('lat')).toBe('12.9716');
  expect(params.get('lng')).toBe('77.5946');
  expect(params.get('weightKg')).toBe('2');
  expect(params.get('volumeCbm')).toBe('0.05');
  expect(params.get('itemType')).toBe('small_parcel');
  expect(params.get('declaredValue')).toBe('2500');
  expect(params.get('sameDay')).toBe('1');
  expect(params.get('loadingHelp')).toBe('1');

  const parsed = parseSearchState(params);
  expect(parsed).toEqual(delivery);
  // Mode persists through normalization, serialize and re-parse (back-button/refresh safe).
  const normalized = mergeSearchState({ mode: 'vehicle' }, delivery);
  expect(normalized.mode).toBe('delivery');
  expect(parseSearchState(serializeSearchState(normalized))).toEqual(normalized);
  expect(searchStateToQuery(parsed)).toContain('mode=delivery');

  expect(countActiveFilters(delivery)).toBe(11);
  const filters = searchStateToFilters(delivery) as Record<string, any>;
  expect(filters).toMatchObject({
    mode: 'delivery',
    pickupPincode: '560001',
    dropPincode: '560034',
    radiusKm: 10,
    lat: 12.9716,
    lng: 77.5946,
    weightKg: 2,
    volumeCbm: 0.05,
    itemType: 'small_parcel',
    declaredValue: 2500,
    sameDay: '1',
    loadingHelp: '1',
  });
  // Delivery mode never leaks vehicle-trip-only filter keys.
  expect(filters.origin).toBeUndefined();
  expect(filters.destination).toBeUndefined();
  expect(filters.oneWay).toBeUndefined();
  expect(filters.passengers).toBeUndefined();
  expect(filters.city).toBeUndefined();

  // Non-delivery modes keep their legacy filter shape (no delivery keys leak).
  const vehicle = searchStateToFilters(parseSearchState(new URLSearchParams('mode=vehicle&city=Hyderabad')));
  expect(vehicle.mode).toBeUndefined();
  expect(vehicle.pickupPincode).toBeUndefined();
  expect(vehicle.city).toBe('Hyderabad');
});

it('rejects malformed local-delivery params (radius >40 km, bad PINs, bad item type, incomplete geo) and clears them', () => {
  const bad = parseSearchState(
    new URLSearchParams(
      'mode=delivery&pickupPincode=012345&dropPincode=12345&radiusKm=41&weightKg=0&volumeCbm=-1&itemType=spaceship&lat=95&lng=77.5&declaredValue=-5&sameDay=0',
    ),
  );
  expect(bad.mode).toBe('delivery');
  expect(bad.pickupPincode).toBeUndefined();
  expect(bad.dropPincode).toBeUndefined();
  expect(bad.radiusKm).toBeUndefined();
  expect(bad.weightKg).toBeUndefined();
  expect(bad.volumeCbm).toBeUndefined();
  expect(bad.itemType).toBeUndefined();
  expect(bad.lat).toBeUndefined();
  expect(bad.lng).toBeUndefined();
  expect(bad.declaredValue).toBeUndefined();
  expect(bad.flags).toBeUndefined();
  expect(countActiveFilters(bad)).toBe(0);

  // Only one half of lat/lng is dropped together (never a half-origin).
  const half = parseSearchState(new URLSearchParams('mode=delivery&lat=12.9716'));
  expect(half.lat).toBeUndefined();
  expect(half.lng).toBeUndefined();

  const boundary = parseSearchState(new URLSearchParams('mode=delivery&radiusKm=40&lat=-90&lng=180&sameDay=1&loadingHelp=true'));
  expect(boundary.radiusKm).toBe(40);
  expect(boundary.lat).toBe(-90);
  expect(boundary.lng).toBe(180);
  expect(boundary.flags).toEqual({ sameDay: true, loadingHelp: true });

  const cleared = applySearchValues(boundary, {
    pickupPincode: '560001',
    dropPincode: '560034',
    itemType: 'documents',
    radiusKm: 5,
    weightKg: 1,
    sameDay: undefined,
  });
  expect(cleared).toMatchObject({
    mode: 'delivery',
    pickupPincode: '560001',
    dropPincode: '560034',
    itemType: 'documents',
    radiusKm: 5,
    weightKg: 1,
  });
  expect(cleared.flags).toEqual({ loadingHelp: true });
  expect(parseSearchState(serializeSearchState(cleared))).toEqual(cleared);
});

it('round-trips schema-driven specs filters and swaps them when the asset class changes (Chunk 1.4)', () => {
  const truck = parseSearchState(
    new URLSearchParams('mode=vehicle&assetClass=truck&specs=tonnage:7.5,bodyType:Open,bodyLengthFt:20,fuelType:Diesel'),
  );
  expect(truck.specs).toEqual({ tonnage: '7.5', bodyType: 'Open', bodyLengthFt: '20', fuelType: 'Diesel' });
  // re-parse canonical URL
  const params = serializeSearchState({
    mode: 'vehicle',
    assetClass: 'truck',
    specs: { tonnage: '7.5', bodyType: 'Open', bodyLengthFt: '20', fuelType: 'Diesel' },
  });
  expect(params.get('specs')).toBe('tonnage:7.5,bodyType:Open,bodyLengthFt:20,fuelType:Diesel');
  const reparsed = parseSearchState(params);
  expect(reparsed).toEqual({ mode: 'vehicle', assetClass: 'truck', specs: { tonnage: '7.5', bodyType: 'Open', bodyLengthFt: '20', fuelType: 'Diesel' } });
  expect(reparsed.specs?.bodyLengthFt).toBe('20');

  // Filters map includes the serialized specs param (API contract), not hidden in the client.
  const filters = searchStateToFilters(reparsed) as Record<string, any>;
  expect(filters.specs).toBe('tonnage:7.5,bodyType:Open,bodyLengthFt:20,fuelType:Diesel');
  expect(filters.assetClass).toBe('truck');
  const delivery = searchStateToFilters(parseSearchState(new URLSearchParams('mode=delivery&pickupPincode=560001')));
  expect(delivery.specs).toBeUndefined();

  // Invalid keys/values and specs without a class are dropped on parse.
  const bad = parseSearchState(new URLSearchParams('assetClass=car&specs=seats:500,fuelType:Petrol,tonnage:7,ac:maybe'));
  expect(bad.specs).toEqual({ fuelType: 'Petrol' });
  expect(parseSearchState(new URLSearchParams('specs=seats:5')).specs).toBeUndefined();
  expect(parseSearchState(new URLSearchParams('mode=vehicle&specs=seats:5')).specs).toBeUndefined();

  // Switching class keeps only filters valid for the new class (no stale cross-class params).
  const car = parseSearchState(new URLSearchParams('assetClass=car&specs=seats:12,ac:true,fuelType:Petrol'));
  const asBus = mergeSearchState(car, { assetClass: 'bus' });
  // seats 12 is valid for both car and bus (bus min 10); ac/fuelType are shared too.
  expect(asBus.specs).toEqual({ seats: '12', fuelType: 'Petrol', ac: 'true' });
  const asTruck = mergeSearchState(car, { assetClass: 'truck' });
  expect(asTruck.specs).toEqual({ fuelType: 'Petrol' });
  const clearedClass = mergeSearchState(car, { assetClass: undefined });
  expect(clearedClass.specs).toBeUndefined();
  const asJcb = mergeSearchState(parseSearchState(new URLSearchParams('assetClass=car&specs=seats:5')), { assetClass: 'jcb' });
  expect(asJcb.specs).toBeUndefined();

  // Round trip normalized class-switch state through URL.
  expect(parseSearchState(serializeSearchState(asBus))).toEqual(asBus);
  expect(countActiveFilters(asBus)).toBe(4); // assetClass + 3 specs
});

it('round-trips price unit + all-in toggle and maps them to API filters (Chunk 1.5)', () => {
  const hourlyAllIn = parseSearchState(
    new URLSearchParams('mode=vehicle&assetClass=car&priceUnit=hour&allIn=1&minPrice=120&maxPrice=600'),
  );
  expect(hourlyAllIn.priceUnit).toBe('hour');
  expect(hourlyAllIn.flags).toEqual({ allIn: true });
  expect(hourlyAllIn.price).toEqual({ min: 120, max: 600 });
  const params = serializeSearchState(hourlyAllIn);
  expect(params.get('priceUnit')).toBe('hour');
  expect(params.get('allIn')).toBe('1');
  expect(parseSearchState(params)).toEqual(hourlyAllIn);

  // Day is the default and omitted from canonical URLs (legacy links stay clean).
  const day = parseSearchState(new URLSearchParams('mode=vehicle&priceUnit=day'));
  expect(day.priceUnit).toBeUndefined();
  expect(serializeSearchState(day).get('priceUnit')).toBeNull();
  expect(parseSearchState(new URLSearchParams('mode=vehicle&priceUnit=decade')).priceUnit).toBeUndefined();
  expect(parseSearchState(new URLSearchParams('mode=vehicle&allIn=0')).flags).toBeUndefined();

  const filters = searchStateToFilters(hourlyAllIn) as Record<string, any>;
  expect(filters).toMatchObject({ priceUnit: 'hour', allIn: '1', minPrice: 120, maxPrice: 600 });
  expect(searchStateToFilters(day).priceUnit).toBeUndefined();
  expect(searchStateToFilters(day).allIn).toBeUndefined();

  expect(countActiveFilters({ mode: 'vehicle', priceUnit: 'hour', flags: { allIn: true } })).toBe(2);
  expect(countActiveFilters({ mode: 'vehicle', priceUnit: 'day' })).toBe(0);

  const viaValues = applySearchValues({ mode: 'vehicle' }, { priceUnit: 'trip', allIn: 1 });
  expect(viaValues.priceUnit).toBe('trip');
  expect(viaValues.flags).toEqual({ allIn: true });
  const cleared = applySearchValues(viaValues, { priceUnit: undefined, allIn: undefined });
  expect(cleared.priceUnit).toBeUndefined();
  expect(cleared.flags).toBeUndefined();
  expect(parseSearchState(serializeSearchState(viaValues))).toEqual(viaValues);
});

it('round-trips pickup/return times and sends IST timestamps only for valid windows (Chunk 1.6)', () => {
  const timed = parseSearchState(
    new URLSearchParams('mode=vehicle&fromDate=2027-02-10&toDate=2027-02-10&fromTime=09:30&toTime=17:30'),
  );
  expect(timed.fromTime).toBe('09:30');
  expect(timed.toTime).toBe('17:30');
  const params = serializeSearchState(timed);
  expect(params.get('fromTime')).toBe('09:30');
  expect(params.get('toTime')).toBe('17:30');
  expect(parseSearchState(params)).toEqual(timed);

  const filters = searchStateToFilters(timed) as Record<string, any>;
  expect(filters.from).toBe('2027-02-10T09:30:00+05:30');
  expect(filters.to).toBe('2027-02-10T17:30:00+05:30');
  expect(filters.from).not.toBe('2027-02-10');

  // Malformed time values are dropped while dates stay.
  const badTime = parseSearchState(new URLSearchParams('fromDate=2027-02-10&toDate=2027-02-11&toTime=9pm'));
  expect(badTime.toTime).toBeUndefined();
  expect(badTime.fromDate).toBe('2027-02-10');

  // Invalid timestamp window is omitted from API filters (prevents bad requests) but URL state persists for fixing.
  const backwards = parseSearchState(
    new URLSearchParams('fromDate=2027-02-10&toDate=2027-02-10&fromTime=18:00&toTime=09:30'),
  );
  expect(backwards.fromTime).toBe('18:00');
  expect(backwards.toTime).toBe('09:30');
  const invalidFilters = searchStateToFilters(backwards) as Record<string, any>;
  expect(invalidFilters.from).toBeUndefined();
  expect(invalidFilters.to).toBeUndefined();

  // Legacy date-only windows keep plain YYYY-MM-DD filters.
  const legacy = searchStateToFilters(parseSearchState(new URLSearchParams('fromDate=2027-02-10&toDate=2027-02-12')));
  expect(legacy.from).toBe('2027-02-10');
  expect(legacy.to).toBe('2027-02-12');

  expect(countActiveFilters({ mode: 'vehicle', fromTime: '09:30', toTime: '17:30' })).toBe(2);
  const cleared = applySearchValues(timed, { toTime: undefined });
  expect(cleared.toTime).toBeUndefined();
  expect(cleared.fromTime).toBe('09:30');
  const viaValues = applySearchValues({ mode: 'vehicle' }, { toTime: '20:15' });
  expect(viaValues.toTime).toBe('20:15');
});

it('clears filters with legacy setter semantics and keeps self-drive derived flag', () => {
    const start: MarketplaceSearchState = {
      mode: 'vehicle',
      flags: { oneWay: true, withDriver: false, selfDrive: true },
      price: { min: 1000, max: 5000 },
      assetClass: 'car',
    };
    const afterFlags = applySearchValues(start, { oneWay: undefined, withDriver: undefined });
    expect(afterFlags.flags).toBeUndefined();
    const afterPrice = applySearchValues(start, { minPrice: undefined, maxPrice: undefined });
    expect(afterPrice.price).toBeUndefined();
    const afterCategory = applySearchValues(start, { assetClass: '' });
    expect(afterCategory.assetClass).toBeUndefined();
    expect(afterCategory.flags).toEqual(start.flags);

    const selfDrive = applySearchValues({ mode: 'vehicle' }, { withDriver: 0 });
    expect(selfDrive.flags).toEqual({ withDriver: false, selfDrive: true });
    const clearSelfDrive = applySearchValues(selfDrive, { withDriver: undefined });
    expect(clearSelfDrive.flags).toBeUndefined();
  });

  it('round-trips trust/readiness flags through URL state and API filters (Chunk 1.7)', () => {
    const state = parseSearchState(
      new URLSearchParams('mode=vehicle&assetClass=car&rcVerified=1&zeroDeposit=1&freeCancellation=1&liveGps=1'),
    );
    expect(state.flags).toEqual({
      rcVerified: true,
      zeroDeposit: true,
      freeCancellation: true,
      liveGps: true,
    });
    const params = serializeSearchState(state);
    expect(params.get('rcVerified')).toBe('1');
    expect(params.get('zeroDeposit')).toBe('1');
    expect(params.get('freeCancellation')).toBe('1');
    expect(params.get('liveGps')).toBe('1');
    expect(parseSearchState(params)).toEqual(state);

    // Invalid values fail closed (ignored rather than truthy).
    const invalid = parseSearchState(new URLSearchParams('rcVerified=0&zeroDeposit=maybe&liveGps=false'));
    expect(invalid.flags).toBeUndefined();

    const filters = searchStateToFilters(state) as Record<string, any>;
    expect(filters).toMatchObject({
      rcVerified: '1',
      zeroDeposit: '1',
      freeCancellation: '1',
      liveGps: '1',
    });
    expect(filters.instantBook).toBeUndefined();
    expect(countActiveFilters(state)).toBe(5); // assetClass + 4 trust flags

    const toggled = applySearchValues(state, { rcVerified: undefined, instantBook: 1 });
    expect(toggled.flags).toEqual({
      zeroDeposit: true,
      freeCancellation: true,
      liveGps: true,
      instantBook: true,
    });
    const cleared = applySearchValues(toggled, {
      zeroDeposit: undefined,
      freeCancellation: undefined,
      liveGps: undefined,
      instantBook: undefined,
    });
    expect(cleared.flags).toBeUndefined();
  });
});
