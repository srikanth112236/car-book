import { MapTileConfig, MapTileProvider } from './provider.interfaces';

/**
 * Live map tile providers (Chunk 8.3): OpenStreetMap raster tiles and Mapbox
 * styles. Config is env-derived and validated without network calls; missing,
 * placeholder or non-HTTPS production URLs fail closed to unavailable
 * adapters in provider resolution. Tokens are returned only in the style URL
 * expected by the map client (Mapbox public token semantics).
 */

export type LiveMapProviderName = 'osm' | 'mapbox' | 'google';

export interface MapConfigValidation {
  ok: boolean;
  missingEnv: string[];
  reason?: string;
}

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
    lower.includes('your_mapbox_token') ||
    lower.includes('your-mapbox-token')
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

export function validateLiveMapConfig(
  selectedProvider: string,
  env: NodeJS.ProcessEnv = process.env,
): MapConfigValidation {
  const selected = clean(selectedProvider || env?.DELIVERY_MAP_PROVIDER).toLowerCase();
  if (selected === 'osm') {
    const tileUrl = clean(env?.DELIVERY_MAP_TILE_URL);
    if (!tileUrl) return { ok: false, missingEnv: ['DELIVERY_MAP_TILE_URL'], reason: 'MISSING_PROVIDER_CREDENTIALS' };
    if (isPlaceholder(tileUrl)) return { ok: false, missingEnv: [], reason: 'MAP_PLACEHOLDER_TILE_URL' };
    const parsed = parseHttpUrl(tileUrl);
    if (!parsed) return { ok: false, missingEnv: [], reason: 'MAP_INVALID_TILE_URL' };
    if (isProduction(env) && parsed.protocol !== 'https:') {
      return { ok: false, missingEnv: [], reason: 'MAP_INSECURE_TILE_URL_IN_PRODUCTION' };
    }
    return { ok: true, missingEnv: [] };
  }
  if (selected === 'mapbox') {
    const token = clean(env?.DELIVERY_MAPBOX_TOKEN);
    if (!token) return { ok: false, missingEnv: ['DELIVERY_MAPBOX_TOKEN'], reason: 'MISSING_PROVIDER_CREDENTIALS' };
    if (isPlaceholder(token)) return { ok: false, missingEnv: [], reason: 'MAP_PLACEHOLDER_CREDENTIALS' };
    const styleUrl = clean(env?.DELIVERY_MAP_STYLE_URL);
    if (styleUrl) {
      if (isPlaceholder(styleUrl)) return { ok: false, missingEnv: [], reason: 'MAP_PLACEHOLDER_STYLE_URL' };
      const parsed = parseHttpUrl(styleUrl);
      if (!parsed) return { ok: false, missingEnv: [], reason: 'MAP_INVALID_STYLE_URL' };
      if (isProduction(env) && parsed.protocol !== 'https:') {
        return { ok: false, missingEnv: [], reason: 'MAP_INSECURE_STYLE_URL_IN_PRODUCTION' };
      }
    }
    return { ok: true, missingEnv: [] };
  }
  if (selected === 'google') {
    const apiKey = clean(env?.DELIVERY_ROUTING_API_KEY || env?.GOOGLE_MAPS_API_KEY);
    if (!apiKey) {
      return {
        ok: false,
        missingEnv: ['DELIVERY_ROUTING_API_KEY'],
        reason: 'MISSING_PROVIDER_CREDENTIALS',
      };
    }
    if (isPlaceholder(apiKey)) {
      return { ok: false, missingEnv: [], reason: 'MAP_PLACEHOLDER_CREDENTIALS' };
    }
    return { ok: true, missingEnv: [] };
  }
  return { ok: false, missingEnv: [], reason: `UNSUPPORTED_PROVIDER:${selected || 'unset'}` };
}

export class OsmMapTileProvider implements MapTileProvider {
  readonly name = 'osm';
  readonly live: boolean;
  readonly devMode = false;
  private readonly tileUrl: string;

  constructor(private readonly env: NodeJS.ProcessEnv = process.env) {
    const validation = validateLiveMapConfig('osm', env);
    this.live = validation.ok;
    this.tileUrl = clean(env?.DELIVERY_MAP_TILE_URL);
  }

  config(): MapTileConfig {
    if (!this.live) throw new Error('OSM map provider is not configured');
    return {
      provider: this.name,
      styleUrl: null,
      tileUrl: this.tileUrl,
      attribution: '© OpenStreetMap contributors',
      offlinePlaceholder: false,
      devMode: false,
    };
  }
}

export class MapboxMapTileProvider implements MapTileProvider {
  readonly name = 'mapbox';
  readonly live: boolean;
  readonly devMode = false;
  private readonly token: string;
  private readonly explicitStyleUrl: string;

  constructor(private readonly env: NodeJS.ProcessEnv = process.env) {
    const validation = validateLiveMapConfig('mapbox', env);
    this.live = validation.ok;
    this.token = clean(env?.DELIVERY_MAPBOX_TOKEN);
    this.explicitStyleUrl = clean(env?.DELIVERY_MAP_STYLE_URL);
  }

  config(): MapTileConfig {
    if (!this.live) throw new Error('Mapbox map provider is not configured');
    const styleUrl =
      this.explicitStyleUrl ||
      `https://api.mapbox.com/styles/v1/mapbox/streets-v12?access_token=${encodeURIComponent(this.token)}`;
    return {
      provider: this.name,
      styleUrl,
      attribution: '© Mapbox © OpenStreetMap',
      offlinePlaceholder: false,
      devMode: false,
    };
  }
}

export class GoogleMapEmbedProvider implements MapTileProvider {
  readonly name = 'google';
  readonly live: boolean;
  readonly devMode = false;

  constructor(private readonly env: NodeJS.ProcessEnv = process.env) {
    this.live = validateLiveMapConfig('google', env).ok;
  }

  /**
   * Google Maps is rendered client-side via the keyless Maps Embed iframe or
   * the Google Maps JavaScript API when VITE_GOOGLE_MAPS_API_KEY is provided.
   * The backend config carries attribution only; no tile URL is exposed.
   */
  config(): MapTileConfig {
    if (!this.live) throw new Error('Google Maps provider is not configured');
    return {
      provider: this.name,
      styleUrl: null,
      attribution: 'Google Maps',
      offlinePlaceholder: false,
      devMode: false,
    };
  }
}

export function createLiveMapProvider(
  selectedProvider: string,
  env: NodeJS.ProcessEnv = process.env,
): MapTileProvider {
  const selected = clean(selectedProvider || env?.DELIVERY_MAP_PROVIDER).toLowerCase();
  if (selected === 'osm') return new OsmMapTileProvider(env);
  if (selected === 'mapbox') return new MapboxMapTileProvider(env);
  if (selected === 'google') return new GoogleMapEmbedProvider(env);
  throw new Error(`Unsupported live map provider: ${selected || 'unset'}`);
}
