import { BadRequestException } from '@nestjs/common';

export const POOL_ALLOWED_CLASSES = [
  'AUTO',
  'E_AUTO',
  'CAB_ECONOMY',
  'CAB_MINI',
  'CAB_PRIME',
  'CAB_SUV',
] as const;

export const POOL_MAX_SEATS: Record<string, number> = {
  AUTO: 3,
  E_AUTO: 3,
  CAB_ECONOMY: 4,
  CAB_MINI: 4,
  CAB_PRIME: 4,
  CAB_SUV: 6,
};

export const MAX_POOL_DETOUR_KM = 1.5;
export const MAX_POOL_DETOUR_PCT = 15;
export const POOL_CONSENT_TIMEOUT_SECONDS = 20;
export const POOL_DISCOUNT_BPS = 2000; // 20% off co-rider base fare

export type PoolConsentStatus = 'pending' | 'accepted' | 'declined' | 'expired' | 'cancelled';

export interface PoolConsentRecord {
  requestId: string;
  coRiderRideId: string;
  pickupLabel: string;
  dropLabel: string;
  seats: number;
  detourKm: number;
  detourPct: number;
  coRiderFarePaise: number;
  discountPaise: number;
  primaryRebatePaise: number;
  status: PoolConsentStatus;
  requestedAt: string;
  expiresAt: string;
  respondedAt?: string;
}

export interface PoolCoRiderRecord {
  coRiderRideId: string;
  requestId: string;
  pickupLabel: string;
  dropLabel: string;
  seats: number;
  farePaise: number;
  discountPaise: number;
  receiptId: string;
  otpCode: string;
  status: 'awaiting_pickup' | 'on_board' | 'dropped';
  acceptedAt: string;
}

export function isPoolEligibleClass(vehicleClass: unknown): boolean {
  const upper = String(vehicleClass ?? '').trim().toUpperCase();
  return (POOL_ALLOWED_CLASSES as readonly string[]).includes(upper);
}

export function getPoolMaxSeats(vehicleClass: unknown): number {
  const upper = String(vehicleClass ?? '').trim().toUpperCase();
  return POOL_MAX_SEATS[upper] ?? 0;
}

export interface PoolGuardInput {
  vehicleClass: string;
  occupiedSeats: number;
  requestedSeats: number;
  baseDistanceKm: number;
  detourKm: number;
}

export interface PoolGuardResult {
  allowed: boolean;
  reason?: string;
  maxSeats: number;
  remainingSeats: number;
  detourKm: number;
  detourPct: number;
}

/**
 * Validates class eligibility, remaining seat capacity, and detour limits
 * (`detourKm <= 1.5 km` AND `detourPct <= 15%`).
 */
export function checkPoolSeatAndDetourGuard(input: PoolGuardInput): PoolGuardResult {
  const maxSeats = getPoolMaxSeats(input.vehicleClass);
  const occupied = Math.max(1, Math.trunc(Number(input.occupiedSeats) || 1));
  const requested = Math.max(1, Math.trunc(Number(input.requestedSeats) || 1));
  const remainingSeats = Math.max(0, maxSeats - occupied);
  const detourKm = Math.max(0, Math.round((Number(input.detourKm) || 0) * 100) / 100);
  const baseDistanceKm = Math.max(0.1, Number(input.baseDistanceKm) || 0.1);
  const detourPct = Math.round((detourKm / baseDistanceKm) * 1000) / 10;

  if (!isPoolEligibleClass(input.vehicleClass)) {
    return {
      allowed: false,
      reason: 'Shared pool is only available for Auto and Cab rides',
      maxSeats: 0,
      remainingSeats: 0,
      detourKm,
      detourPct,
    };
  }
  if (requested > remainingSeats) {
    return {
      allowed: false,
      reason: `Not enough seats (need ${requested}, only ${remainingSeats} left)`,
      maxSeats,
      remainingSeats,
      detourKm,
      detourPct,
    };
  }
  if (detourKm > MAX_POOL_DETOUR_KM) {
    return {
      allowed: false,
      reason: `Detour ${detourKm.toFixed(2)} km exceeds max ${MAX_POOL_DETOUR_KM} km`,
      maxSeats,
      remainingSeats,
      detourKm,
      detourPct,
    };
  }
  if (detourPct > MAX_POOL_DETOUR_PCT) {
    return {
      allowed: false,
      reason: `Detour ${detourPct.toFixed(1)}% exceeds max ${MAX_POOL_DETOUR_PCT}%`,
      maxSeats,
      remainingSeats,
      detourKm,
      detourPct,
    };
  }

  return { allowed: true, maxSeats, remainingSeats, detourKm, detourPct };
}

export interface PoolFareDiscountResult {
  originalFarePaise: number;
  discountPaise: number;
  coRiderFarePaise: number;
  primaryRebatePaise: number;
}

/** Integer-paise discount math for co-rider + primary rider rebate. */
export function calculatePoolFareDiscount(
  originalFarePaise: number,
  discountBps = POOL_DISCOUNT_BPS,
): PoolFareDiscountResult {
  const original = Math.max(0, Math.trunc(Number(originalFarePaise) || 0));
  const bps = Math.min(5000, Math.max(0, Math.trunc(Number(discountBps) || 0)));
  const discountPaise = Math.round((original * bps) / 10000);
  const coRiderFarePaise = Math.max(0, original - discountPaise);
  const primaryRebatePaise = Math.round(discountPaise * 0.25);
  return { originalFarePaise: original, discountPaise, coRiderFarePaise, primaryRebatePaise };
}

export function resolvePoolConsentExpiry(now: Date, timeoutSec = POOL_CONSENT_TIMEOUT_SECONDS): Date {
  const sec = Math.max(5, Math.trunc(Number(timeoutSec) || POOL_CONSENT_TIMEOUT_SECONDS));
  return new Date(now.getTime() + sec * 1000);
}

export function isPoolConsentExpired(expiresAt: string | Date | undefined, now: Date): boolean {
  if (!expiresAt) return true;
  const date = expiresAt instanceof Date ? expiresAt : new Date(String(expiresAt));
  if (!Number.isFinite(date.getTime())) return true;
  return date.getTime() <= now.getTime();
}

export function normalizePoolDecision(raw: unknown): 'accept' | 'decline' {
  const value = String(raw ?? '').trim().toLowerCase();
  if (value === 'accept' || value === 'decline') return value;
  throw new BadRequestException("decision must be 'accept' or 'decline'");
}
