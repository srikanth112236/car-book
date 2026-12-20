import { BadRequestException, Injectable, ServiceUnavailableException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { DeliveryServiceabilityRequestDto, DeliveryServiceabilityResponseDto } from '../contracts/delivery.dto';
import { ServiceZone, ServiceZoneDocument } from '../admin/schemas/service-zone.schema';
import { geoJsonContainsPoint } from '../admin/zone-geometry';
import { DeliveryAddressService, type ResolvedDeliveryAddress } from '../address/delivery-address.service';
import { DeliveryDistanceService } from '../address/delivery-distance.service';
import {
  assertValidParcelForServiceability,
  checkProhibitedParcel,
  eligibleDeliveryVehicleClasses,
  parcelMeasurements,
  type ParcelForServiceability,
} from './serviceability-rules';

export const DELIVERY_MAX_ROAD_KM = 40;

export interface ServiceabilityCheckOptions {
  companyId?: string;
}

export interface ServiceabilityResult extends DeliveryServiceabilityResponseDto {
  /** Additional honesty detail for clients/debugging; additive to the DTO. */
  warnings?: string[];
  /** Tenant owning the matched zone (additive; used by quote pricing lookup). */
  companyId?: string;
}

/**
 * Delivery serviceability (Chunk 2.3): validates pickup/drop addresses, zones,
 * prohibited checks, routing-provider road distance (strictly <= 40 km), ETA
 * range and vehicle-class capacity fit. Fails closed with a clear reasonCode
 * when routing is unavailable and approximation is not allowed (D2).
 */
@Injectable()
export class DeliveryServiceabilityService {
  constructor(
    @InjectModel(ServiceZone.name) private readonly zones: Model<ServiceZoneDocument>,
    private readonly addresses: DeliveryAddressService,
    private readonly distance: DeliveryDistanceService,
  ) {}

  private zoneMatches(zone: any, address: ResolvedDeliveryAddress): { match: boolean; byPincode: boolean } {
    const pincodes = new Set((zone?.pincodes ?? []).map(String));
    if (pincodes.has(address.pincode)) return { match: true, byPincode: true };
    if (zone?.polygonGeoJson && geoJsonContainsPoint(zone.polygonGeoJson, address.geo)) {
      return { match: true, byPincode: false };
    }
    return { match: false, byPincode: false };
  }

  private pickZone(zones: any[], address: ResolvedDeliveryAddress): any | null {
    const matches = zones
      .map((zone) => ({ zone, ...this.zoneMatches(zone, address) }))
      .filter((entry) => entry.match);
    if (matches.length === 0) return null;
    matches.sort(
      (a, b) =>
        Number(b.byPincode) - Number(a.byPincode) ||
        String(a.zone.zoneId ?? '').localeCompare(String(b.zone.zoneId ?? '')),
    );
    return matches[0].zone;
  }

  async check(
    input: DeliveryServiceabilityRequestDto | Record<string, any>,
    options: ServiceabilityCheckOptions = {},
  ): Promise<ServiceabilityResult> {
    if (!input || typeof input !== 'object' || Array.isArray(input)) {
      throw new BadRequestException('Serviceability request body is required');
    }
    const pickupInput = (input as any).pickup;
    const dropInput = (input as any).drop;
    if (!pickupInput || typeof pickupInput !== 'object') throw new BadRequestException('pickup address is required');
    if (!dropInput || typeof dropInput !== 'object') throw new BadRequestException('drop address is required');
    const parcel: ParcelForServiceability = assertValidParcelForServiceability((input as any).parcel);

    // Validate/normalize both addresses (throws clear 400 on invalid/ambiguous address).
    const pair = this.addresses.validateAddressPair(pickupInput, dropInput);
    const pickup = pair.pickup;
    const drop = pair.drop;
    const addressConfidence = Number(Math.min(pickup.addressConfidence, drop.addressConfidence).toFixed(4));
    const warnings = [...pickup.warnings, ...drop.warnings];
    const base = {
      prohibitedCheck: checkProhibitedParcel(parcel),
      addressConfidence,
      ...(warnings.length ? { warnings } : {}),
    };
    if (!base.prohibitedCheck.allowed) {
      return {
        ...base,
        serviceable: false,
        reasonCode: 'PROHIBITED_ITEM',
        approximate: false,
        distanceSource: 'not-evaluated',
        eligibleVehicleClasses: [],
      };
    }

    const query: Record<string, any> = { active: true };
    if (options.companyId) query.companyId = String(options.companyId);
    const zoneRows: any[] = (await this.zones.find(query).lean()) ?? [];
    const activeZones = zoneRows.filter((zone) => zone?.active !== false && (!options.companyId || String(zone.companyId) === String(options.companyId)));
    const pickupZone = this.pickZone(activeZones, pickup);
    if (!pickupZone) {
      return {
        ...base,
        serviceable: false,
        reasonCode: 'PICKUP_OUTSIDE_SERVICE_ZONE',
        approximate: false,
        distanceSource: 'not-evaluated',
        eligibleVehicleClasses: [],
      };
    }
    const sameCompanyZones = activeZones.filter((zone) => String(zone.companyId) === String(pickupZone.companyId));
    const dropZone = this.pickZone(sameCompanyZones, drop);
    if (!dropZone) {
      return {
        ...base,
        serviceable: false,
        reasonCode: 'DROP_OUTSIDE_SERVICE_ZONE',
        approximate: false,
        distanceSource: 'not-evaluated',
        eligibleVehicleClasses: [],
        pickupZoneId: pickupZone.zoneId,
        companyId: pickupZone.companyId,
      };
    }

    const allowApproximate = Boolean(pickupZone.allowApproximateDistance) && Boolean(dropZone.allowApproximateDistance);
    let route;
    try {
      route = await this.distance.route(pickup.geo, drop.geo, { allowApproximate });
    } catch (error) {
      if (error instanceof ServiceUnavailableException) {
        return {
          ...base,
          serviceable: false,
          reasonCode: 'ROUTING_UNAVAILABLE',
          approximate: false,
          distanceSource: 'routing-unavailable',
          eligibleVehicleClasses: [],
          pickupZoneId: pickupZone.zoneId,
          dropZoneId: dropZone.zoneId,
          companyId: pickupZone.companyId,
        };
      }
      throw error;
    }

    const durationMin = Math.max(0, Math.round(route.durationMin));
    const etaMinMinutes = durationMin;
    const etaMaxMinutes = durationMin === 0 ? 0 : Math.max(durationMin + 2, Math.ceil(durationMin * 1.2));
    // D2 names the deterministic dev adapter's public label `haversine-dev`
    // while the internal provider keeps its Track 0 name `dev-haversine`.
    const distanceSource = route.basis === 'dev-approx-road' ? 'haversine-dev' : route.source;
    const measured = {
      ...base,
      distanceKm: route.distanceKm,
      durationMin,
      approximate: route.approximate,
      distanceSource,
      pickupZoneId: pickupZone.zoneId,
      dropZoneId: dropZone.zoneId,
      companyId: pickupZone.companyId,
      etaMinMinutes,
      etaMaxMinutes,
    };

    if (route.distanceKm > DELIVERY_MAX_ROAD_KM) {
      return {
        ...measured,
        serviceable: false,
        reasonCode: 'OUTSIDE_SERVICE_RADIUS',
        eligibleVehicleClasses: [],
      };
    }

    const eligible = eligibleDeliveryVehicleClasses(pickupZone.vehicleClasses, dropZone.vehicleClasses, parcel);
    if (eligible.length === 0) {
      return {
        ...measured,
        serviceable: false,
        reasonCode: 'NO_ELIGIBLE_VEHICLE_CLASS',
        eligibleVehicleClasses: [],
      };
    }
    return {
      ...measured,
      serviceable: true,
      eligibleVehicleClasses: eligible,
    };
  }

  /** Expose parcel volume for callers/quote without recomputing. */
  parcelMeasurements(parcel: DeliveryServiceabilityRequestDto['parcel']) {
    return parcelMeasurements(assertValidParcelForServiceability(parcel));
  }
}
