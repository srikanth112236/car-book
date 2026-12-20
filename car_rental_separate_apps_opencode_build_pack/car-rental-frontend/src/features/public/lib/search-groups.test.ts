import { describe, expect, it } from 'vitest';
import { buildMarketplaceSpotlight, isSelectedSuggestionLabel } from './search-groups';

describe('marketplace spotlight search groups', () => {
  it('includes popular pincodes alongside cities, states, countries and types', () => {
    const groups = buildMarketplaceSpotlight({
      facets: {
        cities: ['Hyderabad'],
        assetClasses: [
          { code: 'car', count: 4 },
          { code: 'truck', count: 2 },
        ],
      },
      locations: {
        countries: [{ code: 'IN', name: 'India', dialCode: '+91' }],
        states: [{ code: 'TG', name: 'Telangana', country: 'India', cityCount: 8 }],
        cities: [{ name: 'Hyderabad', state: 'Telangana', country: 'India' }],
        popularPincodes: [
          { pincode: '500081', city: 'Hyderabad', state: 'Telangana', areaType: 'urban' },
          { pincode: '560001', city: 'Bengaluru', state: 'Karnataka', areaType: 'urban' },
        ],
      },
      assetLabels: { car: 'Car', truck: 'Truck' },
    });
    expect(groups.map((group) => group.label)).toEqual([
      'Popular cities',
      'Popular pincodes',
      'Browse states',
      'Countries',
      'Popular vehicle types',
    ]);
    const pins = groups.find((group) => group.kind === 'pincode')!;
    expect(pins.items[0]).toEqual(
      expect.objectContaining({
        label: '500081',
        value: '500081',
        hint: 'Hyderabad, Telangana · Urban',
      }),
    );
  });

  it('detects whether a typed free-text query was already chosen as a suggestion', () => {
    expect(isSelectedSuggestionLabel('Hyderabad', { city: 'Hyderabad' }, [])).toBe(true);
    expect(isSelectedSuggestionLabel('Innova', { city: 'Hyderabad' }, [])).toBe(false);
    expect(isSelectedSuggestionLabel('Truck', { assetClass: 'truck' }, [{ code: 'truck', label: 'Truck' }])).toBe(true);
    expect(isSelectedSuggestionLabel('TRUCK', { assetClass: 'truck' }, [])).toBe(true);
    expect(isSelectedSuggestionLabel('500081', { pincode: '500081' }, [])).toBe(true);
    expect(isSelectedSuggestionLabel('   ', {}, [])).toBe(true);
  });
});
