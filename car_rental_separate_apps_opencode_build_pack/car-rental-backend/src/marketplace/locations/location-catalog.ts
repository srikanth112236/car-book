import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  matchTextScore,
  normalizeLocationText,
  normalizeRawQuery,
  type SuggestionMatch,
  type SuggestionMatchType,
} from './suggestion-matching';
import { allCityAliases, resolveAliasIntent } from './suggestion-intelligence';

export { normalizeLocationText } from './suggestion-matching';

/**
 * Country → state → city location catalog loaded from versioned JSON files.
 * Each city carries its local localities and outskirts so marketplace search
 * can suggest city, local-area and outskirt matches from one deterministic
 * source without calling an external geocoder.
 */
export interface LocationCountry {
  code: string;
  name: string;
  dialCode?: string;
  currency?: string;
  region?: string;
  aliases?: string[];
}

export interface LocationState {
  code: string;
  name: string;
  countryCode: string;
  type: 'state' | 'union_territory' | string;
  capital?: string;
  aliases?: string[];
}

export interface LocationCity {
  id: string;
  name: string;
  stateCode: string;
  countryCode: string;
  tier?: string;
  aliases?: string[];
  localities?: string[];
  outskirts?: string[];
}

export interface EnrichedCity extends LocationCity {
  state: string;
  stateType?: string;
  country: string;
  localities: string[];
  outskirts: string[];
}

export interface LocationSearchResult {
  countries: Array<{
    code: string;
    name: string;
    value: string;
    dialCode?: string;
    currency?: string;
    score?: number;
    matchType?: SuggestionMatchType;
    matchedAlias?: string;
  }>;
  states: Array<{
    code: string;
    name: string;
    value: string;
    type: string;
    country: string;
    countryCode: string;
    cityCount: number;
    score?: number;
    matchType?: SuggestionMatchType;
    matchedAlias?: string;
  }>;
  cities: Array<{
    id: string;
    name: string;
    value: string;
    state: string;
    stateCode: string;
    country: string;
    countryCode: string;
    tier?: string;
    match: 'name' | 'local' | 'outskirt' | 'region';
    matchType?: SuggestionMatchType | 'region';
    matchedAlias?: string;
    score?: number;
    matchedLocalities: string[];
    matchedOutskirts: string[];
  }>;
  localities: Array<{
    name: string;
    value: string;
    city: string;
    cityId: string;
    state: string;
    stateCode: string;
    country: string;
    score?: number;
    matchType?: SuggestionMatchType;
    matchedAlias?: string;
  }>;
  outskirts: Array<{
    name: string;
    value: string;
    city: string;
    cityId: string;
    state: string;
    stateCode: string;
    country: string;
    score?: number;
    matchType?: SuggestionMatchType;
    matchedAlias?: string;
  }>;
}

interface NameListMatchEntry {
  name: string;
  score: number;
  matchType: SuggestionMatchType;
  matchedAlias?: string;
}

interface NameListMatch {
  entries: NameListMatchEntry[];
  names: string[];
  score: number;
  fuzzy: boolean;
}

const DATA_DIR = join(__dirname, 'data');

function loadJson<T>(file: string): T {
  return JSON.parse(readFileSync(join(DATA_DIR, file), 'utf8')) as T;
}

const COUNTRIES: LocationCountry[] = loadJson<LocationCountry[]>('countries.json');
const STATES: LocationState[] = loadJson<LocationState[]>('states.json');
const CITIES: LocationCity[] = loadJson<LocationCity[]>('cities.json');

const countryByCode = new Map(COUNTRIES.map((country) => [country.code.toUpperCase(), country]));
const stateByCode = new Map(STATES.map((state) => [state.code.toUpperCase(), state]));
const TIER_RANK: Record<string, number> = { metro: 0, tier1: 1, tier2: 2, tier3: 3 };

function textMatches(candidate: unknown, needle: string): boolean {
  if (!needle) return false;
  return normalizeLocationText(candidate).includes(needle);
}

function matchNameList(values: string[] | undefined, needle: string): NameListMatch {
  const entries: NameListMatchEntry[] = [];
  for (const value of values ?? []) {
    const match = matchTextScore(value, undefined, needle);
    if (!match) continue;
    entries.push({ name: value, score: match.score, matchType: match.matchType, matchedAlias: match.matchedAlias });
  }
  entries.sort((a, b) => a.score - b.score || a.name.localeCompare(b.name));
  return {
    entries,
    names: entries.map((entry) => entry.name),
    score: entries.length ? Math.min(...entries.map((entry) => entry.score)) : Number.POSITIVE_INFINITY,
    fuzzy: entries.some((entry) => entry.matchType === 'fuzzy'),
  };
}

function resolveCountry(country?: string): LocationCountry | undefined {
  const needle = normalizeLocationText(country);
  if (!needle) return undefined;
  return COUNTRIES.find(
    (entry) =>
      normalizeLocationText(entry.code) === needle ||
      normalizeLocationText(entry.name) === needle ||
      (entry.aliases ?? []).some((alias) => normalizeLocationText(alias) === needle),
  );
}

function resolveState(state?: string): LocationState | undefined {
  const needle = normalizeLocationText(state);
  if (!needle) return undefined;
  return STATES.find(
    (entry) =>
      normalizeLocationText(entry.code) === needle ||
      normalizeLocationText(entry.name) === needle ||
      (entry.aliases ?? []).some((alias) => normalizeLocationText(alias) === needle),
  );
}

export function enrichCity(city: LocationCity): EnrichedCity {
  const state = stateByCode.get(String(city.stateCode || '').toUpperCase());
  const country = countryByCode.get(String(city.countryCode || '').toUpperCase());
  return {
    ...city,
    state: state?.name ?? '',
    stateType: state?.type,
    country: country?.name ?? '',
    localities: city.localities ?? [],
    outskirts: city.outskirts ?? [],
  };
}

export function allLocationCountries(): LocationCountry[] {
  return [...COUNTRIES];
}

export function allLocationStates(): LocationState[] {
  return [...STATES];
}

export function allLocationCities(): EnrichedCity[] {
  return CITIES.map(enrichCity);
}

export function findLocationCity(name: string): EnrichedCity | null {
  const needle = normalizeLocationText(name);
  if (!needle) return null;
  const city = CITIES.find(
    (entry) =>
      normalizeLocationText(entry.name) === needle ||
      normalizeLocationText(entry.id) === needle ||
      (entry.aliases ?? []).some((alias) => normalizeLocationText(alias) === needle),
  );
  return city ? enrichCity(city) : null;
}

/**
 * Resolve state/country query params into the canonical city names in that
 * scope. `restricted` is true when a scope was requested so the caller can
 * fail closed (no city matches) instead of silently dropping the filter.
 */
export function resolveCityScope(scope: { state?: string; country?: string }): {
  cityNames: string[];
  restricted: boolean;
  resolvedState?: LocationState;
  resolvedCountry?: LocationCountry;
} {
  const wantsState = Boolean(String(scope.state ?? '').trim());
  const wantsCountry = Boolean(String(scope.country ?? '').trim());
  if (!wantsState && !wantsCountry) return { cityNames: [], restricted: false };
  const resolvedCountry = wantsCountry ? resolveCountry(scope.country) : undefined;
  const resolvedState = wantsState ? resolveState(scope.state) : undefined;
  if ((wantsState && !resolvedState) || (wantsCountry && !resolvedCountry)) {
    return { cityNames: [], restricted: true, resolvedState, resolvedCountry };
  }
  const cityNames = CITIES.filter((city) => {
    const state = stateByCode.get(String(city.stateCode || '').toUpperCase());
    const countryCode = String(city.countryCode || state?.countryCode || '').toUpperCase();
    if (resolvedState && String(city.stateCode || '').toUpperCase() !== resolvedState.code.toUpperCase()) return false;
    if (resolvedCountry && countryCode !== resolvedCountry.code.toUpperCase()) return false;
    return true;
  }).map((city) => city.name);
  return { cityNames, restricted: true, resolvedState, resolvedCountry };
}

export function searchLocationCatalog(rawQuery: string, limit = 8): LocationSearchResult {
  const raw = String(rawQuery ?? '');
  const normalizedNeedle = normalizeLocationText(raw);
  const rawKey = normalizeRawQuery(raw);
  const empty: LocationSearchResult = { countries: [], states: [], cities: [], localities: [], outskirts: [] };
  if (!normalizedNeedle && !rawKey) return empty;
  const regionalIntent = !normalizedNeedle ? resolveAliasIntent(raw, CITIES) : null;
  let needle = normalizedNeedle;
  if (!needle) {
    if (!regionalIntent?.matchedCity) return empty;
    needle = normalizeLocationText(regionalIntent.matchedCity.name);
  }
  if (!needle) return empty;
  const maxCities = Math.max(1, Math.min(20, limit));
  const maxAreas = Math.max(1, Math.min(20, Math.max(limit, 8)));

  const countryRows = COUNTRIES.map((entry) => {
    const match = matchTextScore(entry.name, [entry.code, ...(entry.aliases ?? [])], needle);
    if (!match) return null;
    return { entry, match };
  })
    .filter(Boolean) as Array<{ entry: LocationCountry; match: SuggestionMatch }>;
  countryRows.sort((a, b) => a.match.score - b.match.score || a.entry.name.localeCompare(b.entry.name));
  const countries = countryRows.slice(0, 4).map(({ entry, match }) => ({
    code: entry.code,
    name: entry.name,
    value: entry.name,
    dialCode: entry.dialCode,
    currency: entry.currency,
    score: Number(match.score.toFixed(2)),
    matchType: match.matchType,
    ...(match.matchedAlias ? { matchedAlias: match.matchedAlias } : {}),
  }));

  const stateRows = STATES.map((state) => {
    const country = countryByCode.get(String(state.countryCode || '').toUpperCase());
    const countryHit =
      Boolean(country) &&
      (textMatches(country!.name, needle) ||
        textMatches(country!.code, needle) ||
        (country!.aliases ?? []).some((alias) => textMatches(alias, needle)));
    const selfMatch = matchTextScore(state.name, state.aliases, needle);
    const codeHit = normalizeLocationText(state.code) === needle;
    const score = Math.min(
      selfMatch?.score ?? Number.POSITIVE_INFINITY,
      codeHit ? 0 : Number.POSITIVE_INFINITY,
      countryHit ? 3 : Number.POSITIVE_INFINITY,
    );
    if (!Number.isFinite(score)) return null;
    const matchType: SuggestionMatchType = selfMatch
      ? selfMatch.matchType
      : codeHit
        ? 'exact'
        : 'includes';
    return {
      state,
      score,
      matchType,
      matchedAlias: selfMatch?.matchedAlias,
      cityCount: CITIES.filter((city) => city.stateCode === state.code).length,
      country: country?.name ?? state.countryCode,
    };
  }).filter(Boolean) as Array<{
    state: LocationState;
    score: number;
    matchType: SuggestionMatchType;
    matchedAlias?: string;
    cityCount: number;
    country: string;
  }>;

  stateRows.sort((a, b) => a.score - b.score || b.cityCount - a.cityCount || a.state.name.localeCompare(b.state.name));
  const matchedStateCodes = new Set(stateRows.slice(0, 5).map((row) => row.state.code));

  const cityRows: Array<LocationSearchResult['cities'][number] & { _score: number; _rank: number }> = [];
  const localities: NonNullable<LocationSearchResult['localities']> = [];
  const outskirts: NonNullable<LocationSearchResult['outskirts']> = [];
  for (const city of CITIES) {
    const state = stateByCode.get(String(city.stateCode || '').toUpperCase());
    const country = countryByCode.get(String(city.countryCode || '').toUpperCase());
    let primaryMatch = matchTextScore(city.name, allCityAliases(city), needle);
    if (
      regionalIntent?.matchedCity &&
      normalizeRawQuery(city.name) === normalizeRawQuery(regionalIntent.matchedCity.name)
    ) {
      primaryMatch = {
        score: 0.2,
        matchType: 'alias',
        matchedAlias: regionalIntent.matchedCity.matchedAlias ?? regionalIntent.matchedCity.name,
        matchedText: rawKey,
      };
    }
    const nameScore = primaryMatch?.score ?? Number.POSITIVE_INFINITY;
    const matchedLocalities = matchNameList(city.localities, needle);
    const matchedOutskirts = matchNameList(city.outskirts, needle);
    const stateHit =
      Boolean(state) &&
      (textMatches(state!.name, needle) ||
        normalizeLocationText(state!.code) === needle ||
        (state!.aliases ?? []).some((alias) => textMatches(alias, needle)) ||
        Boolean(stateByCode.get(city.stateCode) && matchedStateCodes.has(city.stateCode)));
    const countryHit =
      Boolean(country) &&
      (textMatches(country!.name, needle) ||
        normalizeLocationText(country!.code) === needle ||
        (country!.aliases ?? []).some((alias) => textMatches(alias, needle)));
    const areaMatch = matchedLocalities.entries.length > 0 || matchedOutskirts.entries.length > 0;
    const areaFuzzy =
      (matchedLocalities.entries.length > 0 && matchedLocalities.fuzzy) ||
      (matchedOutskirts.entries.length > 0 && matchedOutskirts.fuzzy);
    const regionOnly = !Number.isFinite(nameScore) && !areaMatch && (stateHit || countryHit);
    const areaScore = areaMatch ? (areaFuzzy ? 3.0 : 2.5) : Number.POSITIVE_INFINITY;
    const score = Number.isFinite(nameScore) ? nameScore : areaMatch ? areaScore : regionOnly ? 4 : Number.POSITIVE_INFINITY;
    if (!Number.isFinite(score)) continue;
    const match: LocationSearchResult['cities'][number]['match'] = Number.isFinite(nameScore)
      ? 'name'
      : matchedLocalities.entries.length
        ? 'local'
        : matchedOutskirts.entries.length
          ? 'outskirt'
          : 'region';
    const matchType: SuggestionMatchType | 'region' = primaryMatch?.matchType
      ? primaryMatch.matchType
      : areaMatch
        ? areaFuzzy
          ? 'fuzzy'
          : (matchedLocalities.entries[0]?.matchType ?? matchedOutskirts.entries[0]?.matchType ?? 'includes')
        : 'region';
    cityRows.push({
      id: city.id,
      name: city.name,
      value: city.name,
      state: state?.name ?? '',
      stateCode: state?.code ?? city.stateCode,
      country: country?.name ?? '',
      countryCode: country?.code ?? city.countryCode,
      tier: city.tier,
      match,
      matchType,
      ...(primaryMatch?.matchedAlias ? { matchedAlias: primaryMatch.matchedAlias } : {}),
      score: Number(score.toFixed(2)),
      matchedLocalities: matchedLocalities.names.slice(0, 4),
      matchedOutskirts: matchedOutskirts.names.slice(0, 4),
      _score: score,
      _rank: TIER_RANK[city.tier ?? ''] ?? 9,
    } as any);
    for (const entry of matchedLocalities.entries) {
      localities.push({
        name: entry.name,
        value: entry.name,
        city: city.name,
        cityId: city.id,
        state: state?.name ?? '',
        stateCode: state?.code ?? city.stateCode,
        country: country?.name ?? '',
        score: Number(entry.score.toFixed(2)),
        matchType: entry.matchType,
        ...(entry.matchedAlias ? { matchedAlias: entry.matchedAlias } : {}),
      });
    }
    for (const entry of matchedOutskirts.entries) {
      outskirts.push({
        name: entry.name,
        value: entry.name,
        city: city.name,
        cityId: city.id,
        state: state?.name ?? '',
        stateCode: state?.code ?? city.stateCode,
        country: country?.name ?? '',
        score: Number(entry.score.toFixed(2)),
        matchType: entry.matchType,
        ...(entry.matchedAlias ? { matchedAlias: entry.matchedAlias } : {}),
      });
    }
  }
  cityRows.sort(
    (a, b) =>
      a._score - b._score ||
      Number(b.match === 'name') - Number(a.match === 'name') ||
      a._rank - b._rank ||
      a.name.localeCompare(b.name),
  );

  // Specific city/area matches are returned before broad region rows.
  const specific = cityRows.filter((row) => row._score < 4);
  const region = cityRows.filter((row) => row._score >= 4);
  const limitedCities = [...specific, ...region].slice(0, maxCities).map((row) => {
    const { _score, _rank, ...rest } = row;
    return rest as LocationSearchResult['cities'][number];
  });

  const areaSort = <T extends { name: string; city: string; score?: number }>(a: T, b: T) =>
    (a.score ?? 99) - (b.score ?? 99) || a.name.localeCompare(b.name) || a.city.localeCompare(b.city);
  const uniqueAreas = <T extends { name: string; city: string; score?: number }>(rows: T[]): T[] => {
    const seen = new Set<string>();
    return rows
      .sort(areaSort)
      .filter((row) => {
        const key = `${row.name}|${row.city}`;
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      })
      .slice(0, maxAreas);
  };

  return {
    countries,
    states: stateRows.slice(0, 5).map(({ state, cityCount, country, score, matchType, matchedAlias }) => ({
      code: state.code,
      name: state.name,
      value: state.name,
      type: state.type,
      country,
      countryCode: state.countryCode,
      cityCount,
      score: Number(score.toFixed(2)),
      matchType,
      ...(matchedAlias ? { matchedAlias } : {}),
    })),
    cities: limitedCities,
    localities: uniqueAreas(localities),
    outskirts: uniqueAreas(outskirts),
  };
}

export function locationsCatalog(query: {
  country?: string;
  state?: string;
  q?: string;
  limit?: number;
} = {}) {
  const wantsCountry = Boolean(String(query.country ?? '').trim());
  const wantsState = Boolean(String(query.state ?? '').trim());
  const needle = normalizeLocationText(query.q);
  const country = wantsCountry ? resolveCountry(query.country) : undefined;
  const state = wantsState ? resolveState(query.state) : undefined;

  const countries = COUNTRIES.filter((entry) => {
    if (wantsCountry && (!country || entry.code !== country.code)) return false;
    if (!needle) return true;
    return (
      textMatches(entry.name, needle) ||
      textMatches(entry.code, needle) ||
      (entry.aliases ?? []).some((alias) => textMatches(alias, needle))
    );
  }).map((entry) => ({
    code: entry.code,
    name: entry.name,
    dialCode: entry.dialCode,
    currency: entry.currency,
    region: entry.region,
  }));

  const states = STATES.filter((entry) => {
    if (wantsCountry && (!country || entry.countryCode !== country.code)) return false;
    if (wantsState && (!state || entry.code !== state.code)) return false;
    if (!needle) return true;
    return (
      textMatches(entry.name, needle) ||
      textMatches(entry.code, needle) ||
      (entry.aliases ?? []).some((alias) => textMatches(alias, needle))
    );
  }).map((entry) => {
    const countryMeta = countryByCode.get(entry.countryCode);
    return {
      code: entry.code,
      name: entry.name,
      countryCode: entry.countryCode,
      country: countryMeta?.name ?? entry.countryCode,
      type: entry.type,
      capital: entry.capital,
      aliases: entry.aliases ?? [],
      cityCount: CITIES.filter((city) => city.stateCode === entry.code).length,
    };
  });
  const allCities = CITIES.filter((city) => {
    if (wantsCountry && (!country || city.countryCode !== country.code)) return false;
    if (wantsState && (!state || city.stateCode !== state.code)) return false;
    if (!needle) return true;
    const stateMeta = stateByCode.get(city.stateCode);
    const countryMeta = countryByCode.get(city.countryCode);
    return (
      textMatches(city.name, needle) ||
      (city.aliases ?? []).some((alias) => textMatches(alias, needle)) ||
      (city.localities ?? []).some((area) => textMatches(area, needle)) ||
      (city.outskirts ?? []).some((area) => textMatches(area, needle)) ||
      textMatches(stateMeta?.name, needle) ||
      (stateMeta?.aliases ?? []).some((alias) => textMatches(alias, needle)) ||
      textMatches(countryMeta?.name, needle)
    );
  });

  const cityLimit = Math.max(1, Math.min(500, Number(query.limit) || 500));
  const cities = allCities.slice(0, cityLimit).map(enrichCity);
  const allLocalities = allCities.reduce((sum, city) => sum + (city.localities?.length ?? 0), 0);
  const allOutskirts = allCities.reduce((sum, city) => sum + (city.outskirts?.length ?? 0), 0);

  return {
    countries,
    states,
    cities,
    meta: {
      countries: countries.length,
      states: states.length,
      cities: cities.length,
      localities: allLocalities,
      outskirts: allOutskirts,
      totalCities: CITIES.length,
      totalStates: STATES.length,
    },
    source: 'marketplace-location-catalog',
  };
}
