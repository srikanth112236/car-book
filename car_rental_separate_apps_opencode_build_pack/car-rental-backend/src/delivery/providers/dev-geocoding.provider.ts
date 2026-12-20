import { GeocodeInput, GeocodeResult, GeocodingProvider } from './provider.interfaces';
import { resolvePincodePoint } from '../address/distance-primitives';

/**
 * Deterministic dev geocoding fixture (Chunk 8.3): resolves 6-digit Indian
 * PIN codes to local pincode-centroid coordinates labelled approximate and
 * returns no results for free-text queries. Never selected in production.
 */
export class DevGeocodingProvider implements GeocodingProvider {
  readonly name = 'dev-geocoding';
  readonly live = false;
  readonly devMode = true;

  async geocode(input: GeocodeInput): Promise<GeocodeResult> {
    const query = String(input?.query ?? '').trim();
    const base = { provider: this.name, live: false, devMode: true };
    if (!/^[1-9][0-9]{5}$/.test(query)) return { ...base, results: [] };
    try {
      const point = resolvePincodePoint(query, 'query');
      const limit = Math.max(1, Math.min(10, Math.trunc(Number(input?.limit) || 5)));
      return {
        ...base,
        results:
          limit > 0
            ? [
                {
                  lat: point.geo.lat,
                  lng: point.geo.lng,
                  label: `Pincode ${point.pincode} centroid (dev approximate)`,
                  source: 'dev-pincode-centroid',
                  approximate: true,
                },
              ]
            : [],
      };
    } catch {
      return { ...base, results: [] };
    }
  }
}
