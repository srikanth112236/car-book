import { BadRequestException, ServiceUnavailableException } from '@nestjs/common';
import {
  ProviderDailyBudget,
  providerBudgetExceeded,
  resolveGeocodingDailyCallBudget,
} from './provider-budget.rules';
import {
  GeocodeInput,
  GeocodeResult,
  GeocodeResultItem,
  GeocodingProvider,
} from './provider.interfaces';

/**
 * Live geocoding providers (Chunk 8.3): OSM Nominatim, Google Geocoding and
 * Mapbox Geocoding. Free-text input is sent only in the provider request;
 * responses are validated strictly and failures/timeouts fail closed with 503
 * GEOCODING_PROVIDER_UNAVAILABLE. Results are labels/coordinates only.
 */

export const DELIVERY_GEOCODING_DEFAULT_TIMEOUT_MS = 15000;
export const GOOGLE_GEOCODING_URL = 'https://maps.googleapis.com/maps/api/geocode/json';
export const MAPBOX_GEOCODING_BASE_URL = 'https://api.mapbox.com/geocoding/v5/mapbox.places';

export type LiveGeocodingProviderName = 'osm' | 'google' | 'mapbox';

export interface GeocodingConfigValidation {
  ok: boolean;
  missingEnv: string[];
  reason?: string;
}

type GeoFetch = (url: string, init?: any) => Promise<any>;
type GeoFetchResponse = {
  ok?: boolean;
  status?: number;
  text?: () => Promise<string>;
  json?: () => Promise<any>;
};

function clean(value: unknown): string {
  return String(value ?? '').trim();
}

function isProduction(env: NodeJS.ProcessEnv): boolean {
  return String(env?.NODE_ENV || '').trim().toLowerCase() === 'production';
}

function isPlaceholder(value: string): boolean {
  const lower = value.toLowerCase();
  return (
    !value ||
    lower.includes('change-me') ||
    lower.includes('change_me') ||
    lower.includes('placeholder') ||
    lower.includes('dev-secret') ||
    lower.includes('your_api_key') ||
    lower.includes('your-api-key')
  );
}

function parseHttpUrl(value: string): URL | null {
  try {
    const url = new URL(value);
    return url.protocol === 'http:' || url.protocol === 'https:' ? url : null;
  } catch {
    return null;
  }
}

export function validateLiveGeocodingConfig(
  selectedProvider: string,
  env: NodeJS.ProcessEnv = process.env,
): GeocodingConfigValidation {
  const selected = clean(selectedProvider || env?.DELIVERY_GEOCODING_PROVIDER).toLowerCase();
  if (selected === 'osm') {
    const baseUrl = clean(env?.DELIVERY_GEOCODING_BASE_URL);
    if (!baseUrl) return { ok: false, missingEnv: ['DELIVERY_GEOCODING_BASE_URL'], reason: 'MISSING_PROVIDER_CREDENTIALS' };
    if (isPlaceholder(baseUrl)) return { ok: false, missingEnv: [], reason: 'GEOCODING_PLACEHOLDER_BASE_URL' };
    const parsed = parseHttpUrl(baseUrl);
    if (!parsed) return { ok: false, missingEnv: [], reason: 'GEOCODING_INVALID_BASE_URL' };
    if (isProduction(env) && parsed.protocol !== 'https:') {
      return { ok: false, missingEnv: [], reason: 'GEOCODING_INSECURE_BASE_URL_IN_PRODUCTION' };
    }
    return { ok: true, missingEnv: [] };
  }
  if (selected === 'google' || selected === 'mapbox') {
    const key = clean(env?.DELIVERY_ROUTING_API_KEY);
    if (!key) return { ok: false, missingEnv: ['DELIVERY_ROUTING_API_KEY'], reason: 'MISSING_PROVIDER_CREDENTIALS' };
    if (isPlaceholder(key)) return { ok: false, missingEnv: [], reason: 'GEOCODING_PLACEHOLDER_CREDENTIALS' };
    return { ok: true, missingEnv: [] };
  }
  return { ok: false, missingEnv: [], reason: `UNSUPPORTED_PROVIDER:${selected || 'unset'}` };
}

function geocodingUnavailable(reason: string, extra: Record<string, any> = {}): ServiceUnavailableException {
  return new ServiceUnavailableException({
    code: 'GEOCODING_PROVIDER_UNAVAILABLE',
    provider: 'geocoding',
    reason,
    message: 'Geocoding provider is unavailable; no address was geocoded',
    ...extra,
  });
}

function safeProviderCode(value: unknown): string {
  const text = clean(value);
  return /^[A-Za-z0-9_.:-]{1,80}$/.test(text) ? text : 'PROVIDER_REJECTED';
}

function normalizeLimit(value: unknown): number {
  const numeric = Math.trunc(Number(value));
  if (!Number.isFinite(numeric) || numeric < 1) return 5;
  return Math.min(10, numeric);
}

function validCoordinate(lat: unknown, lng: unknown): { lat: number; lng: number } | null {
  const latN = Number(lat);
  const lngN = Number(lng);
  if (!Number.isFinite(latN) || !Number.isFinite(lngN) || latN < -90 || latN > 90 || lngN < -180 || lngN > 180) {
    return null;
  }
  return { lat: latN, lng: lngN };
}

abstract class LiveGeocodingProviderBase implements GeocodingProvider {
  abstract readonly name: string;
  readonly live: boolean;
  readonly devMode = false;
  protected readonly timeoutMs: number;
  protected readonly fetchImpl: GeoFetch | null;
  protected readonly budget: ProviderDailyBudget;
  protected readonly validation: GeocodingConfigValidation;

  protected constructor(
    providerName: string,
    protected readonly env: NodeJS.ProcessEnv,
    options: { fetchImpl?: GeoFetch } = {},
  ) {
    this.validation = validateLiveGeocodingConfig(providerName, env);
    this.live = this.validation.ok;
    const rawTimeout = Number(env?.DELIVERY_ROUTING_TIMEOUT_MS);
    this.timeoutMs = Number.isFinite(rawTimeout)
      ? Math.min(60000, Math.max(1000, Math.trunc(rawTimeout)))
      : DELIVERY_GEOCODING_DEFAULT_TIMEOUT_MS;
    this.fetchImpl =
      options.fetchImpl ?? (typeof globalThis.fetch === 'function' ? globalThis.fetch.bind(globalThis) : null);
    this.budget = new ProviderDailyBudget(resolveGeocodingDailyCallBudget(env));
  }

  protected queryInput(input: GeocodeInput): { query: string; limit: number } {
    const query = clean(input?.query);
    if (query.length < 2 || query.length > 200) {
      throw new BadRequestException({
        code: 'GEOCODING_QUERY_INVALID',
        message: 'query must be 2-200 characters',
      });
    }
    return { query, limit: normalizeLimit(input?.limit) };
  }

  protected assertConfigured(): void {
    if (!this.validation.ok) {
      throw geocodingUnavailable(this.validation.reason || 'GEOCODING_PROVIDER_NOT_CONFIGURED', {
        missingEnv: this.validation.missingEnv,
      });
    }
  }

  protected consumeBudget(): void {
    const before = this.budget.snapshot();
    if (before.status === 'exceeded') throw providerBudgetExceeded('geocoding', before);
    this.budget.consume();
  }

  budgetSnapshot() {
    return this.budget.snapshot();
  }

  protected async requestJson(url: string, init: Record<string, any>): Promise<any> {
    this.assertConfigured();
    if (!this.fetchImpl) throw geocodingUnavailable('FETCH_UNAVAILABLE');
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    try {
      const response = (await this.fetchImpl(url, {
        ...init,
        method: init.method || 'GET',
        signal: controller.signal,
      })) as GeoFetchResponse;
      const text =
        typeof response?.text === 'function'
          ? await response.text().catch(() => '')
          : typeof response?.json === 'function'
            ? JSON.stringify(await response.json().catch(() => null))
            : '';
      let data: any = null;
      try {
        data = text ? JSON.parse(text) : null;
      } catch {
        data = null;
      }
      if (!response?.ok) {
        const providerCode =
          data?.error?.code ??
          data?.error?.reason ??
          data?.error?.status ??
          data?.error?.message ??
          data?.code ??
          data?.status;
        throw geocodingUnavailable(
          `HTTP_${Number(response?.status) || 0}:${safeProviderCode(providerCode)}`,
          { providerStatus: Number(response?.status) || 0 },
        );
      }
      if (!data || typeof data !== 'object') throw geocodingUnavailable('INVALID_PROVIDER_RESPONSE');
      return data;
    } catch (error: any) {
      if (error instanceof ServiceUnavailableException) throw error;
      if (error?.name === 'AbortError') throw geocodingUnavailable('TIMEOUT');
      throw geocodingUnavailable('NETWORK_ERROR');
    } finally {
      clearTimeout(timer);
    }
  }

  protected toResult(items: GeocodeResultItem[]): GeocodeResult {
    return { provider: this.name, live: this.live, devMode: false, results: items };
  }

  abstract geocode(input: GeocodeInput): Promise<GeocodeResult>;
}

/** OSM Nominatim search (`GET {base}/search?format=jsonv2&q=...&countrycodes=in`). */
export class OsmNominatimGeocodingProvider extends LiveGeocodingProviderBase {
  readonly name = 'osm';
  private readonly baseUrl: string;

  constructor(env: NodeJS.ProcessEnv = process.env, options: { fetchImpl?: GeoFetch } = {}) {
    super('osm', env, options);
    this.baseUrl = clean(env?.DELIVERY_GEOCODING_BASE_URL).replace(/\/+$/, '');
  }

  async geocode(input: GeocodeInput): Promise<GeocodeResult> {
    this.assertConfigured();
    const { query, limit } = this.queryInput(input);
    this.consumeBudget();
    const url =
      `${this.baseUrl}/search?format=jsonv2&q=${encodeURIComponent(query)}` +
      `&countrycodes=in&limit=${limit}&addressdetails=0`;
    const data = await this.requestJson(url, {
      method: 'GET',
      headers: {
        accept: 'application/json',
        'user-agent': 'WheelHouse-Delivery/1.0 (geocoding)',
      },
    });
    if (!Array.isArray(data)) throw geocodingUnavailable('INVALID_PROVIDER_RESPONSE');
    const results: GeocodeResultItem[] = [];
    for (const row of data.slice(0, limit)) {
      const point = validCoordinate(row?.lat, row?.lon);
      const label = clean(row?.display_name);
      if (!point || !label) continue;
      results.push({
        lat: point.lat,
        lng: point.lng,
        label: label.slice(0, 300),
        ...(Number.isFinite(Number(row?.importance)) ? { confidence: Number(row.importance) } : {}),
        source: 'osm-nominatim',
        approximate: false,
      });
    }
    return this.toResult(results);
  }
}

/** Google Geocoding API (`GET /maps/api/geocode/json?address=...&key=...`). */
export class GoogleGeocodingProvider extends LiveGeocodingProviderBase {
  readonly name = 'google';
  private readonly apiKey: string;

  constructor(env: NodeJS.ProcessEnv = process.env, options: { fetchImpl?: GeoFetch } = {}) {
    super('google', env, options);
    this.apiKey = clean(env?.DELIVERY_ROUTING_API_KEY);
  }

  async geocode(input: GeocodeInput): Promise<GeocodeResult> {
    this.assertConfigured();
    const { query, limit } = this.queryInput(input);
    this.consumeBudget();
    const url =
      `${GOOGLE_GEOCODING_URL}?address=${encodeURIComponent(query)}` +
      `&key=${encodeURIComponent(this.apiKey)}&region=in&components=country:IN`;
    const data = await this.requestJson(url, { method: 'GET', headers: { accept: 'application/json' } });
    const status = clean(data?.status).toUpperCase();
    if (status === 'ZERO_RESULTS') return this.toResult([]);
    if (status !== 'OK') {
      throw geocodingUnavailable(`GOOGLE_GEOCODING_${safeProviderCode(status || 'ERROR')}`);
    }
    if (!Array.isArray(data?.results)) throw geocodingUnavailable('INVALID_PROVIDER_RESPONSE');
    const results: GeocodeResultItem[] = [];
    for (const row of data.results.slice(0, limit)) {
      const loc = row?.geometry?.location;
      const point = validCoordinate(loc?.lat, loc?.lng);
      const label = clean(row?.formatted_address);
      if (!point || !label) continue;
      results.push({
        lat: point.lat,
        lng: point.lng,
        label: label.slice(0, 300),
        ...(row?.geometry?.location_type === 'ROOFTOP' ? { confidence: 0.95 } : {}),
        source: 'google-geocoding',
        approximate: false,
      });
    }
    return this.toResult(results);
  }
}

/** Mapbox Geocoding v5 (`GET /geocoding/v5/mapbox.places/{query}.json?access_token=...`). */
export class MapboxGeocodingProvider extends LiveGeocodingProviderBase {
  readonly name = 'mapbox';
  private readonly apiKey: string;

  constructor(env: NodeJS.ProcessEnv = process.env, options: { fetchImpl?: GeoFetch } = {}) {
    super('mapbox', env, options);
    this.apiKey = clean(env?.DELIVERY_ROUTING_API_KEY);
  }

  async geocode(input: GeocodeInput): Promise<GeocodeResult> {
    this.assertConfigured();
    const { query, limit } = this.queryInput(input);
    this.consumeBudget();
    let url =
      `${MAPBOX_GEOCODING_BASE_URL}/${encodeURIComponent(query)}.json` +
      `?access_token=${encodeURIComponent(this.apiKey)}&country=in&limit=${limit}&autocomplete=false&types=address,poi,place`;
    const proximity = input?.proximity;
    if (proximity && typeof proximity === 'object') {
      const point = validCoordinate(proximity.lat, proximity.lng);
      if (!point) {
        throw new BadRequestException({
          code: 'GEOCODING_PROXIMITY_INVALID',
          message: 'proximity must have valid lat (-90..90) and lng (-180..180)',
        });
      }
      url += `&proximity=${point.lng},${point.lat}`;
    }
    const data = await this.requestJson(url, { method: 'GET', headers: { accept: 'application/json' } });
    if (!Array.isArray(data?.features)) throw geocodingUnavailable('INVALID_PROVIDER_RESPONSE');
    const results: GeocodeResultItem[] = [];
    for (const row of data.features.slice(0, limit)) {
      const center = row?.center;
      if (!Array.isArray(center) || center.length < 2) continue;
      const point = validCoordinate(center[1], center[0]);
      const label = clean(row?.place_name);
      if (!point || !label) continue;
      results.push({
        lat: point.lat,
        lng: point.lng,
        label: label.slice(0, 300),
        ...(Number.isFinite(Number(row?.relevance)) ? { confidence: Number(row.relevance) } : {}),
        source: 'mapbox-geocoding',
        approximate: false,
      });
    }
    return this.toResult(results);
  }
}

export function createLiveGeocodingProvider(
  selectedProvider: string,
  env: NodeJS.ProcessEnv = process.env,
  options: { fetchImpl?: GeoFetch } = {},
): GeocodingProvider {
  const selected = clean(selectedProvider || env?.DELIVERY_GEOCODING_PROVIDER).toLowerCase();
  if (selected === 'osm') return new OsmNominatimGeocodingProvider(env, options);
  if (selected === 'google') return new GoogleGeocodingProvider(env, options);
  if (selected === 'mapbox') return new MapboxGeocodingProvider(env, options);
  throw new Error(`Unsupported live geocoding provider: ${selected || 'unset'}`);
}
