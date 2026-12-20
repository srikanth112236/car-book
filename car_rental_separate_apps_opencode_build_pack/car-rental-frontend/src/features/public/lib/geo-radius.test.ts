import { describe, expect, it } from 'vitest';
import {
  geoRadiusChipLabel,
  geolocationFailureMessage,
  isValidGeoRadius,
  isValidIndianPincode,
  normalizeManualPinInput,
  roundCoord,
} from './geo-radius';

describe('geo radius + near me helpers (Chunk 1.3)', () => {
  it('builds the removable chip label in PIN · +radius format', () => {
    expect(geoRadiusChipLabel({ pincode: '560001', lat: 12.97, lng: 77.59, radiusKm: 10 })).toBe('560001 · +10 km');
    expect(geoRadiusChipLabel({ pincode: '500081', lat: 17.44, lng: 78.38 })).toBe('500081 · +10 km');
    expect(geoRadiusChipLabel({ pincode: '500081' })).toBe('500081');
    expect(geoRadiusChipLabel({ lat: 12.97, lng: 77.59, radiusKm: 20 })).toBe('Near me · +20 km');
    expect(geoRadiusChipLabel({})).toBeUndefined();
    expect(geoRadiusChipLabel({ lat: 12.97 })).toBeUndefined();
  });

  it('maps geolocation error codes to clear manual-fallback messages', () => {
    expect(geolocationFailureMessage({ code: 1 })).toMatch(/permission.*denied.*pincode/i);
    expect(geolocationFailureMessage({ code: 2 })).toMatch(/unavailable.*pincode/i);
    expect(geolocationFailureMessage({ code: 3 })).toMatch(/timed out.*pincode/i);
    expect(geolocationFailureMessage({ message: 'Network error' })).toMatch(/Network error.*pincode/i);
    expect(geolocationFailureMessage(null)).toMatch(/Could not get your location/i);
  });

  it('validates radius bounds, manual PIN input and coordinate rounding', () => {
    expect(isValidGeoRadius(1)).toBe(true);
    expect(isValidGeoRadius(10)).toBe(true);
    expect(isValidGeoRadius(40)).toBe(true);
    expect(isValidGeoRadius(0)).toBe(false);
    expect(isValidGeoRadius(41)).toBe(false);
    expect(isValidGeoRadius('10')).toBe(true);
    expect(isValidGeoRadius(Number.NaN)).toBe(false);

    expect(normalizeManualPinInput('56a00-01xyz')).toBe('560001');
    expect(normalizeManualPinInput('123456789')).toBe('123456');
    expect(isValidIndianPincode('560001')).toBe(true);
    expect(isValidIndianPincode('012345')).toBe(false);
    expect(isValidIndianPincode('56000')).toBe(false);
    expect(roundCoord(12.9716123456)).toBe(12.971612);
  });
});
