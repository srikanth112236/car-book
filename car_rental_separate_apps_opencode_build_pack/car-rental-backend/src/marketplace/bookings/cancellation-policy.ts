import { BadRequestException } from '@nestjs/common';

export interface CancellationPolicy {
  /** Full refund when cancelling at least this many hours before pickup. */
  freeHours: number;
  /** Partial refund window threshold in hours before pickup. */
  partialHours: number;
  /** Refund percentage inside the partial window (0-100). */
  partialPct: number;
}

export const DEFAULT_CANCELLATION_POLICY: CancellationPolicy = {
  freeHours: 48,
  partialHours: 24,
  partialPct: 50,
};

const round2 = (n: number) => Math.round(n * 100) / 100;

/** Validate + normalize a seller-supplied policy. Throws on invalid windows. */
export function normalizeCancellationPolicy(input: any): CancellationPolicy {
  if (!input || typeof input !== 'object') return { ...DEFAULT_CANCELLATION_POLICY };
  const freeHours = Number(input.freeHours ?? DEFAULT_CANCELLATION_POLICY.freeHours);
  const partialHours = Number(input.partialHours ?? DEFAULT_CANCELLATION_POLICY.partialHours);
  const partialPct = Number(input.partialPct ?? DEFAULT_CANCELLATION_POLICY.partialPct);
  if (![freeHours, partialHours, partialPct].every((n) => Number.isFinite(n))) {
    throw new BadRequestException('Cancellation policy values must be numbers');
  }
  if (freeHours < 0 || partialHours < 0 || partialHours > freeHours) {
    throw new BadRequestException('Cancellation policy requires 0 <= partialHours <= freeHours');
  }
  if (partialPct < 0 || partialPct > 100) {
    throw new BadRequestException('Cancellation policy partialPct must be between 0 and 100');
  }
  return {
    freeHours: Math.min(24 * 90, freeHours),
    partialHours: Math.min(24 * 90, partialHours),
    partialPct,
  };
}

export interface CancellationEvaluation {
  tier: 'free' | 'partial' | 'none';
  refundPct: number;
  refundAmount: number;
  retainedAmount: number;
  hoursBefore: number;
  policy: CancellationPolicy;
}

/** Pure policy evaluation: given a policy, pickup time and booking total. */
export function evaluateCancellation(
  policyInput: any,
  pickupAt: Date | string,
  now: Date,
  total: number,
): CancellationEvaluation {
  const policy = normalizeCancellationPolicy(policyInput);
  const pickup = pickupAt instanceof Date ? pickupAt : new Date(pickupAt);
  const hoursBefore = Number.isNaN(pickup.getTime())
    ? -1
    : (pickup.getTime() - now.getTime()) / 3_600_000;
  const amount = round2(Math.max(0, Number(total) || 0));

  let tier: CancellationEvaluation['tier'] = 'none';
  let refundPct = 0;
  if (hoursBefore >= policy.freeHours) {
    tier = 'free';
    refundPct = 100;
  } else if (hoursBefore >= policy.partialHours) {
    tier = 'partial';
    refundPct = policy.partialPct;
  }
  const refundAmount = round2((amount * refundPct) / 100);
  return {
    tier,
    refundPct,
    refundAmount,
    retainedAmount: round2(amount - refundAmount),
    hoursBefore: Math.round(hoursBefore * 10) / 10,
    policy,
  };
}
