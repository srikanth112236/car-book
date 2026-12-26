/**
 * Graceful end-of-ride NSF (insufficient funds / insufficient balance)
 * payment + pilot settlement handling (pure rules, no I/O).
 *
 * When an online end-of-ride capture fails for NSF reasons the ride service is
 * already delivered: completion must NOT be blocked or rolled back. Instead:
 *  - the failure is recorded and surfaced with retry/recovery guidance;
 *  - the customer may switch to an alternative allowed mode (e.g. cash /
 *    company QR) to settle the same locked fare;
 *  - if unpaid, the locked amount is recorded as rider dues (auto-offset from
 *    future earnings) within existing dues caps;
 *  - the captain's pilot settlement transfer is held (never released as paid)
 *    until the payment is confirmed or the dues ledger carries it;
 *  - the payment mix channel metadata is preserved for analytics.
 */

import {
  RIDE_PAYMENT_MODES,
  type RidePaymentMode,
} from '../contracts/ride-domain';
import { RIDE_DUES_CAPS_PAISE, type RideDuesCapPaise } from '../contracts/ride-money.rules';
import { resolveKwiqdoPaymentChannel, resolveKwiqdoVehicleCategoryOrDefault } from '../pricing/ride-kwiqdo.rules';

export const RIDE_NSF_REASON_CODES = [
  'insufficient_funds',
  'insufficient_balance',
  'insufficient_fund',
  'nsf',
  'low_balance',
  'no_balance',
] as const;

const NSF_MATCHERS = [
  'insufficient',
  'nsf',
  'insufficient_funds',
  'insufficient_balance',
  'low_balance',
  'no_balance',
  'not_enough_funds',
  'funds_unavailable',
];

/** True when a gateway/customer failure reason indicates insufficient funds. */
export function isRideNsfFailureReason(reason: unknown): boolean {
  const text = String(reason ?? '').trim().toLowerCase().replace(/[\s-]+/g, '_');
  if (!text) return false;
  return NSF_MATCHERS.some((needle) => text === needle || text.includes(needle));
}

export interface RideNsfRecoveryPlanInput {
  rideId?: string;
  vehicleClass?: unknown;
  currentMode?: RidePaymentMode | string;
  allowedPaymentModes?: Array<RidePaymentMode | string>;
  failureReason?: string;
  amountDuePaise: number;
  priorDuesPaise?: number;
  alreadyRecordedDues?: boolean;
  /* Optional pilot settlement flags for observability */
  pilotSettlement?: boolean;
}

export interface RideNsfRecoveryPlan {
  nsfDetected: boolean;
  rideCompletionAllowed: true;
  paymentStatus: 'failed' | 'pending';
  failureReason: string;
  lockedFarePreserved: true;
  amountDuePaise: number;
  paymentChannel: 'online' | 'cash_upi_direct';
  targetPaymentChannelHint: 'cash_upi_direct' | 'online';
  fallbackModes: RidePaymentMode[];
  canRetryOnline: boolean;
  recommendedAction: 'retry_or_switch_mode' | 'switch_to_cash_upi_direct' | 'record_dues';
  recordDues: boolean;
  duesPaiseToRecord: number;
  projectedDuesPaise: number;
  duesCaps: RideDuesCapPaise;
  withinDuesCap: boolean;
  holdPilotSettlement: boolean;
  settlementHoldReason?: string;
  captainSettlementOutcome: 'held_until_paid' | 'covered_by_dues' | 'not_applicable';
  customerMessage: string;
  retryGuidance: {
    canRetrySameMode: boolean;
    canSwitchMode: boolean;
    retryAfterSeconds: number;
    maxRetries: number;
    preserveLockedFare: true;
  };
  disclosure: string;
}

/**
 * Build a graceful recovery plan for a failed end-of-ride online capture.
 * Never throws for valid amounts; non-NSF failures are returned with
 * `nsfDetected: false` and conservative retry-only guidance.
 */
export function planRideNsfRecovery(input: RideNsfRecoveryPlanInput): RideNsfRecoveryPlan {
  const amountDuePaise = Math.max(
    0,
    Math.trunc(Number(input?.amountDuePaise) || 0),
  );
  const failureReason = String(input?.failureReason ?? '').trim() || 'payment_failed';
  const nsfDetected = isRideNsfFailureReason(failureReason);
  const category = resolveKwiqdoVehicleCategoryOrDefault(input?.vehicleClass);
  const duesCaps: RideDuesCapPaise = { ...RIDE_DUES_CAPS_PAISE[category === 'bike' ? 'BIKE' : category === 'auto' ? 'AUTO' : 'CAB_MINI'] };
  const priorDuesPaise = Math.max(0, Math.trunc(Number(input?.priorDuesPaise) || 0));
  const duesPaiseToRecord = input?.alreadyRecordedDues ? 0 : amountDuePaise;
  const projectedDuesPaise = priorDuesPaise + duesPaiseToRecord;
  const withinDuesCap = projectedDuesPaise <= duesCaps.hardPaise;

  const allowList = (Array.isArray(input?.allowedPaymentModes) ? input.allowedPaymentModes : [])
    .map((mode) => String(mode ?? '').trim().toLowerCase())
    .filter((mode): mode is RidePaymentMode => (RIDE_PAYMENT_MODES as readonly string[]).includes(mode));
  const fallbackModes = allowList.filter((mode) => mode !== 'online');
  if (fallbackModes.length === 0) {
    // Preserve backward-compatible fallback to cash/company_qr when no allow-list was passed.
    if (!Array.isArray(input?.allowedPaymentModes) || input.allowedPaymentModes.length === 0) {
      fallbackModes.push('cash', 'company_qr');
    }
  }
  const paymentChannel = resolveKwiqdoPaymentChannel(input?.currentMode ?? 'online');
  const canRetryOnline = nsfDetected ? amountDuePaise > 0 : true;
  const canSwitchMode = fallbackModes.length > 0;
  const recordDues = nsfDetected && amountDuePaise > 0 && withinDuesCap;
  const holdPilotSettlement = nsfDetected && amountDuePaise > 0;

  return {
    nsfDetected,
    rideCompletionAllowed: true,
    paymentStatus: 'failed',
    failureReason: failureReason.slice(0, 300),
    lockedFarePreserved: true,
    amountDuePaise,
    paymentChannel,
    targetPaymentChannelHint: 'cash_upi_direct',
    fallbackModes,
    canRetryOnline,
    recommendedAction: canSwitchMode
      ? 'switch_to_cash_upi_direct'
      : recordDues
        ? 'record_dues'
        : 'retry_or_switch_mode',
    recordDues,
    duesPaiseToRecord: recordDues ? duesPaiseToRecord : 0,
    projectedDuesPaise,
    duesCaps,
    withinDuesCap,
    holdPilotSettlement,
    ...(holdPilotSettlement
      ? { settlementHoldReason: 'nsf_payment_failure_pending_recovery' }
      : {}),
    captainSettlementOutcome: !holdPilotSettlement
      ? 'not_applicable'
      : recordDues
        ? 'covered_by_dues'
        : 'held_until_paid',
    customerMessage: nsfDetected
      ? canSwitchMode
        ? 'Your online payment did not go through due to insufficient funds. Your ride is complete and your fare is locked. Retry online or settle with Cash / UPI QR.'
        : 'Your online payment did not go through due to insufficient funds. Your ride is complete and the fare will be added to your dues for auto-offset.'
      : 'Your online payment could not be confirmed. Your fare is locked; please retry the payment.',
    retryGuidance: {
      canRetrySameMode: canRetryOnline,
      canSwitchMode,
      retryAfterSeconds: 0,
      maxRetries: 3,
      preserveLockedFare: true,
    },
    disclosure:
      'A failed end-of-ride payment never changes your locked fare or cancels a completed ride. Unpaid amounts are recorded as dues within vehicle-class caps and offset from future captain earnings.',
  };
}

/**
 * Decide whether a pilot settlement transfer should release for a completed
 * ride. NSF-held or unpaid end-of-ride captures stay held.
 */
export function resolveRidePilotSettlementGate(input: {
  paymentStatus?: string;
  nsfHold?: boolean;
  amountDuePaise?: number;
  amountPaidPaise?: number;
}): { allowRelease: boolean; hold: boolean; reason?: string } {
  const status = String(input?.paymentStatus ?? '').trim().toLowerCase();
  const due = Math.max(0, Math.trunc(Number(input?.amountDuePaise) || 0));
  const paid = Math.max(0, Math.trunc(Number(input?.amountPaidPaise) || 0));
  if (input?.nsfHold === true) {
    return { allowRelease: false, hold: true, reason: 'nsf_payment_failure_pending_recovery' };
  }
  if (status === 'failed') {
    return { allowRelease: false, hold: true, reason: 'payment_failed_pending_recovery' };
  }
  if (due > 0 && paid < due && status !== 'paid') {
    return { allowRelease: false, hold: true, reason: 'end_of_ride_payment_pending' };
  }
  return { allowRelease: true, hold: false };
}
