import 'reflect-metadata';
import { BadRequestException, ServiceUnavailableException } from '@nestjs/common';
import { DeliveryDistanceService } from '../address/delivery-distance.service';
import { createDeliveryProviders } from './delivery-provider-config';
import {
  DevGeocodingProvider,
} from './dev-geocoding.provider';
import {
  GoogleRoutesRoutingProvider,
  MapboxRoutingProvider,
  OsrmRoutingProvider,
  decodeGoogleEncodedPolyline,
  validateLiveRoutingConfig,
} from './live-routing.providers';
import {
  MapboxMapTileProvider,
  OsmMapTileProvider,
  validateLiveMapConfig,
} from './live-map.providers';
import {
  GoogleGeocodingProvider,
  MapboxGeocodingProvider,
  OsmNominatimGeocodingProvider,
  validateLiveGeocodingConfig,
} from './live-geocoding.providers';
import {
  ProviderDailyBudget,
  evaluateProviderBudgetAlert,
  parseDailyCallBudget,
} from './provider-budget.rules';
import { buildDeliveryMapsReadiness } from './maps-readiness.rules';

const ORIGIN = { lat: 12.9716, lng: 77.5946 };
const DEST = { lat: 12.9352, lng: 77.6245 };
const NOW = new Date('2026-12-20T10:00:00.000Z');

const OSRM_ENV = {
  NODE_ENV: 'production',
  DELIVERY_ROUTING_PROVIDER: 'osrm',
  DELIVERY_OSRM_BASE_URL: 'https://osrm.example.test',
} as NodeJS.ProcessEnv;
const GOOGLE_ENV = {
  NODE_ENV: 'production',
  DELIVERY_ROUTING_PROVIDER: 'google',
  DELIVERY_ROUTING_API_KEY: 'google-routing-key',
} as NodeJS.ProcessEnv;
const MAPBOX_ROUTE_ENV = {
  NODE_ENV: 'production',
  DELIVERY_ROUTING_PROVIDER: 'mapbox',
  DELIVERY_ROUTING_API_KEY: 'mapbox-routing-key',
} as NodeJS.ProcessEnv;

function jsonResponse(body: any, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    text: async () => JSON.stringify(body),
  };
}

describe('live routing, map tile and geocoding providers (Chunk 8.3)', () => {
  describe('config validation + resolution', () => {
    it('validates routing credentials and rejects placeholders/insecure production URLs', () => {
      expect(validateLiveRoutingConfig('osrm', OSRM_ENV)).toEqual({ ok: true, missingEnv: [] });
      expect(validateLiveRoutingConfig('osrm', { NODE_ENV: 'production' })).toMatchObject({
        ok: false,
        reason: 'MISSING_PROVIDER_CREDENTIALS',
        missingEnv: ['DELIVERY_OSRM_BASE_URL'],
      });
      expect(
        validateLiveRoutingConfig('osrm', { ...OSRM_ENV, DELIVERY_OSRM_BASE_URL: 'http://osrm.test' }),
      ).toMatchObject({ ok: false, reason: 'OSRM_INSECURE_BASE_URL_IN_PRODUCTION' });
      expect(
        validateLiveRoutingConfig('osrm', { ...OSRM_ENV, DELIVERY_OSRM_BASE_URL: 'not-a-url' }),
      ).toMatchObject({ ok: false, reason: 'OSRM_INVALID_BASE_URL' });
      expect(validateLiveRoutingConfig('google', GOOGLE_ENV)).toEqual({ ok: true, missingEnv: [] });
      expect(
        validateLiveRoutingConfig('google', { ...GOOGLE_ENV, DELIVERY_ROUTING_API_KEY: 'change-me' }),
      ).toMatchObject({ ok: false, reason: 'ROUTING_PLACEHOLDER_CREDENTIALS' });
      expect(validateLiveRoutingConfig('mapbox', MAPBOX_ROUTE_ENV)).toEqual({ ok: true, missingEnv: [] });
      expect(validateLiveRoutingConfig('unknown', {})).toMatchObject({ ok: false });
    });

    it('validates map tile config and builds live OSM/Mapbox configs', () => {
      expect(validateLiveMapConfig('osm', {})).toMatchObject({
        ok: false,
        missingEnv: ['DELIVERY_MAP_TILE_URL'],
      });
      expect(
        validateLiveMapConfig('osm', {
          NODE_ENV: 'production',
          DELIVERY_MAP_TILE_URL: 'http://tiles.example.test/{z}/{x}/{y}.png',
        }),
      ).toMatchObject({ ok: false, reason: 'MAP_INSECURE_TILE_URL_IN_PRODUCTION' });
      expect(
        validateLiveMapConfig('mapbox', { DELIVERY_MAPBOX_TOKEN: 'placeholder' }),
      ).toMatchObject({ ok: false, reason: 'MAP_PLACEHOLDER_CREDENTIALS' });
      expect(
        validateLiveMapConfig('mapbox', {
          NODE_ENV: 'production',
          DELIVERY_MAPBOX_TOKEN: 'pk.test',
          DELIVERY_MAP_STYLE_URL: 'http://style.example.test/style.json',
        }),
      ).toMatchObject({ ok: false, reason: 'MAP_INSECURE_STYLE_URL_IN_PRODUCTION' });

      const osm = new OsmMapTileProvider({
        NODE_ENV: 'production',
        DELIVERY_MAP_TILE_URL: 'https://tiles.example.test/{z}/{x}/{y}.png',
      });
      expect(osm.live).toBe(true);
      expect(osm.config()).toEqual({
        provider: 'osm',
        styleUrl: null,
        tileUrl: 'https://tiles.example.test/{z}/{x}/{y}.png',
        attribution: '© OpenStreetMap contributors',
        offlinePlaceholder: false,
        devMode: false,
      });

      const mapbox = new MapboxMapTileProvider({
        NODE_ENV: 'production',
        DELIVERY_MAPBOX_TOKEN: 'pk.mapbox-test',
      });
      expect(mapbox.config()).toMatchObject({
        provider: 'mapbox',
        styleUrl: 'https://api.mapbox.com/styles/v1/mapbox/streets-v12?access_token=pk.mapbox-test',
        offlinePlaceholder: false,
        devMode: false,
      });
      const customStyle = new MapboxMapTileProvider({
        NODE_ENV: 'production',
        DELIVERY_MAPBOX_TOKEN: 'pk.mapbox-test',
        DELIVERY_MAP_STYLE_URL: 'https://style.example.test/custom.json',
      });
      expect(customStyle.config().styleUrl).toBe('https://style.example.test/custom.json');
    });

    it('validates geocoding config and resolves dev/live/fail-closed adapters', () => {
      expect(validateLiveGeocodingConfig('osm', {})).toMatchObject({
        ok: false,
        missingEnv: ['DELIVERY_GEOCODING_BASE_URL'],
      });
      expect(
        validateLiveGeocodingConfig('osm', {
          NODE_ENV: 'production',
          DELIVERY_GEOCODING_BASE_URL: 'http://geo.example.test',
        }),
      ).toMatchObject({ ok: false, reason: 'GEOCODING_INSECURE_BASE_URL_IN_PRODUCTION' });
      expect(validateLiveGeocodingConfig('google', GOOGLE_ENV)).toEqual({ ok: true, missingEnv: [] });
      expect(validateLiveGeocodingConfig('mapbox', MAPBOX_ROUTE_ENV)).toEqual({ ok: true, missingEnv: [] });

      const dev = createDeliveryProviders({ NODE_ENV: 'test' });
      expect(dev.routing.name).toBe('dev-haversine');
      expect(dev.map.name).toBe('dev-map');
      expect(dev.geocoding.name).toBe('dev-geocoding');
      expect(dev.statuses.filter((s) => ['routing', 'map', 'geocoding'].includes(s.key)).every((s) => s.mode === 'dev' && s.ready)).toBe(true);

      const production = createDeliveryProviders({
        NODE_ENV: 'production',
        DELIVERY_ROUTING_PROVIDER: 'osrm',
        DELIVERY_OSRM_BASE_URL: 'https://osrm.example.test',
        DELIVERY_MAP_PROVIDER: 'osm',
        DELIVERY_MAP_TILE_URL: 'https://tiles.example.test/{z}/{x}/{y}.png',
        DELIVERY_GEOCODING_PROVIDER: 'osm',
        DELIVERY_GEOCODING_BASE_URL: 'https://geo.example.test',
      });
      for (const key of ['routing', 'map', 'geocoding'] as const) {
        expect(production.statuses.find((s) => s.key === key)).toMatchObject({
          ready: true,
          mode: 'live',
          live: true,
          devMode: false,
          reason: 'LIVE_ADAPTER',
        });
      }
      expect(production.routing.name).toBe('osrm');
      expect(production.map.name).toBe('osm');
      expect(production.geocoding.name).toBe('osm');

      const insecure = createDeliveryProviders({
        NODE_ENV: 'production',
        DELIVERY_ROUTING_PROVIDER: 'osrm',
        DELIVERY_OSRM_BASE_URL: 'http://osrm.example.test',
        DELIVERY_MAP_PROVIDER: 'mapbox',
        DELIVERY_MAPBOX_TOKEN: 'pk.live-token',
        DELIVERY_GEOCODING_PROVIDER: 'google',
        DELIVERY_ROUTING_API_KEY: 'google-key',
      });
      expect(insecure.statuses.find((s) => s.key === 'routing')).toMatchObject({
        ready: false,
        reason: 'OSRM_INSECURE_BASE_URL_IN_PRODUCTION',
      });
      expect(insecure.statuses.find((s) => s.key === 'map')).toMatchObject({ ready: true, mode: 'live' });
      expect(insecure.statuses.find((s) => s.key === 'geocoding')).toMatchObject({ ready: true, mode: 'live' });
      expect(insecure.routing.live).toBe(false);

      const devInProd = createDeliveryProviders({ NODE_ENV: 'production', DELIVERY_GEOCODING_PROVIDER: 'dev' });
      expect(devInProd.statuses.find((s) => s.key === 'geocoding')).toMatchObject({
        ready: false,
        reason: 'DEV_ADAPTER_DISABLED_IN_PRODUCTION',
      });
      expect(devInProd.geocoding.live).toBe(false);
    });
  });

  describe('live routing adapters', () => {
    it('routes with OSRM road distance/ETA + GeoJSON polyline and feeds DeliveryDistanceService exact mode', async () => {
      const calls: Array<{ url: string; init: any }> = [];
      const fetchImpl = jest.fn(async (url: string, init: any) => {
        calls.push({ url, init });
        return jsonResponse({
          code: 'Ok',
          routes: [
            {
              distance: 5234.5,
              duration: 742,
              geometry: {
                coordinates: [
                  [ORIGIN.lng, ORIGIN.lat],
                  [77.61, 12.95],
                  [DEST.lng, DEST.lat],
                ],
              },
            },
          ],
        });
      });
      const provider = new OsrmRoutingProvider(OSRM_ENV, { fetchImpl });
      expect(provider.live).toBe(true);
      expect(provider.devMode).toBe(false);
      const result = await provider.route({ origin: ORIGIN, destination: DEST });
      expect(result).toMatchObject({
        distanceKm: 5.23,
        durationMin: 12,
        approximate: false,
        source: 'osrm',
        provider: 'osrm',
      });
      expect(result.polyline).toEqual([
        ORIGIN,
        { lat: 12.95, lng: 77.61 },
        DEST,
      ]);
      expect(calls[0].url).toBe(
        `https://osrm.example.test/route/v1/driving/${ORIGIN.lng},${ORIGIN.lat};${DEST.lng},${DEST.lat}?overview=full&geometries=geojson&steps=false&alternatives=false`,
      );
      expect(calls[0].init.method).toBe('GET');

      const distance = new DeliveryDistanceService({ routing: provider } as any);
      const measured = await distance.route(ORIGIN, DEST, { allowApproximate: false });
      expect(measured).toMatchObject({
        distanceKm: 5.23,
        durationMin: 12,
        approximate: false,
        source: 'osrm',
        provider: 'osrm',
        basis: 'provider-road',
        fallbackUsed: false,
      });
    });

    it('routes with Google Routes API v2, decodes encoded polyline and fails closed on errors/timeouts/invalid bodies', async () => {
      const encoded = '_p~iF~ps|U_ulLnnqC_mqNvxq`@';
      expect(decodeGoogleEncodedPolyline(encoded)).toEqual([
        { lat: 38.5, lng: -120.2 },
        { lat: 40.7, lng: -120.95 },
        { lat: 43.252, lng: -126.453 },
      ]);
      const calls: Array<{ url: string; init: any }> = [];
      const fetchImpl = jest.fn(async (url: string, init: any) => {
        calls.push({ url, init });
        return jsonResponse({
          routes: [
            {
              distanceMeters: 4200,
              duration: '600s',
              polyline: { encodedPolyline: '_p~iF~ps|U_ulLnnqC' },
            },
          ],
        });
      });
      const provider = new GoogleRoutesRoutingProvider(GOOGLE_ENV, { fetchImpl });
      const result = await provider.route({ origin: ORIGIN, destination: DEST });
      expect(result).toMatchObject({
        distanceKm: 4.2,
        durationMin: 10,
        approximate: false,
        source: 'google',
        provider: 'google',
      });
      expect(result.polyline).toEqual([
        { lat: 38.5, lng: -120.2 },
        { lat: 40.7, lng: -120.95 },
      ]);
      expect(calls[0].url).toBe('https://routes.googleapis.com/directions/v2:computeRoutes');
      expect(calls[0].init.method).toBe('POST');
      expect(calls[0].init.headers['x-goog-api-key']).toBe('google-routing-key');
      expect(calls[0].init.headers['x-goog-fieldmask']).toContain('routes.distanceMeters');
      expect(JSON.parse(calls[0].init.body)).toMatchObject({
        origin: { location: { latLng: { latitude: ORIGIN.lat, longitude: ORIGIN.lng } } },
        destination: { location: { latLng: { latitude: DEST.lat, longitude: DEST.lng } } },
        travelMode: 'DRIVE',
        units: 'METRIC',
      });

      const failing = new GoogleRoutesRoutingProvider(GOOGLE_ENV, {
        fetchImpl: jest.fn(async () => jsonResponse({ error: { status: 'PERMISSION_DENIED' } }, 403)),
      });
      await expect(failing.route({ origin: ORIGIN, destination: DEST })).rejects.toMatchObject({
        status: 503,
        response: expect.objectContaining({
          code: 'ROUTING_PROVIDER_UNAVAILABLE',
          reason: 'HTTP_403:PERMISSION_DENIED',
        }),
      });

      const timeout = new GoogleRoutesRoutingProvider(GOOGLE_ENV, {
        fetchImpl: jest.fn(async () => {
          const err: any = new Error('aborted');
          err.name = 'AbortError';
          throw err;
        }),
      });
      await expect(timeout.route({ origin: ORIGIN, destination: DEST })).rejects.toMatchObject({
        response: expect.objectContaining({ reason: 'TIMEOUT' }),
      });

      const malformed = new GoogleRoutesRoutingProvider(GOOGLE_ENV, {
        fetchImpl: jest.fn(async () => jsonResponse({ routes: [{ distanceMeters: -1, duration: 'oops' }] })),
      });
      await expect(malformed.route({ origin: ORIGIN, destination: DEST })).rejects.toMatchObject({
        response: expect.objectContaining({ reason: 'INVALID_ROUTE_RESPONSE' }),
      });
      await expect(provider.route({ origin: { lat: 999, lng: 0 }, destination: DEST })).rejects.toBeInstanceOf(
        BadRequestException,
      );
    });

    it('routes with Mapbox Directions, enforces the daily call budget and never exceeds it', async () => {
      const calls: string[] = [];
      const fetchImpl = jest.fn(async (url: string) => {
        calls.push(url);
        return jsonResponse({
          code: 'Ok',
          routes: [
            {
              distance: 3100,
              duration: 480,
              geometry: {
                coordinates: [
                  [ORIGIN.lng, ORIGIN.lat],
                  [DEST.lng, DEST.lat],
                ],
              },
            },
          ],
        });
      });
      const env = { ...MAPBOX_ROUTE_ENV, DELIVERY_ROUTING_DAILY_CALL_BUDGET: '1' } as NodeJS.ProcessEnv;
      const provider = new MapboxRoutingProvider(env, { fetchImpl });
      const result = await provider.route({ origin: ORIGIN, destination: DEST });
      expect(result).toMatchObject({
        distanceKm: 3.1,
        durationMin: 8,
        approximate: false,
        source: 'mapbox',
        provider: 'mapbox',
      });
      expect(result.polyline).toEqual([ORIGIN, DEST]);
      expect(calls[0]).toContain('https://api.mapbox.com/directions/v5/mapbox/driving/');
      expect(calls[0]).toContain('geometries=geojson');
      expect(calls[0]).toContain('access_token=mapbox-routing-key');
      expect(provider.budgetSnapshot()).toMatchObject({ used: 1, limit: 1, remaining: 0 });

      await expect(provider.route({ origin: ORIGIN, destination: DEST })).rejects.toMatchObject({
        status: 503,
        response: expect.objectContaining({
          code: 'PROVIDER_QUOTA_EXCEEDED',
          provider: 'routing',
          reason: 'DAILY_CALL_BUDGET_EXCEEDED',
        }),
      });
      expect(calls).toHaveLength(1);

      const invalid = new MapboxRoutingProvider(MAPBOX_ROUTE_ENV, {
        fetchImpl: jest.fn(async () => jsonResponse({ code: 'NoRoute', routes: [] })),
      });
      await expect(invalid.route({ origin: ORIGIN, destination: DEST })).rejects.toMatchObject({
        response: expect.objectContaining({ reason: 'INVALID_ROUTE_RESPONSE' }),
      });
    });
  });

  describe('live geocoding adapters', () => {
    it('geocodes with OSM Nominatim and returns labelled results', async () => {
      const calls: Array<{ url: string; init: any }> = [];
      const fetchImpl = jest.fn(async (url: string, init: any) => {
        calls.push({ url, init });
        return jsonResponse([
          { lat: '12.9716', lon: '77.5946', display_name: 'Bengaluru, Karnataka, India', importance: 0.8 },
          { lat: 'bad', lon: '77.6', display_name: 'Invalid row' },
        ]);
      });
      const provider = new OsmNominatimGeocodingProvider(
        {
          NODE_ENV: 'production',
          DELIVERY_GEOCODING_PROVIDER: 'osm',
          DELIVERY_GEOCODING_BASE_URL: 'https://geo.example.test',
        },
        { fetchImpl },
      );
      const result = await provider.geocode({ query: 'Bengaluru MG Road', limit: 3 });
      expect(result).toMatchObject({ provider: 'osm', live: true, devMode: false });
      expect(result.results).toEqual([
        {
          lat: 12.9716,
          lng: 77.5946,
          label: 'Bengaluru, Karnataka, India',
          confidence: 0.8,
          source: 'osm-nominatim',
          approximate: false,
        },
      ]);
      expect(calls[0].url).toBe(
        'https://geo.example.test/search?format=jsonv2&q=Bengaluru%20MG%20Road&countrycodes=in&limit=3&addressdetails=0',
      );
      expect(calls[0].init.headers['user-agent']).toContain('WheelHouse');
    });

    it('geocodes with Google + Mapbox, handles zero results/proximity and fails closed on provider errors', async () => {
      const googleFetch = jest.fn(async (url: string) => {
        if (url.includes('ZERO')) {
          return jsonResponse({ status: 'ZERO_RESULTS', results: [] });
        }
        if (url.includes('DENIED')) {
          return jsonResponse({ status: 'REQUEST_DENIED', results: [] });
        }
        return jsonResponse({
          status: 'OK',
          results: [
            {
              formatted_address: 'MG Road, Bengaluru, Karnataka, India',
              geometry: { location: { lat: 12.975, lng: 77.606 }, location_type: 'ROOFTOP' },
            },
          ],
        });
      });
      const google = new GoogleGeocodingProvider(GOOGLE_ENV, { fetchImpl: googleFetch });
      const g = await google.geocode({ query: 'MG Road Bengaluru' });
      expect(g.results[0]).toMatchObject({
        lat: 12.975,
        lng: 77.606,
        label: 'MG Road, Bengaluru, Karnataka, India',
        confidence: 0.95,
        source: 'google-geocoding',
      });
      expect(await google.geocode({ query: 'ZERO results' })).toMatchObject({ results: [] });
      await expect(google.geocode({ query: 'DENIED place' })).rejects.toMatchObject({
        status: 503,
        response: expect.objectContaining({
          code: 'GEOCODING_PROVIDER_UNAVAILABLE',
          reason: 'GOOGLE_GEOCODING_REQUEST_DENIED',
        }),
      });

      const mapboxUrls: string[] = [];
      const mapbox = new MapboxGeocodingProvider(MAPBOX_ROUTE_ENV, {
        fetchImpl: jest.fn(async (url: string) => {
          mapboxUrls.push(url);
          return jsonResponse({
            features: [
              {
                center: [77.606, 12.975],
                place_name: 'MG Road, Bengaluru, Karnataka, India',
                relevance: 0.9,
              },
            ],
          });
        }),
      });
      const m = await mapbox.geocode({ query: 'MG Road', proximity: { lat: 12.97, lng: 77.59 } });
      expect(m.results[0]).toMatchObject({
        lat: 12.975,
        lng: 77.606,
        source: 'mapbox-geocoding',
        confidence: 0.9,
      });
      expect(mapboxUrls[0]).toContain('/geocoding/v5/mapbox.places/MG%20Road.json');
      expect(mapboxUrls[0]).toContain('proximity=77.59,12.97');
      await expect(mapbox.geocode({ query: 'MG Road', proximity: { lat: 999, lng: 0 } })).rejects.toBeInstanceOf(
        BadRequestException,
      );
      await expect(mapbox.geocode({ query: 'x' })).rejects.toBeInstanceOf(BadRequestException);
    });

    it('dev geocoding resolves PIN centroids approximately, and geocoding daily budget fails closed', async () => {
      const dev = new DevGeocodingProvider();
      const pin = await dev.geocode({ query: '560001' });
      expect(pin).toMatchObject({ provider: 'dev-geocoding', live: false, devMode: true });
      expect(pin.results[0]).toMatchObject({
        source: 'dev-pincode-centroid',
        approximate: true,
      });
      expect(pin.results[0].lat).toBeGreaterThan(12);
      expect(pin.results[0].lat).toBeLessThan(14);
      expect((await dev.geocode({ query: 'MG Road' })).results).toEqual([]);

      const env = { ...GOOGLE_ENV, DELIVERY_GEOCODING_DAILY_CALL_BUDGET: '1' } as NodeJS.ProcessEnv;
      const fetchImpl = jest.fn(async () =>
        jsonResponse({ status: 'ZERO_RESULTS', results: [] }),
      );
      const provider = new GoogleGeocodingProvider(env, { fetchImpl });
      await provider.geocode({ query: 'first query' });
      await expect(provider.geocode({ query: 'second query' })).rejects.toMatchObject({
        response: expect.objectContaining({
          code: 'PROVIDER_QUOTA_EXCEEDED',
          provider: 'geocoding',
        }),
      });
      expect(fetchImpl).toHaveBeenCalledTimes(1);
    });
  });

  describe('provider budgets + maps readiness', () => {
    it('parses call budgets, rolls daily counters and raises advisory alert levels', () => {
      expect(parseDailyCallBudget('')).toBe(0);
      expect(parseDailyCallBudget('abc')).toBe(0);
      expect(parseDailyCallBudget('-5')).toBe(0);
      expect(parseDailyCallBudget('12.9')).toBe(12);
      expect(parseDailyCallBudget('99999999')).toBe(10_000_000);
      expect(evaluateProviderBudgetAlert(0, 0)).toEqual({ level: 'none', ratio: 0 });
      expect(evaluateProviderBudgetAlert(8, 10)).toEqual({ level: 'warning', ratio: 0.8 });
      expect(evaluateProviderBudgetAlert(10, 10)).toEqual({ level: 'critical', ratio: 1 });

      let now = NOW;
      const budget = new ProviderDailyBudget(2, () => now);
      expect(budget.snapshot()).toMatchObject({ used: 0, limit: 2, remaining: 2, status: 'ok' });
      budget.consume();
      expect(budget.snapshot()).toMatchObject({ used: 1, remaining: 1, status: 'ok' });
      budget.consume();
      expect(budget.snapshot()).toMatchObject({ used: 2, remaining: 0, status: 'exceeded' });
      expect(budget.consume()).toMatchObject({ used: 2, status: 'exceeded' });
      now = new Date('2026-12-21T00:00:01.000Z');
      expect(budget.snapshot()).toMatchObject({ used: 0, remaining: 2, status: 'ok' });
    });

    it('reports honest blockers in production and never claims live readiness without providers/refs/caps', () => {
      const dev = buildDeliveryMapsReadiness({ env: { NODE_ENV: 'test' }, now: NOW });
      expect(dev).toMatchObject({
        production: false,
        ok: true,
        liveReady: false,
        deliveryEnabled: false,
      });
      expect(dev.externalEvidence).toEqual({
        mapsBudgetApproval: false,
        routingBudgetCap: false,
        geocodingBudgetCap: false,
      });
      expect(dev.warnings.some((line) => line.startsWith('maps_budget_approval'))).toBe(true);

      const productionEnv = {
        NODE_ENV: 'production',
        DELIVERY_ENABLED: 'true',
        DELIVERY_ROUTING_PROVIDER: 'osrm',
        DELIVERY_OSRM_BASE_URL: 'https://osrm.example.test',
        DELIVERY_MAP_PROVIDER: 'osm',
        DELIVERY_MAP_TILE_URL: 'https://tiles.example.test/{z}/{x}/{y}.png',
        DELIVERY_GEOCODING_PROVIDER: 'osm',
        DELIVERY_GEOCODING_BASE_URL: 'https://geo.example.test',
        DELIVERY_MAPS_BUDGET_APPROVAL_REF: 'ops/maps-budget-2026-12',
        DELIVERY_ROUTING_DAILY_CALL_BUDGET: '50000',
        DELIVERY_GEOCODING_DAILY_CALL_BUDGET: '5000',
      } as NodeJS.ProcessEnv;
      const live = buildDeliveryMapsReadiness({ env: productionEnv, now: NOW });
      expect(live.blockers).toEqual([]);
      expect(live.ok).toBe(true);
      expect(live.liveReady).toBe(true);
      expect(live.externalEvidence).toEqual({
        mapsBudgetApproval: true,
        routingBudgetCap: true,
        geocodingBudgetCap: true,
      });
      expect(live.budgets).toEqual({
        routingDailyCallBudget: 50000,
        geocodingDailyCallBudget: 5000,
      });

      const missingRefs = buildDeliveryMapsReadiness({
        env: {
          NODE_ENV: 'production',
          DELIVERY_ROUTING_PROVIDER: 'osrm',
          DELIVERY_OSRM_BASE_URL: 'https://osrm.example.test',
          DELIVERY_MAP_PROVIDER: 'dev',
          DELIVERY_GEOCODING_PROVIDER: 'osm',
          DELIVERY_GEOCODING_BASE_URL: 'http://geo.example.test',
        },
        now: NOW,
      });
      expect(missingRefs.ok).toBe(false);
      expect(missingRefs.blockers).toEqual(
        expect.arrayContaining([
          expect.stringContaining('delivery_enabled'),
          expect.stringContaining('map_provider'),
          expect.stringContaining('geocoding_provider'),
          expect.stringContaining('maps_budget_approval'),
          expect.stringContaining('routing_daily_budget'),
          expect.stringContaining('geocoding_daily_budget'),
        ]),
      );
    });
  });
});
