import {
  lookupPincode,
  pincodeCatalogMeta,
  pincodesCatalog,
  popularPincodeHighlights,
  resolvePincodeScope,
  searchPincodeCatalog,
} from './pincode-catalog';

describe('marketplace pincode directory catalog', () => {
  it('loads the complete India PIN directory across states and area types', () => {
    const meta = pincodeCatalogMeta();
    expect(meta.totalPincodes).toBeGreaterThanOrEqual(19000);
    expect(meta.states).toBe(36);
    expect(meta.districts).toBeGreaterThan(500);
    expect(meta.areaTypeCounts.urban).toBeGreaterThan(1000);
    expect(meta.areaTypeCounts['semi-urban']).toBeGreaterThan(500);
    expect(meta.areaTypeCounts.rural).toBeGreaterThan(1000);
  });

  it('looks up urban, semi-urban and rural pincodes with hierarchy', () => {
    const hyd = lookupPincode('500081');
    expect(hyd).toEqual(
      expect.objectContaining({
        pincode: '500081',
        city: 'Hyderabad',
        state: 'Telangana',
        stateCode: 'TG',
        areaType: 'urban',
      }),
    );
    expect(hyd?.places).toEqual(expect.arrayContaining(['Cyberabad']));

    const rural = lookupPincode('504273');
    expect(rural).toEqual(
      expect.objectContaining({
        state: 'Telangana',
        stateCode: 'TG',
        city: 'Kumuram Bheem Asifabad',
        areaType: 'rural',
      }),
    );
    expect(rural?.places.length).toBeGreaterThanOrEqual(5);

    const silchar = lookupPincode('788001');
    expect(silchar).toEqual(
      expect.objectContaining({ state: 'Assam', city: 'Silchar', areaType: 'urban' }),
    );

    expect(lookupPincode('999999')).toBeNull();
    expect(lookupPincode('abc')).toBeNull();
  });

  it('searches by pincode prefix, place, city and district', () => {
    const exact = searchPincodeCatalog('500081');
    expect(exact[0]?.pincode).toBe('500081');
    expect(exact[0]?.hint).toContain('Hyderabad');
    expect(exact[0]?.hint).toContain('Urban');

    const prefix = searchPincodeCatalog('5000');
    expect(prefix.length).toBeGreaterThan(3);
    expect(prefix.every((row) => row.pincode.startsWith('5000'))).toBe(true);

    const place = searchPincodeCatalog('Cyberabad');
    expect(place.some((row) => row.pincode === '500081')).toBe(true);

    const silchar = searchPincodeCatalog('Silchar');
    expect(silchar.some((row) => row.pincode === '788001')).toBe(true);

    const rural = searchPincodeCatalog('Kumuram Bheem');
    expect(rural.some((row) => row.pincode === '504273' && row.areaType === 'rural')).toBe(true);
  });

  it('filters catalog rows by state, district and area type with pagination metadata', () => {
    const telangana = pincodesCatalog({ state: 'Telangana', limit: 100 });
    expect(telangana.rows.length).toBeGreaterThan(20);
    expect(telangana.rows.every((row) => row.stateCode === 'TG')).toBe(true);

    const rural = pincodesCatalog({ state: 'TG', areaType: 'rural', limit: 100 });
    expect(rural.rows.length).toBeGreaterThan(5);
    expect(rural.rows.every((row) => row.areaType === 'rural')).toBe(true);

    const district = pincodesCatalog({ q: 'Hyderabad', district: 'Hyderabad', limit: 100 });
    expect(district.rows.some((row) => row.pincode === '500081')).toBe(true);

    const page = pincodesCatalog({ q: '5000', limit: 5, page: 2 });
    expect(page.rows).toHaveLength(5);
    expect(page.total).toBeGreaterThan(10);
    expect(page.page).toBe(2);
  });

  it('resolves pincode scopes and popular highlights for listing filters', () => {
    const scope = resolvePincodeScope('500081');
    expect(scope?.cityCandidates).toEqual(expect.arrayContaining(['Hyderabad']));
    expect(scope?.placeCandidates).toEqual(expect.arrayContaining(['Cyberabad']));
    expect(resolvePincodeScope('999999')).toBeNull();

    const popular = popularPincodeHighlights();
    expect(popular.length).toBeGreaterThanOrEqual(6);
    expect(popular.map((row) => row.pincode)).toEqual(expect.arrayContaining(['500081', '560001', '110001']));
  });
});
