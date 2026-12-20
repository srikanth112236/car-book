/**
 * Shared mobility dispatch primitive - eligibility contract (Phase 2.1).
 *
 * Generic result/gate shapes shared by delivery (RiderEligibilityResult is
 * structurally compatible) and local rides eligibility. Pure types only.
 */
export const DISPATCH_ELIGIBILITY_CATEGORIES = [
  'profile',
  'documents',
  'plan',
  'vehicle',
  'permits',
  'availability',
  'location',
  'workload',
  'restrictions',
  'zone',
  'compliance',
  'wave',
] as const;

export type DispatchEligibilityCategory = string;

export interface DispatchEligibilityBlockingReason {
  code: string;
  category: DispatchEligibilityCategory;
  message: string;
  detail?: Record<string, any>;
}

export interface DispatchEligibilityCategoryCheck {
  passed: boolean;
  codes: string[];
}

export interface DispatchEligibilityResult {
  eligible: boolean;
  companyId: string;
  evaluatedAt: string;
  reasonCodes: string[];
  blockingReasons: DispatchEligibilityBlockingReason[];
  checks: Record<string, DispatchEligibilityCategoryCheck>;
  warnings: string[];
  policy?: Record<string, any>;
}

export interface DispatchEligibilityGate<
  TCandidate,
  TContext,
  TResult extends DispatchEligibilityResult = DispatchEligibilityResult,
  TOptions = unknown,
> {
  evaluate(candidate: TCandidate, context: TContext, options?: TOptions): TResult;
}

/** True when the result passes the hard eligibility gate. */
export function isDispatchEligible(result: DispatchEligibilityResult | null | undefined): boolean {
  return Boolean(result && result.eligible === true && (result.blockingReasons?.length ?? 0) === 0);
}
