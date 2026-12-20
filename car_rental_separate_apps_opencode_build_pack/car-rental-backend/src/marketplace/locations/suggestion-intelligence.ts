import {
  matchTextScore,
  normalizeLocationText,
  normalizeRawQuery,
  type SuggestionMatch,
  type SuggestionMatchType,
} from './suggestion-matching';

export interface AliasCity {
  id?: string;
  name: string;
  aliases?: string[];
}

/**
 * Curated regional-script / common aliases supplementing the city JSON aliases
 * (Chunk 1.8). Hindi + major regional scripts where reliable transliterations
 * exist, plus common English synonyms. Never used to fabricate inventory —
 * only to resolve the user's query to the canonical city name used by listings.
 */
export const REGIONAL_CITY_ALIASES: Record<string, string[]> = {
  bengaluru: ['Bangaluru', 'Bengalooru', 'बेंगलुरु', 'बेंगलूर', 'बंगलौर', 'ಬೆಂಗಳೂರು'],
  mumbai: ['Bambai', 'मुंबई', 'मुम्बई', 'बम्बई', 'मुंबय', 'ಮುಂಬೈ', 'মুম্বই'],
  'new delhi': ['दिल्ली', 'नई दिल्ली', 'ਦਿੱਲੀ'],
  delhi: ['दिल्ली', 'नई दिल्ली'],
  hyderabad: ['हैदराबाद', 'హైదరాబాద్', 'హైదరాబాదు'],
  chennai: ['चेन्नई', 'சென்னை'],
  kolkata: ['कोलकाता', 'कलकत्ता', 'কলকাতা'],
  pune: ['पुणे', 'पूना', 'पुणें'],
  ahmedabad: ['अहमदाबाद', 'અમદાવાદ', 'Amdavad'],
  jaipur: ['जयपुर'],
  lucknow: ['लखनऊ'],
  patna: ['पटना'],
  bhopal: ['भोपाल'],
  indore: ['इंदौर'],
  surat: ['सूरत'],
  nagpur: ['नागपुर'],
  kanpur: ['कानपुर'],
  varanasi: ['वाराणसी', 'बनारस', 'Banaras', 'Benares'],
  agra: ['आगरा'],
  amritsar: ['अमृतसर', 'ਅੰਮ੍ਰਿਤਸਰ'],
  ludhiana: ['लुधियाना', 'ਲੁਧਿਆਣਾ'],
  coimbatore: ['कोयंबटूर', 'கோயம்புத்தூர்'],
  madurai: ['मदुरै', 'மதுரை'],
  kochi: ['कोच्चि', 'कोची', 'കൊച്ചി', 'Cochin'],
  guwahati: ['गुवाहाटी', 'গুৱাহাটী', 'Gauhati'],
  bhubaneswar: ['भुवनेश्वर', 'ଭୁବନେଶ୍ୱର'],
  raipur: ['रायपुर'],
  ranchi: ['रांची'],
  dehradun: ['देहरादून'],
  shimla: ['शिमला'],
  srinagar: ['श्रीनगर'],
  jammu: ['जम्मू'],
  panaji: ['पणजी', 'Panjim'],
  visakhapatnam: ['विशाखापत्तनम', 'విశాఖపట్నం', 'Vizag', 'Vizagpatnam', 'Waltair'],
  vijayawada: ['विजयवाड़ा', 'విజయవాడ', 'Bezawada'],
  warangal: ['वारंगल', 'వరంగల్'],
  thiruvananthapuram: ['तिरुवनंतपुरम', 'തിരുവനന്തപുരം', 'Trivandrum', 'Trivendrum'],
  kozhikode: ['कोझिकोड', 'Calicut'],
  mysuru: ['मैसूर', 'ಮೈಸೂರು', 'Mysore'],
  mangaluru: ['मंगलुरु', 'Mangalore'],
  gurugram: ['गुरुग्राम', 'गुड़गांव', 'Gurgaon'],
  noida: ['नोएडा'],
  chandigarh: ['चंडीगढ़', 'ਚੰਡੀਗੜ੍ਹ'],
  prayagraj: ['प्रयागराज', 'इलाहाबाद', 'Allahabad'],
  kanyakumari: ['कन्याकुमारी', 'கன்னியாகுமரி', 'Cape Comorin'],
  puducherry: ['पुदुचेरी', 'पॉन्डिचेरी', 'Pondicherry'],
  tiruchirappalli: ['तिरुचिरापल्ली', 'திருச்சிராப்பள்ளி', 'Trichy', 'Trichinopoly'],
  jodhpur: ['जोधपुर', 'Blue City'],
  udaipur: ['उदयपुर', 'City of Lakes'],
  darjeeling: ['दार्जिलिंग', 'Darjiling'],
  shillong: ['शिलांग'],
  imphal: ['इम्फाल'],
  aizawl: ['आइजोल'],
  kohima: ['कोहिमा'],
  itanagar: ['ईटानगर'],
  gangtok: ['गंगटोक'],
  agartala: ['अगरतला'],
};

/** Extra category synonyms beyond taxonomy aliases (Chunk 1.8). */
export const CATEGORY_EXTRA_SYNONYMS: Record<string, string[]> = {
  car: ['suv', 'suvs', 'sedan', 'sedans', 'hatchback', 'hatchbacks', 'muv', 'taxi', 'cab', 'cabs', 'four wheeler'],
  bike: ['scooter', 'scooters', 'motorcycle', 'motorcycles', 'two wheeler', 'two wheelers', 'bullet'],
  threeWheeler: ['auto', 'autos', 'rickshaw', 'auto rickshaw', 'tuk tuk', 'e rickshaw'],
  tempo: ['tempo traveller', 'traveller', 'van', 'vans', 'minibus', 'minivan'],
  bus: ['coach', 'coaches', 'school bus', 'staff bus', 'tourist bus'],
  truck: ['lorry', 'lorries', 'goods vehicle', 'commercial truck', 'tipper', 'dumper'],
  trailer: ['semi trailer', 'container trailer', 'flatbed trailer', 'low bed trailer'],
  jcb: ['excavator', 'excavators', 'backhoe', 'earthmover', 'digger'],
  crane: ['mobile crane', 'tower crane', 'boom lift', 'cherry picker'],
  equipment: ['machinery', 'construction equipment', 'other equipment', 'tools'],
};

export function supplementalCityAliases(city: AliasCity): string[] {
  const keys = new Set<string>();
  if (city.id) {
    const idKey = normalizeRawQuery(city.id);
    if (idKey) keys.add(idKey);
  }
  const nameKey = normalizeRawQuery(city.name);
  if (nameKey) keys.add(nameKey);
  const out: string[] = [];
  for (const key of keys) {
    const extras = REGIONAL_CITY_ALIASES[key];
    if (extras) out.push(...extras);
  }
  return out;
}

export function allCityAliases(city: AliasCity): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const alias of [...(city.aliases ?? []), ...supplementalCityAliases(city)]) {
    const key = normalizeRawQuery(alias);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push(alias);
  }
  return out;
}

export function categoryAliases(code: string, baseAliases: readonly string[] = []): string[] {
  return [...baseAliases, ...(CATEGORY_EXTRA_SYNONYMS[code] ?? [])];
}

export interface AliasIntentCity {
  id?: string;
  name: string;
  matchType: SuggestionMatchType;
  matchedAlias?: string;
  score: number;
}

export interface AliasIntent {
  rawKey: string;
  normalized: string;
  expandedTerms: string[];
  matchedCity?: AliasIntentCity;
  didYouMean?: string;
}

function rawScriptMatch(aliases: string[], rawKey: string): { score: number; matchType: SuggestionMatchType; matchedAlias: string } | null {
  let best: { score: number; matchType: SuggestionMatchType; matchedAlias: string } | null = null;
  for (const alias of aliases) {
    const aliasKey = normalizeRawQuery(alias);
    if (!aliasKey) continue;
    let score = Infinity;
    let matchType: SuggestionMatchType = 'exact';
    if (aliasKey === rawKey) {
      score = 0.2;
      matchType = 'alias';
    } else if (aliasKey.startsWith(rawKey)) {
      score = 1.2;
      matchType = 'prefix';
    } else if (aliasKey.includes(rawKey)) {
      score = 2.2;
      matchType = 'includes';
    }
    if (score < Infinity && (!best || score < best.score)) best = { score, matchType, matchedAlias: alias };
  }
  return best;
}

/**
 * Resolve a raw suggestion query to a canonical city and its alias-expanded
 * search terms. Handles:
 *  - English aliases already present in the city JSON (`Bangalore` -> Bengaluru)
 *  - supplemental regional-script aliases (`बेंगलुरु` -> Bengaluru)
 *  - single-edit typos against city names and aliases (`bangalre`, `mubmai`)
 */
export function resolveAliasIntent(rawQuery: unknown, cities: AliasCity[]): AliasIntent {
  const rawKey = normalizeRawQuery(rawQuery);
  const normalized = normalizeLocationText(rawQuery);
  if (!rawKey) return { rawKey: '', normalized: '', expandedTerms: [] };
  const hasNonAscii = /[\u0080-\uFFFF]/.test(rawKey);
  let best: { city: AliasCity; match: SuggestionMatch } | null = null;
  for (const city of cities) {
    const aliases = allCityAliases(city);
    let match: SuggestionMatch | null = null;
    if (normalized) match = matchTextScore(city.name, aliases, normalized);
    if (hasNonAscii || !normalized) {
      const regional = rawScriptMatch([city.name, ...aliases], rawKey);
      if (regional) {
        // Regional-script script match should win when no ASCII normalised text exists
        // or when it is more specific than a fuzzy Latin candidate.
        const regionalMatch: SuggestionMatch = {
          score: regional.score,
          matchType: regional.matchType,
          matchedAlias: regional.matchedAlias,
          matchedText: regional.matchedAlias,
        };
        if (!match || regionalMatch.score < match.score) match = regionalMatch;
      }
    }
    if (!match) continue;
    if (!best || match.score < best.match.score || (match.score === best.match.score && city.name.localeCompare(best.city.name) < 0)) {
      best = { city, match };
    }
  }
  if (!best) return { rawKey, normalized, expandedTerms: normalized ? [normalized] : [] };
  const terms = new Set<string>();
  if (normalized) terms.add(normalized);
  for (const value of [
    best.city.name,
    best.city.id,
    ...(best.city.aliases ?? []),
    ...supplementalCityAliases(best.city),
  ]) {
    if (!value) continue;
    const term = normalizeLocationText(value);
    if (term) terms.add(term);
  }
  const canonicalKey = normalizeRawQuery(best.city.name);
  const canonicalNormalized = normalizeLocationText(best.city.name);
  const exactCanonical = rawKey === canonicalKey || normalized === canonicalNormalized;
  const matchedAlias =
    best.match.matchType === 'alias' || best.match.matchType === 'fuzzy' || best.match.matchType === 'prefix' || best.match.matchType === 'includes'
      ? best.match.matchedAlias
      : undefined;
  return {
    rawKey,
    normalized,
    expandedTerms: [...terms],
    matchedCity: {
      id: best.city.id,
      name: best.city.name,
      matchType: best.match.matchType,
      matchedAlias,
      score: best.match.score,
    },
    didYouMean: exactCanonical ? undefined : best.city.name,
  };
}
