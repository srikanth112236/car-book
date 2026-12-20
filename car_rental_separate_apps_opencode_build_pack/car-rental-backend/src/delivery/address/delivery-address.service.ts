import { BadRequestException, Injectable } from '@nestjs/common';
import { haversineKm, roundKm, type LatLng } from '../providers/geo.util';
import { centroidGeoJson, normalizeGeoText } from '../geo/pincode-centroids';
import { h3CellPair } from '../geo/geo.util';
import { findLocationCity } from '../../marketplace/locations/location-catalog';
import type { DeliveryAddressDto } from '../contracts/common.dto';
import { resolvePincodePoint, type ResolvedPincodePoint } from './distance-primitives';

export type AddressConfidenceLevel = 'high' | 'medium' | 'low';
export type ResolvedAddressPrecision = ResolvedPincodePoint['precision'] | 'coordinates';

export interface ResolvedDeliveryAddress {
  pincode: string;
  line1?: string;
  locality?: string;
  city?: string;
  state?: string;
  stateCode?: string;
  district?: string;
  areaType?: string;
  canonicalCity?: string;
  canonicalState?: string;
  canonicalStateCode?: string;
  contactName?: string;
  contactPhone?: string;
  notes?: string;
  geo: LatLng;
  geoJson: { type: 'Point'; coordinates: [number, number] };
  h3r8: string;
  h3r9: string;
  accuracyKm: number;
  precision: ResolvedAddressPrecision;
  source: string;
  confidence: number;
  /** Alias matching the serviceability response field `addressConfidence`. */
  addressConfidence: number;
  confidenceLevel: AddressConfidenceLevel;
  approximate: boolean;
  resolvedFrom: 'geo' | 'pincode-centroid';
  warnings: string[];
  displayAddress: string;
}

export interface AddressValidationOptions {
  /** Error label prefix, e.g. `pickup` / `drop`. */
  label?: string;
}

export interface ResolvedAddressPair {
  pickup: ResolvedDeliveryAddress;
  drop: ResolvedDeliveryAddress;
  straightLineKm: number;
  distanceKm: number;
  approximate: boolean;
  basis: 'straight-line-centroid-or-pin';
}

const CONFIDENCE_BY_PRECISION: Record<string, number> = {
  'post-office': 0.85,
  geonames: 0.8,
  district: 0.6,
  city: 0.45,
  prefix: 0.3,
  state: 0.2,
};
const AMBIGUOUS_CENTROID_PRECISIONS = new Set(['prefix', 'state']);
const PHONE_RE = /^[6-9][0-9]{9}$/;
const EXPLICIT_PIN_ACCURACY_KM = 0.05;

function cleanText(value: unknown, max: number): string | undefined {
  if (value === undefined || value === null) return undefined;
  const text = String(value).trim().replace(/\s+/g, ' ');
  if (!text) return undefined;
  return text.slice(0, max);
}

function confidenceLevel(confidence: number): AddressConfidenceLevel {
  if (confidence >= 0.8) return 'high';
  if (confidence >= 0.5) return 'medium';
  return 'low';
}

/**
 * Address capture + validation (Chunk 2.2).
 *
 * Resolves a delivery address from either:
 *  - an explicit map pin (`geo`) — high confidence, validated against the
 *    pincode centroid so a contradictory pin/pincode pair fails clearly; or
 *  - the 19,586-PIN centroid directory — labelled approximate with precision +
 *    +/- accuracyKm and confidence; ambiguous prefix/state fallbacks require an
 *    explicit map pin instead of silently pretending accuracy.
 *
 * City/state inputs are checked against the pincode directory (aliases like
 * Bangalore -> Bengaluru are accepted) so mismatched addresses error clearly.
 */
@Injectable()
export class DeliveryAddressService {
  validateAddress(
    input: DeliveryAddressDto | Record<string, any> | null | undefined,
    options: AddressValidationOptions = {},
  ): ResolvedDeliveryAddress {
    const prefix = options.label ? `${options.label}: ` : '';
    if (!input || typeof input !== 'object' || Array.isArray(input)) {
      throw new BadRequestException(`${prefix}address is required`);
    }
    const point = resolvePincodePoint((input as any).pincode, `${prefix}pincode`);

    const inputLine1 = cleanText((input as any).line1, 200);
    const inputLocality = cleanText((input as any).locality, 120);
    const inputCity = cleanText((input as any).city, 80);
    const inputState = cleanText((input as any).state, 80);
    const inputContactName = cleanText((input as any).contactName, 120);
    const inputContactPhone = cleanText((input as any).contactPhone, 20);
    const inputNotes = cleanText((input as any).notes, 500);
    if (inputContactPhone && !PHONE_RE.test(inputContactPhone)) {
      throw new BadRequestException(`${prefix}contactPhone must be a 10-digit Indian mobile number`);
    }

    // Validate city/state against the PIN directory to catch mismatched addresses.
    if (inputCity) {
      const expected = new Set(
        [point.city, point.district, point.state, point.stateCode, ...(point.districts ?? [])]
          .map((value) => normalizeGeoText(value))
          .filter(Boolean),
      );
      const inputNorm = normalizeGeoText(inputCity);
      const alias = findLocationCity(inputCity)?.name;
      const aliasNorm = alias ? normalizeGeoText(alias) : '';
      if (!expected.has(inputNorm) && !(aliasNorm && expected.has(aliasNorm))) {
        throw new BadRequestException(
          `${prefix}city '${inputCity}' does not match pincode ${point.pincode} (${[point.city, point.state].filter(Boolean).join(', ') || 'unknown area'})`,
        );
      }
    }
    if (inputState) {
      const expectedState = new Set(
        [point.state, point.stateCode].map((value) => normalizeGeoText(value)).filter(Boolean),
      );
      if (!expectedState.has(normalizeGeoText(inputState))) {
        throw new BadRequestException(
          `${prefix}state '${inputState}' does not match pincode ${point.pincode} (${point.state || 'unknown state'})`,
        );
      }
    }

    const warnings: string[] = [];
    const rawGeo = (input as any).geo;
    const hasGeo = rawGeo !== undefined && rawGeo !== null;
    let explicitGeo: LatLng | undefined;
    if (hasGeo) {
      if (typeof rawGeo !== 'object' || Array.isArray(rawGeo)) {
        throw new BadRequestException(`${prefix}geo must be a { lat, lng } object`);
      }
      const lat = Number(rawGeo.lat);
      const lng = Number(rawGeo.lng);
      if (rawGeo.lat === undefined || rawGeo.lng === undefined || !Number.isFinite(lat) || !Number.isFinite(lng)) {
        throw new BadRequestException(`${prefix}geo.lat and geo.lng must be valid numbers`);
      }
      if (lat < -90 || lat > 90 || lng < -180 || lng > 180) {
        throw new BadRequestException(`${prefix}geo must have valid lat (-90..90) and lng (-180..180)`);
      }
      explicitGeo = { lat, lng };
      const gapKm = roundKm(haversineKm(explicitGeo, point.geo), 2);
      const toleranceKm = Math.max(100, Number(point.accuracyKm || 1) * 5);
      if (gapKm > toleranceKm) {
        throw new BadRequestException(
          `${prefix}ambiguous address: map pin is ${gapKm} km from pincode ${point.pincode} centroid (max ${toleranceKm} km); confirm pincode or map pin`,
        );
      }
      if (gapKm > 5) {
        warnings.push(`Map pin is ${gapKm} km from the pincode ${point.pincode} centroid; using the provided map pin.`);
      }
    } else if (AMBIGUOUS_CENTROID_PRECISIONS.has(String(point.precision))) {
      throw new BadRequestException(
        `${prefix}ambiguous address: pincode ${point.pincode} only has a ${point.precision}-level centroid (±${point.accuracyKm} km); add an explicit map pin (geo)`,
      );
    }

    if (!explicitGeo) {
      if (point.precision === 'district' || point.precision === 'city') {
        warnings.push(
          `Pincode ${point.pincode} uses a ${point.precision} fallback centroid (±${point.accuracyKm} km); add an exact map pin for better accuracy.`,
        );
      }
      warnings.push(`Coordinates are approximate pincode-centroid (${point.precision}, ±${point.accuracyKm} km).`);
    }

    const geo = explicitGeo ?? point.geo;
    const accuracyKm = explicitGeo ? EXPLICIT_PIN_ACCURACY_KM : Number(point.accuracyKm);
    const precision: ResolvedAddressPrecision = explicitGeo ? 'coordinates' : point.precision;
    const source = explicitGeo ? 'explicit-map-pin' : point.source;
    const confidence = explicitGeo ? 0.95 : CONFIDENCE_BY_PRECISION[point.precision] ?? 0.4;
    const h3 = explicitGeo ? h3CellPair(geo.lat, geo.lng) : { h3r8: point.h3r8, h3r9: point.h3r9 };
    const city = inputCity ?? point.city;
    const state = inputState ?? point.state;
    const displayAddress = [inputLine1, inputLocality, city, state, point.pincode].filter(Boolean).join(', ');

    return {
      pincode: point.pincode,
      ...(inputLine1 ? { line1: inputLine1 } : {}),
      ...(inputLocality ? { locality: inputLocality } : {}),
      ...(city ? { city } : {}),
      ...(state ? { state } : {}),
      ...(point.stateCode ? { stateCode: point.stateCode } : {}),
      ...(point.district ? { district: point.district } : {}),
      ...(point.areaType ? { areaType: point.areaType } : {}),
      ...(point.city ? { canonicalCity: point.city } : {}),
      ...(point.state ? { canonicalState: point.state } : {}),
      ...(point.stateCode ? { canonicalStateCode: point.stateCode } : {}),
      ...(inputContactName ? { contactName: inputContactName } : {}),
      ...(inputContactPhone ? { contactPhone: inputContactPhone } : {}),
      ...(inputNotes ? { notes: inputNotes } : {}),
      geo,
      geoJson: centroidGeoJson(geo),
      h3r8: h3.h3r8,
      h3r9: h3.h3r9,
      accuracyKm,
      precision,
      source,
      confidence,
      addressConfidence: confidence,
      confidenceLevel: confidenceLevel(confidence),
      approximate: !explicitGeo,
      resolvedFrom: explicitGeo ? 'geo' : 'pincode-centroid',
      warnings,
      displayAddress: displayAddress || `Pincode ${point.pincode}`,
    };
  }

  /** Alias used by later serviceability/quote consumers. */
  resolveAddress(
    input: DeliveryAddressDto | Record<string, any> | null | undefined,
    options: AddressValidationOptions = {},
  ): ResolvedDeliveryAddress {
    return this.validateAddress(input, options);
  }

  /** Alias wording from the plan: capture + validate an address. */
  captureAddress(
    input: DeliveryAddressDto | Record<string, any> | null | undefined,
    options: AddressValidationOptions = {},
  ): ResolvedDeliveryAddress {
    return this.validateAddress(input, options);
  }

  validateAddressPair(
    pickup: DeliveryAddressDto | Record<string, any>,
    drop: DeliveryAddressDto | Record<string, any>,
  ): ResolvedAddressPair {
    const resolvedPickup = this.validateAddress(pickup, { label: 'pickup' });
    const resolvedDrop = this.validateAddress(drop, { label: 'drop' });
    const straightLineKm = roundKm(haversineKm(resolvedPickup.geo, resolvedDrop.geo), 2);
    return {
      pickup: resolvedPickup,
      drop: resolvedDrop,
      straightLineKm,
      distanceKm: straightLineKm,
      approximate: resolvedPickup.approximate || resolvedDrop.approximate,
      basis: 'straight-line-centroid-or-pin',
    };
  }
}
