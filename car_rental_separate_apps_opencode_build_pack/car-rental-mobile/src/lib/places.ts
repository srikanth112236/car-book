import * as Location from 'expo-location';
import * as SecureStore from 'expo-secure-store';
import { api } from '../api/client';
import { NEARBY_515122_PLACES } from '../data/nearby515122Places';
import {
  autocompletePlaces,
  getPlaceDetails,
  reverseGeocode,
  type PlaceSuggestion as ProviderPlaceSuggestion,
} from '../services/mapsProvider';

export type PlacePoint = {
  lat: number;
  lng: number;
  label: string;
  subtitle?: string;
};

export type PlaceSuggestion = ProviderPlaceSuggestion;

const RECENT_KEY = 'wh_recent_places_v1';
const MAX_RECENTS = 6;
const REQUEST_TIMEOUT_MS = 4000;

let memoryRecents: PlaceSuggestion[] = [];
const searchCache = new Map<string, PlaceSuggestion[]>();

export function haversineKm(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number,
): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const R = 6371;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) *
      Math.cos(toRad(lat2)) *
      Math.sin(dLng / 2) *
      Math.sin(dLng / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
}

export function formatDistanceKm(km?: number): string {
  if (typeof km !== 'number' || !Number.isFinite(km)) return '';
  if (km < 1) return `${Math.max(50, Math.round(km * 1000))} m`;
  return `${km < 10 ? km.toFixed(1) : Math.round(km)} km`;
}

async function fetchJsonWithTimeout<T>(
  url: string,
  externalSignal?: AbortSignal,
  timeoutMs: number = REQUEST_TIMEOUT_MS,
): Promise<T | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const onExternalAbort = () => controller.abort();
  if (externalSignal) {
    if (externalSignal.aborted) {
      clearTimeout(timer);
      return null;
    }
    externalSignal.addEventListener('abort', onExternalAbort, { once: true });
  }
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: { Accept: 'application/json' },
    });
    if (!res.ok) return null;
    return (await res.json()) as T;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
    if (externalSignal) {
      externalSignal.removeEventListener('abort', onExternalAbort);
    }
  }
}

type ArcGisCandidate = {
  address?: string;
  location?: { x?: number; y?: number };
  attributes?: {
    PlaceName?: string;
    City?: string;
    Subregion?: string;
    Region?: string;
    Postal?: string;
    ShortLabel?: string;
  };
};

type PhotonFeature = {
  geometry?: { coordinates?: [number, number] };
  properties?: {
    osm_id?: number;
    name?: string;
    street?: string;
    locality?: string;
    district?: string;
    city?: string;
    state?: string;
    postcode?: string;
    countrycode?: string;
  };
};

/**
 * Fast, reliable real-time place autocomplete (up to 10 results):
 * 1. In-memory cache (0ms)
 * 2. ArcGIS World GeocodeServer (~600-800ms, India-scoped, GPS-biased, no API key)
 * 3. Photon Komoot API fallback (3s timeout)
 * 4. Backend /public/marketplace/pincodes `rows` fallback
 */
export async function searchPlacesLive(
  query: string,
  options: {
    nearLat?: number;
    nearLng?: number;
    signal?: AbortSignal;
    limit?: number;
    sessionToken?: string;
  } = {},
): Promise<PlaceSuggestion[]> {
  const trimmed = query.trim();
  const limit = Math.min(10, Math.max(1, options.limit ?? 10));
  if (trimmed.length < 2) return [];

  const nearLat = options.nearLat;
  const nearLng = options.nearLng;
  const hasBias = typeof nearLat === 'number' && typeof nearLng === 'number';
  const cacheKey = `${trimmed.toLowerCase()}|${hasBias ? `${nearLat.toFixed(2)},${nearLng.toFixed(2)}` : 'in'}|${limit}`;
  const cached = searchCache.get(cacheKey);
  if (cached) {
    console.log(`[MAP_SEARCH] CACHE_HIT q="${trimmed}" count=${cached.length}`);
    return cached;
  }

  const startedAt = Date.now();
  console.log(`[MAP_SEARCH] START q="${trimmed}" bias=${hasBias ? `${nearLat.toFixed(4)},${nearLng.toFixed(4)}` : 'none'}`);

  // Instant 0ms match against 112 curated nearby places around 515122 (50 km radius)
  const qLower = trimmed.toLowerCase();
  const localMatches: PlaceSuggestion[] = NEARBY_515122_PLACES.filter(
    (p) => p.title.toLowerCase().includes(qLower) || p.subtitle.toLowerCase().includes(qLower),
  )
    .map((p) => ({
      ...p,
      distanceKm: hasBias ? haversineKm(nearLat, nearLng, p.lat, p.lng) : undefined,
    }))
    .sort((a, b) => {
      const aStarts = a.title.toLowerCase().startsWith(qLower) ? 0 : 1;
      const bStarts = b.title.toLowerCase().startsWith(qLower) ? 0 : 1;
      if (aStarts !== bStarts) return aStarts - bStarts;
      return (a.distanceKm ?? 999) - (b.distanceKm ?? 999);
    })
    .slice(0, limit);

  if (localMatches.length >= limit) {
    searchCache.set(cacheKey, localMatches);
    return localMatches;
  }

  // 0) Unified provider adapter (Geoapify in dev, Google Places New in prod).
  try {
    const adapterRows = await autocompletePlaces(trimmed, 'in', {
      nearLat,
      nearLng,
      limit,
      signal: options.signal,
      sessionToken: options.sessionToken,
    });
    if (options.signal?.aborted) return [];
    if (adapterRows.length > 0) {
      console.log(
        `[MAP_SEARCH] ADAPTER_OK q="${trimmed}" count=${adapterRows.length} ms=${Date.now() - startedAt}`,
      );
      searchCache.set(cacheKey, adapterRows);
      return adapterRows;
    }
  } catch {
    // Fall through to optional backend proxy / ArcGIS.
  }

  // 0b) Optional backend Google Places (New) proxy — only called when explicitly enabled.
  if (process.env.EXPO_PUBLIC_USE_GOOGLE_PLACES === 'true') {
    try {
      const gp = await Promise.race([
        api<{
          provider?: string;
          status?: number;
          suggestions?: {
            id: string;
            placeId: string;
            title: string;
            subtitle: string;
            distanceKm?: number;
          }[];
        }>('/public/rides/places/autocomplete', {
          method: 'POST',
          body: {
            input: trimmed,
            ...(hasBias ? { lat: nearLat, lng: nearLng } : {}),
            ...(options.sessionToken ? { sessionToken: options.sessionToken } : {}),
          },
        }).catch((err) => {
          console.log(`[MAP_SEARCH] BACKEND_ERR q="${trimmed}" err=${err?.message || err}`);
          return null;
        }),
        new Promise<null>((resolve) => setTimeout(() => resolve(null), 3500)),
      ]);
      if (options.signal?.aborted) return [];
      console.log(
        `[MAP_SEARCH] BACKEND_RESP q="${trimmed}" provider=${gp?.provider ?? 'timeout'} status=${gp?.status ?? '-'} count=${gp?.suggestions?.length ?? 0} ms=${Date.now() - startedAt}`,
      );
      if (gp?.provider === 'google' && Array.isArray(gp.suggestions) && gp.suggestions.length > 0) {
        const rows: PlaceSuggestion[] = gp.suggestions.slice(0, limit).map((s) => ({
          id: s.id,
          placeId: s.placeId,
          title: s.title,
          subtitle: s.subtitle,
          lat: 0,
          lng: 0,
          distanceKm: s.distanceKm,
        }));
        searchCache.set(cacheKey, rows);
        return rows;
      }
    } catch {
      // Fall through to ArcGIS.
    }
  }

  // 1) Primary: ArcGIS World Geocoder `suggest` (10 real-time partial-match suggestions, ~700ms).
  const suggestParams = new URLSearchParams({
    text: trimmed,
    countryCode: 'IND',
    maxSuggestions: String(limit),
    f: 'json',
  });
  if (hasBias) {
    suggestParams.set('location', `${nearLng},${nearLat}`);
  }
  const suggestRes = await fetchJsonWithTimeout<{
    suggestions?: { text?: string; magicKey?: string; isCollection?: boolean }[];
  }>(
    `https://geocode.arcgis.com/arcgis/rest/services/World/GeocodeServer/suggest?${suggestParams.toString()}`,
    options.signal,
    REQUEST_TIMEOUT_MS,
  );
  if (options.signal?.aborted) return [];

  if (Array.isArray(suggestRes?.suggestions) && suggestRes.suggestions.length > 0) {
    const rows: PlaceSuggestion[] = [];
    for (let i = 0; i < suggestRes.suggestions.length; i++) {
      const s = suggestRes.suggestions[i];
      if (!s.text || s.isCollection) continue;
      const cleanedText = s.text.replace(/,\s*IND$/i, '').trim();
      const parts = cleanedText.split(',').map((part) => part.trim()).filter(Boolean);
      const title = parts[0] || cleanedText;
      const subtitle = parts.slice(1).join(', ') || 'India';
      rows.push({
        id: `arcs-${i}-${s.magicKey ? s.magicKey.slice(-10) : i}`,
        magicKey: s.magicKey,
        title,
        subtitle,
        lat: 0,
        lng: 0,
      });
    }
    if (rows.length > 0) {
      const finalRows = rows.slice(0, limit);
      console.log(`[MAP_SEARCH] ARCGIS_SUGGEST_OK q="${trimmed}" count=${finalRows.length} ms=${Date.now() - startedAt}`);
      searchCache.set(cacheKey, finalRows);
      return finalRows;
    }
    console.log(`[MAP_SEARCH] ARCGIS_SUGGEST_EMPTY q="${trimmed}" ms=${Date.now() - startedAt}`);
  }

  // 1b) Secondary ArcGIS exact candidate fallback.
  const arcParams = new URLSearchParams({
    SingleLine: trimmed,
    countryCode: 'IND',
    maxLocations: String(limit),
    outFields: 'PlaceName,City,Subregion,Region,Postal,ShortLabel',
    f: 'json',
  });
  if (hasBias) {
    arcParams.set('location', `${nearLng},${nearLat}`);
  }
  const arc = await fetchJsonWithTimeout<{ candidates?: ArcGisCandidate[] }>(
    `https://geocode.arcgis.com/arcgis/rest/services/World/GeocodeServer/findAddressCandidates?${arcParams.toString()}`,
    options.signal,
    REQUEST_TIMEOUT_MS,
  );
  if (options.signal?.aborted) return [];

  if (Array.isArray(arc?.candidates) && arc.candidates.length > 0) {
    const seen = new Set<string>();
    const results: PlaceSuggestion[] = [];
    for (let i = 0; i < arc.candidates.length; i++) {
      const c = arc.candidates[i];
      const lat = Number(c.location?.y);
      const lng = Number(c.location?.x);
      if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;
      const fullAddr = String(c.address || '').trim();
      const parts = fullAddr.split(',').map((s) => s.trim()).filter(Boolean);
      const title =
        c.attributes?.PlaceName?.trim() ||
        c.attributes?.ShortLabel?.trim() ||
        parts[0] ||
        fullAddr;
      const subtitle =
        parts.filter((part) => part !== title).join(', ') ||
        [c.attributes?.City, c.attributes?.Region, c.attributes?.Postal]
          .filter(Boolean)
          .join(', ') ||
        'India';
      const dedupeKey = `${title.toLowerCase()}|${lat.toFixed(3)}|${lng.toFixed(3)}`;
      if (seen.has(dedupeKey)) continue;
      seen.add(dedupeKey);
      results.push({
        id: `arc-${i}-${lat.toFixed(4)}-${lng.toFixed(4)}`,
        title,
        subtitle,
        lat,
        lng,
        distanceKm: hasBias ? haversineKm(nearLat, nearLng, lat, lng) : undefined,
      });
    }
    if (results.length > 0) {
      if (hasBias) {
        results.sort((a, b) => (a.distanceKm ?? 9999) - (b.distanceKm ?? 9999));
      }
      const finalRows = results.slice(0, limit);
      searchCache.set(cacheKey, finalRows);
      return finalRows;
    }
  }

  // 2) Fallback: Photon API (strict 3s timeout).
  const phParams = new URLSearchParams({
    q: trimmed,
    limit: String(limit),
    lang: 'en',
  });
  if (hasBias) {
    phParams.set('lat', String(nearLat));
    phParams.set('lon', String(nearLng));
  }
  const photon = await fetchJsonWithTimeout<{ features?: PhotonFeature[] }>(
    `https://photon.komoot.io/api/?${phParams.toString()}`,
    options.signal,
    3000,
  );
  if (options.signal?.aborted) return [];

  if (Array.isArray(photon?.features) && photon.features.length > 0) {
    const results: PlaceSuggestion[] = [];
    for (let i = 0; i < photon.features.length; i++) {
      const f = photon.features[i];
      const coords = f.geometry?.coordinates;
      if (!coords || coords.length < 2) continue;
      const lng = Number(coords[0]);
      const lat = Number(coords[1]);
      if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;
      const p = f.properties ?? {};
      const title = p.name?.trim() || p.street?.trim() || p.city?.trim() || 'Location';
      const subtitle = [p.locality, p.district, p.city, p.state, p.postcode]
        .filter((s) => s && s !== title)
        .join(', ') || 'India';
      results.push({
        id: `ph-${p.osm_id ?? i}-${lat.toFixed(4)}`,
        title,
        subtitle,
        lat,
        lng,
        distanceKm: hasBias ? haversineKm(nearLat, nearLng, lat, lng) : undefined,
      });
    }
    if (results.length > 0) {
      const finalRows = results.slice(0, limit);
      searchCache.set(cacheKey, finalRows);
      return finalRows;
    }
  }

  // 3) Fallback: Backend India Post pincode directory (`rows` shape).
  const fallbackRaw = await Promise.race([
    api<unknown>(
      `/public/marketplace/pincodes?q=${encodeURIComponent(trimmed)}`,
    ).catch(() => null),
    new Promise<null>((resolve) => setTimeout(() => resolve(null), 2500)),
  ]);

  const rawRows = (
    Array.isArray(fallbackRaw)
      ? fallbackRaw
      : Array.isArray((fallbackRaw as any)?.rows)
        ? (fallbackRaw as any).rows
        : Array.isArray((fallbackRaw as any)?.items)
          ? (fallbackRaw as any).items
          : []
  ) as {
    pincode?: string;
    city?: string;
    district?: string;
    state?: string;
    hint?: string;
    places?: string[];
    lat?: number;
    lng?: number;
  }[];

  const pinRows = rawRows
    .filter((r) => r && typeof r.lat === 'number' && typeof r.lng === 'number')
    .slice(0, limit)
    .map((r, idx) => ({
      id: `pin-${r.pincode ?? idx}-${idx}`,
      title: `${r.places?.[0] || r.city || 'Area'} · ${r.pincode || ''}`.trim(),
      subtitle: r.hint || [r.district, r.state].filter(Boolean).join(', ') || 'India',
      lat: r.lat!,
      lng: r.lng!,
      distanceKm: hasBias ? haversineKm(nearLat, nearLng, r.lat!, r.lng!) : undefined,
    }));

  if (pinRows.length > 0) searchCache.set(cacheKey, pinRows);
  return pinRows;
}

/**
 * Exact reverse geocoding for pinned map coordinates:
 * 1. Native device geocoder (Google on Android / Apple Maps on iOS)
 * 2. ArcGIS World GeocodeServer reverseGeocode fallback (~700ms)
 */
export async function reverseGeocodePoint(
  lat: number,
  lng: number,
  signal?: AbortSignal,
): Promise<{ title: string; subtitle: string }> {
  const fallback = {
    title: 'Pinned location',
    subtitle: `${lat.toFixed(5)}, ${lng.toFixed(5)}`,
  };

  // 1) Native Android Google / iOS Apple geocoder.
  try {
    const nativeResults = await Promise.race([
      Location.reverseGeocodeAsync({ latitude: lat, longitude: lng }),
      new Promise<null>((resolve) => setTimeout(() => resolve(null), 2800)),
    ]);
    if (signal?.aborted) return fallback;
    const first = nativeResults?.[0];
    if (first) {
      const roadLine = [first.streetNumber, first.street].filter(Boolean).join(' ').trim();
      const title =
        (first.name && !/^\d/.test(first.name) ? first.name : null) ||
        roadLine ||
        first.district ||
        first.subregion ||
        first.city ||
        fallback.title;
      const subtitleParts = [
        roadLine && roadLine !== title ? roadLine : null,
        first.district && first.district !== title ? first.district : null,
        first.city && first.city !== title ? first.city : null,
        first.region || null,
        first.postalCode || null,
      ].filter(Boolean);
      const subtitle =
        subtitleParts.join(', ') || first.formattedAddress || fallback.subtitle;
      if (title !== fallback.title || subtitle !== fallback.subtitle) {
        return { title, subtitle };
      }
    }
  } catch {
    // Fall through to ArcGIS reverseGeocode.
  }

  // 1) Unified provider adapter (Geoapify in dev, Google Geocoding in prod).
  const adapterReverse = await reverseGeocode(lat, lng, signal);
  if (signal?.aborted) return fallback;
  if (
    adapterReverse.title !== fallback.title ||
    adapterReverse.subtitle !== fallback.subtitle
  ) {
    return {
      title: adapterReverse.title,
      subtitle: adapterReverse.subtitle,
    };
  }

  // 2) Fallback: ArcGIS reverseGeocode (~700ms, no API key needed).
  const arc = await fetchJsonWithTimeout<{
    address?: {
      Match_addr?: string;
      LongLabel?: string;
      Address?: string;
      Neighborhood?: string;
      City?: string;
      Region?: string;
      Postal?: string;
    };
  }>(
    `https://geocode.arcgis.com/arcgis/rest/services/World/GeocodeServer/reverseGeocode?location=${lng},${lat}&f=json`,
    signal,
    3500,
  );
  const a = arc?.address;
  if (a) {
    const title =
      a.Match_addr?.trim() ||
      a.Address?.trim() ||
      a.Neighborhood?.trim() ||
      a.City?.trim() ||
      fallback.title;
    const subtitle =
      a.LongLabel?.trim() ||
      [a.Neighborhood, a.City, a.Region, a.Postal].filter(Boolean).join(', ') ||
      fallback.subtitle;
    return { title, subtitle };
  }

  return fallback;
}

/**
 * Resolves exact lat/lng when a suggestion came from Google Places API (New).
 * Passes the same sessionToken so Google bills autocomplete + selection as one session.
 * Non-Google suggestions already carry lat/lng and return immediately.
 */
export async function resolvePlaceDetails(
  item: PlaceSuggestion,
  sessionToken?: string,
): Promise<PlacePoint | null> {
  if (item.lat !== 0 && item.lng !== 0) {
    return {
      lat: item.lat,
      lng: item.lng,
      label: item.title,
      subtitle: item.subtitle,
    };
  }

  // Unified provider adapter place details (cached Geoapify coords or Google Places New details)
  if (item.placeId) {
    const adapterDetails = await getPlaceDetails(item.placeId, { sessionToken });
    if (adapterDetails) {
      return {
        lat: adapterDetails.lat,
        lng: adapterDetails.lng,
        label: adapterDetails.title || item.title,
        subtitle: adapterDetails.subtitle || item.subtitle,
      };
    }

    // Fallback: backend Google Places API (New) proxy
    const qs = sessionToken
      ? `?sessionToken=${encodeURIComponent(sessionToken)}`
      : '';
    const data = await api<{
      provider?: string;
      title?: string;
      subtitle?: string;
      lat?: number;
      lng?: number;
    }>(`/public/rides/places/${encodeURIComponent(item.placeId)}${qs}`).catch(
      () => null,
    );
    if (
      data?.provider === 'google' &&
      typeof data.lat === 'number' &&
      typeof data.lng === 'number'
    ) {
      return {
        lat: data.lat,
        lng: data.lng,
        label: data.title || item.title,
        subtitle: data.subtitle || item.subtitle,
      };
    }
  }

  // ArcGIS `magicKey` resolution (instant exact coordinates for `suggest` items)
  if (item.magicKey) {
    const params = new URLSearchParams({
      SingleLine: `${item.title}, ${item.subtitle}`,
      magicKey: item.magicKey,
      maxLocations: '1',
      f: 'json',
    });
    const arc = await fetchJsonWithTimeout<{ candidates?: ArcGisCandidate[] }>(
      `https://geocode.arcgis.com/arcgis/rest/services/World/GeocodeServer/findAddressCandidates?${params.toString()}`,
      undefined,
      4000,
    );
    const first = arc?.candidates?.[0];
    const lat = Number(first?.location?.y);
    const lng = Number(first?.location?.x);
    if (Number.isFinite(lat) && Number.isFinite(lng)) {
      return {
        lat,
        lng,
        label: item.title,
        subtitle: item.subtitle,
      };
    }
  }

  return null;
}

export async function loadRecentPlaces(): Promise<PlaceSuggestion[]> {
  try {
    const raw = await SecureStore.getItemAsync(RECENT_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as PlaceSuggestion[];
      if (Array.isArray(parsed)) {
        memoryRecents = parsed.slice(0, MAX_RECENTS);
        return memoryRecents;
      }
    }
  } catch {
    // Fallback to in-memory recents.
  }
  return memoryRecents;
}

export async function saveRecentPlace(place: PlaceSuggestion): Promise<void> {
  const cleaned = [
    place,
    ...memoryRecents.filter(
      (item) =>
        item.title.toLowerCase() !== place.title.toLowerCase() &&
        item.id !== place.id,
    ),
  ].slice(0, MAX_RECENTS);
  memoryRecents = cleaned;
  try {
    await SecureStore.setItemAsync(RECENT_KEY, JSON.stringify(cleaned));
  } catch {
    // Ignore storage quota issues.
  }
}
