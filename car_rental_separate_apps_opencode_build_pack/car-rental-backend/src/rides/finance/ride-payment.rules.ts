import {
  BadRequestException,
  ConflictException,
  ServiceUnavailableException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { createHash } from 'crypto';
import {
  RIDES_FEATURE_FLAGS,
  RIDE_PAYMENT_MODES,
  RIDE_SETTLEMENT_MODES,
  RIDE_VEHICLE_CLASSES,
  type RidePaymentMode,
  type RideSettlementMode,
  type RideVehicleClass,
} from '../contracts/ride-domain';
import {
  duesCapsForVehicleClass,
  type RideDuesCapPaise,
} from '../contracts/ride-money.rules';
import { isOnlineOnlyPolicy } from '../compliance/rider-compliance.rules';
import { isRideFeatureEnabled } from '../security/rides-feature-flags';

/**
 * Pure Local Rides end-ride payment rules (Phase 3.3):
 *  - payment mode allow-list from zone/ride snapshot;
 *  - cash feature flag + ONLINE_ONLY policy + projected dues caps;
 *  - dev payment-order / UPI QR shapes with production fail-closed guards;
 *  - QR TTL env clamping.
 */

export const RIDE_PAYMENT_QR_DEFAULT_TTL_SECONDS = 900;
export const RIDE_PAYMENT_QR_MIN_TTL_SECONDS = 60;
export const RIDE_PAYMENT_QR_MAX_TTL_SECONDS = 3600;
export const RIDE_DEV_UPI_QR_DISCLOSURE =
  'Dev UPI QR adapter (rides): no real payment was collected and no live UPI provider is connected.';
export const RIDE_DEV_GATEWAY_DISCLOSURE =
  'Dev payment gateway adapter (rides): pending test order; no real payment is collected and no live gateway is connected.';
export const RIDE_PERSONAL_QR_WARNING =
  'Pay only the exact locked fare shown in the Kwiqdo app. Never scan or pay a driver personal QR code or personal UPI ID; use only in-app online payment or the company QR shown in the app.';

function clampInt(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, Math.trunc(value)));
}

export function isRidePaymentProduction(env: NodeJS.ProcessEnv = process.env): boolean {
  return String(env?.NODE_ENV || '').trim().toLowerCase() === 'production';
}

export function normalizeRidePaymentMode(value: unknown): RidePaymentMode {
  const mode = String(value ?? '').trim().toLowerCase();
  if (!(RIDE_PAYMENT_MODES as readonly string[]).includes(mode)) {
    throw new BadRequestException(`mode must be one of ${RIDE_PAYMENT_MODES.join(', ')}`);
  }
  return mode as RidePaymentMode;
}

export function assertOnlineRidePaymentMode(value: unknown): RidePaymentMode {
  const mode = String(value ?? '').trim().toLowerCase();
  if (mode !== 'online' && mode !== 'company_qr') {
    throw new UnprocessableEntityException({
      code: 'RIDE_PAYMENT_MODE_NOT_ALLOWED',
      reasonCode: 'ONLINE_MODE_REQUIRED',
      message: 'Online payment orders require mode online or company_qr',
      mode: value ?? null,
    });
  }
  return mode as RidePaymentMode;
}

/** Resolve RIDES_SETTLEMENT_MODE (default `disabled`, fail closed). */
export function resolveRideSettlementMode(env: NodeJS.ProcessEnv = process.env): RideSettlementMode {
  const raw = String(env?.RIDES_SETTLEMENT_MODE ?? '').trim().toLowerCase();
  if (!raw) return 'disabled';
  if (!(RIDE_SETTLEMENT_MODES as readonly string[]).includes(raw)) return 'disabled';
  return raw as RideSettlementMode;
}

/**
 * Locked settlement launch-mode gates (Phase 0 / PAYMENTS-AND-ROUTE-COMPLIANCE
 * section 4) enforced on end-ride payment routes in production:
 *  - production with RIDES_SETTLEMENT_MODE=disabled/invalid refuses with 503
 *    RIDE_SETTLEMENT_NOT_CONFIGURED (no state change);
 *  - production cash requires route_split/route_split_instant +
 *    RIDES_SPLIT_SETTLEMENT_ENABLED=true + RIDES_ROUTE_ELIGIBILITY_REF, or an
 *    explicit signed RIDES_CASH_PILOT_APPROVAL_REF; otherwise 503.
 * Non-production dev adapters remain explicitly labelled dev/no-live.
 */
export function assertRidePaymentSettlementGate(
  mode: RidePaymentMode | string,
  env: NodeJS.ProcessEnv = process.env,
): void {
  if (!isRidePaymentProduction(env)) return;
  const paymentMode = normalizeRidePaymentMode(mode);
  const settlementMode = resolveRideSettlementMode(env);
  if (settlementMode === 'disabled') {
    throw new ServiceUnavailableException({
      code: 'RIDE_SETTLEMENT_NOT_CONFIGURED',
      reasonCode: 'SETTLEMENT_MODE_DISABLED',
      message: 'Payment routes are disabled in production until settlement mode and gates are configured',
      settlementMode,
    });
  }
  if (paymentMode !== 'cash') return;
  const routeMode = settlementMode === 'route_split' || settlementMode === 'route_split_instant';
  const splitEnabled = isRideFeatureEnabled(RIDES_FEATURE_FLAGS.splitSettlement, env);
  const routeRef = String(env?.RIDES_ROUTE_ELIGIBILITY_REF ?? '').trim();
  const pilotRef = String(env?.RIDES_CASH_PILOT_APPROVAL_REF ?? '').trim();
  if (!((routeMode && splitEnabled && routeRef) || pilotRef)) {
    throw new ServiceUnavailableException({
      code: 'RIDE_SETTLEMENT_NOT_CONFIGURED',
      reasonCode: 'CASH_MODE_GATE_BLOCKED',
      message:
        'Cash mode in production requires route_split settlement + split flag + Route eligibility ref (or a signed cash pilot approval ref)',
      settlementMode,
    });
  }
}

export function resolveRidePaymentQrTtlSeconds(
  env: NodeJS.ProcessEnv = process.env,
  override?: number,
): number {
  const raw = override !== undefined && override !== null ? override : env?.RIDE_PAYMENT_QR_TTL_SECONDS;
  if (raw === undefined || raw === null || String(raw).trim() === '') {
    return RIDE_PAYMENT_QR_DEFAULT_TTL_SECONDS;
  }
  const parsed = Number(raw);
  if (!Number.isFinite(parsed) || parsed <= 0) return RIDE_PAYMENT_QR_DEFAULT_TTL_SECONDS;
  return clampInt(parsed, RIDE_PAYMENT_QR_MIN_TTL_SECONDS, RIDE_PAYMENT_QR_MAX_TTL_SECONDS);
}

/** Payment mode allow-list from zone snapshot, falling back to ride allow-list. */
export function resolveAllowedRidePaymentModes(ride: Record<string, any> | null | undefined): RidePaymentMode[] {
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
  if (out.length === 0 && ride?.paymentMode) {
    const fallback = String(ride.paymentMode).trim().toLowerCase();
    if ((RIDE_PAYMENT_MODES as readonly string[]).includes(fallback)) out.push(fallback as RidePaymentMode);
  }
  return out;
}

export function assertRidePaymentModeAllowed(ride: Record<string, any>, mode: RidePaymentMode): void {
  const allowed = resolveAllowedRidePaymentModes(ride);
  if (!allowed.includes(mode)) {
    throw new UnprocessableEntityException({
      code: 'RIDE_PAYMENT_MODE_NOT_ALLOWED',
      reasonCode: 'PAYMENT_MODE_NOT_ALLOWED',
      message: `Payment mode ${mode} is not allowed for this ride`,
      mode,
      allowedPaymentModes: allowed,
    });
  }
}

export function assertRideCashModeEnabled(env: NodeJS.ProcessEnv = process.env): void {
  if (!isRideFeatureEnabled(RIDES_FEATURE_FLAGS.cashMode, env)) {
    throw new UnprocessableEntityException({
      code: 'RIDE_PAYMENT_MODE_NOT_ALLOWED',
      reasonCode: 'CASH_MODE_DISABLED',
      message: 'Cash payment mode is disabled by feature flag RIDES_CASH_MODE_ENABLED',
      mode: 'cash',
    });
  }
}

/**
 * Online/company QR order creation uses the dev pending-order adapter outside
 * production; production fails closed until the gateway provider (Phase 4) is
 * configured/approved.
 */
export function assertOnlinePaymentProviderAvailable(
  env: NodeJS.ProcessEnv = process.env,
): { provider: string; devMode: true; live: false; disclosure: string } {
  if (isRidePaymentProduction(env)) {
    throw new ServiceUnavailableException({
      code: 'RIDE_PAYMENT_PROVIDER_UNAVAILABLE',
      reasonCode: 'PAYMENT_PROVIDER_NOT_CONFIGURED',
      message: 'Payment gateway provider is not configured; no payment state was changed',
    });
  }
  return {
    provider: 'rides-dev-gateway',
    devMode: true,
    live: false,
    disclosure: RIDE_DEV_GATEWAY_DISCLOSURE,
  };
}

/** Company dynamic UPI QR uses dev adapter outside production; production fails closed. */
export function assertUpiQrProviderAvailable(
  env: NodeJS.ProcessEnv = process.env,
): { provider: string; devMode: true; live: false; disclosure: string } {
  if (isRidePaymentProduction(env)) {
    throw new ServiceUnavailableException({
      code: 'RIDE_PAYMENT_PROVIDER_UNAVAILABLE',
      reasonCode: 'UPI_QR_PROVIDER_NOT_CONFIGURED',
      message: 'Company UPI QR provider is not configured; no QR was created',
    });
  }
  return {
    provider: 'dev-upi-qr',
    devMode: true,
    live: false,
    disclosure: RIDE_DEV_UPI_QR_DISCLOSURE,
  };
}

export interface RidePaymentPendingOrder {
  paymentId: string;
  provider: string;
  providerOrderId: string;
  amountPaise: number;
  currency: 'INR';
  status: 'pending';
  createdAt: string;
  devMode: boolean;
  live: boolean;
  disclosure: string;
}

export function buildDevRidePaymentOrder(input: {
  companyId: string;
  rideId: string;
  mode: RidePaymentMode | string;
  amountPaise: number;
  now?: Date;
  env?: NodeJS.ProcessEnv;
}): RidePaymentPendingOrder {
  const companyId = String(input?.companyId || '').trim();
  const rideId = String(input?.rideId || '').trim();
  if (!companyId || !rideId) throw new BadRequestException('companyId and rideId are required');
  const amountPaise = Number(input.amountPaise);
  if (!Number.isSafeInteger(amountPaise) || amountPaise <= 0) {
    throw new BadRequestException('amountPaise must be a positive integer paise amount');
  }
  const mode = normalizeRidePaymentMode(input.mode);
  const adapter = assertOnlinePaymentProviderAvailable(input.env ?? process.env);
  const now = input.now instanceof Date && Number.isFinite(input.now.getTime()) ? input.now : new Date();
  const digest = createHash('sha256')
    .update(`${companyId}|${rideId}|${mode}|${amountPaise}`)
    .digest('hex');
  return {
    paymentId: `rpay_${digest.slice(0, 16)}`,
    provider: adapter.provider,
    providerOrderId: `dev_order_${digest.slice(0, 20)}`,
    amountPaise,
    currency: 'INR',
    status: 'pending',
    createdAt: now.toISOString(),
    devMode: true,
    live: false,
    disclosure: adapter.disclosure,
  };
}

export interface RideLockedFareCharge {
  amountPaise: number;
  source: 'ride_fare_snapshot';
}

/**
 * Resolve the locked customer charge directly from the immutable ride fare
 * snapshot for prepaid orders created before a driver is assigned (no riderId
 * yet for commission preview). Validates the fare breakdown when present so a
 * tampered snapshot fails closed; client-supplied amounts are never inputs.
 */
export function resolveRideLockedFareChargePaise(ride: Record<string, any>): RideLockedFareCharge {
  const snapshot =
    ride?.fareSnapshot && typeof ride.fareSnapshot === 'object'
      ? ride.fareSnapshot
      : ride?.fare && typeof ride.fare === 'object'
        ? ride.fare
        : {};
  const totalRaw = snapshot.totalChargePaise ?? ride?.amountDuePaise;
  const amountPaise = Number(totalRaw);
  if (!Number.isSafeInteger(amountPaise) || amountPaise <= 0) {
    throw new BadRequestException({
      code: 'RIDE_FINANCIAL_SNAPSHOT_INVALID',
      message: 'Locked ride fare snapshot totalChargePaise must be a positive integer paise amount',
    });
  }
  const hasBreakdown = [
    'fareSubtotalPaise',
    'platformFeePaise',
    'platformFeeChargePaise',
    'taxPaise',
    'passThroughPaise',
  ].some((field) => snapshot[field] !== undefined && snapshot[field] !== null);
  if (hasBreakdown) {
    const paise = (field: string): number => {
      const value = snapshot[field];
      if (value === undefined || value === null || value === '') return 0;
      const num = Number(value);
      if (!Number.isSafeInteger(num) || num < 0) {
        throw new BadRequestException({
          code: 'RIDE_FINANCIAL_SNAPSHOT_INVALID',
          message: `fareSnapshot.${field} must be a non-negative integer paise amount`,
        });
      }
      return num;
    };
    const fareSubtotal = paise('fareSubtotalPaise');
    const platformFeeCharge =
      snapshot.platformFeeChargePaise !== undefined && snapshot.platformFeeChargePaise !== null
        ? paise('platformFeeChargePaise')
        : ride?.platformFeeWaived === true
          ? 0
          : paise('platformFeePaise');
    const computed = fareSubtotal + platformFeeCharge + paise('taxPaise') + paise('passThroughPaise');
    if (computed !== amountPaise) {
      throw new BadRequestException({
        code: 'RIDE_FINANCIAL_SNAPSHOT_INVALID',
        message: `fareSnapshot.totalChargePaise (${amountPaise}) does not match computed customer charge (${computed})`,
      });
    }
  }
  return { amountPaise, source: 'ride_fare_snapshot' };
}

/**
 * Resolve the verified drop OTP timestamp from persisted ride evidence.
 * `verifyDropOtp` writes both `ride.dropOtpVerifiedAt` and
 * `ride.arrival.drop.otpVerifiedAt`; either valid timestamp is accepted and
 * any missing/unparseable value fails closed.
 */
export function resolveRideDropOtpVerifiedAt(
  ride: Record<string, any> | null | undefined,
): Date | undefined {
  const candidates = [ride?.dropOtpVerifiedAt, ride?.arrival?.drop?.otpVerifiedAt];
  for (const candidate of candidates) {
    if (!candidate) continue;
    const date = candidate instanceof Date ? candidate : new Date(String(candidate));
    if (Number.isFinite(date.getTime())) return date;
  }
  return undefined;
}

/** Cash collection/completion requires drop OTP already verified (Phase 4.4). */
export function assertRideDropOtpVerified(
  ride: Record<string, any> | null | undefined,
  context: Record<string, any> = {},
): Date {
  const verifiedAt = resolveRideDropOtpVerifiedAt(ride);
  if (!verifiedAt) {
    throw new ConflictException({
      code: 'RIDE_INVALID_TRANSITION',
      reasonCode: 'DROP_OTP_NOT_VERIFIED',
      message: 'Drop OTP must be verified before cash collection can be confirmed',
      ...context,
    });
  }
  return verifiedAt;
}

/**
 * Resolve the exact locked customer fare for fare/payment display. Always
 * prefers the immutable snapshot/financial total over mutable ride fields;
 * returns undefined only when no valid non-negative integer paise amount exists.
 */
export function resolveRideLockedFareDisplayPaise(
  ride: Record<string, any> | null | undefined,
  financial?: Record<string, any> | null,
): number | undefined {
  const candidates = [
    ride?.fareSnapshot?.totalChargePaise,
    ride?.fare?.totalChargePaise,
    financial?.totalChargePaise,
    ride?.amountDuePaise,
    ride?.payment?.amountDuePaise,
  ];
  for (const candidate of candidates) {
    if (candidate === undefined || candidate === null || candidate === '') continue;
    const amount = Number(candidate);
    if (Number.isSafeInteger(amount) && amount >= 0) return amount;
  }
  return undefined;
}

export const RIDE_PAYMENT_CHIME_EVENT_TYPE = 'ride.payment_paid';
export const RIDE_PAYMENT_CHIME_SOUND = 'payment_chime';

export interface RideDynamicQrView {
  qrId: string;
  rideId: string;
  provider: string;
  upiUri: string;
  qrPayload: string;
  amountPaise: number;
  currency: 'INR';
  expiresAt: string;
  status?: 'active' | 'expired' | 'paid' | 'replaced';
  createdAt?: string;
  expiredAt?: string;
  paidAt?: string;
  live: boolean;
  devMode: boolean;
  disclosure: string;
}

export function buildDevRideUpiQr(input: {
  companyId: string;
  rideId: string;
  amountPaise: number;
  ttlSeconds?: number;
  now?: Date;
  env?: NodeJS.ProcessEnv;
}): RideDynamicQrView {
  const companyId = String(input?.companyId || '').trim();
  const rideId = String(input?.rideId || '').trim();
  if (!companyId || !rideId) throw new BadRequestException('companyId and rideId are required');
  const amountPaise = Number(input.amountPaise);
  if (!Number.isSafeInteger(amountPaise) || amountPaise <= 0) {
    throw new BadRequestException('amountPaise must be a positive integer paise amount');
  }
  const env = input.env ?? process.env;
  const adapter = assertUpiQrProviderAvailable(env);
  const now = input.now instanceof Date && Number.isFinite(input.now.getTime()) ? input.now : new Date();
  const ttlSeconds = resolveRidePaymentQrTtlSeconds(env, input.ttlSeconds);
  const expiresAt = new Date(now.getTime() + ttlSeconds * 1000);
  const digest = createHash('sha256')
    .update(`${companyId}|${rideId}|${amountPaise}|${expiresAt.getTime()}`)
    .digest('hex');
  const qrId = `rqr_${digest.slice(0, 16)}`;
  const isProd = String(env.NODE_ENV || '').trim().toLowerCase() === 'production';
  const configuredVpa = String(env.MERCHANT_UPI_VPA || '').trim();
  if (isProd && !configuredVpa) {
    throw new ServiceUnavailableException('MERCHANT_UPI_VPA is not configured');
  }
  const merchantVpa = configuredVpa || 'kwiqdo@upi';
  const amount = (amountPaise / 100).toFixed(2);
  const upiUri = `upi://pay?pa=${encodeURIComponent(merchantVpa)}&pn=Kwiqdo&am=${amount}&cu=INR&tr=${encodeURIComponent(rideId)}`;
  return {
    qrId,
    rideId,
    provider: adapter.provider,
    upiUri,
    qrPayload: upiUri,
    amountPaise,
    currency: 'INR',
    expiresAt: expiresAt.toISOString(),
    live: false,
    devMode: true,
    disclosure: adapter.disclosure,
  };
}

export interface RideCashEligibilityInput {
  currentDuesPaise?: number | null;
  paymentPolicy?: string | null;
  onlineOnlyOverride?: boolean | null;
  vehicleClass: RideVehicleClass | string;
  commissionPaise: number;
  platformFeeChargePaise: number;
  taxPaise?: number;
  passThroughPaise?: number;
}

export interface RideCashEligibilityResult {
  allowed: boolean;
  reasonCode?: 'RIDE_ONLINE_ONLY_POLICY' | 'RIDE_CASH_DUES_CAP_EXCEEDED';
  softWarning: boolean;
  currentDuesPaise: number;
  commissionPaise: number;
  platformFeeChargePaise: number;
  taxPaise: number;
  passThroughPaise: number;
  projectedDuesPaise: number;
  caps: RideDuesCapPaise;
}

/**
 * Cash eligibility at end-ride mode selection: blocks ONLINE_ONLY drivers
 * (policy or override) and cash that would exceed the vehicle-class dues hard
 * cap; warns at/above the soft cap. Dues recorded by a cash completion =
 * commission + platform fee charge + tax + pass-through (zero tax/toll case
 * reduces to commission + platform fee).
 */
export function evaluateRideCashPaymentEligibility(
  input: RideCashEligibilityInput,
): RideCashEligibilityResult {
  const vehicleClass = String(input?.vehicleClass ?? '').trim().toUpperCase();
  if (!(RIDE_VEHICLE_CLASSES as readonly string[]).includes(vehicleClass)) {
    throw new BadRequestException(`vehicleClass must be one of ${RIDE_VEHICLE_CLASSES.join(', ')}`);
  }
  const caps = duesCapsForVehicleClass(vehicleClass as RideVehicleClass);
  const nonNeg = (value: unknown, label: string): number => {
    const num = Number(value ?? 0);
    if (!Number.isSafeInteger(num) || num < 0) {
      throw new BadRequestException(`${label} must be a non-negative integer paise amount`);
    }
    return num;
  };
  const currentDuesPaise = nonNeg(input.currentDuesPaise ?? 0, 'currentDuesPaise');
  const commissionPaise = nonNeg(input.commissionPaise, 'commissionPaise');
  const platformFeeChargePaise = nonNeg(input.platformFeeChargePaise, 'platformFeeChargePaise');
  const taxPaise = nonNeg(input.taxPaise ?? 0, 'taxPaise');
  const passThroughPaise = nonNeg(input.passThroughPaise ?? 0, 'passThroughPaise');
  const projectedDuesPaise =
    currentDuesPaise + commissionPaise + platformFeeChargePaise + taxPaise + passThroughPaise;
  const policy = String(input.paymentPolicy ?? 'standard').trim().toLowerCase();
  const base = {
    currentDuesPaise,
    commissionPaise,
    platformFeeChargePaise,
    taxPaise,
    passThroughPaise,
    projectedDuesPaise,
    caps,
    softWarning: projectedDuesPaise >= caps.softPaise,
  };
  if (isOnlineOnlyPolicy({ paymentPolicy: policy, onlineOnlyOverride: input.onlineOnlyOverride === true })) {
    return { ...base, allowed: false, reasonCode: 'RIDE_ONLINE_ONLY_POLICY' };
  }
  if (projectedDuesPaise > caps.hardPaise) {
    return { ...base, allowed: false, reasonCode: 'RIDE_CASH_DUES_CAP_EXCEEDED' };
  }
  return { ...base, allowed: true };
}

export * from './ride-payment-provider.rules';
