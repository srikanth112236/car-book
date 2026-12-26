export type MapsProviderName = 'geoapify' | 'google';

export type PlaceSuggestion = {
  id: string;
  placeId?: string;
  magicKey?: string;
  title: string;
  subtitle: string;
  lat: number;
  lng: number;
  distanceKm?: number;
  provider?: MapsProviderName | 'local' | 'arcgis' | 'photon' | 'pincode';
};

export type PlaceDetails = {
  placeId: string;
  title: string;
  subtitle: string;
  lat: number;
  lng: number;
};

export type AddressResult = {
  title: string;
  subtitle: string;
  formattedAddress?: string;
};

export type AutocompleteOptions = {
  nearLat?: number;
  nearLng?: number;
  limit?: number;
  signal?: AbortSignal;
  sessionToken?: string;
};

const REQUEST_TIMEOUT_MS = 4500;
const DEFAULT_DEBOUNCE_MS = 450;

const autocompleteCache = new Map<string, PlaceSuggestion[]>();
const detailsCache = new Map<string, PlaceDetails>();
const reverseCache = new Map<string, AddressResult>();

export function getActiveMapsProvider(): MapsProviderName {
  const raw = String(process.env.EXPO_PUBLIC_MAPS_PROVIDER ?? 'geoapify')
    .trim()
    .toLowerCase();
  return raw === 'google' ? 'google' : 'geoapify';
}

function getGeoapifyKey(): string {
  return String(process.env.EXPO_PUBLIC_GEOAPIFY_KEY ?? '').trim();
}

/**
 * Returns a Geoapify raster tile URL template when EXPO_PUBLIC_MAPS_PROVIDER is
 * "geoapify" (dev/testing) and EXPO_PUBLIC_GEOAPIFY_KEY is set.
 * Returns null in "google" mode so MapView renders native Google Maps tiles.
 */
export function getMapTileUrlTemplate(
  style: 'osm-carto' | 'klokantech-basic' | 'dark-matter' = 'osm-carto',
): string | null {
  if (getActiveMapsProvider() !== 'geoapify') return null;
  const apiKey = getGeoapifyKey();
  if (!apiKey) return null;
  return `https://maps.geoapify.com/v1/tile/${style}/{z}/{x}/{y}.png?apiKey=${apiKey}`;
}

function getGoogleMapsKey(): string {
  return String(
    process.env.EXPO_PUBLIC_GOOGLE_MAPS_KEY ??
      process.env.EXPO_PUBLIC_GOOGLE_MAPS_API_KEY ??
      '',
  ).trim();
}

function haversineKm(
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
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

async function fetchJsonWithTimeout<T>(
  url: string,
  init: RequestInit = {},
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
      ...init,
      signal: controller.signal,
      headers: {
        Accept: 'application/json',
        ...(init.headers ?? {}),
      },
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

// ---------------------------------------------------------------------------
// Geoapify implementations
// ---------------------------------------------------------------------------

type GeoapifyFeature = {
  properties?: {
    place_id?: string;
    name?: string;
    address_line1?: string;
    address_line2?: string;
    formatted?: string;
    city?: string;
    state?: string;
    postcode?: string;
    lat?: number;
    lon?: number;
    distance?: number;
  };
  geometry?: { coordinates?: [number, number] };
};

async function geoapifyAutocomplete(
  query: string,
  countryCode: string,
  options: AutocompleteOptions,
): Promise<PlaceSuggestion[]> {
  const apiKey = getGeoapifyKey();
  if (!apiKey) return [];

  const limit = Math.min(10, Math.max(1, options.limit ?? 8));
  const params = new URLSearchParams({
    text: query,
    limit: String(limit),
    lang: 'en',
    apiKey,
  });
  if (countryCode) {
    params.set('filter', `countrycode:${countryCode.toLowerCase()}`);
  }
  const hasBias =
    typeof options.nearLat === 'number' && typeof options.nearLng === 'number';
  if (hasBias) {
    params.set('bias', `proximity:${options.nearLng},${options.nearLat}`);
  }

  const data = await fetchJsonWithTimeout<{ features?: GeoapifyFeature[] }>(
    `https://api.geoapify.com/v1/geocode/autocomplete?${params.toString()}`,
    {},
    options.signal,
  );
  if (options.signal?.aborted || !Array.isArray(data?.features)) return [];

  const results: PlaceSuggestion[] = [];
  for (let i = 0; i < data.features.length; i++) {
    const f = data.features[i];
    const p = f.properties ?? {};
    const lat = Number(p.lat ?? f.geometry?.coordinates?.[1]);
    const lng = Number(p.lon ?? f.geometry?.coordinates?.[0]);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;

    const placeId = p.place_id || `geo-${lat.toFixed(5)}-${lng.toFixed(5)}`;
    const title =
      p.address_line1?.trim() ||
      p.name?.trim() ||
      p.city?.trim() ||
      p.formatted?.split(',')[0]?.trim() ||
      'Location';
    const subtitle =
      p.address_line2?.trim() ||
      [p.city, p.state, p.postcode].filter(Boolean).join(', ') ||
      p.formatted?.trim() ||
      '';

    const distanceKm =
      typeof p.distance === 'number' && Number.isFinite(p.distance)
        ? p.distance / 1000
        : hasBias
          ? haversineKm(options.nearLat!, options.nearLng!, lat, lng)
          : undefined;

    results.push({
      id: `geoapify-${placeId}`,
      placeId,
      title,
      subtitle,
      lat,
      lng,
      distanceKm,
      provider: 'geoapify',
    });

    detailsCache.set(placeId, { placeId, title, subtitle, lat, lng });
  }
  return results;
}

async function geoapifyPlaceDetails(
  placeId: string,
  signal?: AbortSignal,
): Promise<PlaceDetails | null> {
  const cached = detailsCache.get(placeId);
  if (cached) return cached;

  const apiKey = getGeoapifyKey();
  if (!apiKey || !placeId) return null;

  const params = new URLSearchParams({ id: placeId, apiKey });
  const data = await fetchJsonWithTimeout<{ features?: GeoapifyFeature[] }>(
    `https://api.geoapify.com/v2/place-details?${params.toString()}`,
    {},
    signal,
  );
  const f = data?.features?.[0];
  if (!f) return null;
  const p = f.properties ?? {};
  const lat = Number(p.lat ?? f.geometry?.coordinates?.[1]);
  const lng = Number(p.lon ?? f.geometry?.coordinates?.[0]);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;

  const details: PlaceDetails = {
    placeId: p.place_id || placeId,
    title: p.address_line1?.trim() || p.name?.trim() || p.city?.trim() || 'Location',
    subtitle:
      p.address_line2?.trim() ||
      [p.city, p.state, p.postcode].filter(Boolean).join(', ') ||
      p.formatted?.trim() ||
      '',
    lat,
    lng,
  };
  detailsCache.set(placeId, details);
  return details;
}

async function geoapifyReverseGeocode(
  lat: number,
  lng: number,
  signal?: AbortSignal,
): Promise<AddressResult | null> {
  const apiKey = getGeoapifyKey();
  if (!apiKey) return null;

  const params = new URLSearchParams({
    lat: String(lat),
    lon: String(lng),
    lang: 'en',
    apiKey,
  });
  const data = await fetchJsonWithTimeout<{ features?: GeoapifyFeature[] }>(
    `https://api.geoapify.com/v1/geocode/reverse?${params.toString()}`,
    {},
    signal,
  );
  const p = data?.features?.[0]?.properties;
  if (!p) return null;

  const title =
    p.address_line1?.trim() || p.name?.trim() || p.city?.trim() || 'Pinned location';
  const subtitle =
    p.address_line2?.trim() ||
    [p.city, p.state, p.postcode].filter(Boolean).join(', ') ||
    p.formatted?.trim() ||
    `${lat.toFixed(5)}, ${lng.toFixed(5)}`;
  return { title, subtitle, formattedAddress: p.formatted?.trim() };
}

// ---------------------------------------------------------------------------
// Google Maps / Places (New) implementations
// ---------------------------------------------------------------------------

type GoogleAutocompleteResponse = {
  suggestions?: {
    placePrediction?: {
      placeId?: string;
      text?: { text?: string };
      structuredFormat?: {
        mainText?: { text?: string };
        secondaryText?: { text?: string };
      };
      distanceMeters?: number;
    };
  }[];
};

async function googleAutocomplete(
  query: string,
  countryCode: string,
  options: AutocompleteOptions,
): Promise<PlaceSuggestion[]> {
  const apiKey = getGoogleMapsKey();
  if (!apiKey) return [];

  const body: Record<string, unknown> = {
    input: query,
    languageCode: 'en',
    ...(countryCode ? { includedRegionCodes: [countryCode.toLowerCase()] } : {}),
    ...(options.sessionToken ? { sessionToken: options.sessionToken } : {}),
  };
  if (typeof options.nearLat === 'number' && typeof options.nearLng === 'number') {
    body.origin = { latitude: options.nearLat, longitude: options.nearLng };
    body.locationBias = {
      circle: {
        center: { latitude: options.nearLat, longitude: options.nearLng },
        radius: 50000,
      },
    };
  }

  const data = await fetchJsonWithTimeout<GoogleAutocompleteResponse>(
    'https://places.googleapis.com/v1/places:autocomplete',
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Goog-Api-Key': apiKey,
        'X-Goog-FieldMask':
          'suggestions.placePrediction.placeId,suggestions.placePrediction.text.text,suggestions.placePrediction.structuredFormat,suggestions.placePrediction.distanceMeters',
      },
      body: JSON.stringify(body),
    },
    options.signal,
  );
  if (options.signal?.aborted || !Array.isArray(data?.suggestions)) return [];

  const limit = Math.min(10, Math.max(1, options.limit ?? 8));
  const results: PlaceSuggestion[] = [];
  for (const s of data.suggestions) {
    const pp = s.placePrediction;
    if (!pp?.placeId) continue;
    const title =
      pp.structuredFormat?.mainText?.text?.trim() ||
      pp.text?.text?.split(',')[0]?.trim() ||
      'Location';
    const subtitle =
      pp.structuredFormat?.secondaryText?.text?.trim() ||
      pp.text?.text?.trim() ||
      '';
    results.push({
      id: `google-${pp.placeId}`,
      placeId: pp.placeId,
      title,
      subtitle,
      lat: 0,
      lng: 0,
      distanceKm:
        typeof pp.distanceMeters === 'number'
          ? pp.distanceMeters / 1000
          : undefined,
      provider: 'google',
    });
    if (results.length >= limit) break;
  }
  return results;
}

async function googlePlaceDetails(
  placeId: string,
  options: { sessionToken?: string; signal?: AbortSignal } = {},
): Promise<PlaceDetails | null> {
  const cached = detailsCache.get(placeId);
  if (cached) return cached;

  const apiKey = getGoogleMapsKey();
  if (!apiKey || !placeId) return null;

  const qs = options.sessionToken
    ? `?sessionToken=${encodeURIComponent(options.sessionToken)}`
    : '';
  const data = await fetchJsonWithTimeout<{
    id?: string;
    displayName?: { text?: string };
    formattedAddress?: string;
    location?: { latitude?: number; longitude?: number };
  }>(
    `https://places.googleapis.com/v1/places/${encodeURIComponent(placeId)}${qs}`,
    {
      headers: {
        'X-Goog-Api-Key': apiKey,
        'X-Goog-FieldMask': 'id,displayName,formattedAddress,location',
      },
    },
    options.signal,
  );
  const lat = Number(data?.location?.latitude);
  const lng = Number(data?.location?.longitude);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;

  const details: PlaceDetails = {
    placeId: data?.id || placeId,
    title:
      data?.displayName?.text?.trim() ||
      data?.formattedAddress?.split(',')[0]?.trim() ||
      'Location',
    subtitle: data?.formattedAddress?.trim() || '',
    lat,
    lng,
  };
  detailsCache.set(placeId, details);
  return details;
}

async function googleReverseGeocode(
  lat: number,
  lng: number,
  signal?: AbortSignal,
): Promise<AddressResult | null> {
  const apiKey = getGoogleMapsKey();
  if (!apiKey) return null;

  const params = new URLSearchParams({
    latlng: `${lat},${lng}`,
    language: 'en',
    key: apiKey,
  });
  const data = await fetchJsonWithTimeout<{
    results?: {
      formatted_address?: string;
      address_components?: { long_name?: string; types?: string[] }[];
    }[];
  }>(
    `https://maps.googleapis.com/maps/api/geocode/json?${params.toString()}`,
    {},
    signal,
  );
  const first = data?.results?.[0];
  if (!first) return null;
  const formatted = first.formatted_address?.trim() || '';
  const parts = formatted.split(',').map((s) => s.trim()).filter(Boolean);
  const title = parts[0] || 'Pinned location';
  const subtitle = parts.slice(1).join(', ') || formatted || `${lat.toFixed(5)}, ${lng.toFixed(5)}`;
  return { title, subtitle, formattedAddress: formatted };
}

// ---------------------------------------------------------------------------
// Public unified provider API
// ---------------------------------------------------------------------------

export async function autocompletePlaces(
  query: string,
  countryCode: string = 'in',
  options: AutocompleteOptions = {},
): Promise<PlaceSuggestion[]> {
  const trimmed = query.trim();
  if (trimmed.length < 2) return [];

  const provider = getActiveMapsProvider();
  const hasBias =
    typeof options.nearLat === 'number' && typeof options.nearLng === 'number';
  const cacheKey = `${provider}|${countryCode.toLowerCase()}|${trimmed.toLowerCase()}|${hasBias ? `${options.nearLat!.toFixed(2)},${options.nearLng!.toFixed(2)}` : 'any'}|${options.limit ?? 8}`;
  const cached = autocompleteCache.get(cacheKey);
  if (cached) return cached;

  const rows =
    provider === 'google'
      ? await googleAutocomplete(trimmed, countryCode, options)
      : await geoapifyAutocomplete(trimmed, countryCode, options);

  if (rows.length > 0) {
    autocompleteCache.set(cacheKey, rows);
  }
  return rows;
}

export async function getPlaceDetails(
  placeId: string,
  options: { sessionToken?: string; signal?: AbortSignal } = {},
): Promise<PlaceDetails | null> {
  if (!placeId) return null;
  const cached = detailsCache.get(placeId);
  if (cached) return cached;

  const provider = getActiveMapsProvider();
  return provider === 'google'
    ? googlePlaceDetails(placeId, options)
    : geoapifyPlaceDetails(placeId, options.signal);
}

export async function reverseGeocode(
  lat: number,
  lng: number,
  signal?: AbortSignal,
): Promise<AddressResult> {
  const fallback: AddressResult = {
    title: 'Pinned location',
    subtitle: `${lat.toFixed(5)}, ${lng.toFixed(5)}`,
  };
  const provider = getActiveMapsProvider();
  const cacheKey = `${provider}|${lat.toFixed(4)},${lng.toFixed(4)}`;
  const cached = reverseCache.get(cacheKey);
  if (cached) return cached;

  const res =
    provider === 'google'
      ? await googleReverseGeocode(lat, lng, signal)
      : await geoapifyReverseGeocode(lat, lng, signal);

  if (res) {
    reverseCache.set(cacheKey, res);
    return res;
  }
  return fallback;
}

/**
 * Debounced autocomplete helper (~450ms default) to avoid wasting API quota
 * while the user is typing.
 */
export function createDebouncedAutocomplete(delayMs: number = DEFAULT_DEBOUNCE_MS) {
  let timer: ReturnType<typeof setTimeout> | null = null;
  let activeController: AbortController | null = null;

  return {
    search(
      query: string,
      countryCode: string = 'in',
      options: Omit<AutocompleteOptions, 'signal'> = {},
    ): Promise<PlaceSuggestion[]> {
      if (timer) clearTimeout(timer);
      if (activeController) activeController.abort();

      return new Promise((resolve) => {
        timer = setTimeout(async () => {
          const controller = new AbortController();
          activeController = controller;
          const results = await autocompletePlaces(query, countryCode, {
            ...options,
            signal: controller.signal,
          });
          resolve(controller.signal.aborted ? [] : results);
        }, delayMs);
      });
    },
    cancel() {
      if (timer) clearTimeout(timer);
      if (activeController) activeController.abort();
      timer = null;
      activeController = null;
    },
  };
}
