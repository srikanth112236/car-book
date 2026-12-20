import { BadRequestException, ServiceUnavailableException } from '@nestjs/common';
import { assertValidLatLng, roundKm, type LatLng } from './geo.util';
import {
  ProviderDailyBudget,
  providerBudgetExceeded,
  resolveRoutingDailyCallBudget,
} from './provider-budget.rules';
import { RouteRequest, RouteResult, RoutingProvider } from './provider.interfaces';

/**
 * Live routing providers (Chunk 8.3): OSRM, Google Routes API v2 and Mapbox
 * Directions. All adapters validate coordinates, time out, validate provider
 * responses strictly and fail closed with 503 ROUTING_PROVIDER_UNAVAILABLE.
 * Raw provider keys/tokens are sent only in headers/query and never logged.
 */

export const DELIVERY_ROUTING_DEFAULT_TIMEOUT_MS = 15000;
export const GOOGLE_ROUTES_URL = 'https://routes.googleapis.com/directions/v2:computeRoutes';
export const MAPBOX_DIRECTIONS_BASE_URL = 'https://api.mapbox.com/directions/v5/mapbox/driving';

export type LiveRoutingProviderName = 'osrm' | 'google' | 'mapbox';

export interface RoutingConfigValidation {
  ok: boolean;
  missingEnv: string[];
  reason?: string;
}

type RoutingFetch = (url: string, init?: any) => Promise<any>;
type RoutingFetchResponse = {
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

/** Validate routing provider credentials/config without making network calls. */
export function validateLiveRoutingConfig(
  selectedProvider: string,
  env: NodeJS.ProcessEnv = process.env,
): RoutingConfigValidation {
  const selected = clean(selectedProvider || env?.DELIVERY_ROUTING_PROVIDER).toLowerCase();
  if (selected === 'osrm') {
    const baseUrl = clean(env?.DELIVERY_OSRM_BASE_URL);
    if (!baseUrl) return { ok: false, missingEnv: ['DELIVERY_OSRM_BASE_URL'], reason: 'MISSING_PROVIDER_CREDENTIALS' };
    if (isPlaceholder(baseUrl)) return { ok: false, missingEnv: [], reason: 'OSRM_PLACEHOLDER_BASE_URL' };
    const parsed = parseHttpUrl(baseUrl);
    if (!parsed) return { ok: false, missingEnv: [], reason: 'OSRM_INVALID_BASE_URL' };
    if (isProduction(env) && parsed.protocol !== 'https:') {
      return { ok: false, missingEnv: [], reason: 'OSRM_INSECURE_BASE_URL_IN_PRODUCTION' };
    }
    return { ok: true, missingEnv: [] };
  }
  if (selected === 'google' || selected === 'mapbox') {
    const key = clean(env?.DELIVERY_ROUTING_API_KEY);
    if (!key) return { ok: false, missingEnv: ['DELIVERY_ROUTING_API_KEY'], reason: 'MISSING_PROVIDER_CREDENTIALS' };
    if (isPlaceholder(key)) return { ok: false, missingEnv: [], reason: 'ROUTING_PLACEHOLDER_CREDENTIALS' };
    return { ok: true, missingEnv: [] };
  }
  return { ok: false, missingEnv: [], reason: `UNSUPPORTED_PROVIDER:${selected || 'unset'}` };
}

function routingUnavailable(reason: string, extra: Record<string, any> = {}): ServiceUnavailableException {
  return new ServiceUnavailableException({
    code: 'ROUTING_PROVIDER_UNAVAILABLE',
    provider: 'routing',
    reason,
    message: 'Routing provider is unavailable; no road distance/ETA was returned',
    ...extra,
  });
}

function safeProviderCode(value: unknown): string {
  const text = clean(value);
  return /^[A-Za-z0-9_.:-]{1,80}$/.test(text) ? text : 'PROVIDER_REJECTED';
}

function finiteNonNegative(value: unknown): number | null {
  const numeric = Number(value);
  return Number.isFinite(numeric) && numeric >= 0 ? numeric : null;
}

function durationMinutesFromSeconds(seconds: number): number {
  return seconds <= 0 ? 0 : Math.max(1, Math.round(seconds / 60));
}

function polylineFromLngLat(
  coordinates: unknown,
): LatLng[] | undefined {
  if (coordinates === undefined || coordinates === null) return undefined;
  if (!Array.isArray(coordinates)) throw routingUnavailable('INVALID_ROUTE_RESPONSE');
  if (coordinates.length === 0) return undefined;
  if (coordinates.length < 2) throw routingUnavailable('INVALID_ROUTE_RESPONSE');
  const points: LatLng[] = [];
  for (const item of coordinates) {
    if (!Array.isArray(item) || item.length < 2) throw routingUnavailable('INVALID_ROUTE_RESPONSE');
    const lng = Number(item[0]);
    const lat = Number(item[1]);
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || lat < -90 || lat > 90 || lng < -180 || lng > 180) {
      throw routingUnavailable('INVALID_ROUTE_RESPONSE');
    }
    points.push({ lat, lng });
  }
  return points;
}

/** Decode Google's encoded polyline format into LatLng points. */
export function decodeGoogleEncodedPolyline(encoded: unknown): LatLng[] {
  const text = clean(encoded);
  if (!text) return [];
  const points: LatLng[] = [];
  let index = 0;
  let lat = 0;
  let lng = 0;
  const readValue = (): number => {
    let result = 0;
    let shift = 0;
    let byte = 0;
    do {
      if (index >= text.length || shift > 30) throw routingUnavailable('INVALID_ROUTE_RESPONSE');
      byte = text.charCodeAt(index) - 63;
      index += 1;
      result |= (byte & 0x1f) << shift;
      shift += 5;
    } while (byte >= 0x20);
    return result & 1 ? ~(result >> 1) : result >> 1;
  };
  while (index < text.length) {
    lat += readValue();
    if (index >= text.length) throw routingUnavailable('INVALID_ROUTE_RESPONSE');
    lng += readValue();
    const point = { lat: lat / 1e5, lng: lng / 1e5 };
    if (point.lat < -90 || point.lat > 90 || point.lng < -180 || point.lng > 180) {
      throw routingUnavailable('INVALID_ROUTE_RESPONSE');
    }
    points.push(point);
  }
  return points;
}

abstract class LiveRoutingProviderBase implements RoutingProvider {
  abstract readonly name: string;
  readonly live: boolean;
  readonly devMode = false;
  protected readonly timeoutMs: number;
  protected readonly fetchImpl: RoutingFetch | null;
  protected readonly budget: ProviderDailyBudget;
  protected readonly validation: RoutingConfigValidation;

  protected constructor(
    providerName: string,
    protected readonly env: NodeJS.ProcessEnv,
    options: { fetchImpl?: RoutingFetch } = {},
  ) {
    this.validation = validateLiveRoutingConfig(providerName, env);
    this.live = this.validation.ok;
    const rawTimeout = Number(env?.DELIVERY_ROUTING_TIMEOUT_MS);
    this.timeoutMs = Number.isFinite(rawTimeout)
      ? Math.min(60000, Math.max(1000, Math.trunc(rawTimeout)))
      : DELIVERY_ROUTING_DEFAULT_TIMEOUT_MS;
    this.fetchImpl =
      options.fetchImpl ?? (typeof globalThis.fetch === 'function' ? globalThis.fetch.bind(globalThis) : null);
    this.budget = new ProviderDailyBudget(resolveRoutingDailyCallBudget(env));
  }

  protected assertConfigured(): void {
    if (!this.validation.ok) {
      throw routingUnavailable(this.validation.reason || 'ROUTING_PROVIDER_NOT_CONFIGURED', {
        missingEnv: this.validation.missingEnv,
      });
    }
  }

  protected consumeBudget(): void {
    const before = this.budget.snapshot();
    if (before.status === 'exceeded') throw providerBudgetExceeded('routing', before);
    this.budget.consume();
  }

  budgetSnapshot() {
    return this.budget.snapshot();
  }

  protected assertRouteInput(input: RouteRequest): void {
    if (!input || typeof input !== 'object') {
      throw new BadRequestException('route input requires origin and destination');
    }
    assertValidLatLng(input.origin, 'origin');
    assertValidLatLng(input.destination, 'destination');
  }

  protected async requestJson(
    url: string,
    init: Record<string, any>,
  ): Promise<any> {
    this.assertConfigured();
    if (!this.fetchImpl) throw routingUnavailable('FETCH_UNAVAILABLE');
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    try {
      const response = (await this.fetchImpl(url, {
        ...init,
        method: init.method || 'GET',
        signal: controller.signal,
      })) as RoutingFetchResponse;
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
          data?.message ??
          data?.status;
        throw routingUnavailable(
          `HTTP_${Number(response?.status) || 0}:${safeProviderCode(providerCode)}`,
          { providerStatus: Number(response?.status) || 0 },
        );
      }
      if (!data || typeof data !== 'object') throw routingUnavailable('INVALID_PROVIDER_RESPONSE');
      return data;
    } catch (error: any) {
      if (error instanceof ServiceUnavailableException) throw error;
      if (error?.name === 'AbortError') throw routingUnavailable('TIMEOUT');
      throw routingUnavailable('NETWORK_ERROR');
    } finally {
      clearTimeout(timer);
    }
  }

  protected result(
    distanceKm: number,
    durationMin: number,
    polyline?: LatLng[],
  ): RouteResult {
    return {
      distanceKm: roundKm(distanceKm, 2),
      durationMin,
      approximate: false,
      source: this.name,
      provider: this.name,
      ...(polyline && polyline.length >= 2 ? { polyline } : {}),
    };
  }

  abstract route(input: RouteRequest): Promise<RouteResult>;
}

/** Self-hosted/public OSRM route API (`GET {base}/route/v1/driving/...`). */
export class OsrmRoutingProvider extends LiveRoutingProviderBase {
  readonly name = 'osrm';
  private readonly baseUrl: string;

  constructor(env: NodeJS.ProcessEnv = process.env, options: { fetchImpl?: RoutingFetch } = {}) {
    super('osrm', env, options);
    this.baseUrl = clean(env?.DELIVERY_OSRM_BASE_URL).replace(/\/+$/, '');
  }

  async route(input: RouteRequest): Promise<RouteResult> {
    this.assertConfigured();
    this.assertRouteInput(input);
    this.consumeBudget();
    const coords = `${input.origin.lng},${input.origin.lat};${input.destination.lng},${input.destination.lat}`;
    const url = `${this.baseUrl}/route/v1/driving/${coords}?overview=full&geometries=geojson&steps=false&alternatives=false`;
    const data = await this.requestJson(url, { method: 'GET', headers: { accept: 'application/json' } });
    if (String(data?.code || '').toLowerCase() !== 'ok' || !Array.isArray(data?.routes) || !data.routes.length) {
      throw routingUnavailable('INVALID_ROUTE_RESPONSE');
    }
    const route = data.routes[0];
    const distanceM = finiteNonNegative(route?.distance);
    const durationS = finiteNonNegative(route?.duration);
    if (distanceM === null || durationS === null) throw routingUnavailable('INVALID_ROUTE_RESPONSE');
    const polyline = polylineFromLngLat(route?.geometry?.coordinates);
    return this.result(distanceM / 1000, durationMinutesFromSeconds(durationS), polyline);
  }
}

/** Google Routes API v2 (`computeRoutes`) with encoded polyline decoding. */
export class GoogleRoutesRoutingProvider extends LiveRoutingProviderBase {
  readonly name = 'google';
  private readonly apiKey: string;

  constructor(env: NodeJS.ProcessEnv = process.env, options: { fetchImpl?: RoutingFetch } = {}) {
    super('google', env, options);
    this.apiKey = clean(env?.DELIVERY_ROUTING_API_KEY);
  }

  async route(input: RouteRequest): Promise<RouteResult> {
    this.assertConfigured();
    this.assertRouteInput(input);
    this.consumeBudget();
    const data = await this.requestJson(GOOGLE_ROUTES_URL, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-goog-api-key': this.apiKey,
        'x-goog-fieldmask': 'routes.distanceMeters,routes.duration,routes.polyline.encodedPolyline',
      },
      body: JSON.stringify({
        origin: { location: { latLng: { latitude: input.origin.lat, longitude: input.origin.lng } } },
        destination: {
          location: { latLng: { latitude: input.destination.lat, longitude: input.destination.lng } },
        },
        travelMode: 'DRIVE',
        routingPreference: 'TRAFFIC_UNAWARE',
        computeAlternativeRoutes: false,
        polylineQuality: 'OVERVIEW',
        polylineEncoding: 'ENCODED_POLYLINE',
        units: 'METRIC',
      }),
    });
    if (!Array.isArray(data?.routes) || !data.routes.length) {
      throw routingUnavailable('INVALID_ROUTE_RESPONSE');
    }
    const route = data.routes[0];
    const distanceM = finiteNonNegative(route?.distanceMeters);
    const rawDuration = clean(route?.duration);
    const durationMatch = /^([0-9]+(?:\.[0-9]+)?)s$/.exec(rawDuration);
    if (distanceM === null || !durationMatch) throw routingUnavailable('INVALID_ROUTE_RESPONSE');
    const durationS = finiteNonNegative(durationMatch[1]);
    if (durationS === null) throw routingUnavailable('INVALID_ROUTE_RESPONSE');
    const rawPolyline = route?.polyline?.encodedPolyline;
    const polyline =
      rawPolyline === undefined || rawPolyline === null
        ? undefined
        : decodeGoogleEncodedPolyline(rawPolyline);
    return this.result(distanceM / 1000, durationMinutesFromSeconds(durationS), polyline);
  }
}

/** Mapbox Directions API v5 (`GET /directions/v5/mapbox/driving/...`). */
export class MapboxRoutingProvider extends LiveRoutingProviderBase {
  readonly name = 'mapbox';
  private readonly apiKey: string;

  constructor(env: NodeJS.ProcessEnv = process.env, options: { fetchImpl?: RoutingFetch } = {}) {
    super('mapbox', env, options);
    this.apiKey = clean(env?.DELIVERY_ROUTING_API_KEY);
  }

  async route(input: RouteRequest): Promise<RouteResult> {
    this.assertConfigured();
    this.assertRouteInput(input);
    this.consumeBudget();
    const coords = `${input.origin.lng},${input.origin.lat};${input.destination.lng},${input.destination.lat}`;
    const url =
      `${MAPBOX_DIRECTIONS_BASE_URL}/${coords}` +
      `?geometries=geojson&overview=full&steps=false&alternatives=false&access_token=${encodeURIComponent(this.apiKey)}`;
    const data = await this.requestJson(url, { method: 'GET', headers: { accept: 'application/json' } });
    if (String(data?.code || '').toLowerCase() !== 'ok' || !Array.isArray(data?.routes) || !data.routes.length) {
      throw routingUnavailable('INVALID_ROUTE_RESPONSE');
    }
    const route = data.routes[0];
    const distanceM = finiteNonNegative(route?.distance);
    const durationS = finiteNonNegative(route?.duration);
    if (distanceM === null || durationS === null) throw routingUnavailable('INVALID_ROUTE_RESPONSE');
    const polyline = polylineFromLngLat(route?.geometry?.coordinates);
    return this.result(distanceM / 1000, durationMinutesFromSeconds(durationS), polyline);
  }
}

export function createLiveRoutingProvider(
  selectedProvider: string,
  env: NodeJS.ProcessEnv = process.env,
  options: { fetchImpl?: RoutingFetch } = {},
): RoutingProvider {
  const selected = clean(selectedProvider || env?.DELIVERY_ROUTING_PROVIDER).toLowerCase();
  if (selected === 'osrm') return new OsrmRoutingProvider(env, options);
  if (selected === 'google') return new GoogleRoutesRoutingProvider(env, options);
  if (selected === 'mapbox') return new MapboxRoutingProvider(env, options);
  throw new Error(`Unsupported live routing provider: ${selected || 'unset'}`);
}
