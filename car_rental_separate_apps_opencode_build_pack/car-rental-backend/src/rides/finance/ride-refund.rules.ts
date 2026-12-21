import { BadRequestException } from '@nestjs/common';
import { createHash } from 'crypto';
import { isOnlineRidePaymentMode } from './ride-financial.rules';

/**
 * Pure Local Rides refund/reversal snapshot rules (Phase 3.5).
 *
 * Refunds are recorded as append-only reversing ledger entries (never edits to
 * the immutable financial row or original ledger). Payment-provider refunds are
 * never claimed live here: online/company_qr refunds carry a dev/pending
 * provider snapshot (`live:false`, explicit disclosure) until Phase 4/5
 * provider wiring; cash/offline refunds are recorded as manual refund due.
 */

export const RIDE_DEV_REFUND_DISCLOSURE =
  'Dev refund adapter (rides): refund recorded as pending provider confirmation; no real gateway refund was sent and no live provider is connected.';

export const RIDE_REFUND_PROVIDER_PROCESSED_DISCLOSURE =
  'Provider refund request accepted; final settlement is confirmed by the gateway and reconciled by verified refund webhook.';
export const RIDE_REFUND_PROVIDER_FAILED_DISCLOSURE =
  'Provider refund request failed; the cancellation is recorded and the refund remains pending for retry or ops follow-up. No live refund is claimed.';

export type RideRefundStatus =
  | 'no_refund_due'
  | 'provider_refund_pending'
  | 'provider_refund_processed'
  | 'provider_refund_failed'
  | 'manual_refund_due';

export type RideProviderRefundStatus = 'pending_provider' | 'processed' | 'failed';

export interface RideProviderRefundSnapshot {
  required: true;
  status: RideProviderRefundStatus;
  provider: string;
  live: boolean;
  devMode: boolean;
  disclosure: string;
  providerRefundId?: string;
  processedAt?: string;
  failedAt?: string;
  reasonCode?: string;
  retryable?: boolean;
  attempts?: number;
}

export interface RideRefundSnapshotInput {
  companyId: string;
  rideId: string;
  riderId?: string | null;
  kind: 'cancellation' | 'dispute';
  paymentMode?: string | null;
  paymentStatusBefore?: string | null;
  amountPaidPaise?: number;
  refundDuePaise: number;
  feePaise?: number;
  chargeBreakdown?: Record<string, any> | null;
  reasonCode?: string;
  actorId?: string;
  now?: Date;
  reversalEntryIds?: string[];
  reversedOriginalEntryIds?: string[];
  partial?: boolean;
}

export interface RideRefundSnapshot {
  refundId: string;
  kind: 'cancellation' | 'dispute';
  companyId: string;
  rideId: string;
  riderId?: string;
  amountPaise: number;
  feePaise: number;
  paymentMode: string | null;
  paymentStatusBefore: string | null;
  paymentStatusAfter: string;
  status: RideRefundStatus;
  providerRefund?: RideProviderRefundSnapshot;
  reversalEntryIds: string[];
  reversedOriginalEntryIds: string[];
  partial: boolean;
  reasonCode?: string;
  actorId?: string;
  processedAt: string;
  chargeBreakdown?: Record<string, any>;
}

function nonNegativeInt(value: unknown, label: string): number {
  const num = Number(value ?? 0);
  if (!Number.isSafeInteger(num) || num < 0) {
    throw new BadRequestException({ code: 'RIDE_REFUND_NOT_ALLOWED', message: `${label} must be a non-negative integer paise amount` });
  }
  return num;
}

export function deterministicRideRefundId(input: {
  companyId: string;
  rideId: string;
  kind: string;
  reference?: string;
  refundDuePaise: number;
}): string {
  const digest = createHash('sha256')
    .update(
      `${input.companyId}|${input.rideId}|${input.kind}|${input.reference ?? ''}|${input.refundDuePaise}`,
    )
    .digest('hex');
  return `rfd_${digest.slice(0, 24)}`;
}

export function buildRideRefundSnapshot(input: RideRefundSnapshotInput): RideRefundSnapshot {
  if (!input || typeof input !== 'object') {
    throw new BadRequestException({ code: 'RIDE_REFUND_NOT_ALLOWED', message: 'Refund snapshot input is required' });
  }
  const companyId = String(input.companyId ?? '').trim();
  const rideId = String(input.rideId ?? '').trim();
  if (!companyId || !rideId) {
    throw new BadRequestException({ code: 'RIDE_REFUND_NOT_ALLOWED', message: 'companyId and rideId are required for a refund' });
  }
  const refundDuePaise = nonNegativeInt(input.refundDuePaise, 'refundDuePaise');
  const amountPaidPaise = nonNegativeInt(input.amountPaidPaise ?? 0, 'amountPaidPaise');
  const feePaise = nonNegativeInt(input.feePaise ?? 0, 'feePaise');
  const paymentMode = input.paymentMode ? String(input.paymentMode).trim().toLowerCase() : null;
  const paymentStatusBefore = input.paymentStatusBefore ? String(input.paymentStatusBefore).trim().toLowerCase() : null;
  const now = input.now instanceof Date && Number.isFinite(input.now.getTime()) ? input.now : new Date();

  let paymentStatusAfter = paymentStatusBefore ?? 'pending';
  if (amountPaidPaise > 0 && refundDuePaise > 0) {
    paymentStatusAfter = refundDuePaise >= amountPaidPaise ? 'refunded' : 'partially_refunded';
  }
  const online = isOnlineRidePaymentMode(paymentMode);
  const status: RideRefundSnapshot['status'] =
    refundDuePaise <= 0 ? 'no_refund_due' : online ? 'provider_refund_pending' : 'manual_refund_due';
  const refundId = deterministicRideRefundId({
    companyId,
    rideId,
    kind: input.kind,
    reference: input.reasonCode ?? '',
    refundDuePaise,
  });
  return {
    refundId,
    kind: input.kind,
    companyId,
    rideId,
    ...(input.riderId ? { riderId: String(input.riderId) } : {}),
    amountPaise: refundDuePaise,
    feePaise,
    paymentMode,
    paymentStatusBefore,
    paymentStatusAfter,
    status,
    ...(status === 'provider_refund_pending'
      ? {
          providerRefund: {
            required: true as const,
            status: 'pending_provider' as const,
            provider: 'rides-dev-gateway',
            live: false as const,
            devMode: true as const,
            disclosure: RIDE_DEV_REFUND_DISCLOSURE,
          },
        }
      : {}),
    reversalEntryIds: [...(input.reversalEntryIds ?? [])],
    reversedOriginalEntryIds: [...(input.reversedOriginalEntryIds ?? [])],
    partial: input.partial === true,
    ...(input.reasonCode ? { reasonCode: String(input.reasonCode) } : {}),
    ...(input.actorId ? { actorId: String(input.actorId) } : {}),
    processedAt: now.toISOString(),
    ...(input.chargeBreakdown ? { chargeBreakdown: { ...input.chargeBreakdown } } : {}),
  };
}

/**
 * Apply a provider refund execution result to a pending/failed refund snapshot
 * (Phase 4.5). Pure + idempotent: processed snapshots are never regressed or
 * re-applied; `pending` keeps the provider-pending status with the provider
 * reference attached; `failed` records a retryable failure without undoing the
 * already-completed ride cancellation or ledger reversal.
 */
export function applyRideProviderRefundResult(
  snapshot: RideRefundSnapshot,
  result: {
    status: 'processed' | 'pending' | 'failed';
    provider: string;
    providerRefundId?: string;
    live?: boolean;
    devMode?: boolean;
    disclosure?: string;
    reasonCode?: string;
    now?: Date;
  },
): RideRefundSnapshot {
  if (!snapshot || typeof snapshot !== 'object') {
    throw new BadRequestException({ code: 'RIDE_REFUND_NOT_ALLOWED', message: 'Refund snapshot is required' });
  }
  if (snapshot.status === 'no_refund_due' || snapshot.status === 'manual_refund_due') return snapshot;
  if (snapshot.status === 'provider_refund_processed') return snapshot;
  const now = result?.now instanceof Date && Number.isFinite(result.now.getTime()) ? result.now : new Date();
  const base = snapshot.providerRefund;
  if (!base) return snapshot;
  const attempts = Math.max(0, Math.trunc(Number(base.attempts) || 0)) + 1;
  const provider = String(result.provider || base.provider || 'rides-payment-gateway');
  const live = result.live === true;
  const devMode = result.devMode === true;
  const disclosure = String(result.disclosure || base.disclosure);
  if (result.status === 'processed') {
    return {
      ...snapshot,
      status: 'provider_refund_processed',
      providerRefund: {
        required: true,
        status: 'processed',
        provider,
        live,
        devMode,
        disclosure,
        ...(result.providerRefundId ? { providerRefundId: String(result.providerRefundId) } : {}),
        processedAt: now.toISOString(),
        retryable: false,
        attempts,
      },
    };
  }
  if (result.status === 'pending') {
    return {
      ...snapshot,
      status: 'provider_refund_pending',
      providerRefund: {
        required: true,
        status: 'pending_provider',
        provider,
        live,
        devMode,
        disclosure,
        ...(result.providerRefundId ? { providerRefundId: String(result.providerRefundId) } : {}),
        retryable: true,
        attempts,
      },
    };
  }
  return {
    ...snapshot,
    status: 'provider_refund_failed',
    providerRefund: {
      required: true,
      status: 'failed',
      provider,
      live,
      devMode,
      disclosure,
      ...(result.reasonCode ? { reasonCode: String(result.reasonCode).slice(0, 100) } : {}),
      failedAt: now.toISOString(),
      retryable: true,
      attempts,
    },
  };
}

/**
 * Deterministic pro-rata allocation for partial reversal of one original
 * ledger entry (half-up integer paise). Full refunds allocate the full amount.
 */
export function allocateRefundReversalAmountPaise(input: {
  originalAmountPaise: number;
  refundPaise: number;
  totalChargePaise: number;
}): number {
  const original = Math.abs(Math.trunc(Number(input.originalAmountPaise) || 0));
  const refund = Math.max(0, Math.trunc(Number(input.refundPaise) || 0));
  const total = Math.max(0, Math.trunc(Number(input.totalChargePaise) || 0));
  if (original === 0) return 0;
  if (total <= 0 || refund >= total) return original;
  if (refund <= 0) return 0;
  const allocated = Math.floor((original * refund + Math.floor(total / 2)) / total);
  return Math.min(original, Math.max(0, allocated));
}
