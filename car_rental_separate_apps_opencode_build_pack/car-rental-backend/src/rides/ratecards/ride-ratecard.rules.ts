import { BadRequestException } from '@nestjs/common';
import type { RideZoneTier } from '../zones/ride-zone.rules';
import { normalizeRideZoneTier } from '../zones/ride-zone.rules';
import { RIDE_VEHICLE_CLASSES } from '../contracts/ride-domain';

/**
 * Pure Local Rides rate-card rules - Phase 1.2.
 * Versioned per (zoneId or cityTier) + vehicleClass; all money integer paise.
 */
export const RATE_CARD_NIGHT_WINDOW_DEFAULT = { start: '22:00', end: '05:00' } as const;
export const RATE_CARD_DEFAULTS = {
  includedKm: 0,
  perMinPaise: 0,
  nightMultiplierBps: 10_000,
  waitingFreeMinutes: 5,
  waitingPerMinPaise: 0,
  freePickupKm: 2,
  pickupPerKmPaise: 0,
  platformFeePaise: 300,
  taxPct: 0,
} as const;

export const RATE_CARD_BOUNDS = {
  baseFarePaise: { min: 0, max: 1_000_000, integer: true },
  includedKm: { min: 0, max: 200, integer: false },
  perKmPaise: { min: 0, max: 100_000, integer: true },
  perMinPaise: { min: 0, max: 10_000, integer: true },
  minFarePaise: { min: 0, max: 1_000_000, integer: true },
  nightMultiplierBps: { min: 10_000, max: 50_000, integer: true },
  waitingFreeMinutes: { min: 0, max: 240, integer: false },
  waitingPerMinPaise: { min: 0, max: 10_000, integer: true },
  freePickupKm: { min: 0, max: 50, integer: false },
  pickupPerKmPaise: { min: 0, max: 10_000, integer: true },
  platformFeePaise: { min: 0, max: 10_000, integer: true },
  taxPct: { min: 0, max: 100, integer: false },
} as const;

const HHMM_RE = /^([01][0-9]|2[0-3]):[0-5][0-9]$/;

export interface RideRateCardNightWindow {
  start: string;
  end: string;
}

export interface NormalizedRateCardPricing {
  baseFarePaise: number;
  includedKm: number;
  perKmPaise: number;
  perMinPaise: number;
  minFarePaise: number;
  nightWindow: RideRateCardNightWindow;
  nightMultiplierBps: number;
  waitingFreeMinutes: number;
  waitingPerMinPaise: number;
  freePickupKm: number;
  pickupPerKmPaise: number;
  platformFeePaise: number;
  taxPct: number;
}

export interface NormalizedRateCardScope {
  zoneId?: string;
  cityTier?: RideZoneTier;
}

export interface RideRateCardInputLike {
  zoneId?: unknown;
  cityTier?: unknown;
  vehicleClass?: unknown;
  baseFarePaise?: unknown;
  includedKm?: unknown;
  perKmPaise?: unknown;
  perMinPaise?: unknown;
  minFarePaise?: unknown;
  nightWindow?: unknown;
  nightMultiplierBps?: unknown;
  waitingFreeMinutes?: unknown;
  waitingPerMinPaise?: unknown;
  freePickupKm?: unknown;
  pickupPerKmPaise?: unknown;
  platformFeePaise?: unknown;
  taxPct?: unknown;
}

function isPlainObject(value: unknown): value is Record<string, any> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null;
}

function boundedNumber(value: unknown, label: string, bounds: { min: number; max: number; integer: boolean }): number {
  const num = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(num) || num < bounds.min || num > bounds.max || (bounds.integer && !Number.isInteger(num))) {
    throw new BadRequestException(
      `${label} must be ${bounds.integer ? 'an integer ' : ''}between ${bounds.min} and ${bounds.max}`,
    );
  }
  return num;
}

export function normalizeRateCardScope(input: {
  zoneId?: unknown;
  cityTier?: unknown;
  rateCardId?: unknown;
}): NormalizedRateCardScope {
  const zoneIdRaw = hasValue(input.zoneId) ? String(input.zoneId).trim() : '';
  const hasCityTier = hasValue(input.cityTier) && String(input.cityTier).trim() !== '';
  if (zoneIdRaw.length > 120) throw new BadRequestException('zoneId must be 120 characters or fewer');
  if (zoneIdRaw && hasCityTier) {
    throw new BadRequestException('Rate card scope must be either zoneId or cityTier, not both');
  }
  if (!zoneIdRaw && !hasCityTier) {
    throw new BadRequestException('Rate card scope requires exactly one of zoneId or cityTier');
  }
  if (zoneIdRaw) return { zoneId: zoneIdRaw };
  return { cityTier: normalizeRideZoneTier(input.cityTier) };
}

export function normalizeRateCardVehicleClass(value: unknown): string {
  const cls = String(value ?? '').trim().toUpperCase();
  if (!(RIDE_VEHICLE_CLASSES as readonly string[]).includes(cls)) {
    throw new BadRequestException(`vehicleClass must be one of ${RIDE_VEHICLE_CLASSES.join(', ')}`);
  }
  return cls;
}

export function normalizeRateCardNightWindow(input: unknown): RideRateCardNightWindow {
  if (input === undefined || input === null) return { ...RATE_CARD_NIGHT_WINDOW_DEFAULT };
  if (!isPlainObject(input)) throw new BadRequestException('nightWindow must be an object { start, end }');
  for (const key of Object.keys(input)) {
    if (!['start', 'end'].includes(key)) throw new BadRequestException(`nightWindow has unknown field '${key}'`);
  }
  const start = String(input.start ?? '').trim();
  const end = String(input.end ?? '').trim();
  if (!HHMM_RE.test(start) || !HHMM_RE.test(end)) throw new BadRequestException('nightWindow start/end must be HH:mm');
  if (start === end) throw new BadRequestException('nightWindow start and end must differ');
  return { start, end };
}

export interface RateCardEffectiveWindow {
  effectiveFrom?: Date;
  effectiveTo?: Date;
}

export function normalizeRateCardEffectiveWindow(input: {
  effectiveFrom?: unknown;
  effectiveTo?: unknown;
}): RateCardEffectiveWindow {
  const out: RateCardEffectiveWindow = {};
  if (hasValue(input.effectiveFrom) && String(input.effectiveFrom).trim() !== '') {
    const from = new Date(String(input.effectiveFrom));
    if (Number.isNaN(from.getTime())) throw new BadRequestException('effectiveFrom must be a valid ISO date');
    out.effectiveFrom = from;
  }
  if (hasValue(input.effectiveTo) && String(input.effectiveTo).trim() !== '') {
    const to = new Date(String(input.effectiveTo));
    if (Number.isNaN(to.getTime())) throw new BadRequestException('effectiveTo must be a valid ISO date');
    out.effectiveTo = to;
  }
  if (out.effectiveFrom && out.effectiveTo && out.effectiveTo.getTime() <= out.effectiveFrom.getTime()) {
    throw new BadRequestException('effectiveTo must be after effectiveFrom');
  }
  return out;
}

/**
 * Normalize pricing fields, inheriting from `base` (latest version) when a
 * next version is created. `baseFarePaise`, `perKmPaise`, `minFarePaise` are
 * required on the first version; other fields fall back to locked defaults.
 */
export function normalizeRideRateCardPricing(
  input: RideRateCardInputLike,
  base?: Partial<NormalizedRateCardPricing> | null,
): NormalizedRateCardPricing {
  const pick = (key: keyof RideRateCardInputLike & keyof NormalizedRateCardPricing): unknown =>
    hasValue(input[key]) ? input[key] : base ? (base as any)[key] : undefined;

  const required = (key: 'baseFarePaise' | 'perKmPaise' | 'minFarePaise'): number => {
    const raw = pick(key);
    if (!hasValue(raw)) throw new BadRequestException(`${key} is required`);
    return boundedNumber(raw, key, RATE_CARD_BOUNDS[key]);
  };
  const optional = (
    key: keyof typeof RATE_CARD_DEFAULTS & keyof NormalizedRateCardPricing,
    fallback: number,
  ): number => {
    const raw = pick(key);
    if (!hasValue(raw)) return fallback;
    return boundedNumber(raw, key, RATE_CARD_BOUNDS[key]);
  };

  const nightWindowInput = hasValue(input.nightWindow)
    ? input.nightWindow
    : base?.nightWindow
      ? base.nightWindow
      : undefined;

  return {
    baseFarePaise: required('baseFarePaise'),
    includedKm: optional('includedKm', RATE_CARD_DEFAULTS.includedKm),
    perKmPaise: required('perKmPaise'),
    perMinPaise: optional('perMinPaise', RATE_CARD_DEFAULTS.perMinPaise),
    minFarePaise: required('minFarePaise'),
    nightWindow: normalizeRateCardNightWindow(nightWindowInput),
    nightMultiplierBps: optional('nightMultiplierBps', RATE_CARD_DEFAULTS.nightMultiplierBps),
    waitingFreeMinutes: optional('waitingFreeMinutes', RATE_CARD_DEFAULTS.waitingFreeMinutes),
    waitingPerMinPaise: optional('waitingPerMinPaise', RATE_CARD_DEFAULTS.waitingPerMinPaise),
    freePickupKm: optional('freePickupKm', RATE_CARD_DEFAULTS.freePickupKm),
    pickupPerKmPaise: optional('pickupPerKmPaise', RATE_CARD_DEFAULTS.pickupPerKmPaise),
    platformFeePaise: optional('platformFeePaise', RATE_CARD_DEFAULTS.platformFeePaise),
    taxPct: optional('taxPct', RATE_CARD_DEFAULTS.taxPct),
  };
}

export function rateCardWindowsOverlap(a: RateCardEffectiveWindow, b: RateCardEffectiveWindow): boolean {
  const aStart = a.effectiveFrom ? a.effectiveFrom.getTime() : Number.NEGATIVE_INFINITY;
  const aEnd = a.effectiveTo ? a.effectiveTo.getTime() : Number.POSITIVE_INFINITY;
  const bStart = b.effectiveFrom ? b.effectiveFrom.getTime() : Number.NEGATIVE_INFINITY;
  const bEnd = b.effectiveTo ? b.effectiveTo.getTime() : Number.POSITIVE_INFINITY;
  return aStart < bEnd && bStart < aEnd;
}

/** Half-open effective interval [effectiveFrom, effectiveTo); missing bounds are open. */
export function isRateCardEffectiveAt(
  card: { active?: boolean; effectiveFrom?: Date | string | null; effectiveTo?: Date | string | null },
  at: Date = new Date(),
): boolean {
  if (!card || card.active === false) return false;
  const time = at.getTime();
  if (card.effectiveFrom) {
    const from = new Date(card.effectiveFrom).getTime();
    if (Number.isFinite(from) && time < from) return false;
  }
  if (card.effectiveTo) {
    const to = new Date(card.effectiveTo).getTime();
    if (Number.isFinite(to) && time >= to) return false;
  }
  return true;
}

/**
 * Resolve the active rate card for a quote/class at a point in time:
 * zone-specific card wins over the city-tier fallback; highest version wins
 * if somehow multiple match. Returns null when nothing is effective.
 */
export function pickActiveRateCard<T extends Record<string, any>>(
  cards: T[],
  query: { zoneId?: string; cityTier?: string; vehicleClass: string; at?: Date },
): T | null {
  const at = query.at ?? new Date();
  const candidates = (cards ?? [])
    .filter((card) => card && card.vehicleClass === query.vehicleClass && isRateCardEffectiveAt(card, at))
    .sort((a, b) => Number(b.version ?? 0) - Number(a.version ?? 0));
  if (query.zoneId) {
    const zoneCard = candidates.find((card) => card.zoneId && String(card.zoneId) === String(query.zoneId));
    if (zoneCard) return zoneCard;
  }
  if (query.cityTier) {
    const tierCard = candidates.find(
      (card) => card.cityTier && String(card.cityTier) === String(query.cityTier),
    );
    if (tierCard) return tierCard;
  }
  return null;
}
