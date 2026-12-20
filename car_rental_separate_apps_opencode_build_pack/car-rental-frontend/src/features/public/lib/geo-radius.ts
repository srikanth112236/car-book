/** Pure helpers for the Chunk 1.3 geo radius chip / "Near me" flow. */

export const GEO_RADIUS_PRESETS = [5, 10, 20, 40] as const;
export const GEO_DEFAULT_RADIUS_KM = 10;
export const GEO_MAX_RADIUS_KM = 40;

export type GeolocationErrorLike = { code?: number; message?: string } | null | undefined;

export function roundCoord(value: number): number {
  return Math.round(value * 1e6) / 1e6;
}

export function isValidGeoRadius(value: unknown): value is number {
  const n = Number(value);
  return Number.isFinite(n) && n >= 1 && n <= GEO_MAX_RADIUS_KM;
}

/** Code 1 = permission denied, 2 = position unavailable, 3 = timeout. */
export function geolocationFailureMessage(error: GeolocationErrorLike): string {
  const code = Number(error?.code);
  if (code === 1) return 'Location permission was denied. Enter a pincode manually to search near you.';
  if (code === 2) return 'Your location is unavailable right now. Enter a pincode manually to search near you.';
  if (code === 3) return 'Location lookup timed out. Enter a pincode manually or try Near me again.';
  if (error?.message) return `Could not get your location (${error.message}). Enter a pincode manually to search near you.`;
  return 'Could not get your location. Enter a pincode manually to search near you.';
}

export function geoRadiusChipLabel(input: {
  pincode?: string;
  lat?: number;
  lng?: number;
  radiusKm?: number;
}): string | undefined {
  const radius = isValidGeoRadius(input.radiusKm) ? input.radiusKm : GEO_DEFAULT_RADIUS_KM;
  const hasGeo = input.lat !== undefined && input.lng !== undefined;
  if (input.pincode && hasGeo) return `${input.pincode} · +${radius} km`;
  if (input.pincode) return input.pincode;
  if (hasGeo) return `Near me · +${radius} km`;
  return undefined;
}

export function normalizeManualPinInput(raw: string): string {
  return String(raw || '').replace(/\D/g, '').slice(0, 6);
}

export function isValidIndianPincode(value: string | undefined | null): boolean {
  return /^[1-9][0-9]{5}$/.test(String(value || '').trim());
}
