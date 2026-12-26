/**
 * Pure customer quote helpers (P0.4).
 *
 * All money values come from server quote fields in integer paise. Helpers
 * only pick/format server values; they never compute fares or eligibility.
 */
export const DEFAULT_PASS_PRICE_PAISE = 9_900;
export const DEFAULT_PASS_FEE_WAIVED_RIDES = 40;

export interface QuoteSavingsLineLike {
  code?: string;
  label?: string;
  amountPaise?: number;
}

export interface QuoteViewLike {
  passApplied?: boolean;
  platformFeeWaived?: boolean;
  passAvailable?: boolean;
  passPricePaise?: number;
  passMonthlyCapRides?: number;
  discountAppliedPaise?: number;
  cashbackAppliedPaise?: number;
  discountRuleLabel?: string;
  savingsLines?: QuoteSavingsLineLike[];
  payableTotalPaise?: number;
  fare?: { totalChargePaise?: number };
  fareBreakdown?: Record<string, any> | null;
}

export type QuotePassHint =
  | {
      kind: 'active';
      pricePaise: number;
      feeWaivedRides: number;
      feeWaived: boolean;
    }
  | {
      kind: 'upsell';
      pricePaise: number;
      feeWaivedRides: number;
    };

/** Prefer v3 instant discount; fall back to legacy cashback snapshots. */
export function quoteDiscountPaise(input: QuoteViewLike | null | undefined): number {
  const discount = Number(input?.discountAppliedPaise);
  if (Number.isFinite(discount) && discount > 0) return Math.round(discount);
  const legacy = Number(input?.cashbackAppliedPaise);
  return Number.isFinite(legacy) && legacy > 0 ? Math.round(legacy) : 0;
}

/** Net payable from server fields; falls back to total minus server discount. */
export function quotePayablePaise(input: QuoteViewLike | null | undefined): number {
  if (!input) return 0;
  const payable = Number(input.payableTotalPaise);
  if (Number.isFinite(payable) && payable >= 0) return Math.round(payable);
  const total = Math.round(Number(input.fare?.totalChargePaise) || 0);
  return Math.max(0, total - quoteDiscountPaise(input));
}

/** Server discount label, preferring the itemized RIDE_DISCOUNT savings line. */
export function quoteDiscountLabel(input: QuoteViewLike | null | undefined): string {
  const lines = Array.isArray(input?.savingsLines) ? input.savingsLines : [];
  const positive = lines.find((line) => Number(line?.amountPaise) > 0);
  const label = positive?.label || lines[0]?.label || input?.discountRuleLabel;
  return label && String(label).trim() ? String(label) : 'Instant ride discount';
}

export function quotePassAvailable(input: QuoteViewLike | null | undefined): boolean {
  return input?.passAvailable !== false;
}

export function quotePassPricePaise(input: QuoteViewLike | null | undefined): number {
  const value = Number(input?.passPricePaise);
  return Number.isFinite(value) && value > 0 ? Math.round(value) : DEFAULT_PASS_PRICE_PAISE;
}

export function quotePassFeeWaivedRides(input: QuoteViewLike | null | undefined): number {
  const value = Number(input?.passMonthlyCapRides);
  return Number.isFinite(value) && value > 0
    ? Math.floor(value)
    : DEFAULT_PASS_FEE_WAIVED_RIDES;
}

/**
 * Pass footer hint: null when a ride discount is already applied. When a Pass
 * is active but this fare got no discount, explains that instead of upselling.
 */
export function quotePassHint(input: QuoteViewLike | null | undefined): QuotePassHint | null {
  if (!input) return null;
  if (quoteDiscountPaise(input) > 0) return null;
  const pricePaise = quotePassPricePaise(input);
  const feeWaivedRides = quotePassFeeWaivedRides(input);
  if (input.passApplied) {
    return {
      kind: 'active',
      pricePaise,
      feeWaivedRides,
      feeWaived: input.platformFeeWaived === true,
    };
  }
  if (!quotePassAvailable(input)) return null;
  return { kind: 'upsell', pricePaise, feeWaivedRides };
}
