import { BadRequestException, ServiceUnavailableException } from '@nestjs/common';
import {
  RIDE_PAYMENT_MODES,
  RIDE_QUOTE_TTL_SECONDS_DEFAULT,
  RIDE_QUOTE_TTL_SECONDS_MAX,
} from '../contracts/ride-domain';

/** Pure Local Rides quote helpers - Phase 1.4. */

const PIN_RE = /^[1-9][0-9]{5}$/;

export interface RideQuotePoint {
  lat: number;
  lng: number;
  pincode?: string;
  addressLabel?: string;
}

export interface RideQuoteTokenPayload {
  v: 1;
  quoteId: string;
  companyId: string;
  /** Set only when a pass-entitled quote is bound to a specific customer. */
  customerId?: string;
  zoneId: string;
  vehicleClass: string;
  paymentMode?: string;
  distanceKm: number;
  durationMin: number;
  rateCardId: string;
  rateCardVersion: number;
  fareSubtotalPaise: number;
  platformFeeChargePaise: number;
  totalChargePaise: number;
  iat: number;
  exp: number;
}

export function resolveRideQuoteTtlSeconds(env: NodeJS.ProcessEnv = process.env, override?: number): number {
  const raw = override !== undefined && override !== null ? override : env?.RIDE_QUOTE_TTL_SECONDS;
  if (raw === undefined || raw === null || String(raw).trim() === '') return RIDE_QUOTE_TTL_SECONDS_DEFAULT;
  const value = Number(raw);
  if (!Number.isFinite(value) || value <= 0) return RIDE_QUOTE_TTL_SECONDS_DEFAULT;
  return Math.min(RIDE_QUOTE_TTL_SECONDS_MAX, Math.max(1, Math.trunc(value)));
}

/**
 * Quote token HMAC secret. Production requires an explicit secret; non-prod
 * falls back to a dev fixture secret (the quote still cannot be used without
 * the matching stored hash/record).
 */
export function resolveRideQuoteSecret(env: NodeJS.ProcessEnv = process.env): string {
  const configured = env?.RIDE_QUOTE_SECRET || env?.RIDES_QUOTE_SECRET;
  if (configured && String(configured).trim()) return String(configured).trim();
  if (String(env?.NODE_ENV || '').trim().toLowerCase() === 'production') {
    throw new ServiceUnavailableException({
      code: 'RIDE_PROVIDER_NOT_CONFIGURED',
      message: 'RIDE_QUOTE_SECRET is not configured',
    });
  }
  return 'dev-rides-quote-secret';
}

export function normalizeRideQuotePoint(raw: unknown, label: string): RideQuotePoint {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new BadRequestException(`${label} is required`);
  }
  const source = raw as Record<string, any>;
  const lat = Number(source.lat);
  const lng = Number(source.lng);
  if (!Number.isFinite(lat) || lat < -90 || lat > 90) {
    throw new BadRequestException(`${label}.lat must be between -90 and 90`);
  }
  if (!Number.isFinite(lng) || lng < -180 || lng > 180) {
    throw new BadRequestException(`${label}.lng must be between -180 and 180`);
  }
  const out: RideQuotePoint = { lat, lng };
  if (source.pincode !== undefined && source.pincode !== null && String(source.pincode).trim() !== '') {
    const pin = String(source.pincode).trim();
    if (!PIN_RE.test(pin)) throw new BadRequestException(`${label}.pincode must be a valid 6-digit Indian PIN`);
    out.pincode = pin;
  }
  if (source.addressLabel !== undefined && source.addressLabel !== null && String(source.addressLabel).trim() !== '') {
    const addressLabel = String(source.addressLabel).trim();
    if (addressLabel.length > 200) throw new BadRequestException(`${label}.addressLabel must be 200 characters or fewer`);
    out.addressLabel = addressLabel;
  }
  return out;
}

export function normalizeRideQuotePaymentMode(raw: unknown): string | undefined {
  if (raw === undefined || raw === null || String(raw).trim() === '') return undefined;
  const mode = String(raw).trim().toLowerCase();
  if (!(RIDE_PAYMENT_MODES as readonly string[]).includes(mode)) {
    throw new BadRequestException(`paymentMode must be one of ${RIDE_PAYMENT_MODES.join(', ')}`);
  }
  return mode;
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

export function isValidRideQuoteTokenPayload(parsed: unknown): parsed is RideQuoteTokenPayload {
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return false;
  const p = parsed as Record<string, any>;
  const numeric = [
    'distanceKm',
    'durationMin',
    'rateCardVersion',
    'fareSubtotalPaise',
    'platformFeeChargePaise',
    'totalChargePaise',
    'iat',
    'exp',
  ];
  if (
    p.v !== 1 ||
    !isNonEmptyString(p.quoteId) ||
    !isNonEmptyString(p.companyId) ||
    !isNonEmptyString(p.zoneId) ||
    !isNonEmptyString(p.vehicleClass) ||
    !isNonEmptyString(p.rateCardId)
  ) {
    return false;
  }
  if (p.paymentMode !== undefined && !isNonEmptyString(p.paymentMode)) return false;
  if (p.customerId !== undefined && !isNonEmptyString(p.customerId)) return false;
  for (const key of numeric) {
    if (!Number.isFinite(Number(p[key]))) return false;
  }
  return Number(p.distanceKm) >= 0 && Number(p.durationMin) >= 0 && Number(p.fareSubtotalPaise) >= 0 && Number(p.totalChargePaise) >= 0;
}
