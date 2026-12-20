import type { RideStop } from './schemas/one-way-ride.schema';

/**
 * One-way ride fare math (Phase 4):
 *   totalPerSeat = basePrice + Σ stop.cost
 * Extras (optional add-ons) are priced separately and never folded into the
 * per-seat fare until selected at booking time.
 */
export interface RidePricingResult {
  basePrice: number;
  stopsTotal: number;
  totalPerSeat: number;
  stopCosts: number[];
  extrasTotal: number;
}

const round2 = (n: number) => Math.round(n * 100) / 100;
const money = (value: unknown): number => {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? round2(n) : 0;
};

export function computeRidePricing(input: {
  basePrice: number;
  stops?: Array<Partial<RideStop>>;
  extras?: Array<{ name?: string; price?: number }>;
}): RidePricingResult {
  const basePrice = money(input.basePrice);
  const stopCosts = (input.stops ?? []).map((stop) => money(stop.cost));
  const stopsTotal = round2(stopCosts.reduce((sum, cost) => sum + cost, 0));
  const extrasTotal = round2((input.extras ?? []).reduce((sum, extra) => sum + money(extra.price), 0));
  return {
    basePrice,
    stopsTotal,
    totalPerSeat: round2(basePrice + stopsTotal),
    stopCosts,
    extrasTotal,
  };
}

/** Normalises a stop for storage: trims place, clamps optional numbers. */
export function normalizeRideStop(stop: Partial<RideStop>): RideStop {
  const out: RideStop = { place: String(stop.place ?? '').trim().slice(0, 80) };
  if (stop.arriveAt !== undefined && String(stop.arriveAt).trim() !== '') {
    out.arriveAt = String(stop.arriveAt).trim().slice(0, 40);
  }
  if (stop.cost !== undefined) out.cost = money(stop.cost);
  if (stop.breakMinutes !== undefined) {
    const minutes = Number(stop.breakMinutes);
    if (Number.isFinite(minutes) && minutes > 0) out.breakMinutes = Math.min(720, Math.floor(minutes));
  }
  if (stop.note !== undefined && String(stop.note).trim() !== '') out.note = String(stop.note).trim().slice(0, 200);
  return out;
}
