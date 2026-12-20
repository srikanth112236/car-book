import { describe, expect, it } from 'vitest';
import {
  buildLiveSuggestionGroups,
  buildLocationSuggestionGroups,
  buildStateSpotlight,
} from './location-suggestions';

const payload = {
  countries: [{ code: 'IN', name: 'India', value: 'India', dialCode: '+91', currency: 'INR' }],
  states: [{ code: 'TG', name: 'Telangana', value: 'Telangana', cityCount: 8, country: 'India' }],
  cities: [
    { id: 'hyderabad', name: 'Hyderabad', value: 'Hyderabad', state: 'Telangana', country: 'India' },
  ],
  pincodes: [
    {
      pincode: '500081',
      city: 'Hyderabad',
      state: 'Telangana',
      district: 'Hyderabad',
      areaType: 'urban',
      places: ['Cyberabad'],
      hint: 'Hyderabad, Telangana · Urban',
    },
  ],
  localities: [
    { name: 'Gachibowli', value: 'Gachibowli', city: 'Hyderabad', state: 'Telangana', country: 'India' },
  ],
  outskirts: [
    { name: 'Shamshabad', value: 'Shamshabad', city: 'Hyderabad', state: 'Telangana', country: 'India' },
  ],
  vehicles: [{ id: 'l1', title: 'Demo car', assetClass: 'car', city: 'Hyderabad' }],
  categories: [{ code: 'car', label: 'Car' }],
  places: ['Hyderabad', 'Hitech City'],
};

describe('marketplace location suggestions', () => {
  it('maps country, state, city, locality, outskirt, vehicle and category groups', () => {
    const groups = buildLiveSuggestionGroups(payload);
    expect(groups.map((group) => group.label)).toEqual([
      'Countries',
      'States & UTs',
      'Cities',
      'Pincodes & post offices',
      'Local areas',
      'Outskirts',
      'Vehicles',
      'Categories',
      'Places',
    ]);
    const country = groups.find((group) => group.kind === 'country')!;
    expect(country.items[0]).toEqual(expect.objectContaining({ label: 'India', value: 'India' }));
    const city = groups.find((group) => group.kind === 'city')!;
    expect(city.items[0]).toEqual(
      expect.objectContaining({ label: 'Hyderabad', hint: 'Telangana, India', city: 'Hyderabad' }),
    );
    const pincode = groups.find((group) => group.kind === 'pincode')!;
    expect(pincode.items[0]).toEqual(
      expect.objectContaining({
        label: '500081',
        value: '500081',
        hint: 'Hyderabad, Telangana · Urban',
        pincode: '500081',
        city: 'Hyderabad',
        areaType: 'urban',
      }),
    );
    const locality = groups.find((group) => group.kind === 'locality')!;
    expect(locality.items[0]).toEqual(
      expect.objectContaining({ label: 'Gachibowli', city: 'Hyderabad', state: 'Telangana' }),
    );
    const outskirt = groups.find((group) => group.kind === 'outskirt')!;
    expect(outskirt.items[0]).toEqual(
      expect.objectContaining({ label: 'Shamshabad', city: 'Hyderabad', state: 'Telangana' }),
    );
    // Structured cities are not duplicated into the legacy Places group.
    const places = groups.find((group) => group.kind === 'place')!;
    expect(places.items.map((item) => item.label)).toEqual(['Hitech City']);
  });

  it('keeps only geography rows for trip From/To comboboxes', () => {
    const groups = buildLocationSuggestionGroups(payload);
    expect(groups.map((group) => group.kind)).toEqual([
      'country',
      'state',
      'city',
      'pincode',
      'locality',
      'outskirt',
      'place',
    ]);
    expect(groups.some((group) => group.kind === 'vehicle' || group.kind === 'category')).toBe(false);
  });

  it('surfaces alias, typo and post-office metadata as hints while keeping canonical values (Chunk 1.8)', () => {
    const groups = buildLiveSuggestionGroups({
      cities: [
        {
          id: 'bengaluru',
          name: 'Bengaluru',
          value: 'Bengaluru',
          state: 'Karnataka',
          country: 'India',
          matchType: 'alias',
          matchedAlias: 'Bangalore',
          score: 0.2,
        },
        {
          id: 'mumbai',
          name: 'Mumbai',
          value: 'Mumbai',
          state: 'Maharashtra',
          country: 'India',
          matchType: 'fuzzy',
          matchedAlias: 'Bombay',
          score: 3.3,
        },
      ],
      pincodes: [
        {
          pincode: '560001',
          city: 'Bengaluru',
          state: 'Karnataka',
          district: 'Bengaluru Urban',
          areaType: 'urban',
          places: ['Bengaluru'],
          hint: 'Bengaluru, Karnataka · Urban',
          matchType: 'alias',
          matchNote: 'Matched: Bangalore',
        },
        {
          pincode: '500032',
          city: 'Hyderabad',
          state: 'Telangana',
          district: 'Hyderabad',
          areaType: 'urban',
          places: ['Gachibowli'],
          hint: 'Hyderabad, Telangana · Urban',
          matchType: 'fuzzy',
          matchNote: 'Post office: Gachibowli',
        },
      ],
      vehicles: [
        {
          id: 'l1',
          title: 'Innova Crysta',
          assetClass: 'car',
          city: 'Hyderabad',
          matchType: 'fuzzy',
          matchedText: 'Innova Crysta',
        },
      ],
      categories: [
        { code: 'car', label: 'Car', matchType: 'alias', matchedAlias: 'suv' },
        { code: 'truck', label: 'Truck / lorry', matchType: 'fuzzy' },
      ],
    });
    const cities = groups.find((group) => group.kind === 'city')!;
    expect(cities.items[0]).toEqual(
      expect.objectContaining({
        label: 'Bengaluru',
        value: 'Bengaluru',
        hint: 'Also "Bangalore" · Karnataka, India',
        matchType: 'alias',
      }),
    );
    expect(cities.items[1].hint).toBe('Matched "Bombay" · Maharashtra, India');

    const pincodes = groups.find((group) => group.kind === 'pincode')!;
    expect(pincodes.items[0]).toEqual(
      expect.objectContaining({
        label: '560001',
        hint: 'Bengaluru, Karnataka · Urban · Matched: Bangalore',
        matchType: 'alias',
      }),
    );
    expect(pincodes.items[1].hint).toBe('Hyderabad, Telangana · Urban · Post office: Gachibowli');

    const vehicles = groups.find((group) => group.kind === 'vehicle')!;
    expect(vehicles.items[0].hint).toBe('Typo match · car · Hyderabad');
    const categories = groups.find((group) => group.kind === 'category')!;
    expect(categories.items[0].hint).toBe('Also: suv');
    expect(categories.items[1].hint).toBe('Typo match');
    expect(categories.items[1].value).toBe('truck');
  });

  it('spotlights states with live inventory first', () => {
    const states = buildStateSpotlight(
      {
        countries: [{ code: 'IN', name: 'India' }],
        states: [
          { code: 'KA', name: 'Karnataka', country: 'India', cityCount: 8 },
          { code: 'TG', name: 'Telangana', country: 'India', cityCount: 8 },
        ],
        cities: [
          { name: 'Hyderabad', state: 'Telangana', country: 'India' },
          { name: 'Warangal', state: 'Telangana', country: 'India' },
          { name: 'Bengaluru', state: 'Karnataka', country: 'India' },
        ],
      },
      ['Hyderabad'],
    );
    expect(states[0]).toEqual(
      expect.objectContaining({ kind: 'state', label: 'Telangana', hint: '1 city' }),
    );
  });
});
