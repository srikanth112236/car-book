import { RoutingProvider, RouteRequest, RouteResult } from './provider.interfaces';
import { haversineKm, roundKm } from './geo.util';
import { buildApproximateRoutePolyline } from '../maps/delivery-map.geometry';

/**
 * Deterministic local routing adapter (Chunk 0.3).
 * Straight-line Haversine x 1.25 road factor, 22 km/h average city speed.
 * ALWAYS labelled approximate; production must fail closed instead of using this.
 */
export class DevRoutingProvider implements RoutingProvider {
  readonly name = 'dev-haversine';
  readonly live = false;
  readonly devMode = true;
  static readonly ROAD_FACTOR = 1.25;
  static readonly AVG_SPEED_KPH = 22;

  async route(input: RouteRequest): Promise<RouteResult> {
    const straightKm = haversineKm(input.origin, input.destination);
    const distanceKm = roundKm(straightKm * DevRoutingProvider.ROAD_FACTOR, 2);
    const durationMin = distanceKm === 0 ? 0 : Math.max(3, Math.round((distanceKm / DevRoutingProvider.AVG_SPEED_KPH) * 60));
    const polyline = buildApproximateRoutePolyline(input.origin, input.destination, {
      source: 'dev-straight-polyline',
      provider: this.name,
      approximate: true,
    });
    return {
      distanceKm,
      durationMin,
      approximate: true,
      source: 'dev-haversine',
      provider: this.name,
      polyline: polyline.points,
    };
  }
}
