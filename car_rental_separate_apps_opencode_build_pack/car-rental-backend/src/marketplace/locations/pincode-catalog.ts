import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { allLocationCities, normalizeLocationText } from './location-catalog';
import { damerauLevenshtein } from './suggestion-matching';
import { resolveAliasIntent } from './suggestion-intelligence';

/**
 * Complete India PIN directory (19,586 delivery PIN codes generated from the
 * public India Post all-India directory). Every record maps a 6-digit pincode
 * to state/district/city, postal area type (urban / semi-urban / rural) and
 * the cleaned post-office places served by that PIN.
 */
export type PostalAreaType = 'urban' | 'semi-urban' | 'rural';

export interface PincodeRecord {
  pincode: string;
  state: string;
  stateCode: string;
  district: string;
  districts: string[];
  city: string;
  cityId: string | null;
  areaType: PostalAreaType | string;
  places: string[];
  officeTypes?: string[];
  delivery?: boolean;
}

interface PincodeDataFile {
  source: string;
  generatedAt: string;
  count: number;
  areaTypeCounts: Record<string, number>;
  pincodes: Record<string, PincodeRecord>;
}

export interface PincodeSearchRow {
  pincode: string;
  label: string;
  value: string;
  state: string;
  stateCode: string;
  district: string;
  city: string;
  cityId: string | null;
  areaType: string;
  places: string[];
  hint: string;
  /** Ranking metadata (Chunk 1.8); additive for suggestions intelligence. */
  score?: number;
  matchType?: string;
  matchNote?: string;
}

const DATA_DIR = join(__dirname, 'data');
const DATA: PincodeDataFile = JSON.parse(readFileSync(join(DATA_DIR, 'pincodes.json'), 'utf8'));
const RECORDS: PincodeRecord[] = Object.values(DATA.pincodes);
const RECORD_BY_PIN = new Map(RECORDS.map((record) => [record.pincode, record]));
const SEARCH_ROWS = RECORDS.map((record) => ({
  record,
  pincode: record.pincode,
  city: normalizeLocationText(record.city),
  district: normalizeLocationText(record.district),
  districts: (record.districts ?? []).map((d) => normalizeLocationText(d)),
  state: normalizeLocationText(record.state),
  stateCode: normalizeLocationText(record.stateCode),
  places: (record.places ?? []).map((place) => normalizeLocationText(place)),
  text: normalizeLocationText(
    [
      record.pincode,
      record.city,
      record.district,
      ...(record.districts ?? []),
      record.state,
      record.stateCode,
      ...(record.places ?? []),
    ].join(' '),
  ),
}));

const POPULAR_PINCODES = [
  '500081',
  '500001',
  '560001',
  '400001',
  '110001',
  '600001',
  '700001',
  '411001',
  '380001',
  '122001',
];

const AREA_LABEL: Record<string, string> = {
  urban: 'Urban',
  'semi-urban': 'Semi-urban',
  rural: 'Rural',
};

export function areaTypeLabel(value: string): string {
  return AREA_LABEL[String(value || '').toLowerCase()] || String(value || '');
}

function rowFor(
  record: PincodeRecord,
  matchedPlaces?: string[],
  extras?: { score?: number; matchType?: string; matchNote?: string },
): PincodeSearchRow {
  const places = (matchedPlaces?.length ? matchedPlaces : record.places ?? []).slice(0, 6);
  return {
    pincode: record.pincode,
    label: record.pincode,
    value: record.pincode,
    state: record.state,
    stateCode: record.stateCode,
    district: record.district,
    city: record.city,
    cityId: record.cityId,
    areaType: record.areaType,
    places,
    hint: `${record.city}, ${record.state} · ${areaTypeLabel(record.areaType)}`,
    ...(extras?.score !== undefined ? { score: extras.score } : {}),
    ...(extras?.matchType ? { matchType: extras.matchType } : {}),
    ...(extras?.matchNote ? { matchNote: extras.matchNote } : {}),
  };
}

export function pincodeCatalogMeta() {
  const states = new Set(RECORDS.map((record) => record.stateCode).filter(Boolean));
  const districts = new Set(RECORDS.map((record) => `${record.stateCode}:${record.district}`));
  return {
    totalPincodes: RECORDS.length,
    states: states.size,
    districts: districts.size,
    areaTypeCounts: DATA.areaTypeCounts,
    generatedAt: DATA.generatedAt,
    source: DATA.source,
  };
}

export function lookupPincode(pin: string): PincodeRecord | null {
  const clean = String(pin ?? '').trim();
  if (!/^\d{6}$/.test(clean)) return null;
  return RECORD_BY_PIN.get(clean) ?? null;
}

/**
 * Resolve the city/district/place candidates a selected pincode should match
 * against seller listing locations. Listings explicitly tagged with the same
 * pincode also match in the catalog filter.
 */
export function resolvePincodeScope(pin: string): {
  record: PincodeRecord;
  cityCandidates: string[];
  placeCandidates: string[];
} | null {
  const record = lookupPincode(pin);
  if (!record) return null;
  const unique = (values: string[]) => {
    const seen = new Set<string>();
    return values.filter((value) => {
      const norm = normalizeLocationText(value);
      if (!norm || norm === 'na' || norm === 'unknown' || seen.has(norm)) return false;
      seen.add(norm);
      return true;
    });
  };
  return {
    record,
    cityCandidates: unique([record.city, record.district, ...(record.districts ?? [])]),
    placeCandidates: unique(record.places ?? []),
  };
}

export function popularPincodeHighlights(): PincodeSearchRow[] {
  return POPULAR_PINCODES.map((pin) => RECORD_BY_PIN.get(pin))
    .filter(Boolean)
    .map((record) => rowFor(record as PincodeRecord));
}

interface FuzzyPlaceEntry {
  key: string;
  original: string;
  rowIndex: number;
  placeIndex: number;
  length: number;
}

interface PincodeFuzzyIndex {
  firstTwo: Map<string, FuzzyPlaceEntry[]>;
  lastThree: Map<string, FuzzyPlaceEntry[]>;
  shortKeys: FuzzyPlaceEntry[];
  districts: Array<{ key: string; original: string; rowIndexes: number[] }>;
}

let fuzzyIndexCache: PincodeFuzzyIndex | null = null;

/**
 * Lazy fuzzy index for the 19,586-PIN directory (Chunk 1.8). Any string within
 * one OSA edit of a length >=3 query shares either its first two characters
 * (edit outside the prefix) or its last three characters (edit inside the
 * prefix, where the suffix is unchanged). Bucketing by those two keys avoids
 * scanning 131k unique post-office names on typo queries while preserving
 * single-edit recall for places/districts.
 */
function getFuzzyIndex(): PincodeFuzzyIndex {
  if (fuzzyIndexCache) return fuzzyIndexCache;
  const firstTwo = new Map<string, FuzzyPlaceEntry[]>();
  const lastThree = new Map<string, FuzzyPlaceEntry[]>();
  const shortKeys: FuzzyPlaceEntry[] = [];
  const districtMap = new Map<string, { original: string; rowIndexes: number[] }>();
  const pushBucket = (map: Map<string, FuzzyPlaceEntry[]>, key: string, entry: FuzzyPlaceEntry) => {
    const list = map.get(key);
    if (list) list.push(entry);
    else map.set(key, [entry]);
  };
  for (let rowIndex = 0; rowIndex < SEARCH_ROWS.length; rowIndex += 1) {
    const row = SEARCH_ROWS[rowIndex];
    const originals = row.record.places ?? [];
    for (let placeIndex = 0; placeIndex < row.places.length; placeIndex += 1) {
      const key = row.places[placeIndex];
      if (!key || key.length < 2) continue;
      const entry: FuzzyPlaceEntry = {
        key,
        original: originals[placeIndex] ?? key,
        rowIndex,
        placeIndex,
        length: key.length,
      };
      pushBucket(firstTwo, key.slice(0, 2), entry);
      if (key.length >= 3) pushBucket(lastThree, key.slice(-3), entry);
      else shortKeys.push(entry);
    }
    const rawDistricts = [row.record.district, ...(row.record.districts ?? [])];
    const seenDistricts = new Set<string>();
    for (const rawDistrict of rawDistricts) {
      const key = normalizeLocationText(rawDistrict);
      if (!key || key.length < 2 || seenDistricts.has(key)) continue;
      seenDistricts.add(key);
      const existing = districtMap.get(key);
      if (existing) existing.rowIndexes.push(rowIndex);
      else districtMap.set(key, { original: rawDistrict, rowIndexes: [rowIndex] });
    }
  }
  fuzzyIndexCache = {
    firstTwo,
    lastThree,
    shortKeys,
    districts: [...districtMap.entries()].map(([key, value]) => ({
      key,
      original: value.original,
      rowIndexes: value.rowIndexes,
    })),
  };
  return fuzzyIndexCache;
}

interface ScoredPinMatch {
  rowIndex: number;
  score: number;
  field: 'city' | 'district' | 'state' | 'place';
  fuzzy: boolean;
  matchedPlaces: Set<string>;
  cityScore: number;
}

const pincodeTextCache = new Map<string, PincodeSearchRow[]>();

export function searchPincodeCatalog(rawQuery: string, limit = 8): PincodeSearchRow[] {
  const raw = String(rawQuery ?? '').trim().slice(0, 80);
  if (!raw) return [];
  const max = Math.max(1, Math.min(30, limit));
  const digits = /^\d+$/.test(raw);

  if (digits) {
    const exact = RECORD_BY_PIN.get(raw);
    const prefix: PincodeRecord[] = [];
    for (const record of RECORDS) {
      if (record.pincode === raw) continue;
      if (record.pincode.startsWith(raw)) prefix.push(record);
    }
    prefix.sort((a, b) => a.pincode.localeCompare(b.pincode));
    const rows: PincodeSearchRow[] = [];
    if (exact) rows.push(rowFor(exact));
    for (const record of prefix) {
      if (rows.length >= max) break;
      rows.push(rowFor(record));
    }
    return rows;
  }

  const cacheKey = `${raw.toLowerCase()}|${max}`;
  const cached = pincodeTextCache.get(cacheKey);
  if (cached) return cached;

  const needle = normalizeLocationText(raw);
  const intent = resolveAliasIntent(raw, allLocationCities());
  const terms = new Map<string, number>();
  if (needle) terms.set(needle, 0);
  for (const term of intent.expandedTerms) {
    if (term && !terms.has(term)) terms.set(term, 1);
  }
  if (terms.size === 0) return [];
  const termList = [...terms.entries()].map(([term, weight]) => ({ term, weight }));

  const scored = new Map<number, ScoredPinMatch>();
  const exactField = (value: string, queryTerm: string) =>
    value === queryTerm ? 0 : value.startsWith(queryTerm) ? 1 : value.includes(queryTerm) ? 2 : Infinity;

  for (let rowIndex = 0; rowIndex < SEARCH_ROWS.length; rowIndex += 1) {
    const entry = SEARCH_ROWS[rowIndex];
    // Cheap necessary-condition prefilter over the precomputed normalised text.
    let maybeMatch = false;
    for (const { term } of termList) {
      if (entry.text.includes(term)) {
        maybeMatch = true;
        break;
      }
    }
    if (!maybeMatch) continue;
    let best: ScoredPinMatch | null = null;
    for (const { term, weight } of termList) {
      const cityScore = exactField(entry.city, term);
      const districtScore = Math.min(exactField(entry.district, term), ...entry.districts.map((d) => exactField(d, term)));
      const stateScore = Math.min(exactField(entry.state, term), exactField(entry.stateCode, term));
      let placeScore = Infinity;
      let matchedPlaces: string[] = [];
      for (let i = 0; i < entry.places.length; i += 1) {
        const s = exactField(entry.places[i], term);
        if (s < placeScore) {
          placeScore = s;
          matchedPlaces = [entry.record.places?.[i] ?? entry.places[i]];
        } else if (s === placeScore && s < Infinity) {
          matchedPlaces.push(entry.record.places?.[i] ?? entry.places[i]);
        }
      }
      const bestFieldScore = Math.min(cityScore, districtScore, stateScore, placeScore);
      if (!Number.isFinite(bestFieldScore)) continue;
      const field: ScoredPinMatch['field'] =
        cityScore === bestFieldScore ? 'city'
          : districtScore === bestFieldScore ? 'district'
            : placeScore === bestFieldScore ? 'place'
              : 'state';
      const typeBonus = cityScore < Infinity ? 0 : districtScore < Infinity ? 0.5 : placeScore < Infinity ? 0.75 : 1.5;
      const total = bestFieldScore + typeBonus + weight;
      if (!best || total < best.score) {
        best = {
          rowIndex,
          score: total,
          field,
          fuzzy: false,
          matchedPlaces: placeScore === bestFieldScore ? new Set(matchedPlaces) : new Set(),
          cityScore,
        };
      }
    }
    if (best) scored.set(rowIndex, best);
  }

  const strongestExact = [...scored.values()].reduce((min, item) => Math.min(min, item.score), Infinity);
  if (strongestExact > 2.5 && needle.length >= 3) {
    const index = getFuzzyIndex();
    const candidates = new Map<FuzzyPlaceEntry, true>();
    for (const entry of index.firstTwo.get(needle.slice(0, 2)) ?? []) candidates.set(entry, true);
    if (needle.length >= 3) {
      for (const entry of index.lastThree.get(needle.slice(-3)) ?? []) candidates.set(entry, true);
    }
    if (needle.length <= 4) {
      for (const entry of index.shortKeys) candidates.set(entry, true);
    }
    const addFuzzy = (rowIndex: number, score: number, field: ScoredPinMatch['field'], matchedPlace?: string) => {
      const existing = scored.get(rowIndex);
      if (!existing || score < existing.score) {
        scored.set(rowIndex, {
          rowIndex,
          score,
          field,
          fuzzy: true,
          matchedPlaces: new Set(matchedPlace ? [matchedPlace] : []),
          cityScore: existing?.cityScore ?? Infinity,
        });
      } else if (matchedPlace && Math.abs(score - existing.score) < 0.001) {
        existing.matchedPlaces.add(matchedPlace);
      }
    };
    for (const entry of candidates.keys()) {
      if (entry.key === needle || Math.abs(entry.length - needle.length) > 1) continue;
      const distance = damerauLevenshtein(needle, entry.key, 1);
      if (distance <= 1) addFuzzy(entry.rowIndex, 3.2 + distance * 0.1, 'place', entry.original);
    }
    for (const district of index.districts) {
      if (district.key === needle || Math.abs(district.key.length - needle.length) > 1) continue;
      const distance = damerauLevenshtein(needle, district.key, 1);
      if (distance <= 1) {
        for (const rowIndex of district.rowIndexes) addFuzzy(rowIndex, 3.1 + distance * 0.1, 'district');
      }
    }
  }

  const aliasNote =
    intent.matchedCity?.matchedAlias &&
    (intent.matchedCity.matchType === 'alias' ||
      intent.matchedCity.matchType === 'prefix' ||
      intent.matchedCity.matchType === 'includes' ||
      intent.matchedCity.matchType === 'fuzzy')
      ? intent.matchedCity.matchedAlias
      : undefined;
  const sorted = [...scored.values()].sort(
    (a, b) =>
      a.score - b.score ||
      Number(b.field === 'city') - Number(a.field === 'city') ||
      Number(b.fuzzy) - Number(a.fuzzy) ||
      Number(SEARCH_ROWS[a.rowIndex].record.areaType === 'urban') -
        Number(SEARCH_ROWS[b.rowIndex].record.areaType === 'urban') ||
      SEARCH_ROWS[a.rowIndex].record.pincode.localeCompare(SEARCH_ROWS[b.rowIndex].record.pincode),
  );
  const rows = sorted.slice(0, max).map((item) => {
    const record = SEARCH_ROWS[item.rowIndex].record;
    const matchedPlaces = [...item.matchedPlaces];
    const placeMatched = item.field === 'place' || item.fuzzy;
    const matchNote = placeMatched && matchedPlaces.length
      ? `Post office: ${matchedPlaces.slice(0, 2).join(', ')}`
      : item.field === 'city' && aliasNote
        ? `Matched: ${aliasNote}`
        : undefined;
    const matchType = item.fuzzy
      ? 'fuzzy'
      : item.field === 'city' && aliasNote
        ? intent.matchedCity?.matchType === 'fuzzy'
          ? 'fuzzy'
          : 'alias'
        : 'exact';
    return rowFor(record, matchedPlaces.length ? matchedPlaces : undefined, {
      score: Number(item.score.toFixed(2)),
      matchType,
      matchNote,
    });
  });
  if (pincodeTextCache.size >= 400) pincodeTextCache.clear();
  pincodeTextCache.set(cacheKey, rows);
  return rows;
}

export function pincodesCatalog(query: {
  q?: string;
  state?: string;
  district?: string;
  areaType?: string;
  limit?: number;
  page?: number;
} = {}) {
  const qRaw = String(query.q ?? '').trim();
  const q = normalizeLocationText(qRaw);
  const digits = /^\d+$/.test(qRaw);
  const stateNeedle = normalizeLocationText(query.state);
  const districtNeedle = normalizeLocationText(query.district);
  const areaType = String(query.areaType ?? '').trim().toLowerCase();
  const limit = Math.max(1, Math.min(100, Number(query.limit) || 50));
  const page = Math.max(1, Number(query.page) || 1);

  const filtered = RECORDS.filter((record) => {
    if (areaType && String(record.areaType).toLowerCase() !== areaType) return false;
    if (stateNeedle) {
      const stateMatch =
        normalizeLocationText(record.stateCode) === stateNeedle || normalizeLocationText(record.state).includes(stateNeedle);
      if (!stateMatch) return false;
    }
    if (districtNeedle) {
      const districtHit = [record.district, ...(record.districts ?? [])].some((d) =>
        normalizeLocationText(d).includes(districtNeedle),
      );
      if (!districtHit) return false;
    }
    if (qRaw) {
      if (digits) return record.pincode.startsWith(qRaw);
      return normalizeLocationText(
        [record.city, record.district, ...(record.districts ?? []), record.state, ...(record.places ?? [])].join(' '),
      ).includes(q);
    }
    return true;
  });

  if (digits) {
    filtered.sort((a, b) => {
      const aExact = a.pincode === qRaw ? 0 : 1;
      const bExact = b.pincode === qRaw ? 0 : 1;
      return aExact - bExact || a.pincode.localeCompare(b.pincode);
    });
  } else if (q) {
    filtered.sort((a, b) => {
      const aStart = normalizeLocationText(a.city).startsWith(q) || normalizeLocationText(a.pincode).startsWith(q) ? 0 : 1;
      const bStart = normalizeLocationText(b.city).startsWith(q) || normalizeLocationText(b.pincode).startsWith(q) ? 0 : 1;
      return aStart - bStart || a.pincode.localeCompare(b.pincode);
    });
  } else {
    filtered.sort((a, b) => a.pincode.localeCompare(b.pincode));
  }

  const start = (page - 1) * limit;
  return {
    rows: filtered.slice(start, start + limit).map((record) => rowFor(record)),
    total: filtered.length,
    page,
    limit,
    meta: pincodeCatalogMeta(),
  };
}
