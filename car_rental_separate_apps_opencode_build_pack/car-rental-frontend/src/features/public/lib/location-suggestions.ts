import type { SuggestionGroup } from '../types/marketplace';

export interface UiSuggestionGroup {
  kind: string;
  label: string;
  items: SuggestionGroup[];
}

export interface PincodeSuggestionRow {
  pincode: string;
  city?: string;
  state?: string;
  stateCode?: string;
  district?: string;
  areaType?: string;
  places?: string[];
  hint?: string;
  matchType?: string;
  matchNote?: string;
  score?: number;
}

export interface LocationCatalogResponse {
  countries?: Array<{ code: string; name: string; dialCode?: string; currency?: string }>;
  states?: Array<{ code: string; name: string; type?: string; country?: string; cityCount?: number }>;
  cities?: Array<{
    id?: string;
    name: string;
    state?: string;
    stateCode?: string;
    country?: string;
    countryCode?: string;
  }>;
  popularPincodes?: PincodeSuggestionRow[];
}

export const AREA_TYPE_LABEL: Record<string, string> = {
  urban: 'Urban',
  'semi-urban': 'Semi-urban',
  rural: 'Rural',
};

function pincodeHint(row: PincodeSuggestionRow): string {
  const base =
    row.hint ||
    [
      [row.city, row.state].filter(Boolean).join(', '),
      AREA_TYPE_LABEL[String(row.areaType || '').toLowerCase()] || row.areaType,
    ]
      .filter(Boolean)
      .join(' · ');
  return row.matchNote ? `${base} · ${row.matchNote}` : base;
}

function cityHint(city: any, base: string): string {
  const alias = city.matchedAlias ? String(city.matchedAlias) : '';
  if (!alias || alias.toLowerCase() === String(city.name || '').toLowerCase()) return base;
  if (city.matchType === 'fuzzy') return `Matched "${alias}" · ${base}`;
  if (['alias', 'prefix', 'includes'].includes(String(city.matchType || ''))) {
    return `Also "${alias}" · ${base}`;
  }
  return base;
}

function toPincodeSuggestion(row: PincodeSuggestionRow): SuggestionGroup {
  return {
    kind: 'pincode',
    label: row.pincode,
    value: row.pincode,
    hint: pincodeHint(row),
    pincode: row.pincode,
    city: row.city,
    state: row.state,
    district: row.district,
    areaType: row.areaType,
    matchType: row.matchType,
    matchNote: row.matchNote,
    score: row.score,
  };
}

/**
 * Maps the public suggest payload into grouped combobox rows. Every geography
 * level from the location JSON catalog is surfaced: country, state, city,
 * local localities and outskirts, while live listing matches stay additive.
 */
export function buildLiveSuggestionGroups(suggestions: any): UiSuggestionGroup[] {
  if (!suggestions) return [];
  const groups: UiSuggestionGroup[] = [];

  const countries = (suggestions.countries ?? []).map((country: any) => ({
    kind: 'country' as const,
    label: country.name,
    value: country.value ?? country.name,
    hint: [country.dialCode, country.currency].filter(Boolean).join(' · '),
    country: country.name,
  }));
  if (countries.length) groups.push({ kind: 'country', label: 'Countries', items: countries });

  const states = (suggestions.states ?? []).map((state: any) => ({
    kind: 'state' as const,
    label: state.name,
    value: state.value ?? state.name,
    hint: [state.country, state.cityCount ? `${state.cityCount} cities` : ''].filter(Boolean).join(' · '),
    state: state.name,
    country: state.country,
  }));
  if (states.length) groups.push({ kind: 'state', label: 'States & UTs', items: states });

  const cities = (suggestions.cities ?? []).map((city: any) => ({
    kind: 'city' as const,
    label: city.name,
    value: city.value ?? city.name,
    hint: cityHint(city, [city.state, city.country].filter(Boolean).join(', ')),
    city: city.name,
    state: city.state,
    country: city.country,
    matchType: city.matchType,
    score: city.score,
  }));
  if (cities.length) groups.push({ kind: 'city', label: 'Cities', items: cities });

  const pincodes = (suggestions.pincodes ?? []).map((row: PincodeSuggestionRow) => toPincodeSuggestion(row));
  if (pincodes.length) groups.push({ kind: 'pincode', label: 'Pincodes & post offices', items: pincodes });

  const localities = (suggestions.localities ?? []).map((area: any) => ({
    kind: 'locality' as const,
    label: area.name,
    value: area.value ?? area.name,
    hint: `Local area · ${[area.city, area.state].filter(Boolean).join(', ')}`,
    city: area.city,
    state: area.state,
    country: area.country,
  }));
  if (localities.length) groups.push({ kind: 'locality', label: 'Local areas', items: localities });

  const outskirts = (suggestions.outskirts ?? []).map((area: any) => ({
    kind: 'outskirt' as const,
    label: area.name,
    value: area.value ?? area.name,
    hint: `Outskirts · ${[area.city, area.state].filter(Boolean).join(', ')}`,
    city: area.city,
    state: area.state,
    country: area.country,
  }));
  if (outskirts.length) groups.push({ kind: 'outskirt', label: 'Outskirts', items: outskirts });

  const vehicles = (suggestions.vehicles ?? []).map((vehicle: any) => ({
    kind: 'vehicle' as const,
    label: vehicle.title,
    value: vehicle.title,
    hint: [vehicle.matchType === 'fuzzy' ? 'Typo match' : '', vehicle.assetClass, vehicle.city].filter(Boolean).join(' · '),
    matchType: vehicle.matchType,
    matchedText: vehicle.matchedText,
    score: vehicle.score,
  }));
  if (vehicles.length) groups.push({ kind: 'vehicle', label: 'Vehicles', items: vehicles });

  const categories = (suggestions.categories ?? []).map((category: any) => ({
    kind: 'category' as const,
    label: category.label,
    value: category.code,
    hint: category.matchType === 'fuzzy'
      ? 'Typo match'
      : category.matchedAlias
        ? `Also: ${category.matchedAlias}`
        : undefined,
    matchType: category.matchType,
    matchedAlias: category.matchedAlias,
    score: category.score,
  }));
  if (categories.length) groups.push({ kind: 'category', label: 'Categories', items: categories });

  // Legacy flat places not already represented as structured city rows.
  const structuredNames = new Set([
    ...cities.map((item: SuggestionGroup) => item.label.toLowerCase()),
    ...pincodes.map((item: SuggestionGroup) => item.label.toLowerCase()),
    ...localities.map((item: SuggestionGroup) => item.label.toLowerCase()),
    ...outskirts.map((item: SuggestionGroup) => item.label.toLowerCase()),
  ]);
  const places = (suggestions.places ?? [])
    .filter((place: string) => place && !structuredNames.has(String(place).toLowerCase()))
    .map((place: string) => ({ kind: 'place' as const, label: place, value: place }));
  if (places.length) groups.push({ kind: 'place', label: 'Places', items: places });

  return groups;
}

/** Only geography rows — used by From / To trip-mode comboboxes. */
export function buildLocationSuggestionGroups(suggestions: any): UiSuggestionGroup[] {
  return buildLiveSuggestionGroups(suggestions).filter((group) =>
    ['country', 'state', 'city', 'pincode', 'locality', 'outskirt', 'place'].includes(group.kind),
  );
}

/** Popular PIN codes for the empty-search spotlight. */
export function buildPincodeSpotlight(locations: LocationCatalogResponse | null | undefined): SuggestionGroup[] {
  return (locations?.popularPincodes ?? []).slice(0, 6).map((row) => toPincodeSuggestion(row));
}

/** Spotlights states with live inventory first using the location JSON catalog. */
export function buildStateSpotlight(
  locations: LocationCatalogResponse | null | undefined,
  liveCities: string[],
): SuggestionGroup[] {
  if (!locations?.states?.length) return [];
  const liveSet = new Set(liveCities.map((city) => city.toLowerCase()));
  const cityRows = locations.cities ?? [];
  const counts = new Map<string, number>();
  for (const city of cityRows) {
    if (!city.state) continue;
    if (liveCities.length > 0 && !liveSet.has(city.name.toLowerCase())) continue;
    counts.set(city.state, (counts.get(city.state) ?? 0) + 1);
  }
  const ordered = [...locations.states].sort((a, b) => {
    const liveA = counts.get(a.name) ?? 0;
    const liveB = counts.get(b.name) ?? 0;
    return Number(liveB > 0) - Number(liveA > 0) || liveB - liveA || a.name.localeCompare(b.name);
  });
  return ordered.slice(0, 4).map((state) => ({
    kind: 'state' as const,
    label: state.name,
    value: state.name,
    hint: counts.get(state.name)
      ? `${counts.get(state.name)} ${counts.get(state.name) === 1 ? 'city' : 'cities'}`
      : state.country,
    state: state.name,
  }));
}
