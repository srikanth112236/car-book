import {
  allLocationCities,
  allLocationCountries,
  allLocationStates,
  findLocationCity,
  locationsCatalog,
  resolveCityScope,
  searchLocationCatalog,
} from './location-catalog';

describe('marketplace location catalog (country / state / city JSON)', () => {
  it('loads complete, referentially valid JSON data', () => {
    const countries = allLocationCountries();
    const states = allLocationStates();
    const cities = allLocationCities();
    expect(countries.some((c) => c.code === 'IN' && c.name === 'India')).toBe(true);
    expect(states).toHaveLength(36);
    expect(states.filter((s) => s.type === 'state')).toHaveLength(28);
    expect(states.filter((s) => s.type === 'union_territory')).toHaveLength(8);
    expect(cities.length).toBeGreaterThanOrEqual(150);

    const stateCodes = new Set(states.map((s) => s.code));
    const countryCodes = new Set(countries.map((c) => c.code));
    const ids = new Set<string>();
    for (const city of cities) {
      expect(ids.has(city.id)).toBe(false);
      ids.add(city.id);
      expect(stateCodes.has(city.stateCode)).toBe(true);
      expect(countryCodes.has(city.countryCode)).toBe(true);
      expect(city.name.trim().length).toBeGreaterThan(0);
      expect(city.state.trim().length).toBeGreaterThan(0);
      expect(city.country.trim().length).toBeGreaterThan(0);
    }
    // Every state and union territory has at least one searchable city.
    for (const state of states) {
      expect(cities.some((city) => city.stateCode === state.code)).toBe(true);
    }
  });

  it('resolves aliases and hierarchical metadata for a city', () => {
    const city = findLocationCity('Bangalore');
    expect(city).toEqual(
      expect.objectContaining({
        name: 'Bengaluru',
        state: 'Karnataka',
        country: 'India',
      }),
    );
    expect(city?.localities).toEqual(expect.arrayContaining(['Koramangala', 'Whitefield']));
    expect(city?.outskirts).toEqual(expect.arrayContaining(['Devanahalli', 'Sarjapur']));
  });

  it('finds cities, states, localities and outskirts from partial queries', () => {
    const hyd = searchLocationCatalog('hyd');
    expect(hyd.cities[0]).toEqual(
      expect.objectContaining({
        name: 'Hyderabad',
        state: 'Telangana',
        country: 'India',
        match: 'name',
      }),
    );

    const local = searchLocationCatalog('gachibowli');
    expect(local.localities[0]).toEqual(
      expect.objectContaining({ name: 'Gachibowli', city: 'Hyderabad', state: 'Telangana' }),
    );
    expect(local.cities[0]).toEqual(expect.objectContaining({ name: 'Hyderabad', match: 'local' }));

    const outskirt = searchLocationCatalog('shamshabad');
    expect(outskirt.outskirts[0]).toEqual(
      expect.objectContaining({ name: 'Shamshabad', city: 'Hyderabad', state: 'Telangana' }),
    );

    const state = searchLocationCatalog('telang');
    expect(state.states[0]).toEqual(expect.objectContaining({ name: 'Telangana', code: 'TG' }));
    expect(state.cities.some((city) => city.name === 'Hyderabad')).toBe(true);

    const country = searchLocationCatalog('india');
    expect(country.countries[0]).toEqual(expect.objectContaining({ code: 'IN', name: 'India' }));
  });

  it('returns empty oneshot shapes for empty queries', () => {
    expect(searchLocationCatalog('')).toEqual({ countries: [], states: [], cities: [], localities: [], outskirts: [] });
  });

  it('resolves state/country scopes and fails closed for unknown scopes', () => {
    const telangana = resolveCityScope({ state: 'Telangana' });
    expect(telangana.restricted).toBe(true);
    expect(telangana.cityNames).toEqual(expect.arrayContaining(['Hyderabad', 'Warangal']));
    expect(telangana.cityNames).not.toContain('Pune');

    const india = resolveCityScope({ country: 'India' });
    expect(india.restricted).toBe(true);
    expect(india.cityNames).toEqual(expect.arrayContaining(['Hyderabad', 'Bengaluru', 'Mumbai']));

    expect(resolveCityScope({ state: 'Atlantis' })).toEqual(
      expect.objectContaining({ restricted: true, cityNames: [] }),
    );
    expect(resolveCityScope({ country: 'Atlantis' })).toEqual(
      expect.objectContaining({ restricted: true, cityNames: [] }),
    );
    expect(resolveCityScope({})).toEqual(expect.objectContaining({ restricted: false, cityNames: [] }));
  });

  it('serves filtered country/state/city JSON catalog responses', () => {
    const all = locationsCatalog();
    expect(all.meta.countries).toBeGreaterThanOrEqual(1);
    expect(all.meta.states).toBe(36);
    expect(all.meta.totalCities).toBe(allLocationCities().length);
    expect(all.meta.localities).toBeGreaterThan(100);
    expect(all.meta.outskirts).toBeGreaterThan(100);

    const telangana = locationsCatalog({ country: 'India', state: 'Telangana', limit: 50 });
    expect(telangana.countries.map((c) => c.code)).toEqual(['IN']);
    expect(telangana.states.map((s) => s.code)).toEqual(['TG']);
    expect(telangana.cities.length).toBeGreaterThanOrEqual(8);
    expect(telangana.cities.every((c) => c.stateCode === 'TG')).toBe(true);
    const hyderabad = telangana.cities.find((city) => city.name === 'Hyderabad');
    expect(hyderabad?.localities).toEqual(expect.arrayContaining(['Hitech City', 'Gachibowli']));
    expect(hyderabad?.outskirts).toEqual(expect.arrayContaining(['Shamshabad']));

    const query = locationsCatalog({ q: 'gachibowli' });
    expect(query.cities.map((c) => c.name)).toContain('Hyderabad');
    expect(query.cities.every((c) => c.stateCode === 'TG')).toBe(true);
    expect(query.meta.cities).toBeLessThanOrEqual(query.meta.totalCities);
  });
});
