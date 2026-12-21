import { api } from '@/lib/api-client';

export type RideLaunchSettlementFeature =
  | 'splitSettlement'
  | 'instantPayout'
  | 'manualBatchPayout';

export interface RideLaunchGateEvaluation {
  enabled: boolean;
  blockers: string[];
}

export interface RideLaunchGate {
  zoneId: string;
  name: string;
  city: string;
  active: boolean;
  production: boolean;
  configured: boolean;
  enforced: boolean;
  launchMode: 'disabled' | 'prepaid_direct' | 'route_split' | 'route_split_instant';
  cashAndPersonalQrEnabled: boolean;
  settlementFeatures: Record<RideLaunchSettlementFeature, boolean>;
  approvals: Record<string, string>;
  approvalFieldsPresent: Record<string, boolean>;
  paymentModes: Record<string, RideLaunchGateEvaluation>;
  features: Record<RideLaunchSettlementFeature, RideLaunchGateEvaluation>;
  blockers: string[];
  disclosure: string;
}

export interface RideManualPayoutBatchItem {
  itemId: string;
  riderId: string;
  amountPaise: number;
  status: string;
  providerReference?: string;
  ledgerEntryId?: string;
  destinationMasked?: string;
  ledgerError?: string;
}

export interface RideManualPayoutBatch {
  batchId: string;
  zoneId: string;
  method: 'bank' | 'upi';
  status: string;
  currency: 'INR';
  totalAmountPaise: number;
  riderCount: number;
  provider: string;
  providerReference: string;
  live: boolean;
  devMode: boolean;
  disclosure: string;
  notes?: string;
  items: RideManualPayoutBatchItem[];
  ledgerPostError?: string;
  createdAt?: string;
}

export interface RideManualPayoutBatchCreatePayload {
  zoneId: string;
  method: 'bank' | 'upi';
  riderIds: string[];
  notes?: string;
}

export function newRidesLaunchIdempotencyKey(prefix = 'rides-manual-payout'): string {
  const random =
    typeof globalThis.crypto?.randomUUID === 'function'
      ? globalThis.crypto.randomUUID()
      : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  return `${prefix}-${random}`.slice(0, 128);
}

export function parseRiderIdsInput(
  text: string,
): { ok: true; riderIds: string[] } | { ok: false; error: string } {
  const parts = String(text ?? '')
    .split(/[\s,;]+/)
    .map((part) => part.trim())
    .filter(Boolean);
  if (parts.length === 0) {
    return { ok: false, error: 'Enter at least one rider id (comma or newline separated)' };
  }
  if (parts.length > 200) {
    return { ok: false, error: 'A manual payout batch supports at most 200 rider ids' };
  }
  const riderIds: string[] = [];
  for (const riderId of parts) {
    if (riderId.length > 120) {
      return { ok: false, error: 'Rider ids must be 120 characters or fewer' };
    }
    if (riderIds.includes(riderId)) {
      return { ok: false, error: `Duplicate rider id: ${riderId}` };
    }
    riderIds.push(riderId);
  }
  return { ok: true, riderIds };
}

export const ridesLaunchApi = {
  launchGates: () => api<RideLaunchGate[]>('/admin/rides/settlements/launch-gates'),
  manualPayoutBatches: () =>
    api<RideManualPayoutBatch[]>('/admin/rides/settlements/manual-payout-batches'),
  createManualPayoutBatch: (
    payload: RideManualPayoutBatchCreatePayload,
    idempotencyKey: string,
  ) =>
    api<RideManualPayoutBatch>('/admin/rides/settlements/manual-payout-batches', {
      method: 'POST',
      headers: { 'Idempotency-Key': idempotencyKey },
      body: payload,
    }),
};
