import type { SuggestionGroup } from '../types/marketplace';
import { readRecentBookings } from './recent-bookings';
import { buildPincodeSpotlight, buildStateSpotlight, type LocationCatalogResponse, type UiSuggestionGroup } from './location-suggestions';

export function buildMarketplaceSpotlight({
  facets,
  locations,
  assetLabels,
}: {
  facets?: {
    cities?: string[];
    assetClasses?: { code: string; count: number }[];
  } | null;
  locations?: LocationCatalogResponse | null;
  assetLabels: Record<string, string>;
}): UiSuggestionGroup[] {
  const spotlight: UiSuggestionGroup[] = [];
  const recentBookings = readRecentBookings();
  if (recentBookings.length > 0) {
    spotlight.push({
      kind: 'booking',
      label: 'Recent bookings',
      items: recentBookings.map((booking) => ({
        kind: 'booking' as const,
        label: booking.title,
        value: booking.listingId,
        hint: [booking.bookingNumber, booking.date].filter(Boolean).join(' · ') || 'Book again',
      })),
    });
  }

  const popularCities = (facets?.cities ?? [])
    .slice(0, 4)
    .map((city) => ({ kind: 'place' as const, label: city, value: city }));
  if (popularCities.length > 0) spotlight.push({ kind: 'place', label: 'Popular cities', items: popularCities });

  const popularPincodes = buildPincodeSpotlight(locations);
  if (popularPincodes.length > 0) {
    spotlight.push({ kind: 'pincode', label: 'Popular pincodes', items: popularPincodes });
  }

  const states = buildStateSpotlight(locations, facets?.cities ?? []);
  if (states.length > 0) spotlight.push({ kind: 'state', label: 'Browse states', items: states });

  const countries = (locations?.countries ?? []).map((country) => ({
    kind: 'country' as const,
    label: country.name,
    value: country.name,
    hint: country.dialCode,
  }));
  if (countries.length > 0) spotlight.push({ kind: 'country', label: 'Countries', items: countries });

  const popularTypes = [...(facets?.assetClasses ?? [])]
    .sort((a, b) => b.count - a.count)
    .slice(0, 5)
    .map((entry) => ({
      kind: 'category' as const,
      label: assetLabels[entry.code] ?? entry.code,
      value: entry.code,
      hint: `${entry.count} listing${entry.count === 1 ? '' : 's'}`,
    }));
  if (popularTypes.length > 0) {
    spotlight.push({ kind: 'category', label: 'Popular vehicle types', items: popularTypes });
  }

  return spotlight;
}

export function isSelectedSuggestionLabel(
  query: string,
  filters: {
    city?: string;
    area?: string;
    state?: string;
    country?: string;
    pincode?: string;
    assetClass?: string;
  },
  categories: Array<{ code: string; label: string }> | undefined,
): boolean {
  const trimmed = query.trim().toLowerCase();
  if (!trimmed) return true;
  const labels = [filters.city, filters.area, filters.state, filters.country, filters.pincode]
    .filter(Boolean)
    .map((value) => String(value).toLowerCase());
  if (filters.assetClass) {
    const category = (categories ?? []).find((entry) => entry.code === filters.assetClass);
    if (filters.assetClass.toLowerCase() === trimmed) return true;
    if (category?.label.toLowerCase() === trimmed) return true;
  }
  return labels.includes(trimmed);
}

export type { SuggestionGroup };
