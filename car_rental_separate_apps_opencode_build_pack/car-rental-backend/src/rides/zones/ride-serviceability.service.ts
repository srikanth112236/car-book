import { Injectable } from '@nestjs/common';
import { DeliveryDistanceService } from '../../delivery/address/delivery-distance.service';
import type { RideServiceabilityRequestDto, RideServiceabilityResponseDto } from '../contracts/ride.dto';
import { normalizeRideQuotePoint } from '../quotes/ride-quote.rules';
import { RideZonesService } from './ride-zones.service';
import {
  RIDE_SERVICEABILITY_REASONS,
  isRideZoneOpenAt,
  isRideZoneResolutionFailure,
} from './ride-zone.rules';

export interface RideServiceabilityOptions {
  companyId?: string;
  env?: NodeJS.ProcessEnv;
  now?: Date;
}

/**
 * Local Rides public serviceability resolver (Phase 1.5).
 *
 * Flow: validate points -> resolve one active zone covering pickup+drop
 * (clear reason codes for out-of-zone/different-zone) -> class allowed ->
 * routing provider road distance + ETA (reused DeliveryDistanceService):
 *  - production routing failure fails closed (ROUTING_UNAVAILABLE 200
 *    serviceable:false, no distance claimed) unless the zone explicitly allows
 *    approximate fallback (fallbackDistanceAllowed=true), in which case the
 *    labelled approximate road estimate is returned;
 *  - exact road distance is labelled distanceSource:'road', approximate:false;
 *    approximate/fallback is labelled distanceSource:'haversine_approx',
 *    approximate:true;
 *  - road distance > zone.maxRoadKm -> MAX_ROAD_KM_EXCEEDED.
 * No live driver/vehicle availability is returned or implied.
 */
@Injectable()
export class RideServiceabilityService {
  constructor(
    private readonly zones: RideZonesService,
    private readonly distance: DeliveryDistanceService,
  ) {}

  async check(
    dto: RideServiceabilityRequestDto | Record<string, any>,
    options: RideServiceabilityOptions = {},
  ): Promise<RideServiceabilityResponseDto> {
    const env = options.env ?? process.env;
    const pickup = normalizeRideQuotePoint((dto as any)?.pickup, 'pickup');
    const drop = normalizeRideQuotePoint((dto as any)?.drop, 'drop');

    const resolved = await this.zones.resolveZoneForTrip(pickup, drop, { companyId: options.companyId });
    if (isRideZoneResolutionFailure(resolved)) {
      return {
        serviceable: false,
        reasonCode: resolved.reasonCode,
        ...(resolved.pickupZone?.zoneId ? { zoneId: String(resolved.pickupZone.zoneId) } : {}),
        distanceSource: 'not-evaluated',
        approximate: false,
        currency: 'INR',
        enabledVehicleClasses: [],
      };
    }

    const zone = resolved.zone;
    const zoneId = String(zone.zoneId);
    const enabledVehicleClasses = (zone.enabledVehicleClasses ?? []).map(String);
    if (!isRideZoneOpenAt(zone.serviceHours, options.now)) {
      return {
        serviceable: false,
        reasonCode: RIDE_SERVICEABILITY_REASONS.outsideServiceHours,
        zoneId,
        distanceSource: 'not-evaluated',
        approximate: false,
        currency: 'INR',
        enabledVehicleClasses,
      };
    }
    const requestedClass = (dto as any)?.vehicleClass;
    if (requestedClass && !enabledVehicleClasses.includes(String(requestedClass))) {
      return {
        serviceable: false,
        reasonCode: RIDE_SERVICEABILITY_REASONS.vehicleClassNotEnabled,
        zoneId,
        distanceSource: 'not-evaluated',
        approximate: false,
        currency: 'INR',
        enabledVehicleClasses,
      };
    }

    let route: any;
    try {
      route = await this.distance.route(
        { lat: pickup.lat, lng: pickup.lng },
        { lat: drop.lat, lng: drop.lng },
        { allowApproximate: zone.fallbackDistanceAllowed === true, env },
      );
    } catch {
      return {
        serviceable: false,
        reasonCode: RIDE_SERVICEABILITY_REASONS.routingUnavailable,
        zoneId,
        distanceSource: 'routing-unavailable',
        approximate: false,
        currency: 'INR',
        enabledVehicleClasses,
      };
    }

    const rawDistance = Number(route?.distanceKm);
    const rawDuration = Number(route?.durationMin);
    if (
      !route ||
      !Number.isFinite(rawDistance) ||
      !Number.isFinite(rawDuration) ||
      rawDistance < 0 ||
      rawDuration < 0
    ) {
      return {
        serviceable: false,
        reasonCode: RIDE_SERVICEABILITY_REASONS.routingUnavailable,
        zoneId,
        distanceSource: 'routing-unavailable',
        approximate: false,
        currency: 'INR',
        enabledVehicleClasses,
      };
    }

    const distanceKm = Math.round(rawDistance * 100) / 100;
    const durationMin = Math.max(0, Math.round(rawDuration));
    const approximate = Boolean(route.approximate);
    const measured = {
      zoneId,
      distanceKm,
      durationMin,
      distanceSource: approximate ? ('haversine_approx' as const) : ('road' as const),
      approximate,
      currency: 'INR' as const,
      enabledVehicleClasses,
    };

    const maxRoadKm = Number(zone.maxRoadKm);
    if (Number.isFinite(maxRoadKm) && maxRoadKm > 0 && distanceKm > maxRoadKm) {
      return {
        serviceable: false,
        reasonCode: RIDE_SERVICEABILITY_REASONS.maxRoadKmExceeded,
        ...measured,
      };
    }
    return { serviceable: true, ...measured };
  }
}
