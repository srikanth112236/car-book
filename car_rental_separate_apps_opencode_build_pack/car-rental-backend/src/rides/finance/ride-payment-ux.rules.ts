import { BadRequestException } from '@nestjs/common';
import { createHash } from 'crypto';
import {
  RIDES_FEATURE_FLAGS,
  RIDE_PAYMENT_MODES,
  type RidePaymentMode,
} from '../contracts/ride-domain';
import { isRideFeatureEnabled } from '../security/rides-feature-flags';
import {
  RIDE_PERSONAL_QR_WARNING,
  isRidePaymentProduction,
  resolveRideLockedFareDisplayPaise,
  resolveRideSettlementMode,
} from './ride-payment.rules';
import { resolveRideGatewayProviderSelection } from './ride-payment-provider.rules';
import { resolveRideUpiQrProviderSelection } from './ride-upi-qr.rules';
import {
  evaluateRideZonePaymentModeGate,
  resolveRideZoneLaunchConfigFromRide,
  type RideLaunchBlockerCode,
} from './ride-launch-gating.rules';
import {
  isRideNsfFailureReason,
  planRideNsfRecovery,
} from './ride-nsf-settlement.rules';

/**
 * Pure Local Rides payment UX guardrails (Phase 4.5).
 *
 * - No advance tip prompts, no post-booking fee prompts, no mid-checkout price
 *   changes; the exact locked fare is shown at start and at drop.
 * - Payment mode availability is derived only from the persisted zone/ride
 *   snapshot + real provider/flag configuration. Modes are never default-enabled
 *   and provider/flag failures fail closed (marked unavailable with a reason).
 * - Failure guidance (retry / change mode) comes only from the persisted
 *   verified-webhook failure snapshot.
 * - Customer ride receipt + Kwiqdo Pass receipt builders are pure and
 *   deterministic; pass receipts are shared with the Phase 6.1 pass engine.
 */

export const RIDE_PAYMENT_TIP_POLICY = 'disabled' as const;
export const RIDE_PAYMENT_GUARDRAILS_COPY =
  'The fare shown is the exact locked fare. No advance tip prompts, no post-booking fee prompts and no mid-checkout price changes.';
export const RIDE_PAYMENT_FAILURE_GUIDANCE_COPY =
  'Payment failed. You can retry the payment or choose another available payment mode; the locked fare will not change.';
export const RIDE_REFUND_PROVIDER_FAILED_DISCLOSURE =
  'Provider refund request failed; the cancellation is recorded and the refund remains pending for retry or ops follow-up. No live refund is claimed.';
export const RIDE_PASS_RECEIPT_DISCLOSURE =
  'Kwiqdo Pass receipt generated from the recorded pass payment; no tip or hidden fee is included.';

export const RIDE_CLIENT_TIP_OR_FEE_FIELDS = [
  'tip',
  'tipPaise',
  'tipAmountPaise',
  'advanceTipPaise',
  'convenienceFeePaise',
  'handlingFeePaise',
  'hiddenFeePaise',
  'platformFeeOverridePaise',
] as const;

export function findClientTipOrFeeField(dto: unknown): string | undefined {
  if (!dto || typeof dto !== 'object') return undefined;
  for (const field of RIDE_CLIENT_TIP_OR_FEE_FIELDS) {
    if (Object.prototype.hasOwnProperty.call(dto, field) && (dto as any)[field] !== undefined) {
      return field;
    }
  }
  return undefined;
}

export interface RidePaymentGuardrailsView {
  tipPromptPolicy: 'disabled';
  advanceTipPrompts: false;
  postBookingFeePrompts: false;
  midCheckoutPriceChanges: false;
  fareLockedAtStart: boolean;
  fareLockedAtEnd: boolean;
  showExactLockedFare: true;
  personalQrWarning: string;
  policyCopy: string;
}

export function buildRidePaymentGuardrails(input: {
  ride?: Record<string, any> | null;
  lockedFarePaise?: number;
}): RidePaymentGuardrailsView {
  const locked =
    input?.lockedFarePaise !== undefined
      ? input.lockedFarePaise
      : resolveRideLockedFareDisplayPaise(input?.ride);
  const fareLocked = Number.isSafeInteger(locked) && Number(locked) >= 0;
  return {
    tipPromptPolicy: RIDE_PAYMENT_TIP_POLICY,
    advanceTipPrompts: false,
    postBookingFeePrompts: false,
    midCheckoutPriceChanges: false,
    fareLockedAtStart: fareLocked,
    fareLockedAtEnd: fareLocked,
    showExactLockedFare: true,
    personalQrWarning: RIDE_PERSONAL_QR_WARNING,
    policyCopy: RIDE_PAYMENT_GUARDRAILS_COPY,
  };
}

export type RidePaymentModeUnavailableReason =
  | 'NOT_CONFIGURED_IN_ZONE'
  | 'PROVIDER_NOT_CONFIGURED'
  | 'UPI_QR_PROVIDER_NOT_CONFIGURED'
  | 'CASH_MODE_DISABLED'
  | 'SETTLEMENT_MODE_DISABLED'
  | 'CASH_MODE_GATE_BLOCKED'
  | RideLaunchBlockerCode;

export interface RidePaymentModeAvailabilityView {
  mode: RidePaymentMode;
  available: boolean;
  reasonCode?: RidePaymentModeUnavailableReason;
  label: string;
}

export const RIDE_PAYMENT_MODE_LABELS: Record<RidePaymentMode, string> = {
  online: 'Pay online in app',
  company_qr: 'Scan company UPI QR',
  cash: 'Pay cash to driver',
};

/**
 * Zone-configured allowed payment modes. Unlike `resolveAllowedRidePaymentModes`
 * this intentionally does NOT fall back to the single current `paymentMode`:
 * availability is derived strictly from the persisted zone snapshot (or the
 * ride's creation-time allow-list snapshot) so availability is never fabricated.
 */
export function resolveZoneConfiguredPaymentModes(
  ride: Record<string, any> | null | undefined,
): RidePaymentMode[] {
  const zoneModes = ride?.dispatch?.zoneSnapshot?.paymentMethods;
  const rideModes = ride?.allowedPaymentModes;
  const source = Array.isArray(zoneModes) ? zoneModes : Array.isArray(rideModes) ? rideModes : [];
  const out: RidePaymentMode[] = [];
  for (const raw of source) {
    const mode = String(raw ?? '').trim().toLowerCase();
    if ((RIDE_PAYMENT_MODES as readonly string[]).includes(mode) && !out.includes(mode as RidePaymentMode)) {
      out.push(mode as RidePaymentMode);
    }
  }
  return out;
}

function settlementGateUnavailableReason(
  mode: RidePaymentMode,
  env: NodeJS.ProcessEnv,
): RidePaymentModeUnavailableReason | undefined {
  if (!isRidePaymentProduction(env)) return undefined;
  const settlementMode = resolveRideSettlementMode(env);
  if (settlementMode === 'disabled') return 'SETTLEMENT_MODE_DISABLED';
  if (mode !== 'cash') return undefined;
  const routeMode = settlementMode === 'route_split' || settlementMode === 'route_split_instant';
  const splitEnabled = isRideFeatureEnabled(RIDES_FEATURE_FLAGS.splitSettlement, env);
  const routeRef = String(env?.RIDES_ROUTE_ELIGIBILITY_REF ?? '').trim();
  const pilotRef = String(env?.RIDES_CASH_PILOT_APPROVAL_REF ?? '').trim();
  if (!((routeMode && splitEnabled && routeRef) || pilotRef)) return 'CASH_MODE_GATE_BLOCKED';
  return undefined;
}

export function evaluateRidePaymentModeAvailability(
  mode: RidePaymentMode,
  input: { ride?: Record<string, any> | null; env?: NodeJS.ProcessEnv } = {},
): RidePaymentModeAvailabilityView {
  const env = input.env ?? process.env;
  const configured = resolveZoneConfiguredPaymentModes(input.ride);
  const base: RidePaymentModeAvailabilityView = {
    mode,
    available: false,
    label: RIDE_PAYMENT_MODE_LABELS[mode],
  };
  if (!configured.includes(mode)) {
    return { ...base, reasonCode: 'NOT_CONFIGURED_IN_ZONE' };
  }
  if (mode === 'cash') {
    if (!isRideFeatureEnabled(RIDES_FEATURE_FLAGS.cashMode, env)) {
      return { ...base, reasonCode: 'CASH_MODE_DISABLED' };
    }
    const gateReason = settlementGateUnavailableReason('cash', env);
    if (gateReason) return { ...base, reasonCode: gateReason };
  } else {
    const gateReason = settlementGateUnavailableReason(mode, env);
    if (gateReason) return { ...base, reasonCode: gateReason };
  }
  // Phase 5.6: per-zone compliance-gated launch config (production missing
  // config fails closed; explicit config is honored in every env).
  const zoneGate = evaluateRideZonePaymentModeGate(
    mode,
    resolveRideZoneLaunchConfigFromRide(input.ride),
    env,
  );
  if (zoneGate.enforced && !zoneGate.allowed) {
    return {
      ...base,
      reasonCode: (zoneGate.reasonCode as RidePaymentModeUnavailableReason) || 'ZONE_LAUNCH_CONFIG_MISSING',
    };
  }
  if (mode === 'cash') return { ...base, available: true };
  if (mode === 'online') {
    const selection = resolveRideGatewayProviderSelection(env);
    if (!selection.ok) return { ...base, reasonCode: 'PROVIDER_NOT_CONFIGURED' };
    return { ...base, available: true };
  }
  const qrSelection = resolveRideUpiQrProviderSelection(env);
  if (!qrSelection.ok) return { ...base, reasonCode: 'UPI_QR_PROVIDER_NOT_CONFIGURED' };
  return { ...base, available: true };
}

export function resolveRidePaymentModeAvailability(input: {
  ride?: Record<string, any> | null;
  env?: NodeJS.ProcessEnv;
}): RidePaymentModeAvailabilityView[] {
  return RIDE_PAYMENT_MODES.map((mode) => evaluateRidePaymentModeAvailability(mode, input));
}

export interface RidePaymentFailureGuidanceView {
  failed: boolean;
  failedAttempts: number;
  retryAllowed: boolean;
  changeModeAllowed: boolean;
  recommendedActions: Array<'retry' | 'change_mode'>;
  lastFailureReason?: string;
  lastFailedAt?: string;
  /** Present when the verified failure reason indicates insufficient funds (NSF). */
  nsfDetected?: boolean;
  holdPilotSettlement?: boolean;
  settlementHoldReason?: string;
  customerMessage?: string;
  message: string;
}

const PAYMENT_SELECTABLE_STATUSES = new Set([
  'searching_driver',
  'driver_assigned',
  'en_route_pickup',
  'arrived_pickup',
  'in_progress',
  'arrived_drop',
  'payment_pending',
]);

export function buildRidePaymentFailureGuidance(input: {
  ride?: Record<string, any> | null;
  env?: NodeJS.ProcessEnv;
}): RidePaymentFailureGuidanceView | undefined {
  const ride = input?.ride;
  if (!ride) return undefined;
  const payment = ride.payment && typeof ride.payment === 'object' ? ride.payment : {};
  const lastFailure =
    payment.lastFailure && typeof payment.lastFailure === 'object' ? payment.lastFailure : null;
  const failedAttempts = Math.max(0, Math.trunc(Number(payment.failedAttempts) || 0));
  const status = String(ride.paymentStatus ?? payment.status ?? 'pending').trim().toLowerCase();
  const attemptsRecorded = failedAttempts > 0 || Boolean(lastFailure);
  if (!attemptsRecorded) return undefined;
  if (status === 'paid' || status === 'refunded' || status === 'partially_refunded') return undefined;
  const mode = String(ride.paymentMode ?? payment.mode ?? '').trim().toLowerCase();
  const onlineMode = mode === 'online' || mode === 'company_qr';
  const rideStatus = String(ride.status ?? '').trim();
  const selectable = PAYMENT_SELECTABLE_STATUSES.has(rideStatus);
  const availability = resolveRidePaymentModeAvailability({ ride, env: input?.env });
  const availableModes = availability.filter((entry) => entry.available).map((entry) => entry.mode);
  const retryAllowed = onlineMode && rideStatus === 'payment_pending';
  const changeModeAllowed =
    selectable && availableModes.some((availableMode) => availableMode !== mode);
  const recommendedActions: Array<'retry' | 'change_mode'> = [];
  if (retryAllowed) recommendedActions.push('retry');
  if (changeModeAllowed) recommendedActions.push('change_mode');
  const storedNsfRecovery =
    payment.nsfRecovery && typeof payment.nsfRecovery === 'object'
      ? payment.nsfRecovery
      : null;
  const nsfDetected =
    storedNsfRecovery?.nsfDetected === true || isRideNsfFailureReason(lastFailure?.reason);
  const nsfRecovery =
    nsfDetected && !storedNsfRecovery
      ? planRideNsfRecovery({
          rideId: String(ride.rideId ?? ''),
          vehicleClass: ride.vehicleClass,
          currentMode: mode || 'online',
          ...(Array.isArray(ride.allowedPaymentModes)
            ? { allowedPaymentModes: ride.allowedPaymentModes }
            : {}),
          failureReason: lastFailure?.reason,
          amountDuePaise: Math.max(0, Math.trunc(Number(ride.amountDuePaise ?? payment.amountDuePaise ?? 0) || 0)),
        })
      : storedNsfRecovery;
  const nsfMessage =
    nsfDetected && nsfRecovery?.customerMessage
      ? String(nsfRecovery.customerMessage)
      : nsfDetected
        ? 'Your online payment did not go through due to insufficient funds. Your ride is complete and your fare is locked. Retry online or settle with Cash / UPI QR.'
        : undefined;
  return {
    failed: true,
    failedAttempts: Math.max(failedAttempts, 1),
    retryAllowed,
    changeModeAllowed,
    recommendedActions,
    ...(lastFailure?.reason ? { lastFailureReason: String(lastFailure.reason).slice(0, 300) } : {}),
    ...(lastFailure?.failedAt ? { lastFailedAt: String(lastFailure.failedAt) } : {}),
    ...(nsfDetected
      ? {
          nsfDetected: true,
          holdPilotSettlement: nsfRecovery ? nsfRecovery.holdPilotSettlement === true : true,
          ...(nsfRecovery?.settlementHoldReason
            ? { settlementHoldReason: String(nsfRecovery.settlementHoldReason) }
            : {}),
          customerMessage: nsfMessage as string,
        }
      : {}),
    message: nsfMessage ?? RIDE_PAYMENT_FAILURE_GUIDANCE_COPY,
  };
}

export interface RideReceiptRefundView {
  refundId: string;
  amountPaise: number;
  status: string;
  providerRefundStatus?: string;
  processedAt?: string;
}

export interface RideReceiptView {
  receiptId: string;
  kind: 'ride';
  rideId: string;
  issuedAt: string;
  rideStatus: string;
  paymentStatus: string;
  mode?: string;
  currency: 'INR';
  totalChargePaise: number;
  amountPaidPaise: number;
  amountDuePaise: number;
  lockedFarePaise?: number;
  fareBeforeDiscountPaise?: number;
  totalPayablePaise?: number;
  taxPaise?: number;
  platformFeePaise?: number;
  cashbackAppliedPaise?: number;
  discountAppliedPaise?: number;
  discountRuleLabel?: string;
  discountMonthlyCapPaise?: number;
  discountMonthlyUsedPaise?: number;
  discountMonthlyRemainingPaise?: number;
  savingsLines?: Record<string, any>[];
  paidAt?: string;
  paymentReference?: string;
  paymentId?: string;
  provider?: string;
  live?: boolean;
  devMode?: boolean;
  disclosure?: string;
  tipPaise: 0;
  tipPrompted: false;
  personalQrWarning: string;
  guardrails: RidePaymentGuardrailsView;
  fareBreakdown?: Record<string, any>;
  bookingPaymentMode?: string;
  split?: Record<string, any>;
  refund?: RideReceiptRefundView;
}

function nonNegInt(value: unknown): number | undefined {
  const num = Number(value);
  return Number.isSafeInteger(num) && num >= 0 ? num : undefined;
}

function isoValue(value: unknown): string | undefined {
  if (!value) return undefined;
  const date = value instanceof Date ? value : new Date(String(value));
  return Number.isFinite(date.getTime()) ? date.toISOString() : undefined;
}

export function deterministicRideReceiptId(input: {
  companyId: string;
  rideId: string;
  paymentStatus?: string;
  amountPaise?: number;
}): string {
  const digest = createHashDigest(
    `${input.companyId}|${input.rideId}|ride|${input.paymentStatus ?? ''}|${input.amountPaise ?? 0}`,
  );
  return `rcpt_${digest.slice(0, 20)}`;
}

export function buildRideReceipt(input: {
  companyId: string;
  ride: Record<string, any>;
  financial?: Record<string, any> | null;
  now?: Date;
}): RideReceiptView {
  const companyId = String(input?.companyId ?? '').trim();
  const ride = input?.ride;
  const rideId = String(ride?.rideId ?? '').trim();
  if (!companyId || !rideId) {
    throw new BadRequestException({ code: 'RIDE_INVALID_TRANSITION', message: 'companyId and rideId are required for a receipt' });
  }
  const financial = input.financial ?? null;
  const now = input.now instanceof Date && Number.isFinite(input.now.getTime()) ? input.now : new Date();
  const payment = ride?.payment && typeof ride.payment === 'object' ? ride.payment : {};
  const lockedFarePaise = resolveRideLockedFareDisplayPaise(ride, financial);
  const totalChargePaise =
    lockedFarePaise ??
    nonNegInt(financial?.totalChargePaise) ??
    nonNegInt(ride?.amountDuePaise) ??
    nonNegInt(payment?.amountDuePaise) ??
    0;
  const amountPaidPaise =
    nonNegInt(ride?.amountPaidPaise) ??
    nonNegInt(payment?.amountPaidPaise) ??
    nonNegInt(financial?.amountPaidPaise) ??
    0;
  const amountDuePaise =
    nonNegInt(ride?.amountDuePaise) ??
    nonNegInt(payment?.amountDuePaise) ??
    nonNegInt(financial?.totalChargePaise) ??
    totalChargePaise;
  const paymentStatus = String(ride?.paymentStatus ?? payment?.status ?? 'pending').trim().toLowerCase();
  const rideStatus = String(ride?.status ?? 'unknown').trim();
  const modeRaw = String(ride?.paymentMode ?? payment?.mode ?? '').trim().toLowerCase();
  const mode = modeRaw || undefined;
  const paidAt = isoValue(payment?.paidAt) ?? isoValue(ride?.paidAt) ?? isoValue(financial?.paidAt);
  const paymentReference = payment?.paymentReference ?? ride?.paymentReference ?? financial?.paymentReference;
  const paymentId = payment?.paymentId ?? financial?.paymentId;
  const provider = payment?.provider ?? financial?.provider;
  const disclosure = payment?.disclosure;
  const guardrails = buildRidePaymentGuardrails({ ride, lockedFarePaise });
  const cashbackAppliedPaise = Math.max(
    0,
    Math.trunc(Number(ride?.cashbackAppliedPaise) || 0),
  );
  const discountAppliedPaise = Math.max(
    0,
    Math.trunc(Number(ride?.discountAppliedPaise) || 0),
  );
  const totalPayablePaise = Math.max(
    0,
    totalChargePaise - cashbackAppliedPaise - discountAppliedPaise,
  );
  const savingsLines = Array.isArray(ride?.savingsLines)
    ? ride.savingsLines.map((line: any) => ({ ...line }))
    : [];
  const fareSnapshot =
    ride?.fareSnapshot && typeof ride.fareSnapshot === 'object'
      ? ride.fareSnapshot
      : ride?.fare && typeof ride.fare === 'object'
        ? ride.fare
        : null;
  const fareBreakdown =
    ride?.fareBreakdown && typeof ride.fareBreakdown === 'object'
      ? { ...ride.fareBreakdown }
      : fareSnapshot
        ? { ...fareSnapshot }
        : undefined;
  const storedRefund =
    ride?.refund && typeof ride.refund === 'object'
      ? ride.refund
      : payment?.refund && typeof payment.refund === 'object'
        ? payment.refund
        : null;
  let refund: RideReceiptRefundView | undefined;
  if (storedRefund) {
    const refundId = String(storedRefund.refundId ?? '').trim();
    const refundAmount = nonNegInt(storedRefund.amountPaise) ?? 0;
    if (refundId && refundAmount > 0) {
      const providerRefundStatus = storedRefund?.providerRefund?.status;
      refund = {
        refundId,
        amountPaise: refundAmount,
        status: String(storedRefund.status ?? payment?.refundStatus ?? 'pending'),
        ...(providerRefundStatus ? { providerRefundStatus: String(providerRefundStatus) } : {}),
        ...(isoValue(storedRefund.processedAt) ? { processedAt: isoValue(storedRefund.processedAt) as string } : {}),
      };
    }
  }
  // Booking payment split transparency (additive; absent on legacy rides).
  const receiptBookingMode = String(
    financial?.bookingPaymentMode ??
      ride?.bookingPaymentMode ??
      fareBreakdown?.split?.bookingPaymentMode ??
      ride?.splitSnapshot?.bookingPaymentMode ??
      '',
  )
    .trim()
    .toLowerCase();
  const storedSplit = fareBreakdown?.split ?? ride?.splitSnapshot ?? null;
  const hasReceiptSplit =
    receiptBookingMode === 'split_70_30' || receiptBookingMode === 'online_100';
  const receiptSplit = hasReceiptSplit
    ? (() => {
        const totalFare = totalChargePaise;
        const commissionPaise =
          financial?.commissionPaise !== undefined && financial?.commissionPaise !== null
            ? Math.max(0, Math.trunc(Number(financial.commissionPaise) || 0))
            : storedSplit?.commissionPaise !== undefined
              ? Math.max(0, Math.trunc(Number(storedSplit.commissionPaise) || 0))
              : 0;
        const platformFeePaise = Math.max(
          0,
          Math.trunc(
            Number(
              financial?.platformFeeChargePaise ??
                fareSnapshot?.platformFeeChargePaise ??
                storedSplit?.platformFeePaise ??
                0,
            ) || 0,
          ),
        );
        const taxPaise = Math.max(
          0,
          Math.trunc(
            Number(financial?.taxPaise ?? fareSnapshot?.taxPaise ?? storedSplit?.taxPaise ?? 0) ||
              0,
          ),
        );
        const companyCollectPaise =
          financial?.companyCollectPaise !== undefined && financial?.companyCollectPaise !== null
            ? Math.max(0, Math.trunc(Number(financial.companyCollectPaise) || 0))
            : storedSplit?.companyCollectPaise !== undefined
              ? Math.max(0, Math.trunc(Number(storedSplit.companyCollectPaise) || 0))
              : receiptBookingMode === 'split_70_30'
                ? Math.min(
                    totalFare,
                    Math.max(
                      Math.round((totalFare * 3000) / 10000),
                      commissionPaise + platformFeePaise,
                    ),
                  )
                : totalFare;
        const pilotDirectPaise =
          financial?.pilotDirectPaise !== undefined && financial?.pilotDirectPaise !== null
            ? Math.max(0, Math.trunc(Number(financial.pilotDirectPaise) || 0))
            : storedSplit?.pilotDirectPaise !== undefined
              ? Math.max(0, Math.trunc(Number(storedSplit.pilotDirectPaise) || 0))
              : Math.max(0, totalFare - companyCollectPaise);
        const pilotWalletCreditPaise =
          financial?.pilotWalletCreditPaise !== undefined &&
          financial?.pilotWalletCreditPaise !== null
            ? Math.max(0, Math.trunc(Number(financial.pilotWalletCreditPaise) || 0))
            : storedSplit?.pilotWalletCreditPaise !== undefined
              ? Math.max(0, Math.trunc(Number(storedSplit.pilotWalletCreditPaise) || 0))
              : receiptBookingMode === 'online_100'
                ? Math.max(
                    0,
                    totalFare - commissionPaise - platformFeePaise - taxPaise,
                  )
                : Math.max(
                    0,
                    companyCollectPaise - commissionPaise - platformFeePaise - taxPaise,
                  );
        const companyRetainedPaise = Math.max(
          0,
          Math.trunc(
            Number(
              financial?.companyRetainedPaise ??
                Math.max(0, companyCollectPaise - pilotWalletCreditPaise),
            ) || 0,
          ),
        );
        return {
          currency: 'INR',
          bookingPaymentMode: receiptBookingMode,
          totalFarePaise: totalFare,
          commissionPaise,
          platformFeePaise,
          taxPaise,
          companyCollectPaise,
          pilotDirectPaise,
          pilotWalletCreditPaise,
          companyRetainedPaise,
          companyShareBps: 3000,
          companyShareStatus: String(
            financial?.companyShareStatus ??
              (paymentStatus === 'paid'
                ? 'confirmed'
                : storedSplit?.companyShareStatus ?? 'pending'),
          ),
        };
      })()
    : null;
  return {
    receiptId: deterministicRideReceiptId({
      companyId,
      rideId,
      paymentStatus,
      amountPaise: totalChargePaise,
    }),
    kind: 'ride',
    rideId,
    issuedAt: now.toISOString(),
    rideStatus,
    paymentStatus,
    ...(mode ? { mode } : {}),
    currency: 'INR',
    totalChargePaise,
    amountPaidPaise,
    amountDuePaise,
    ...(lockedFarePaise !== undefined ? { lockedFarePaise } : {}),
    fareBeforeDiscountPaise: totalChargePaise,
    totalPayablePaise,
    ...(nonNegInt(fareSnapshot?.taxPaise ?? financial?.taxPaise) !== undefined
      ? { taxPaise: nonNegInt(fareSnapshot?.taxPaise ?? financial?.taxPaise) as number }
      : {}),
    ...(nonNegInt(
      fareSnapshot?.platformFeeChargePaise ??
        fareSnapshot?.platformFeePaise ??
        financial?.platformFeeChargePaise,
    ) !== undefined
      ? {
          platformFeePaise: nonNegInt(
            fareSnapshot?.platformFeeChargePaise ??
              fareSnapshot?.platformFeePaise ??
              financial?.platformFeeChargePaise,
          ) as number,
        }
      : {}),
    ...(cashbackAppliedPaise > 0 ? { cashbackAppliedPaise } : {}),
    ...(discountAppliedPaise > 0 ? { discountAppliedPaise } : {}),
    ...(ride?.discountRuleLabel ? { discountRuleLabel: String(ride.discountRuleLabel) } : {}),
    ...(ride?.discountMonthlyCapPaise !== undefined
      ? { discountMonthlyCapPaise: Math.max(0, Math.trunc(Number(ride.discountMonthlyCapPaise) || 0)) }
      : {}),
    ...(ride?.discountMonthlyUsedPaise !== undefined
      ? { discountMonthlyUsedPaise: Math.max(0, Math.trunc(Number(ride.discountMonthlyUsedPaise) || 0)) }
      : {}),
    ...(ride?.discountMonthlyRemainingPaise !== undefined
      ? {
          discountMonthlyRemainingPaise: Math.max(
            0,
            Math.trunc(Number(ride.discountMonthlyRemainingPaise) || 0),
          ),
        }
      : {}),
    ...(savingsLines.length ? { savingsLines } : {}),
    ...(paidAt ? { paidAt } : {}),
    ...(paymentReference ? { paymentReference: String(paymentReference) } : {}),
    ...(paymentId ? { paymentId: String(paymentId) } : {}),
    ...(provider ? { provider: String(provider) } : {}),
    ...(typeof payment?.live === 'boolean' ? { live: payment.live } : {}),
    ...(typeof payment?.devMode === 'boolean' ? { devMode: payment.devMode } : {}),
    ...(disclosure ? { disclosure: String(disclosure) } : {}),
    tipPaise: 0,
    tipPrompted: false,
    personalQrWarning: RIDE_PERSONAL_QR_WARNING,
    guardrails,
    ...(fareBreakdown ? { fareBreakdown } : {}),
    ...(hasReceiptSplit ? { bookingPaymentMode: receiptBookingMode } : {}),
    ...(receiptSplit ? { split: receiptSplit } : {}),
    ...(refund ? { refund } : {}),
  };
}

export interface RidePassReceiptView {
  receiptId: string;
  kind: 'pass';
  planId: string;
  amountPaise: number;
  currency: 'INR';
  periodStart: string;
  periodEnd: string;
  status: 'paid' | 'pending' | 'failed' | 'refunded';
  paymentReference?: string;
  provider?: string;
  live: boolean;
  devMode: boolean;
  disclosure: string;
  tipPaise: 0;
  issuedAt: string;
}

/**
 * Deterministic Kwiqdo Pass receipt builder (Phase 4.5). The Phase 6.1
 * pass purchase/renew engine must pass only verified payment facts; this
 * builder never marks a payment paid on its own.
 */
export function buildRidePassReceipt(input: {
  companyId: string;
  customerId: string;
  planId?: string;
  amountPaise: number;
  periodStart: string | Date;
  periodEnd: string | Date;
  status: 'paid' | 'pending' | 'failed' | 'refunded';
  paymentReference?: string;
  provider?: string;
  live?: boolean;
  devMode?: boolean;
  disclosure?: string;
  now?: Date;
}): RidePassReceiptView {
  const companyId = String(input?.companyId ?? '').trim();
  const customerId = String(input?.customerId ?? '').trim();
  if (!companyId || !customerId) {
    throw new BadRequestException({ code: 'RIDE_PASS_NOT_ACTIVE', message: 'companyId and customerId are required for a pass receipt' });
  }
  const amountPaise = Number(input?.amountPaise);
  if (!Number.isSafeInteger(amountPaise) || amountPaise <= 0) {
    throw new BadRequestException({ code: 'RIDE_PASS_NOT_ACTIVE', message: 'Pass receipt amountPaise must be a positive integer paise amount' });
  }
  const periodStart = new Date(input?.periodStart as any);
  const periodEnd = new Date(input?.periodEnd as any);
  if (!Number.isFinite(periodStart.getTime()) || !Number.isFinite(periodEnd.getTime())) {
    throw new BadRequestException({ code: 'RIDE_PASS_NOT_ACTIVE', message: 'Pass receipt periodStart/periodEnd must be valid dates' });
  }
  const allowedStatuses = ['paid', 'pending', 'failed', 'refunded'];
  const status = String(input?.status ?? '').trim().toLowerCase();
  if (!allowedStatuses.includes(status)) {
    throw new BadRequestException({ code: 'RIDE_PASS_NOT_ACTIVE', message: 'Pass receipt status must be paid, pending, failed or refunded' });
  }
  const now = input.now instanceof Date && Number.isFinite(input.now.getTime()) ? input.now : new Date();
  const planId = String(input.planId || 'wheelhouse_pass_monthly').trim();
  const digest = createHashDigest(
    `${companyId}|${customerId}|pass|${planId}|${periodStart.toISOString()}|${amountPaise}`,
  );
  const live = input.live === true;
  const devMode = input.devMode === true;
  return {
    receiptId: `prcpt_${digest.slice(0, 20)}`,
    kind: 'pass',
    planId,
    amountPaise,
    currency: 'INR',
    periodStart: periodStart.toISOString(),
    periodEnd: periodEnd.toISOString(),
    status: status as RidePassReceiptView['status'],
    ...(input.paymentReference ? { paymentReference: String(input.paymentReference) } : {}),
    ...(input.provider ? { provider: String(input.provider) } : {}),
    live,
    devMode,
    disclosure: String(input.disclosure || RIDE_PASS_RECEIPT_DISCLOSURE),
    tipPaise: 0,
    issuedAt: now.toISOString(),
  };
}

function createHashDigest(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}
