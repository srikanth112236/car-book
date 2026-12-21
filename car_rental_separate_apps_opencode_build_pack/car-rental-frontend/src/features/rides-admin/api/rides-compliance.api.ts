import { api } from '@/lib/api-client';
import type { RideOpsLedgerEntry } from './rides-ops.api';

export interface RideRiderComplianceView {
  riderId: string;
  paymentPolicy: string;
  paymentPolicyLabel?: string;
  rollingPaymentPolicy?: string;
  onlineSharePct?: number;
  rollingWindowRides?: number;
  payablePaise?: number;
  duesPaise: number;
  slabOverrideRateBps?: number;
  onlineOnlyOverride?: boolean;
  duesCaps?: Record<string, any>;
  reason?: string;
  updatedAt?: string;
  cooldownUntil?: string;
  cooldownActive?: boolean;
  cooldownReason?: string;
}

export interface RideComplianceDuesCapsInput {
  softPaise?: number;
  hardPaise?: number;
}

export interface RideComplianceUpdatePayload {
  slabOverrideRateBps?: number;
  onlineOnlyOverride?: boolean;
  clearOverrides?: boolean;
  duesCaps?: RideComplianceDuesCapsInput;
  clearDuesCaps?: boolean;
  cooldownUntil?: string;
  clearCooldown?: boolean;
  reason: string;
}

export interface RideLedgerAdjustmentPayload {
  type: 'incentive' | 'penalty' | 'adjustment';
  amountPaise: number;
  reason: string;
  referenceId?: string;
}

export interface RideLinkedAccountView {
  riderId: string;
  status: string;
  kycStatus: string;
  payoutReady: boolean;
  blockers: string[];
  method?: string;
  destinationMasked?: string;
  accountHolderNameMasked?: string;
  provider?: string;
  providerAccountId?: string;
  live?: boolean;
  devMode?: boolean;
  disclosure?: string;
  updatedAt?: string;
}

export function newRidesComplianceIdempotencyKey(prefix = 'rides-compliance'): string {
  const random =
    typeof globalThis.crypto?.randomUUID === 'function'
      ? globalThis.crypto.randomUUID()
      : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  return `${prefix}-${random}`.slice(0, 128);
}

export function validateRideComplianceUpdatePayload(
  payload: RideComplianceUpdatePayload,
): { ok: boolean; error?: string } {
  if (!payload || typeof payload !== 'object') return { ok: false, error: 'Compliance update is required' };
  const reason = String(payload.reason ?? '').trim();
  if (reason.length < 5 || reason.length > 500) {
    return { ok: false, error: 'Reason is required (5-500 characters)' };
  }
  const hasChange =
    payload.clearOverrides === true ||
    payload.slabOverrideRateBps !== undefined ||
    payload.onlineOnlyOverride !== undefined ||
    payload.duesCaps !== undefined ||
    payload.clearDuesCaps === true ||
    payload.clearCooldown === true ||
    payload.cooldownUntil !== undefined;
  if (!hasChange) return { ok: false, error: 'At least one compliance change is required' };
  if (
    payload.clearOverrides === true &&
    (payload.slabOverrideRateBps !== undefined || payload.onlineOnlyOverride !== undefined)
  ) {
    return { ok: false, error: 'Clear overrides cannot be combined with slab/online overrides' };
  }
  if (payload.clearDuesCaps === true && payload.duesCaps !== undefined) {
    return { ok: false, error: 'Clear dues caps cannot be combined with a dues caps override' };
  }
  if (payload.clearCooldown === true && payload.cooldownUntil !== undefined) {
    return { ok: false, error: 'Clear cooldown cannot be combined with a cooldown date' };
  }
  if (payload.slabOverrideRateBps !== undefined) {
    const bps = Number(payload.slabOverrideRateBps);
    if (!Number.isSafeInteger(bps) || bps < 0 || bps > 10_000) {
      return { ok: false, error: 'Slab override must be an integer between 0 and 10000 bps' };
    }
  }
  if (payload.slabOverrideRateBps !== undefined && payload.onlineOnlyOverride === false) {
    return { ok: false, error: 'Slab override requires ONLINE_ONLY (onlineOnlyOverride cannot be false)' };
  }
  if (payload.duesCaps !== undefined) {
    const caps = payload.duesCaps;
    if (!caps || typeof caps !== 'object' || Array.isArray(caps)) {
      return { ok: false, error: 'Dues caps must contain softPaise and/or hardPaise' };
    }
    const keys = Object.keys(caps);
    if (keys.some((key) => key !== 'softPaise' && key !== 'hardPaise')) {
      return { ok: false, error: 'Dues caps accept only softPaise and hardPaise' };
    }
    const hasSoft = caps.softPaise !== undefined;
    const hasHard = caps.hardPaise !== undefined;
    if (!hasSoft && !hasHard) return { ok: false, error: 'Enter a soft and/or hard dues cap override' };
    if (hasSoft && (!Number.isSafeInteger(caps.softPaise) || (caps.softPaise as number) < 0)) {
      return { ok: false, error: 'Soft dues cap must be a non-negative integer paise amount' };
    }
    if (hasHard && (!Number.isSafeInteger(caps.hardPaise) || (caps.hardPaise as number) < 0)) {
      return { ok: false, error: 'Hard dues cap must be a non-negative integer paise amount' };
    }
    if (hasSoft && hasHard && (caps.softPaise as number) > (caps.hardPaise as number)) {
      return { ok: false, error: 'Soft dues cap must be less than or equal to the hard cap' };
    }
  }
  if (payload.cooldownUntil !== undefined) {
    const parsed = Date.parse(String(payload.cooldownUntil));
    if (!Number.isFinite(parsed)) return { ok: false, error: 'Cooldown must be a valid ISO date/time' };
  }
  return { ok: true };
}

export function validateRideLedgerAdjustmentPayload(
  payload: RideLedgerAdjustmentPayload,
): { ok: boolean; error?: string } {
  if (!payload || typeof payload !== 'object') return { ok: false, error: 'Adjustment is required' };
  if (!['incentive', 'penalty', 'adjustment'].includes(String(payload.type))) {
    return { ok: false, error: 'Choose incentive, penalty or adjustment' };
  }
  const amount = Number(payload.amountPaise);
  if (!Number.isSafeInteger(amount) || amount === 0) {
    return { ok: false, error: 'Amount must be a non-zero integer paise amount' };
  }
  const reason = String(payload.reason ?? '').trim();
  if (reason.length < 5 || reason.length > 500) {
    return { ok: false, error: 'Reason is required (5-500 characters)' };
  }
  if (payload.referenceId !== undefined && String(payload.referenceId).trim().length > 120) {
    return { ok: false, error: 'Reference id must be 120 characters or fewer' };
  }
  return { ok: true };
}

export const ridesComplianceApi = {
  getCompliance: (riderId: string) =>
    api<RideRiderComplianceView>(`/admin/rides/riders/${encodeURIComponent(riderId)}/compliance`),

  updateCompliance: (
    riderId: string,
    payload: RideComplianceUpdatePayload,
    idempotencyKey: string,
  ) =>
    api<RideRiderComplianceView>(`/admin/rides/riders/${encodeURIComponent(riderId)}/compliance`, {
      method: 'PATCH',
      headers: { 'Idempotency-Key': idempotencyKey },
      body: payload,
    }),

  adjustLedger: (riderId: string, payload: RideLedgerAdjustmentPayload, idempotencyKey: string) =>
    api<RideOpsLedgerEntry>(`/admin/rides/riders/${encodeURIComponent(riderId)}/ledger-adjustments`, {
      method: 'POST',
      headers: { 'Idempotency-Key': idempotencyKey },
      body: payload,
    }),

  getLinkedAccount: (riderId: string) =>
    api<RideLinkedAccountView>(`/admin/rides/riders/${encodeURIComponent(riderId)}/linked-account`),
};
