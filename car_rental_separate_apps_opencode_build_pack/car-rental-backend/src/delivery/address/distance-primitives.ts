import { BadRequestException } from '@nestjs/common';
import { haversineKm, roundKm, type LatLng } from '../providers/geo.util';
import { getPincodeCentroid, type PincodeCentroidRecord } from '../geo/pincode-centroids';
import { lookupPincode } from '../../marketplace/locations/pincode-catalog';

const PIN_RE = /^[1-9][0-9]{5}$/;
export const DELIVERY_ROAD_FACTOR_DEFAULT = 1.25;
export const DELIVERY_AVG_SPEED_KPH_DEFAULT = 22;

export interface ResolvedPincodePoint {
  pincode: string;
  geo: LatLng;
  accuracyKm: number;
  precision: PincodeCentroidRecord['precision'];
  source: string;
  h3r8: string;
  h3r9: string;
  city?: string;
  state?: string;
  stateCode?: string;
  district?: string;
  districts: string[];
  areaType?: string;
}

export interface PincodeDistanceResult {
  from: ResolvedPincodePoint;
  to: ResolvedPincodePoint;
  distanceKm: number;
  approximate: true;
  basis: 'straight-line-centroid';
  note: string;
}

function envNumber(env: NodeJS.ProcessEnv, key: string, fallback: number): number {
  const raw = env?.[key];
  if (raw === undefined || String(raw).trim() === '') return fallback;
  const value = Number(raw);
  return Number.isFinite(value) ? value : fallback;
}

function validCoordinate(lat: unknown, lng: unknown, label: string): LatLng {
  const latN = Number(lat);
  const lngN = Number(lng);
  if (!Number.isFinite(latN) || !Number.isFinite(lngN) || latN < -90 || latN > 90 || lngN < -180 || lngN > 180) {
    throw new BadRequestException(`${label} must have valid lat (-90..90) and lng (-180..180)`);
  }
  return { lat: latN, lng: lngN };
}

/** Resolve a PIN to its centroid + India Post metadata, or throw a clear validation error. */
export function resolvePincodePoint(rawPincode: unknown, label = 'pincode'): ResolvedPincodePoint {
  const pin = String(rawPincode ?? '').trim();
  if (!PIN_RE.test(pin)) {
    throw new BadRequestException(`${label} must be a valid 6-digit Indian PIN`);
  }
  const centroid = getPincodeCentroid(pin);
  if (!centroid) {
    throw new BadRequestException(`Unknown ${label} ${pin}: not found in the India PIN directory`);
  }
  const catalog = lookupPincode(pin);
  return {
    pincode: pin,
    geo: { lat: centroid.lat, lng: centroid.lng },
    accuracyKm: centroid.accuracyKm,
    precision: centroid.precision,
    source: centroid.source,
    h3r8: centroid.h3r8,
    h3r9: centroid.h3r9,
    ...(catalog?.city ? { city: catalog.city } : {}),
    ...(catalog?.state ? { state: catalog.state } : {}),
    ...(catalog?.stateCode ? { stateCode: catalog.stateCode } : {}),
    ...(catalog?.district ? { district: catalog.district } : {}),
    districts: [...(catalog?.districts ?? [])],
    ...(catalog?.areaType ? { areaType: catalog.areaType } : {}),
  };
}

/** Great-circle distance in km, explicitly labelled straight-line (NOT road distance). */
export function straightLineMeasurement(a: LatLng, b: LatLng): {
  distanceKm: number;
  approximate: true;
  basis: 'straight-line-haversine';
} {
  const origin = validCoordinate(a?.lat, a?.lng, 'origin');
  const destination = validCoordinate(b?.lat, b?.lng, 'destination');
  return {
    distanceKm: roundKm(haversineKm(origin, destination), 2),
    approximate: true,
    basis: 'straight-line-haversine',
  };
}

export function pincodeStraightLineDistance(fromPincode: unknown, toPincode: unknown): PincodeDistanceResult {
  const from = resolvePincodePoint(fromPincode, 'fromPincode');
  const to = resolvePincodePoint(toPincode, 'toPincode');
  return {
    from,
    to,
    distanceKm: roundKm(haversineKm(from.geo, to.geo), 2),
    approximate: true,
    basis: 'straight-line-centroid',
    note: 'Straight-line Haversine between pincode centroids; NOT road distance. Use the routing provider for road distance.',
  };
}

export interface DeliveryRoadFallbackOptions {
  roadFactor: number;
  avgSpeedKph: number;
}

export function deliveryRoadFallbackOptions(env: NodeJS.ProcessEnv = process.env): DeliveryRoadFallbackOptions {
  const factor = envNumber(env, 'DELIVERY_ROAD_ETA_FACTOR', DELIVERY_ROAD_FACTOR_DEFAULT);
  const speed = envNumber(env, 'DELIVERY_AVG_SPEED_KPH', DELIVERY_AVG_SPEED_KPH_DEFAULT);
  return {
    roadFactor: factor >= 1 && factor <= 3 ? factor : DELIVERY_ROAD_FACTOR_DEFAULT,
    avgSpeedKph: speed >= 5 && speed <= 120 ? speed : DELIVERY_AVG_SPEED_KPH_DEFAULT,
  };
}

export interface RoadMeasurement {
  distanceKm: number;
  durationMin: number;
  straightLineKm: number;
  approximate: boolean;
  source: string;
  provider?: string;
  basis: 'provider-road' | 'provider-approximate' | 'dev-approx-road' | 'haversine-road-estimate';
  fallbackUsed: boolean;
}

/** Haversine-derived road estimate fallback; never claims to be live road distance. */
export function estimateHaversineRoad(
  origin: LatLng,
  destination: LatLng,
  options: Partial<DeliveryRoadFallbackOptions> = {},
): RoadMeasurement {
  const o = validCoordinate(origin?.lat, origin?.lng, 'origin');
  const d = validCoordinate(destination?.lat, destination?.lng, 'destination');
  const envDefaults = deliveryRoadFallbackOptions();
  const factor = options.roadFactor ?? envDefaults.roadFactor;
  const speed = options.avgSpeedKph ?? envDefaults.avgSpeedKph;
  const straightLineKm = roundKm(haversineKm(o, d), 2);
  const distanceKm = roundKm(straightLineKm * factor, 2);
  const durationMin = distanceKm === 0 ? 0 : Math.max(3, Math.round((distanceKm / speed) * 60));
  return {
    distanceKm,
    durationMin,
    straightLineKm,
    approximate: true,
    source: 'haversine-fallback',
    basis: 'haversine-road-estimate',
    fallbackUsed: true,
  };
}
