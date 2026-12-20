import { BadRequestException } from '@nestjs/common';

export type LatLng = { lat: number; lng: number };

const EARTH_RADIUS_KM = 6371;

export function assertValidLatLng(point: LatLng, label = 'coordinate'): void {
  const lat = Number(point?.lat);
  const lng = Number(point?.lng);
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || lat < -90 || lat > 90 || lng < -180 || lng > 180) {
    throw new BadRequestException(`${label} must have valid lat (-90..90) and lng (-180..180)`);
  }
}

/** Great-circle distance in km (straight line, NOT road distance). */
export function haversineKm(a: LatLng, b: LatLng): number {
  assertValidLatLng(a, 'origin');
  assertValidLatLng(b, 'destination');
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const lat1 = toRad(a.lat);
  const lat2 = toRad(b.lat);
  const h =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
  return 2 * EARTH_RADIUS_KM * Math.asin(Math.min(1, Math.sqrt(h)));
}

export function roundKm(value: number, digits = 2): number {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}
