import { Injectable, Optional } from '@nestjs/common';
import { DeliveryProvidersService } from '../providers/delivery-providers.service';
import { assertValidLatLng, type LatLng } from '../providers/geo.util';
import {
  buildApproximateRoutePolyline,
  smoothRiderLocation,
  snapPointToPolyline,
  type RoutePolyline,
  type SnapResult,
  type SmoothedLocationState,
  type SmoothLocationResult,
} from './delivery-map.geometry';

export const DELIVERY_MAP_SNAP_DEFAULT_MAX_DISTANCE_M = 40;
export const DELIVERY_MAP_SNAP_MIN_MAX_DISTANCE_M = 5;
export const DELIVERY_MAP_SNAP_MAX_MAX_DISTANCE_M = 200;
export const DELIVERY_MAP_ROUTE_CACHE_TTL_MS = 5 * 60_000;

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, value));
}

export function resolveMapSnapMaxDistanceM(env: NodeJS.ProcessEnv = process.env): number {
  const raw = env?.DELIVERY_MAP_SNAP_MAX_DISTANCE_M;
  if (raw === undefined || raw === null || String(raw).trim() === '') {
    return DELIVERY_MAP_SNAP_DEFAULT_MAX_DISTANCE_M;
  }
  const parsed = Number(raw);
  return Number.isFinite(parsed)
    ? clamp(parsed, DELIVERY_MAP_SNAP_MIN_MAX_DISTANCE_M, DELIVERY_MAP_SNAP_MAX_MAX_DISTANCE_M)
    : DELIVERY_MAP_SNAP_DEFAULT_MAX_DISTANCE_M;
}

export interface RoutePolylineResult extends RoutePolyline {
  distanceKm?: number;
  durationMin?: number;
}

/**
 * Map polyline + snap + smoothing adapter (Chunk 4.4, Plan 8.4).
 *
 * Uses the routing provider's geometry when it supplies a valid polyline;
 * otherwise returns a deterministic straight-line polyline explicitly marked
 * `approximate: true` (dev/fallback). The dev routing adapter is always
 * approximate; production routing failure never masquerades as exact geometry.
 */
@Injectable()
export class DeliveryMapService {
  private readonly routeCache = new Map<string, { expiresAt: number; value: RoutePolylineResult }>();

  constructor(@Optional() private readonly providers?: DeliveryProvidersService) {}

  private routingProvider() {
    try {
      return this.providers?.routing;
    } catch {
      return undefined;
    }
  }

  private cacheKey(origin: LatLng, destination: LatLng): string {
    return `${origin.lat.toFixed(5)},${origin.lng.toFixed(5)}->${destination.lat.toFixed(5)},${destination.lng.toFixed(5)}`;
  }

  async routePolyline(
    origin: LatLng,
    destination: LatLng,
    options: { env?: NodeJS.ProcessEnv; now?: number } = {},
  ): Promise<RoutePolylineResult> {
    assertValidLatLng(origin, 'origin');
    assertValidLatLng(destination, 'destination');
    const now = Number.isFinite(Number(options.now)) ? Number(options.now) : Date.now();
    const key = this.cacheKey(origin, destination);
    const cached = this.routeCache.get(key);
    if (cached && cached.expiresAt > now) return cached.value;

    const provider = this.routingProvider();
    let result: RoutePolylineResult | null = null;
    if (provider && (provider.live || provider.devMode)) {
      try {
        const route = await provider.route({ origin, destination });
        const geometry = Array.isArray(route?.polyline)
          ? route!.polyline!.filter(
              (point: any) =>
                Number.isFinite(Number(point?.lat)) &&
                Number.isFinite(Number(point?.lng)) &&
                Number(point.lat) >= -90 &&
                Number(point.lat) <= 90 &&
                Number(point.lng) >= -180 &&
                Number(point.lng) <= 180,
            )
          : [];
        if (geometry.length >= 2) {
          result = {
            source: route.source || route.provider || provider.name,
            provider: provider.name,
            approximate: Boolean(route.approximate),
            points: geometry.map((point: any) => ({ lat: Number(point.lat), lng: Number(point.lng) })),
            ...(Number.isFinite(Number(route.distanceKm)) ? { distanceKm: Number(route.distanceKm) } : {}),
            ...(Number.isFinite(Number(route.durationMin)) ? { durationMin: Number(route.durationMin) } : {}),
          };
        } else if (route && Number.isFinite(Number(route.distanceKm))) {
          const approximate = buildApproximateRoutePolyline(origin, destination, {
            source: route.source || `${provider.name}-straight-fallback`,
            provider: provider.name,
            approximate: Boolean(route.approximate),
          });
          result = {
            ...approximate,
            distanceKm: Number(route.distanceKm),
            durationMin: Number(route.durationMin),
          };
        }
      } catch {
        /* provider unavailable -> labelled approximate fallback below */
      }
    }
    if (!result) {
      result = {
        ...buildApproximateRoutePolyline(origin, destination, {
          source: provider ? 'approximate-straight-fallback' : 'approximate-straight-polyline',
          ...(provider ? { provider: provider.name } : {}),
          approximate: true,
        }),
      };
    }
    this.routeCache.set(key, {
      expiresAt: now + DELIVERY_MAP_ROUTE_CACHE_TTL_MS,
      value: result,
    });
    if (this.routeCache.size > 500) {
      const oldestKey = this.routeCache.keys().next().value;
      if (oldestKey) this.routeCache.delete(oldestKey);
    }
    return result;
  }

  snap(
    point: LatLng,
    route: Pick<RoutePolyline, 'points'>,
    options: { maxDistanceM?: number; env?: NodeJS.ProcessEnv } = {},
  ): SnapResult {
    const maxDistanceM =
      options.maxDistanceM !== undefined
        ? clamp(Number(options.maxDistanceM), 0, 100_000)
        : resolveMapSnapMaxDistanceM(options.env ?? process.env);
    return snapPointToPolyline(point, route?.points ?? [], maxDistanceM);
  }

  smooth(
    previous: Partial<SmoothedLocationState> | null | undefined,
    incoming: { lat: number; lng: number; accuracyM: number; ts: Date | string | number },
  ): SmoothLocationResult {
    return smoothRiderLocation(previous, incoming);
  }

  clearRouteCache(): void {
    this.routeCache.clear();
  }
}
