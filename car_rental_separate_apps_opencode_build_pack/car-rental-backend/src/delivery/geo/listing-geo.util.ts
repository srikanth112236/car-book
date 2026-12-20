import { haversineKm } from '../providers/geo.util';
import { h3CellPair } from './geo.util';
import { centroidGeoJson, getCityCentroid, getPincodeCentroid } from './pincode-centroids';

export interface ListingLocationInput {
  lat?: number;
  lng?: number;
  pincode?: string;
  city?: string;
  area?: string;
  address?: string;
  [key: string]: unknown;
}

export interface ListingGeoFields {
  lat: number;
  lng: number;
  geo: { type: 'Point'; coordinates: [number, number] };
  h3r8: string;
  h3r9: string;
  geoSource: string;
  geoPrecision: string;
  geoAccuracyKm: number;
}

function validLatLng(lat: unknown, lng: unknown): { lat: number; lng: number } | null {
  const a = Number(lat);
  const b = Number(lng);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  if (a < -90 || a > 90 || b < -180 || b > 180) return null;
  return { lat: a, lng: b };
}

/**
 * Derives geo fields for a marketplace listing from explicit coordinates,
 * the PIN centroid catalog, or a city centroid. Never invents coordinates: if
 * neither is available returns null (listing stays unindexed by geo).
 */
export function computeListingGeoFields(location: ListingLocationInput | null | undefined): ListingGeoFields | null {
  if (!location || typeof location !== 'object') return null;
  const explicit = validLatLng(location.lat, location.lng);
  if (explicit) {
    return {
      ...explicit,
      geo: centroidGeoJson(explicit),
      ...h3CellPair(explicit.lat, explicit.lng),
      geoSource: 'listing-location',
      geoPrecision: 'coordinates',
      geoAccuracyKm: 0.5,
    };
  }
  const pin = String(location.pincode || '').trim();
  const centroid = getPincodeCentroid(pin);
  if (centroid) {
    return {
      lat: centroid.lat,
      lng: centroid.lng,
      geo: centroidGeoJson(centroid),
      h3r8: centroid.h3r8,
      h3r9: centroid.h3r9,
      geoSource: 'pincode-centroid',
      geoPrecision: centroid.precision,
      geoAccuracyKm: centroid.accuracyKm,
    };
  }
  const city = getCityCentroid(String(location.city || '').trim());
  if (city) {
    return {
      lat: city.lat,
      lng: city.lng,
      geo: centroidGeoJson(city),
      h3r8: city.h3r8,
      h3r9: city.h3r9,
      geoSource: 'city-centroid',
      geoPrecision: 'city',
      geoAccuracyKm: city.accuracyKm,
    };
  }
  return null;
}

/** Approximate straight-line list-distance helper for tests/backfill. */
export function listingAccuracyKm(fields: ListingGeoFields | null, fallbackKm = 25): number {
  return fields ? Math.max(fields.geoAccuracyKm, 0.1) : fallbackKm;
}

export function listingDistanceKm(
  from: { lat: number; lng: number },
  listing: { lat: number; lng: number },
): number {
  return haversineKm(from, { lat: listing.lat, lng: listing.lng });
}
