/**
 * Pure customer ride/payment/receipt view helpers (P0.5).
 *
 * All money values come from server snapshots in integer paise. Helpers only
 * pick/format server values and never calculate fares, taxes or discounts.
 */
export interface FareSavingsLike {
  lockedFarePaise?: number;
  fareBeforeDiscountPaise?: number;
  totalPayablePaise?: number;
  discountAppliedPaise?: number;
  cashbackAppliedPaise?: number;
  amountDuePaise?: number;
  amountPaise?: number;
  amountPaidPaise?: number;
  totalChargePaise?: number;
  discountRuleLabel?: string;
  savingsLines?: { code?: string; label?: string; amountPaise?: number }[];
  fare?: { totalChargePaise?: number };
  fareBreakdown?: Record<string, any> | null;
}

export interface FareTotalsView {
  fareBeforeDiscountPaise: number;
  discountPaise: number;
  totalPayablePaise: number;
}

function firstNonNeg(...values: unknown[]): number | undefined {
  for (const value of values) {
    if (value === undefined || value === null || value === '') continue;
    const parsed = Number(value);
    if (Number.isFinite(parsed) && parsed >= 0) return Math.round(parsed);
  }
  return undefined;
}

export function fareDiscountPaise(input: FareSavingsLike | null | undefined): number {
  const discount = Math.max(0, Math.round(Number(input?.discountAppliedPaise) || 0));
  const cashback = Math.max(0, Math.round(Number(input?.cashbackAppliedPaise) || 0));
  return discount + cashback;
}

export function fareDiscountLabel(input: FareSavingsLike | null | undefined): string {
  const lines = Array.isArray(input?.savingsLines) ? input.savingsLines : [];
  const positive = lines.find((line) => Number(line?.amountPaise) > 0);
  const label = positive?.label || lines[0]?.label || input?.discountRuleLabel;
  return label && String(label).trim() ? String(label) : 'Instant ride discount';
}

/** Gross fare before discount, discount total, and net payable from server fields. */
export function fareTotals(input: FareSavingsLike | null | undefined): FareTotalsView {
  const discountPaise = fareDiscountPaise(input);
  const gross = firstNonNeg(
    input?.fareBeforeDiscountPaise,
    input?.lockedFarePaise,
    input?.totalChargePaise,
    input?.fare?.totalChargePaise,
  );
  const amountDue = firstNonNeg(input?.amountDuePaise);
  const amountPaid = firstNonNeg(input?.amountPaidPaise);
  const amount = firstNonNeg(input?.amountPaise);
  const net =
    firstNonNeg(input?.totalPayablePaise) ??
    (amountDue !== undefined && amountDue > 0 ? amountDue : undefined) ??
    (amountPaid !== undefined && amountPaid > 0 ? amountPaid : undefined) ??
    amountDue ??
    amountPaid ??
    amount;
  const fareBeforeDiscountPaise = gross ?? (net !== undefined ? net + discountPaise : 0);
  const totalPayablePaise = net ?? Math.max(0, fareBeforeDiscountPaise - discountPaise);
  return { fareBeforeDiscountPaise, discountPaise, totalPayablePaise };
}
