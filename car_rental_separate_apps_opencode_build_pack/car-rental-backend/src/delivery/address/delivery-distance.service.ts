import { Injectable, Optional, ServiceUnavailableException } from '@nestjs/common';
import { DeliveryProvidersService } from '../providers/delivery-providers.service';
import { assertValidLatLng, type LatLng } from '../providers/geo.util';
import {
  deliveryRoadFallbackOptions,
  estimateHaversineRoad,
  pincodeStraightLineDistance,
  resolvePincodePoint,
  straightLineMeasurement,
  type DeliveryRoadFallbackOptions,
  type PincodeDistanceResult,
  type ResolvedPincodePoint,
  type RoadMeasurement,
} from './distance-primitives';

export interface RoadEstimateOptions {
  /**
   * When false, provider absence/failure/approximate-only result fails closed
   * with 503 ROUTING_PROVIDER_UNAVAILABLE (D2 production dispatch guard).
   * Defaults to true for discovery/estimate callers that explicitly surface
   * the approximate label.
   */
  allowApproximate?: boolean;
  roadFactor?: number;
  avgSpeedKph?: number;
  env?: NodeJS.ProcessEnv;
}

export interface PincodeRouteMeasurement extends RoadMeasurement {
  from: ResolvedPincodePoint;
  to: ResolvedPincodePoint;
}

/**
 * Delivery distance primitives (Chunk 2.2):
 *  - Haversine straight-line distance (explicitly NOT road distance)
 *  - Pincode-centroid distance sanity lookups
 *  - RoutingProvider adapter with honest Haversine road-estimate fallback
 *  - Optional D2 fail-closed mode when approximate distance is not allowed
 */
@Injectable()
export class DeliveryDistanceService {
  constructor(@Optional() private readonly providers?: DeliveryProvidersService) {}

  private routingProvider() {
    try {
      return this.providers?.routing;
    } catch {
      return undefined;
    }
  }

  /** Great-circle km, labelled approximate/straight-line. */
  straightLine(origin: LatLng, destination: LatLng) {
    assertValidLatLng(origin, 'origin');
    assertValidLatLng(destination, 'destination');
    return straightLineMeasurement(origin, destination);
  }

  /** Known-pincode sanity lookup: centroid-to-centroid straight-line km. */
  pincodeDistance(fromPincode: unknown, toPincode: unknown): PincodeDistanceResult {
    return pincodeStraightLineDistance(fromPincode, toPincode);
  }

  resolvePincode(pincode: unknown, label = 'pincode'): ResolvedPincodePoint {
    return resolvePincodePoint(pincode, label);
  }

  /**
   * Road distance + duration via routing provider when available. In dev the
   * deterministic dev adapter is used and labelled approximate; in production
   * an unavailable provider falls back to the labelled Haversine road estimate
   * only when allowApproximate is true, otherwise fails closed (503).
   */
  async route(origin: LatLng, destination: LatLng, options: RoadEstimateOptions = {}): Promise<RoadMeasurement> {
    assertValidLatLng(origin, 'origin');
    assertValidLatLng(destination, 'destination');
    const allowApproximate = options.allowApproximate !== false;
    const straightLineKm = straightLineMeasurement(origin, destination).distanceKm;
    const fallbackOptions: Partial<DeliveryRoadFallbackOptions> = {
      ...(options.roadFactor !== undefined ? { roadFactor: options.roadFactor } : {}),
      ...(options.avgSpeedKph !== undefined ? { avgSpeedKph: options.avgSpeedKph } : {}),
    };
    if (options.env) {
      // Merge caller env overrides for fallback defaults when explicit options absent.
      const fromEnv = deliveryRoadFallbackOptions(options.env);
      if (options.roadFactor === undefined) fallbackOptions.roadFactor = fromEnv.roadFactor;
      if (options.avgSpeedKph === undefined) fallbackOptions.avgSpeedKph = fromEnv.avgSpeedKph;
    }
    const fallback = () => {
      const estimate = estimateHaversineRoad(origin, destination, fallbackOptions);
      return { ...estimate, straightLineKm };
    };
    const provider = this.routingProvider();
    const providerUsable = Boolean(provider && (provider.live || provider.devMode));
    if (providerUsable && provider) {
      try {
        const result = await provider.route({ origin, destination });
        if (
          !result ||
          !Number.isFinite(result.distanceKm) ||
          !Number.isFinite(result.durationMin) ||
          result.distanceKm < 0 ||
          result.durationMin < 0
        ) {
          throw new Error('Routing provider returned invalid distance/duration');
        }
        if (!allowApproximate && result.approximate && !provider.devMode) {
          throw new ServiceUnavailableException({
            code: 'ROUTING_PROVIDER_UNAVAILABLE',
            message: 'Routing provider returned only an approximate distance and approximate fallback is disabled',
          });
        }
        return {
          distanceKm: Math.round(result.distanceKm * 100) / 100,
          durationMin: Math.max(0, Math.round(result.durationMin)),
          straightLineKm,
          approximate: Boolean(result.approximate),
          source: result.provider || result.source || provider.name,
          provider: provider.name,
          basis: result.approximate ? (provider.devMode ? 'dev-approx-road' : 'provider-approximate') : 'provider-road',
          fallbackUsed: false,
        };
      } catch (error) {
        if (error instanceof ServiceUnavailableException) throw error;
        if (!allowApproximate) {
          throw new ServiceUnavailableException({
            code: 'ROUTING_PROVIDER_UNAVAILABLE',
            message: 'Routing provider unavailable and approximate fallback is disabled',
          });
        }
        // fall through to labelled Haversine fallback below
      }
    } else if (!allowApproximate) {
      throw new ServiceUnavailableException({
        code: 'ROUTING_PROVIDER_UNAVAILABLE',
        message: 'Routing provider unavailable and approximate fallback is disabled',
      });
    }
    return fallback();
  }

  async routePincodes(fromPincode: unknown, toPincode: unknown, options: RoadEstimateOptions = {}): Promise<PincodeRouteMeasurement> {
    const from = resolvePincodePoint(fromPincode, 'fromPincode');
    const to = resolvePincodePoint(toPincode, 'toPincode');
    const measurement = await this.route(from.geo, to.geo, options);
    return { from, to, ...measurement };
  }
}
