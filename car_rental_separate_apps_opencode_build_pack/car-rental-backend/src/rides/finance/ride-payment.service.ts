import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  Optional,
  UnprocessableEntityException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { createHash } from 'crypto';
import { Model } from 'mongoose';
import { AuditLogService } from '../../common/audit/audit-log.service';
import {
  RiderComplianceState,
  type RiderComplianceStateDocument,
} from '../compliance/schemas/rider-compliance-state.schema';
import type {
  RideCashCollectionConfirmDto,
  RidePaymentModeSelectDto,
  RidePaymentQrRequestDto,
} from '../contracts/rider-ride.dto';
import type { RidePaymentOrderRequestDto } from '../contracts/ride.dto';
import {
  RideAssignment,
  type RideAssignmentDocument,
} from '../dispatch/schemas/ride-assignment.schema';
import type { RideCustomerPrincipal } from '../security/ride-customer-auth';
import type { RideRiderPrincipal } from '../security/ride-rider-auth';
import { Ride, type RideDocument } from '../rides/schemas/ride.schema';
import {
  findOneAndUpdateLean,
  findOneLean,
  normalizeNow,
  runRideTransaction,
  updateOneModel,
} from '../rides/ride-store.utils';
import { MobilityLedgerService } from './mobility-ledger.service';
import { RideFinancialService } from './ride-financial.service';
import { isOnlineOnlyPolicy } from '../compliance/rider-compliance.rules';
import { RidePaymentIntentService, type RidePaymentIntentPhase } from './ride-payment-intent.service';
import { RideSettlementTransferService } from './ride-settlement-transfer.service';
import {
  RIDE_PAYOUT_POLICY_INVALID,
  assertRidePayoutSpeedAvailable,
  isRidePayoutSpeed,
  normalizeRidePayoutSpeed,
} from './ride-payout-policy.rules';
import {
  assertRideZonePaymentGate,
  resolveRideZoneLaunchConfigFromRide,
} from './ride-launch-gating.rules';
import { RidesPaymentProviderService } from './ride-payment-provider.service';
import { RidesUpiQrProviderService } from './ride-upi-qr.provider';
import { isRidePaymentQrExpired, resolveRidePaymentPollIntervalMs } from './ride-upi-qr.rules';
import { RidePaymentIntent } from './schemas/ride-payment-intent.schema';
import {
  RIDE_PAYMENT_CHIME_EVENT_TYPE,
  RIDE_PAYMENT_CHIME_SOUND,
  RIDE_PERSONAL_QR_WARNING,
  assertRideCashModeEnabled,
  assertRideDropOtpVerified,
  assertRidePaymentModeAllowed,
  assertRidePaymentSettlementGate,
  evaluateRideCashPaymentEligibility,
  normalizeRidePaymentMode,
  resolveRideLockedFareChargePaise,
  resolveRideLockedFareDisplayPaise,
  type RideDynamicQrView,
} from './ride-payment.rules';
import {
  RIDE_CLIENT_TIP_OR_FEE_FIELDS,
  buildRidePaymentFailureGuidance,
  buildRidePaymentGuardrails,
  buildRideReceipt,
  resolveRidePaymentModeAvailability,
} from './ride-payment-ux.rules';

const PREPAID_ELIGIBLE_RIDE_STATUSES = new Set([
  'searching_driver',
  'driver_assigned',
  'en_route_pickup',
  'arrived_pickup',
  'in_progress',
  'arrived_drop',
  'payment_pending',
]);

const CLIENT_AMOUNT_FIELDS = [
  'amountPaise',
  'lockedAmountPaise',
  'amount',
  'totalChargePaise',
  'chargePaise',
  'farePaise',
  'pricePaise',
  ...RIDE_CLIENT_TIP_OR_FEE_FIELDS,
] as const;

const CONTRACT_ORDER_STATUSES = new Set([
  'pending',
  'paid',
  'failed',
  'refunded',
  'partially_refunded',
]);

function contractOrderStatus(value: unknown): string {
  const raw = String(value ?? 'pending').trim().toLowerCase();
  return CONTRACT_ORDER_STATUSES.has(raw) ? raw : 'failed';
}

/**
 * Local Rides end-ride payment mode selection + completion service (Phase 3.3).
 *
 * - `POST /rider/rides/:id/payment-mode`: chooses `online` / `company_qr` (pending
 *   state + dev pending order; production fails closed) or `cash` (feature flag
 *   + ONLINE_ONLY + vehicle-class dues hard cap evaluated; allowed cash
 *   completes the ride, records the immutable financial row and posts the
 *   locked ADR-0005 ledger entries, leaving dues = commission + platform fee +
 *   tax + pass-through).
 * - `POST /rider/rides/:id/payment-qr`: creates/refreshes the company dynamic
 *   UPI QR bound to rideId + locked charge + TTL (dev labelled; prod fail-closed).
 * - `POST /portal/rides/:id/payment/order` + `GET /portal/rides/:id/payment`:
 *   server-amount online order + payment status for the customer.
 * - `confirmOnlinePayment`: idempotent gateway confirmation (webhook Phase 4
 *   will call it). Safe regardless of ordering: confirmation before mode
 *   selection completes the ride and a later selection replays the paid state;
 *   repeated/out-of-order confirmations complete once and post ledger entries
 *   exactly once.
 */

export interface RidePaymentOptions {
  now?: Date;
  env?: NodeJS.ProcessEnv;
}

export interface ConfirmRideOnlinePaymentInput {
  companyId: string;
  rideId: string;
  amountPaise: number;
  currency?: string;
  mode?: string;
  paymentId?: string;
  providerOrderId?: string;
  providerPaymentId?: string;
  actorId?: string;
  paidAt?: Date | string;
  now?: Date;
  env?: NodeJS.ProcessEnv;
  session?: any;
}

export interface ConfirmRideOnlinePaymentResult extends Record<string, any> {
  replayed: boolean;
  completed: boolean;
  financial: any;
  ride: any;
  ledger: any | null;
}

/** Verified gateway failure webhook (Phase 4.3): records an attempt only. */
export interface RecordRidePaymentFailureInput {
  companyId: string;
  rideId: string;
  providerOrderId?: string;
  providerPaymentId?: string;
  paymentId?: string;
  amountPaise?: number;
  reason?: string;
  actorId?: string;
  now?: Date;
  env?: NodeJS.ProcessEnv;
}

export interface RecordRidePaymentFailureResult {
  status: 'recorded' | 'ignored';
  reason?: string;
  ride?: any;
}

/** Verified gateway refund webhook (Phase 4.3): reconciles provider refund state. */
export interface RecordRidePaymentRefundInput {
  companyId: string;
  rideId: string;
  refundId: string;
  amountPaise?: number;
  providerPaymentId?: string;
  providerStatus?: string;
  actorId?: string;
  now?: Date;
  env?: NodeJS.ProcessEnv;
}

export interface RecordRidePaymentRefundResult {
  status: 'recorded' | 'deferred' | 'ignored';
  reason?: string;
  ride?: any;
}

interface CompleteWithPaymentInput {
  companyId: string;
  rideId: string;
  mode: string;
  payment: Record<string, any>;
  amountDuePaise: number;
  amountPaidPaise: number;
  paidAt: Date;
  /** Completion timestamp when distinct from capture (prepaid); defaults to paidAt. */
  completedAt?: Date;
  now: Date;
  env?: NodeJS.ProcessEnv;
  actor: { type: string; id?: string };
  actorId: string;
  reasonCode: string;
  note: string;
  /** Prior outstanding rider dues magnitude captured before completion ledger postings. */
  duesPaise?: number;
  session?: any;
}

interface CompleteWithPaymentResult {
  financial: any;
  replayed: boolean;
  ride: any;
  ledger: any | null;
}

function clean(value: unknown, label: string): string {
  const text = typeof value === 'string' ? value.trim() : '';
  if (!text) throw new BadRequestException(`${label} is required`);
  return text;
}

function iso(value: unknown): string | undefined {
  if (!value) return undefined;
  const date = value instanceof Date ? value : new Date(String(value));
  return Number.isFinite(date.getTime()) ? date.toISOString() : undefined;
}

function parseOptionalDate(value: unknown): Date | undefined {
  if (!value) return undefined;
  const date = value instanceof Date ? value : new Date(String(value));
  return Number.isFinite(date.getTime()) ? date : undefined;
}

function isOnlinePaymentMode(mode: unknown): boolean {
  const value = String(mode ?? '').trim().toLowerCase();
  return value === 'online' || value === 'company_qr';
}

function responseOf(error: any): Record<string, any> {
  return error?.getResponse?.() ?? {};
}

function isRetryableRideConflict(error: any): boolean {
  return error instanceof ConflictException && responseOf(error).reasonCode === 'RIDE_CHANGED';
}

function paymentAmountMismatch(
  reasonCode: string,
  message: string,
  detail: Record<string, any> = {},
): UnprocessableEntityException {
  return new UnprocessableEntityException({
    code: 'RIDE_PAYMENT_AMOUNT_MISMATCH',
    reasonCode,
    message,
    ...detail,
  });
}

function resolvePaymentMode(ride: any): string | undefined {
  const raw = String(ride?.paymentMode ?? ride?.payment?.mode ?? '').trim().toLowerCase();
  return raw || undefined;
}

function resolvePaymentStatus(ride: any): string {
  const raw = String(ride?.paymentStatus ?? ride?.payment?.status ?? 'pending').trim().toLowerCase();
  return raw || 'pending';
}

function resolveAmountDuePaise(ride: any, financial?: any): number {
  const candidates = [
    ride?.amountDuePaise,
    ride?.payment?.amountDuePaise,
    financial?.totalChargePaise,
    ride?.fareSnapshot?.totalChargePaise,
  ];
  for (const candidate of candidates) {
    const num = Number(candidate);
    if (candidate !== undefined && candidate !== null && Number.isSafeInteger(num) && num >= 0) return num;
  }
  return 0;
}

function resolveAmountPaidPaise(ride: any, financial?: any): number {
  const candidates = [
    ride?.amountPaidPaise,
    ride?.payment?.amountPaidPaise,
    financial?.amountPaidPaise,
  ];
  for (const candidate of candidates) {
    const num = Number(candidate);
    if (candidate !== undefined && candidate !== null && Number.isSafeInteger(num) && num >= 0) return num;
  }
  return 0;
}

/** Map ride/payment state to the locked `RidePaymentStatusDto` shape. */
export function toRidePaymentStatusDto(
  ride: any,
  financial?: any,
  options: { now?: Date; env?: NodeJS.ProcessEnv } = {},
): Record<string, any> {
  const now = options.now instanceof Date && Number.isFinite(options.now.getTime()) ? options.now : new Date();
  const env = options.env ?? process.env;
  const mode = resolvePaymentMode(ride);
  const status = resolvePaymentStatus(ride);
  const amountDuePaise = resolveAmountDuePaise(ride, financial);
  const amountPaidPaise = resolveAmountPaidPaise(ride, financial);
  const lockedFarePaise = resolveRideLockedFareDisplayPaise(ride, financial);
  const payment = ride?.payment && typeof ride.payment === 'object' ? ride.payment : {};
  const dto: Record<string, any> = {
    rideId: String(ride?.rideId ?? ''),
    ...(mode ? { mode } : {}),
    status,
    amountDuePaise,
    amountPaidPaise,
    ...(lockedFarePaise !== undefined ? { lockedFarePaise } : {}),
    personalQrWarning: RIDE_PERSONAL_QR_WARNING,
  };
  const paymentReference = payment.paymentReference ?? ride?.paymentReference ?? financial?.paymentReference;
  if (paymentReference !== undefined && paymentReference !== null && String(paymentReference).trim()) {
    dto.paymentReference = String(paymentReference);
  }
  if (payment.qr && typeof payment.qr === 'object') {
    const qr = { ...payment.qr };
    if (status === 'paid' && qr.status !== 'paid') {
      qr.status = 'paid';
      if (!qr.paidAt) qr.paidAt = iso(payment.paidAt) ?? iso(ride?.paidAt) ?? iso(financial?.paidAt);
    } else if (!qr.status || qr.status === 'active') {
      if (isRidePaymentQrExpired(qr.expiresAt, now)) qr.status = 'expired';
      else if (!qr.status) qr.status = 'active';
    }
    dto.qr = qr;
    if (qr.status) dto.qrStatus = String(qr.status);
  }
  const paidAt = iso(payment.paidAt) ?? iso(ride?.paidAt) ?? iso(financial?.paidAt);
  if (paidAt) dto.paidAt = paidAt;
  const payoutSpeedRaw = String(payment.payoutSpeed ?? '').trim().toLowerCase();
  if (isRidePayoutSpeed(payoutSpeedRaw)) dto.payoutSpeed = payoutSpeedRaw;
  const stage = String(payment.phase ?? payment.paymentStage ?? '').trim();
  if (stage === 'prepaid' || stage === 'end_of_ride') dto.paymentStage = stage;
  else if (payment.prepaid === true) dto.paymentStage = 'prepaid';
  if (payment.intentId) dto.intentId = String(payment.intentId);
  if (status === 'pending' || payment.qr) {
    const pollIntervalMs = resolveRidePaymentPollIntervalMs(env);
    dto.pollIntervalMs = pollIntervalMs;
    dto.pollAfterMs = pollIntervalMs;
  }
  // Phase 4.5 UX guardrails (additive): exact locked fare flags, zone-derived
  // payment mode availability and webhook-sourced failure retry/change guidance.
  dto.guardrails = buildRidePaymentGuardrails({ ride, lockedFarePaise });
  dto.paymentModeAvailability = resolveRidePaymentModeAvailability({ ride, env });
  const failureGuidance = buildRidePaymentFailureGuidance({ ride, env });
  if (failureGuidance) dto.failureGuidance = failureGuidance;
  return dto;
}

/** Map a pending order to the locked `RidePaymentOrderDto` shape. */
export function toRidePaymentOrderDto(order: any, rideIdFallback?: string): Record<string, any> {
  const dto: Record<string, any> = {
    paymentId: String(order?.paymentId ?? ''),
    rideId: String(order?.rideId ?? rideIdFallback ?? ''),
    provider: String(order?.provider ?? ''),
    providerOrderId: String(order?.providerOrderId ?? ''),
    amountPaise: Math.max(0, Math.trunc(Number(order?.amountPaise) || 0)),
    currency: 'INR',
    status: contractOrderStatus(order?.status),
    live: order?.live === true,
    devMode: order?.devMode === true,
  };
  if (order?.intentId) dto.intentId = String(order.intentId);
  const stage = String(order?.paymentStage ?? order?.phase ?? '').trim();
  if (stage === 'prepaid' || stage === 'end_of_ride') dto.paymentStage = stage;
  if (order?.disclosure) dto.disclosure = String(order.disclosure);
  if (order?.checkout && typeof order.checkout === 'object') dto.checkout = { ...order.checkout };
  return dto;
}

function toRidePaymentQrDto(qr: RideDynamicQrView): Record<string, any> {
  return {
    qrId: String(qr.qrId),
    rideId: String(qr.rideId),
    provider: String(qr.provider),
    upiUri: String(qr.upiUri),
    qrPayload: String(qr.qrPayload),
    amountPaise: qr.amountPaise,
    currency: qr.currency,
    expiresAt: qr.expiresAt,
    status: qr.status ?? 'active',
    ...(qr.createdAt ? { createdAt: qr.createdAt } : {}),
    ...(qr.expiredAt ? { expiredAt: qr.expiredAt } : {}),
    ...(qr.paidAt ? { paidAt: qr.paidAt } : {}),
    live: qr.live === true,
    devMode: qr.devMode === true,
    ...(qr.disclosure ? { disclosure: qr.disclosure } : {}),
  };
}

@Injectable()
export class RidePaymentService {
  private readonly gateway: RidesPaymentProviderService;
  private readonly intents?: RidePaymentIntentService;
  private readonly qrProvider: RidesUpiQrProviderService;
  private readonly settlement?: RideSettlementTransferService;

  constructor(
    @InjectModel(Ride.name) private readonly rides: Model<RideDocument>,
    @InjectModel(RideAssignment.name) private readonly assignments: Model<RideAssignmentDocument>,
    @InjectModel(RiderComplianceState.name) private readonly states: Model<RiderComplianceStateDocument>,
    private readonly financials: RideFinancialService,
    private readonly ledger: MobilityLedgerService,
    @Optional() private readonly audit?: AuditLogService,
    @Optional() @InjectModel(RidePaymentIntent.name) intentModel?: Model<any>,
    @Optional() paymentIntentService?: RidePaymentIntentService,
    @Optional() providerService?: RidesPaymentProviderService,
    @Optional() qrProviderService?: RidesUpiQrProviderService,
    @Optional() settlementService?: RideSettlementTransferService,
  ) {
    this.settlement = settlementService;
    this.gateway = providerService ?? new RidesPaymentProviderService();
    this.qrProvider = qrProviderService ?? new RidesUpiQrProviderService();
    this.intents =
      paymentIntentService ??
      (intentModel ? new RidePaymentIntentService(intentModel, this.gateway) : undefined);
  }

  private async writeAudit(entry: any): Promise<void> {
    if (!this.audit) return;
    try {
      await this.audit.write(entry);
    } catch {
      /* audit best-effort in unit harness */
    }
  }

  private riderIdentity(rider: RideRiderPrincipal): { companyId: string; riderId: string } {
    const companyId = String(rider?.companyId || '').trim();
    const riderId = String(rider?.riderId || '').trim();
    if (!companyId || !riderId) {
      throw new ForbiddenException({ code: 'RIDE_FORBIDDEN', message: 'Rider identity is incomplete' });
    }
    return { companyId, riderId };
  }

  private customerIdentity(customer: RideCustomerPrincipal): { companyId: string; customerId: string } {
    const companyId = String(customer?.companyId || '').trim();
    const customerId = String(customer?.customerId || '').trim();
    if (!companyId || !customerId) {
      throw new ForbiddenException({ code: 'RIDE_FORBIDDEN', message: 'Customer identity is incomplete' });
    }
    return { companyId, customerId };
  }

  private async loadRideForRider(companyId: string, rideId: string, riderId: string): Promise<any> {
    const ride = await findOneLean(this.rides, { companyId, rideId });
    if (!ride) {
      throw new NotFoundException({ code: 'RIDE_NOT_FOUND', message: 'Ride not found', rideId });
    }
    const active = await findOneLean(this.assignments, { companyId, rideId, isActive: true });
    const assignedRiderId = String(active?.riderId ?? ride.assignment?.riderId ?? '').trim();
    if (!assignedRiderId || assignedRiderId !== riderId) {
      throw new ForbiddenException({
        code: 'RIDE_FORBIDDEN',
        message: 'Ride is not assigned to this driver',
        rideId,
      });
    }
    return ride;
  }

  private async loadRideForCustomer(companyId: string, rideId: string, customerId: string): Promise<any> {
    const ride = await findOneLean(this.rides, { companyId, rideId });
    if (!ride) {
      throw new NotFoundException({ code: 'RIDE_NOT_FOUND', message: 'Ride not found', rideId });
    }
    if (String(ride.customerId ?? '').trim() !== customerId) {
      throw new ForbiddenException({
        code: 'RIDE_FORBIDDEN',
        message: 'Ride does not belong to this customer',
        rideId,
      });
    }
    return ride;
  }

  private async persistPendingPayment(
    ride: any,
    input: {
      mode: string;
      payment: Record<string, any>;
      amountDuePaise: number;
      amountPaidPaise?: number;
      now: Date;
      expectedStatus?: string;
    },
  ): Promise<any> {
    const companyId = String(ride.companyId);
    const rideId = String(ride.rideId);
    const version = Number.isFinite(Number(ride.version)) ? Number(ride.version) : 0;
    const expectedStatus = String(input.expectedStatus ?? 'payment_pending');
    const updated = await findOneAndUpdateLean(
      this.rides,
      { companyId, rideId, status: expectedStatus, version },
      {
        $set: {
          paymentMode: input.mode,
          paymentStatus: 'pending',
          payment: input.payment,
          amountDuePaise: input.amountDuePaise,
          amountPaidPaise: input.amountPaidPaise ?? 0,
          version: version + 1,
        },
      },
      { new: true },
    );
    if (!updated) {
      throw new ConflictException({
        code: 'RIDE_INVALID_TRANSITION',
        reasonCode: 'RIDE_CHANGED',
        message: 'Ride changed while updating the payment mode; refresh and retry',
        rideId,
      });
    }
    return updated;
  }

  private async ensureFinancial(ride: any, options: { now: Date; env?: NodeJS.ProcessEnv }): Promise<any | null> {
    const companyId = String(ride.companyId);
    const rideId = String(ride.rideId);
    const existing = await this.financials.findFinancialByRideId(companyId, rideId);
    if (existing) return existing;
    if (String(ride.status) !== 'completed') return null;
    const recorded = await this.financials.recordRideCompletion({
      ride,
      completedAt: ride.completedAt ?? options.now,
      now: options.now,
      env: options.env,
    });
    return recorded.financial;
  }

  private async ensureCompletionLedger(
    financial: any,
    options: { now: Date; actorId: string; session?: any },
  ): Promise<any | null> {
    if (!financial) return null;
    return this.ledger.postRideCompletionEntries(financial, {
      actorId: options.actorId,
      occurredAt: financial.completedAt ?? options.now,
      now: options.now,
      ...(options.session ? { session: options.session } : {}),
    });
  }

  private assertNoClientSuppliedAmount(dto: any): void {
    if (!dto || typeof dto !== 'object') return;
    for (const field of CLIENT_AMOUNT_FIELDS) {
      if (Object.prototype.hasOwnProperty.call(dto, field) && dto[field] !== undefined) {
        throw new BadRequestException({
          code: 'RIDE_PAYMENT_AMOUNT_NOT_ACCEPTED',
          reasonCode: 'CLIENT_AMOUNT_NOT_TRUSTED',
          message: 'Payment amount is derived server-side from the locked ride snapshot and cannot be supplied by clients',
          field,
        });
      }
    }
  }

  private orderFromIntent(intent: any): Record<string, any> {
    const stage = intent?.phase === 'prepaid' ? 'prepaid' : 'end_of_ride';
    return {
      paymentId: String(intent?.paymentId ?? ''),
      ...(intent?.intentId ? { intentId: String(intent.intentId) } : {}),
      rideId: String(intent?.rideId ?? ''),
      mode: String(intent?.mode ?? ''),
      paymentStage: stage,
      phase: stage,
      provider: String(intent?.provider ?? ''),
      providerOrderId: String(intent?.providerOrderId ?? ''),
      amountPaise: Math.max(0, Math.trunc(Number(intent?.amountPaise) || 0)),
      currency: 'INR',
      status: contractOrderStatus(intent?.status),
      createdAt: iso(intent?.createdAt) ?? new Date().toISOString(),
      live: intent?.live === true,
      devMode: intent?.devMode === true,
      ...(intent?.disclosure ? { disclosure: String(intent.disclosure) } : {}),
      ...(intent?.checkout && typeof intent.checkout === 'object' && Object.keys(intent.checkout).length
        ? { checkout: { ...intent.checkout } }
        : {}),
    };
  }

  private orderMatchesForReplay(
    existingOrder: any,
    mode: string,
    amountPaise: number,
    providerOrderId: string,
  ): boolean {
    return Boolean(
      existingOrder &&
        String(existingOrder.mode ?? mode) === mode &&
        Number(existingOrder.amountPaise) === Number(amountPaise) &&
        String(existingOrder.providerOrderId ?? '') === String(providerOrderId ?? ''),
    );
  }

  /**
   * Build (or replay) the per-ride payment order using the locked ride
   * financial snapshot preview and the Phase 4.1 provider/intent services.
   */
  private async buildPaymentOrder(args: {
    companyId: string;
    rideId: string;
    customerId?: string;
    riderId?: string;
    ride: any;
    mode: string;
    phase: RidePaymentIntentPhase;
    now: Date;
    env: NodeJS.ProcessEnv;
  }): Promise<Record<string, any>> {
    const { companyId, rideId, customerId, riderId, ride, mode, phase, now, env } = args;

    if (this.intents) {
      const existing = await this.intents.findByRideMode(companyId, rideId, mode);
      if (existing) {
        if (existing.status === 'paid') {
          throw new ConflictException({
            code: 'RIDE_PAYMENT_ALREADY_PAID',
            message: 'Ride payment is already captured',
            rideId,
            mode,
          });
        }
        const ready = await this.intents.createOrderIntent({
          companyId,
          rideId,
          customerId,
          riderId,
          mode,
          phase: existing.phase === 'prepaid' ? 'prepaid' : 'end_of_ride',
          amountPaise: Number(existing.amountPaise),
          env,
          now,
        });
        return this.orderFromIntent(ready);
      }
    }

    let amountPaise: number;
    let lockedAmountSource = 'ride_financial_preview';
    const hasRider = Boolean(
      String(ride?.assignment?.riderId ?? ride?.riderId ?? '').trim(),
    );
    if (phase === 'prepaid' && !hasRider) {
      const locked = resolveRideLockedFareChargePaise(ride);
      amountPaise = locked.amountPaise;
      lockedAmountSource = locked.source;
    } else {
      const preview = await this.financials.previewFinancialForRide(ride, {
        completedAt: now,
        now,
        paymentMode: mode,
        paymentStatus: 'pending',
      });
      amountPaise = Number(preview?.totalChargePaise);
    }
    if (!Number.isSafeInteger(amountPaise) || amountPaise <= 0) {
      throw new BadRequestException('Locked ride charge must be a positive integer paise amount');
    }

    if (this.intents) {
      const fareSnapshotHash = createHash('sha256')
        .update(JSON.stringify(ride?.fareSnapshot ?? {}))
        .digest('hex');
      const intent = await this.intents.createOrderIntent({
        companyId,
        rideId,
        customerId,
        riderId,
        mode,
        phase,
        amountPaise,
        lockedAmountSource,
        lockedFareSnapshotHash: fareSnapshotHash,
        receipt: `ride_${rideId}`.slice(0, 40),
        env,
        now,
      });
      return this.orderFromIntent(intent);
    }

    // Fallback for direct service construction without the intent model:
    // still routes through the shared PaymentProvider interface.
    const existingOrder = ride?.payment?.order;
    if (
      resolvePaymentStatus(ride) === 'pending' &&
      resolvePaymentMode(ride) === mode &&
      existingOrder &&
      Number(existingOrder.amountPaise) === amountPaise &&
      existingOrder.providerOrderId &&
      String(existingOrder.providerOrderId).startsWith('pending_') === false
    ) {
      return {
        ...existingOrder,
        rideId,
        mode,
        paymentStage: existingOrder.paymentStage ?? phase,
        phase: existingOrder.phase ?? phase,
      };
    }
    const idempotencyKey = RidePaymentIntentService.idempotencyKeyFor(companyId, rideId, mode, amountPaise);
    const result = await this.gateway.createOrder({
      companyId,
      rideId,
      mode,
      amountPaise,
      receipt: `ride_${rideId}`.slice(0, 40),
      idempotencyKey,
      env,
      now,
    });
    const paymentId = RidePaymentIntentService.paymentIdFor(companyId, rideId, mode, amountPaise);
    return {
      ...result,
      paymentId,
      rideId,
      mode,
      paymentStage: phase,
      phase,
      status: 'pending',
      createdAt: now.toISOString(),
    };
  }

  private async findIntentForConfirmation(args: {
    companyId: string;
    rideId: string;
    mode?: string;
    providerOrderId?: string;
    ride?: any;
  }): Promise<any | null> {
    if (!this.intents) return null;
    const { companyId, rideId, providerOrderId, ride } = args;
    if (providerOrderId) {
      const byOrder = await this.intents.findByProviderOrderId(providerOrderId);
      if (byOrder && String(byOrder.companyId) === companyId && String(byOrder.rideId) === rideId) {
        return byOrder;
      }
    }
    const rawMode =
      args.mode ??
      String(ride?.payment?.mode ?? ride?.paymentMode ?? '').trim().toLowerCase();
    if (!rawMode) return null;
    try {
      normalizeRidePaymentMode(rawMode);
    } catch {
      return null;
    }
    return this.intents.findByRideMode(companyId, rideId, rawMode);
  }

  private async markIntentPaid(
    intent: any,
    input: {
      providerPaymentId?: string;
      paymentReference?: string;
      providerOrderId?: string;
      paymentId?: string;
      paidAt?: Date;
      now?: Date;
    },
  ): Promise<any | null> {
    if (!intent || !this.intents) return null;
    return this.intents.markIntentPaid(intent, {
      providerPaymentId: input.providerPaymentId,
      paymentReference: input.paymentReference,
      providerOrderId: input.providerOrderId,
      now: input.paidAt ?? input.now,
    });
  }

  private async ensurePaidIntentForConfirmation(args: {
    companyId: string;
    rideId: string;
    customerId?: string;
    riderId?: string;
    mode: string;
    phase: RidePaymentIntentPhase;
    amountPaise: number;
    provider?: string;
    providerOrderId?: string;
    providerPaymentId?: string;
    paymentReference?: string;
    devMode?: boolean;
    live?: boolean;
    gatewayMode?: 'dev' | 'test' | 'live';
    disclosure?: string;
    intent?: any;
    paidAt?: Date;
    env?: NodeJS.ProcessEnv;
  }): Promise<any | null> {
    if (!this.intents) return null;
    const existing =
      args.intent ??
      (await this.findIntentForConfirmation({
        companyId: args.companyId,
        rideId: args.rideId,
        mode: args.mode,
        providerOrderId: args.providerOrderId,
      }));
    if (existing) {
      if (Number(existing.amountPaise) !== args.amountPaise) {
        throw paymentAmountMismatch(
          'LOCKED_AMOUNT_MISMATCH',
          `Payment amount ${args.amountPaise} does not match the locked payment intent amount ${existing.amountPaise}`,
          { rideId: args.rideId, expectedAmountPaise: Number(existing.amountPaise), receivedAmountPaise: args.amountPaise },
        );
      }
      return this.markIntentPaid(existing, {
        providerPaymentId: args.providerPaymentId,
        paymentReference: args.paymentReference ?? args.providerPaymentId,
        providerOrderId: args.providerOrderId,
        paidAt: args.paidAt,
        now: args.paidAt,
      });
    }
    return this.intents.recordPaidIntent({
      companyId: args.companyId,
      rideId: args.rideId,
      customerId: args.customerId,
      riderId: args.riderId,
      mode: args.mode,
      phase: args.phase,
      amountPaise: args.amountPaise,
      provider: args.provider,
      providerOrderId: args.providerOrderId,
      providerPaymentId: args.providerPaymentId,
      paymentReference: args.paymentReference ?? args.providerPaymentId,
      devMode: args.devMode,
      live: args.live,
      gatewayMode: args.gatewayMode,
      disclosure: args.disclosure,
      env: args.env,
      now: args.paidAt,
    });
  }

  private paidQrSnapshot(storedPayment: any, paidAt: Date): Record<string, any> | undefined {
    if (!storedPayment?.qr || typeof storedPayment.qr !== 'object') return undefined;
    return {
      ...storedPayment.qr,
      status: 'paid',
      paidAt: paidAt.toISOString(),
      ...(storedPayment.qr.expiredAt ? { expiredAt: storedPayment.qr.expiredAt } : {}),
    };
  }

  /**
   * Append the rider-device voice chime event once when a company QR payment
   * is captured. Uses optimistic versioning so duplicate/concurrent
   * confirmations cannot emit duplicate chime events.
   */
  private async ensureRidePaymentChimeEvent(input: {
    companyId: string;
    rideId: string;
    mode: string;
    amountPaise: number;
    paymentReference?: string;
    qrId?: string;
    paidAt: Date;
    now: Date;
  }): Promise<void> {
    if (String(input.mode || '').trim().toLowerCase() !== 'company_qr') return;
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const ride = await findOneLean(this.rides, {
        companyId: input.companyId,
        rideId: input.rideId,
      });
      if (!ride) return;
      const events: any[] = Array.isArray(ride.events) ? [...ride.events] : [];
      const already = events.some(
        (event) =>
          event?.type === RIDE_PAYMENT_CHIME_EVENT_TYPE &&
          ((input.qrId && String(event?.data?.qrId ?? '') === String(input.qrId)) ||
            (input.paymentReference &&
              String(event?.data?.paymentReference ?? '') === String(input.paymentReference)) ||
            String(event?.data?.mode ?? '') === 'company_qr'),
      );
      if (already) return;
      const maxSeq = events.reduce((max, event) => Math.max(max, Number(event?.seq) || 0), 0);
      const seq = Math.max(Number(ride.eventSequence) || 0, maxSeq) + 1;
      const event = {
        seq,
        rideId: input.rideId,
        type: RIDE_PAYMENT_CHIME_EVENT_TYPE,
        data: {
          mode: 'company_qr',
          ...(input.qrId ? { qrId: String(input.qrId) } : {}),
          amountPaise: Math.max(0, Math.trunc(Number(input.amountPaise) || 0)),
          ...(input.paymentReference
            ? { paymentReference: String(input.paymentReference) }
            : {}),
          paidAt: input.paidAt.toISOString(),
          paymentStatus: 'paid',
          chime: true,
          voiceChime: true,
          chimeType: 'payment_received',
          sound: RIDE_PAYMENT_CHIME_SOUND,
          event: 'rider.payment_chime',
          deviceEvent: 'voice_chime',
        },
        sentAt: input.now.toISOString(),
      };
      const expectedSequence = Number(ride.eventSequence) || 0;
      const modified = await updateOneModel(
        this.rides,
        { companyId: input.companyId, rideId: input.rideId, eventSequence: expectedSequence },
        {
          $set: { events: [...events, event], eventSequence: seq },
        },
      );
      if (modified > 0) return;
    }
  }

  private async completeWithPayment(input: CompleteWithPaymentInput): Promise<CompleteWithPaymentResult> {
    const patch = {
      paymentMode: input.mode,
      paymentStatus: 'paid',
      payment: input.payment,
      amountDuePaise: input.amountDuePaise,
      amountPaidPaise: input.amountPaidPaise,
      paidAt: input.paidAt,
    };
    // Prior dues must be captured before completion ledger postings auto-offset
    // them against the rider share; the split transfer uses this magnitude.
    let priorDuesPaise = input.duesPaise;
    if (isOnlinePaymentMode(input.mode) && priorDuesPaise === undefined && this.settlement) {
      try {
        const preRide = await findOneLean(this.rides, {
          companyId: input.companyId,
          rideId: input.rideId,
        });
        const riderId = String(preRide?.assignment?.riderId ?? preRide?.riderId ?? '').trim();
        if (riderId) {
          const balance = await this.ledger.getBalance(input.companyId, riderId);
          priorDuesPaise = Math.max(0, Math.trunc(Number(balance?.duesPaise) || 0));
        } else {
          priorDuesPaise = 0;
        }
      } catch {
        priorDuesPaise = 0;
      }
    }
    const work = async (session?: any): Promise<CompleteWithPaymentResult> => {
      const completed = await this.financials.completeRideAndRecordFinancial({
        companyId: input.companyId,
        rideId: input.rideId,
        actor: input.actor,
        reasonCode: input.reasonCode,
        note: input.note,
        completedAt: input.completedAt ?? input.paidAt,
        now: input.now,
        env: input.env,
        patch,
        ...(session ? { session } : {}),
      });
      const ledgerResult = await this.ensureCompletionLedger(completed.financial, {
        now: input.now,
        actorId: input.actorId,
        ...(session ? { session } : {}),
      });
      return {
        financial: completed.financial,
        replayed: completed.replayed,
        ride: completed.ride,
        ledger: ledgerResult,
      };
    };

    let result: CompleteWithPaymentResult;
    try {
      result = input.session
        ? await work(input.session)
        : await runRideTransaction(this.rides, work);
    } catch (error) {
      // Concurrent completion/webhook race: return the winning completed state
      // and make sure the append-only ledger postings exist exactly once.
      const reloaded = await findOneLean(this.rides, {
        companyId: input.companyId,
        rideId: input.rideId,
      });
      if (reloaded && String(reloaded.status) === 'completed') {
        const existing = await this.financials.findFinancialByRideId(input.companyId, input.rideId);
        if (existing) {
          const ledgerResult = await this.ensureCompletionLedger(existing, {
            now: input.now,
            actorId: input.actorId,
          });
          result = { financial: existing, replayed: true, ride: reloaded, ledger: ledgerResult };
        } else {
          throw error;
        }
      } else {
        throw error;
      }
    }

    if (!result.replayed) {
      await this.writeAudit({
        companyId: input.companyId,
        actorId: input.actorId,
        action: 'rides.payment.completed',
        entity: 'rides.payment',
        entityId: input.rideId,
        after: {
          rideId: input.rideId,
          mode: input.mode,
          status: 'paid',
          amountDuePaise: input.amountDuePaise,
          amountPaidPaise: input.amountPaidPaise,
          paymentReference: input.payment.paymentReference ?? null,
          ledgerEntryTypes: Array.isArray(result.ledger?.entries)
            ? result.ledger.entries.map((entry: any) => entry.type)
            : [],
          payablePaise: result.ledger?.balance?.payablePaise ?? null,
          duesPaise: result.ledger?.balance?.duesPaise ?? null,
        },
      });
    }
    if (this.settlement && isOnlinePaymentMode(input.mode) && result?.financial) {
      await this.recordCompletedOnlineTransfer({
        input,
        result,
        duesPaise: Math.max(0, Math.trunc(Number(priorDuesPaise ?? 0) || 0)),
      });
    }
    return result;
  }

  /**
   * Phase 5.3 capture hook: after an online/company_qr completion creates the
   * immutable financial snapshot + ledger postings, create the held transfer
   * and release it immediately when completion/drop OTP is verified. Settlement
   * failures are recorded by the settlement service and never block completion.
   */
  private async recordCompletedOnlineTransfer(args: {
    input: CompleteWithPaymentInput;
    result: CompleteWithPaymentResult;
    duesPaise: number;
  }): Promise<void> {
    const { input, result } = args;
    try {
      const payment = input.payment ?? {};
      const paymentId =
        String(
          payment.paymentReference ??
            payment.providerPaymentId ??
            payment.paymentId ??
            result.financial?.paymentReference ??
            '',
        ).trim() || undefined;
      const riderId = String(result.financial?.riderId ?? '').trim() || undefined;
      await this.settlement!.settleCompletion({
        companyId: input.companyId,
        rideId: input.rideId,
        ...(riderId ? { riderId } : {}),
        financial: result.financial,
        duesPaise: args.duesPaise,
        paymentMode: input.mode,
        ...(paymentId ? { paymentId } : {}),
        ...(isRidePayoutSpeed(payment.payoutSpeed) ? { payoutSpeed: payment.payoutSpeed } : {}),
        ride: result.ride,
        completionVerified: String(result.ride?.status ?? '').trim() === 'completed',
        actorId: input.actorId,
        now: input.now,
        env: input.env,
      });
    } catch {
      /* settlement failures never block the completed ride/payment */
    }
  }

  /** Replay-safe release of an already-existing transfer for a completed ride. */
  private async ensureExistingTransferReleased(args: {
    companyId: string;
    rideId: string;
    ride: any;
    actorId: string;
    now: Date;
    env?: NodeJS.ProcessEnv;
  }): Promise<void> {
    if (!this.settlement) return;
    try {
      const existing = await this.settlement.getTransferForRide(args.companyId, args.rideId);
      if (!existing) return;
      await this.settlement.releaseForRide({
        companyId: args.companyId,
        rideId: args.rideId,
        ride: args.ride,
        completionVerified: String(args.ride?.status ?? '').trim() === 'completed',
        actorId: args.actorId,
        now: args.now,
        env: args.env,
      });
    } catch {
      /* settlement release never blocks payment replay */
    }
  }

  /**
   * Phase 5.3 prepaid capture hook: hold the split transfer while the prepaid
   * ride is not yet completed; completion/drop OTP releases it later.
   */
  private async recordPrepaidCapturedTransfer(args: {
    companyId: string;
    rideId: string;
    ride: any;
    mode: string;
    expectedPaise: number;
    paymentReference?: string;
    paymentId?: string;
    payoutSpeed?: string;
    now: Date;
    env?: NodeJS.ProcessEnv;
    actorId: string;
  }): Promise<void> {
    if (!this.settlement || !isOnlinePaymentMode(args.mode) || !args.ride) return;
    try {
      const preview = await this.financials.previewFinancialForRide(args.ride, {
        completedAt: args.now,
        now: args.now,
        paymentMode: args.mode,
        paymentStatus: 'paid',
      });
      if (Number(preview.totalChargePaise) !== Number(args.expectedPaise)) return;
      const paymentReference = String(
        args.paymentReference ?? args.paymentId ?? preview.paymentReference ?? '',
      ).trim();
      if (!paymentReference) return;
      const riderId = String(args.ride.assignment?.riderId ?? preview.riderId ?? '').trim();
      if (!riderId) return;
      const balance = await this.ledger.getBalance(args.companyId, riderId);
      await this.settlement.createCapturedTransfer({
        companyId: args.companyId,
        rideId: args.rideId,
        riderId,
        financial: {
          ...preview,
          paymentStatus: 'paid',
          paymentMode: args.mode,
          paymentReference,
        },
        duesPaise: Math.max(0, Math.trunc(Number(balance?.duesPaise) || 0)),
        paymentMode: args.mode,
        paymentId: paymentReference,
        ...(isRidePayoutSpeed(args.payoutSpeed) ? { payoutSpeed: args.payoutSpeed } : {}),
        ride: args.ride,
        completionVerified: false,
        actorId: args.actorId,
        now: args.now,
        env: args.env,
      });
    } catch {
      /* settlement failures never block prepaid capture */
    }
  }

  private async loadComplianceState(companyId: string, riderId: string): Promise<Record<string, any>> {
    const state = await findOneLean(this.states, { companyId, riderId });
    return state ?? {};
  }

  /**
   * Shared cash collection gates (Phase 3.3/4.4): feature flag, settlement
   * mode gate (prod fail-closed), locked financial preview and rider
   * compliance eligibility (ONLINE_ONLY + projected dues hard cap).
   */
  private assertPaymentComplianceGate(
    ride: any,
    mode: string,
    env: NodeJS.ProcessEnv,
  ): void {
    assertRidePaymentSettlementGate(mode, env);
    assertRideZonePaymentGate(mode, resolveRideZoneLaunchConfigFromRide(ride), env);
  }

  private async evaluateCashCollection(
    ride: any,
    args: { companyId: string; riderId: string; now: Date; env: NodeJS.ProcessEnv },
  ): Promise<{ preview: any; eligibility: any }> {
    assertRideCashModeEnabled(args.env);
    this.assertPaymentComplianceGate(ride, 'cash', args.env);
    const preview = await this.financials.previewFinancialForRide(ride, {
      completedAt: args.now,
      now: args.now,
      paymentMode: 'cash',
      paymentStatus: 'paid',
    });
    const compliance = await this.loadComplianceState(args.companyId, args.riderId);
    const balance = await this.ledger.getBalance(args.companyId, args.riderId);
    const eligibility = evaluateRideCashPaymentEligibility({
      currentDuesPaise: Number(balance.duesPaise) || 0,
      paymentPolicy: isOnlineOnlyPolicy(compliance) ? 'online_only' : 'standard',
      onlineOnlyOverride: compliance.onlineOnlyOverride === true,
      vehicleClass: ride.vehicleClass,
      commissionPaise: preview.commissionPaise,
      platformFeeChargePaise: preview.platformFeeChargePaise,
      taxPaise: preview.taxPaise,
      passThroughPaise: preview.passThroughPaise,
    });
    if (!eligibility.allowed) {
      const code = eligibility.reasonCode ?? 'RIDE_CASH_DUES_CAP_EXCEEDED';
      throw new UnprocessableEntityException({
        code,
        reasonCode: code,
        message:
          code === 'RIDE_ONLINE_ONLY_POLICY'
            ? 'Driver is on ONLINE_ONLY policy; cash mode is blocked'
            : 'Cash mode would exceed the driver dues hard cap',
        mode: 'cash',
        currentDuesPaise: eligibility.currentDuesPaise,
        commissionPaise: eligibility.commissionPaise,
        platformFeeChargePaise: eligibility.platformFeeChargePaise,
        taxPaise: eligibility.taxPaise,
        passThroughPaise: eligibility.passThroughPaise,
        projectedDuesPaise: eligibility.projectedDuesPaise,
        caps: eligibility.caps,
        softWarning: eligibility.softWarning,
      });
    }
    return { preview, eligibility };
  }

  /**
   * End-ride payment mode selection (rider bearer).
   * Returns the contract `RidePaymentStatusDto` shape.
   */
  async selectPaymentMode(
    rider: RideRiderPrincipal,
    rideIdInput: string,
    dto: RidePaymentModeSelectDto | Record<string, any>,
    options: RidePaymentOptions = {},
  ): Promise<Record<string, any>> {
    const { companyId, riderId } = this.riderIdentity(rider);
    const rideId = clean(rideIdInput, 'rideId');
    const mode = normalizeRidePaymentMode(dto?.mode);
    const requestedPayoutSpeed =
      dto && (dto as any).payoutSpeed !== undefined && (dto as any).payoutSpeed !== null &&
      String((dto as any).payoutSpeed).trim() !== ''
        ? normalizeRidePayoutSpeed((dto as any).payoutSpeed)
        : undefined;
    if (mode === 'cash' && requestedPayoutSpeed && requestedPayoutSpeed !== 'standard') {
      throw new BadRequestException({
        code: RIDE_PAYOUT_POLICY_INVALID,
        reasonCode: 'PAYOUT_SPEED_NOT_APPLICABLE_FOR_CASH',
        message: 'Same-day/instant payout speed applies only to online or company_qr payments',
        payoutSpeed: requestedPayoutSpeed,
        mode,
      });
    }
    const now = normalizeNow(options.now);
    const env = options.env ?? process.env;

    for (let attempt = 0; attempt < 3; attempt += 1) {
      const ride = await this.loadRideForRider(companyId, rideId, riderId);
      const status = String(ride.status ?? '');

      if (status === 'completed') {
        const existingMode = resolvePaymentMode(ride);
        if (existingMode && existingMode !== mode) {
          throw new ConflictException({
            code: 'RIDE_PAYMENT_ALREADY_PAID',
            message: `Ride payment is already completed with mode ${existingMode}`,
            rideId,
            mode: existingMode,
            requestedMode: mode,
          });
        }
        const financial = await this.ensureFinancial(ride, { now, env });
        await this.ensureCompletionLedger(financial, { now, actorId: riderId });
        return toRidePaymentStatusDto(ride, financial);
      }

      // Prepaid payment captured while the ride was active: after drop OTP
      // moves the ride to payment_pending, complete it once using the already
      // captured prepaid funds (no second order/charge).
      if (status === 'payment_pending' && resolvePaymentStatus(ride) === 'paid') {
        const paidMode = resolvePaymentMode(ride);
        if (paidMode && isOnlinePaymentMode(paidMode)) {
          if (paidMode !== mode) {
            throw new ConflictException({
              code: 'RIDE_PAYMENT_ALREADY_PAID',
              message: `Ride payment is already completed with mode ${paidMode}`,
              rideId,
              mode: paidMode,
              requestedMode: mode,
            });
          }
          const existingPayment: Record<string, any> =
            ride.payment && typeof ride.payment === 'object' ? ride.payment : {};
          const amountDue = resolveAmountDuePaise(ride);
          const amountPaid = resolveAmountPaidPaise(ride) || amountDue;
          const paidAt = parseOptionalDate(existingPayment.paidAt) ?? now;
          const paidQr = this.paidQrSnapshot(existingPayment, paidAt);
          const payment: Record<string, any> = {
            ...existingPayment,
            mode: paidMode,
            status: 'paid',
            amountDuePaise: amountDue,
            amountPaidPaise: amountPaid,
            paidAt: paidAt.toISOString(),
            prepaid: true,
            phase: 'prepaid',
            ...(paidQr ? { qr: paidQr } : {}),
          };
          try {
            const outcome = await this.completeWithPayment({
              companyId,
              rideId,
              mode: paidMode,
              payment,
              amountDuePaise: amountDue,
              amountPaidPaise: amountPaid,
              paidAt,
              completedAt: now,
              now,
              env,
              actor: { type: 'rider', id: riderId },
              actorId: riderId,
              reasonCode: 'PREPAID_PAYMENT_APPLIED',
              note: 'Ride completed using prepaid online payment',
            });
            let finalRide = outcome.ride;
            if (paidMode === 'company_qr') {
              await this.ensureRidePaymentChimeEvent({
                companyId,
                rideId,
                mode: paidMode,
                amountPaise: amountPaid,
                paymentReference: existingPayment.paymentReference,
                qrId: existingPayment.qr?.qrId,
                paidAt,
                now,
              });
              finalRide = (await findOneLean(this.rides, { companyId, rideId })) ?? outcome.ride;
            }
            return toRidePaymentStatusDto(finalRide, outcome.financial, { now, env });
          } catch (error) {
            if (isRetryableRideConflict(error) && attempt < 2) continue;
            throw error;
          }
        }
      }

      if (status !== 'payment_pending') {
        throw new ConflictException({
          code: 'RIDE_INVALID_TRANSITION',
          reasonCode: 'PAYMENT_NOT_PENDING',
          message: `Ride status '${status}' cannot select a payment mode; expected 'payment_pending'`,
          rideId,
          status,
        });
      }

      assertRidePaymentModeAllowed(ride, mode);

      if (mode === 'cash') {
        // Phase 4.4: cash collection/completion requires drop OTP already verified.
        assertRideDropOtpVerified(ride, { rideId });
        const { preview, eligibility } = await this.evaluateCashCollection(ride, {
          companyId,
          riderId,
          now,
          env,
        });

        const confirmed = (dto as any)?.confirmedCashReceived !== false;
        const totalChargePaise = preview.totalChargePaise;
        if (!confirmed) {
          const payment = {
            mode: 'cash',
            status: 'pending',
            amountDuePaise: totalChargePaise,
            amountPaidPaise: 0,
            selectedAt: now.toISOString(),
            confirmedCashReceived: false,
            cashCollectedPaise: 0,
          };
          try {
            const updated = await this.persistPendingPayment(ride, {
              mode: 'cash',
              payment,
              amountDuePaise: totalChargePaise,
              amountPaidPaise: 0,
              now,
            });
            await this.writeAudit({
              companyId,
              actorId: riderId,
              action: 'rides.payment.mode_selected',
              entity: 'rides.payment',
              entityId: rideId,
              after: {
                rideId,
                riderId,
                mode: 'cash',
                status: 'pending',
                amountDuePaise: totalChargePaise,
                confirmedCashReceived: false,
                projectedDuesPaise: eligibility.projectedDuesPaise,
              },
            });
            return toRidePaymentStatusDto(updated);
          } catch (error) {
            if (isRetryableRideConflict(error) && attempt < 2) continue;
            throw error;
          }
        }

        const payment = {
          mode: 'cash',
          status: 'paid',
          amountDuePaise: totalChargePaise,
          amountPaidPaise: totalChargePaise,
          selectedAt: now.toISOString(),
          paidAt: now.toISOString(),
          confirmedCashReceived: true,
          cashCollectedPaise: totalChargePaise,
        };
        try {
          const outcome = await this.completeWithPayment({
            companyId,
            rideId,
            mode: 'cash',
            payment,
            amountDuePaise: totalChargePaise,
            amountPaidPaise: totalChargePaise,
            paidAt: now,
            now,
            env,
            actor: { type: 'rider', id: riderId },
            actorId: riderId,
            reasonCode: 'CASH_PAYMENT_SELECTED',
            note: 'Ride completed with cash payment mode; dues recorded',
          });
          return toRidePaymentStatusDto(outcome.ride, outcome.financial);
        } catch (error) {
          if (isRetryableRideConflict(error) && attempt < 2) continue;
          throw error;
        }
      }

      // online / company_qr -> pending state via shared PaymentProvider intent
      // (provider/credential failures fail closed before any ride update).
      this.assertPaymentComplianceGate(ride, mode, env);
      const existingPayment: Record<string, any> =
        ride.payment && typeof ride.payment === 'object' ? ride.payment : {};
      const nextPayoutSpeed =
        requestedPayoutSpeed ??
        (existingPayment.mode === mode && isRidePayoutSpeed(existingPayment.payoutSpeed)
          ? existingPayment.payoutSpeed
          : 'standard');
      if (nextPayoutSpeed !== 'standard') {
        assertRidePayoutSpeedAvailable(nextPayoutSpeed, env, {
          launchConfig: resolveRideZoneLaunchConfigFromRide(ride),
        });
      }
      const phase: RidePaymentIntentPhase =
        existingPayment.phase === 'prepaid' || existingPayment.prepaid === true
          ? 'prepaid'
          : 'end_of_ride';
      const order = await this.buildPaymentOrder({
        companyId,
        rideId,
        riderId,
        ride,
        mode,
        phase,
        now,
        env,
      });
      const totalChargePaise = Math.max(0, Math.trunc(Number(order.amountPaise) || 0));
      const existingOrder = existingPayment.order;
      if (
        String(ride.paymentStatus ?? '').toLowerCase() === 'pending' &&
        resolvePaymentMode(ride) === mode &&
        (existingPayment.mode !== mode ||
          (isRidePayoutSpeed(existingPayment.payoutSpeed)
            ? existingPayment.payoutSpeed
            : 'standard') === nextPayoutSpeed) &&
        this.orderMatchesForReplay(existingOrder, mode, totalChargePaise, order.providerOrderId)
      ) {
        return toRidePaymentStatusDto(ride);
      }

      const payment: Record<string, any> = {
        ...existingPayment,
        mode,
        status: 'pending',
        payoutSpeed: nextPayoutSpeed,
        amountDuePaise: totalChargePaise,
        amountPaidPaise: 0,
        selectedAt:
          existingPayment.mode === mode && existingPayment.selectedAt
            ? existingPayment.selectedAt
            : now.toISOString(),
        order,
        paymentId: order.paymentId,
        provider: order.provider,
        providerOrderId: order.providerOrderId,
        live: order.live,
        devMode: order.devMode,
        disclosure: order.disclosure,
        ...(order.intentId ? { intentId: order.intentId } : {}),
        phase: order.paymentStage ?? phase,
        ...(order.paymentStage === 'prepaid' ? { prepaid: true } : {}),
      };
      if (existingPayment.mode !== mode) delete payment.qr;
      delete payment.paidAt;
      delete payment.paymentReference;
      delete payment.confirmedCashReceived;
      delete payment.providerPaymentId;
      delete payment.cashCollectedPaise;

      try {
        const updated = await this.persistPendingPayment(ride, {
          mode,
          payment,
          amountDuePaise: totalChargePaise,
          amountPaidPaise: 0,
          now,
        });
        await this.writeAudit({
          companyId,
          actorId: riderId,
          action: 'rides.payment.mode_selected',
          entity: 'rides.payment',
          entityId: rideId,
          after: {
            rideId,
            riderId,
            mode,
            status: 'pending',
            payoutSpeed: nextPayoutSpeed,
            amountDuePaise: totalChargePaise,
            paymentId: order.paymentId,
            ...(order.intentId ? { intentId: order.intentId } : {}),
            providerOrderId: order.providerOrderId,
            provider: order.provider,
            paymentStage: order.paymentStage ?? phase,
            devMode: order.devMode,
            live: order.live,
            disclosure: order.disclosure,
          },
        });
        return toRidePaymentStatusDto(updated);
      } catch (error) {
        if (isRetryableRideConflict(error) && attempt < 2) continue;
        throw error;
      }
    }
    throw new ConflictException({
      code: 'RIDE_INVALID_TRANSITION',
      reasonCode: 'RIDE_CHANGED',
      message: 'Could not update the payment mode due to concurrent ride changes; retry',
      rideId,
      mode,
    });
  }

  /**
   * Explicit cash collection confirmation (Phase 4.4):
   * `POST /api/v1/rider/rides/:id/cash-collected`.
   *
   * - Requires the ride to be `payment_pending` with verified drop OTP
   *   evidence (`dropOtpVerifiedAt` or arrival.drop.otpVerifiedAt) -> else
   *   409 `RIDE_INVALID_TRANSITION` (`PAYMENT_NOT_PENDING` /
   *   `DROP_OTP_NOT_VERIFIED`).
   * - Enforces the zone mode allow-list, `RIDES_CASH_MODE_ENABLED`,
   *   production settlement gate (fail-closed) and cash compliance
   *   eligibility (ONLINE_ONLY + projected dues hard cap).
   * - Amount is always derived server-side from the locked fare snapshot;
   *   client amount fields are rejected (400 `RIDE_PAYMENT_AMOUNT_NOT_ACCEPTED`).
   * - Completes the ride atomically with immutable financial + append-only
   *   ledger postings (`ride_fare`, `commission`, `cash_collected`), so dues
   *   (commission + platform fee + tax + pass-through) are recorded
   *   immediately, and releases assignment/availability.
   * - Idempotent replay of completed cash rides returns the paid state without
   *   extra financial/counter/ledger/audit mutations; conflicting paid modes
   *   return 409 `RIDE_PAYMENT_ALREADY_PAID`.
   */
  async confirmCashCollected(
    rider: RideRiderPrincipal,
    rideIdInput: string,
    dto: RideCashCollectionConfirmDto | Record<string, any> = {},
    options: RidePaymentOptions = {},
  ): Promise<Record<string, any>> {
    const { companyId, riderId } = this.riderIdentity(rider);
    const rideId = clean(rideIdInput, 'rideId');
    this.assertNoClientSuppliedAmount(dto);
    const now = normalizeNow(options.now);
    const env = options.env ?? process.env;
    const note = String((dto as any)?.note ?? '').trim().slice(0, 300);

    for (let attempt = 0; attempt < 3; attempt += 1) {
      const ride = await this.loadRideForRider(companyId, rideId, riderId);
      const status = String(ride.status ?? '');

      if (status === 'completed') {
        const existingMode = resolvePaymentMode(ride);
        if (existingMode === 'cash') {
          const financial = await this.ensureFinancial(ride, { now, env });
          await this.ensureCompletionLedger(financial, { now, actorId: riderId });
          return toRidePaymentStatusDto(ride, financial, { now, env });
        }
        throw new ConflictException({
          code: 'RIDE_PAYMENT_ALREADY_PAID',
          message: `Ride payment is already completed${existingMode ? ` with mode ${existingMode}` : ''}`,
          rideId,
          mode: existingMode ?? null,
          requestedMode: 'cash',
        });
      }

      if (status !== 'payment_pending') {
        throw new ConflictException({
          code: 'RIDE_INVALID_TRANSITION',
          reasonCode: 'PAYMENT_NOT_PENDING',
          message: `Ride status '${status}' cannot confirm cash collection; expected 'payment_pending'`,
          rideId,
          status,
        });
      }

      if (resolvePaymentStatus(ride) === 'paid') {
        const paidMode = resolvePaymentMode(ride);
        throw new ConflictException({
          code: 'RIDE_PAYMENT_ALREADY_PAID',
          message: `Ride payment is already captured${paidMode ? ` with mode ${paidMode}` : ''}`,
          rideId,
          mode: paidMode ?? null,
          requestedMode: 'cash',
        });
      }

      const dropOtpVerifiedAt = assertRideDropOtpVerified(ride, { rideId });
      assertRidePaymentModeAllowed(ride, 'cash');
      const { preview, eligibility } = await this.evaluateCashCollection(ride, {
        companyId,
        riderId,
        now,
        env,
      });

      const totalChargePaise = preview.totalChargePaise;
      const existingPayment: Record<string, any> =
        ride.payment && typeof ride.payment === 'object' ? ride.payment : {};
      const payment: Record<string, any> = {
        mode: 'cash',
        status: 'paid',
        amountDuePaise: totalChargePaise,
        amountPaidPaise: totalChargePaise,
        selectedAt:
          existingPayment.mode === 'cash' && existingPayment.selectedAt
            ? existingPayment.selectedAt
            : now.toISOString(),
        paidAt: now.toISOString(),
        confirmedCashReceived: true,
        cashCollectedPaise: totalChargePaise,
        cashConfirmedAt: now.toISOString(),
        cashConfirmedBy: riderId,
        dropOtpVerifiedAt: dropOtpVerifiedAt.toISOString(),
        ...(note ? { cashCollectionNote: note } : {}),
      };

      try {
        const outcome = await this.completeWithPayment({
          companyId,
          rideId,
          mode: 'cash',
          payment,
          amountDuePaise: totalChargePaise,
          amountPaidPaise: totalChargePaise,
          paidAt: now,
          now,
          env,
          actor: { type: 'rider', id: riderId },
          actorId: riderId,
          reasonCode: 'CASH_COLLECTION_CONFIRMED',
          note: 'Cash received confirmed by driver after drop OTP; dues recorded immediately',
        });
        if (!outcome.replayed) {
          await this.writeAudit({
            companyId,
            actorId: riderId,
            action: 'rides.payment.cash_collected',
            entity: 'rides.payment',
            entityId: rideId,
            after: {
              rideId,
              riderId,
              mode: 'cash',
              status: 'paid',
              lockedFarePaise: totalChargePaise,
              amountDuePaise: totalChargePaise,
              amountPaidPaise: totalChargePaise,
              cashCollectedPaise: totalChargePaise,
              confirmedCashReceived: true,
              dropOtpVerifiedAt: dropOtpVerifiedAt.toISOString(),
              projectedDuesPaise: eligibility.projectedDuesPaise,
              duesPaise: outcome.ledger?.balance?.duesPaise ?? null,
              ledgerEntryTypes: Array.isArray(outcome.ledger?.entries)
                ? outcome.ledger.entries.map((entry: any) => entry.type)
                : [],
              personalQrWarning: RIDE_PERSONAL_QR_WARNING,
              ...(note ? { note } : {}),
            },
          });
        }
        return toRidePaymentStatusDto(outcome.ride, outcome.financial, { now, env });
      } catch (error) {
        if (isRetryableRideConflict(error) && attempt < 2) continue;
        throw error;
      }
    }
    throw new ConflictException({
      code: 'RIDE_INVALID_TRANSITION',
      reasonCode: 'RIDE_CHANGED',
      message: 'Could not confirm cash collection due to concurrent ride changes; retry',
      rideId,
      mode: 'cash',
    });
  }

  /**
   * Create/regenerate/expire the company dynamic UPI QR for a pending
   * company_qr ride (Phase 4.2). QR payloads are bound to rideId + locked
   * amount + TTL; old QR is expired provider-side before regenerate; expired
   * QRs are replaced automatically; replay within TTL returns the stored QR.
   */
  async createPaymentQr(
    rider: RideRiderPrincipal,
    rideIdInput: string,
    dto: RidePaymentQrRequestDto | Record<string, any> = {},
    options: RidePaymentOptions = {},
  ): Promise<Record<string, any>> {
    const { companyId, riderId } = this.riderIdentity(rider);
    const rideId = clean(rideIdInput, 'rideId');
    this.assertNoClientSuppliedAmount(dto);
    const now = normalizeNow(options.now);
    const env = options.env ?? process.env;
    const actionRaw = String((dto as any)?.action ?? '').trim().toLowerCase();
    const action: 'create' | 'regenerate' | 'expire' =
      actionRaw === 'expire' || (dto as any)?.expire === true
        ? 'expire'
        : actionRaw === 'regenerate' || (dto as any)?.regenerate === true
          ? 'regenerate'
          : 'create';

    for (let attempt = 0; attempt < 3; attempt += 1) {
      const ride = await this.loadRideForRider(companyId, rideId, riderId);
      const status = String(ride.status ?? '');
      if (status === 'completed') {
        if (resolvePaymentStatus(ride) === 'paid') {
          throw new ConflictException({
            code: 'RIDE_PAYMENT_ALREADY_PAID',
            message: 'Ride payment is already captured',
            rideId,
            mode: resolvePaymentMode(ride) ?? null,
          });
        }
        throw new ConflictException({
          code: 'RIDE_INVALID_TRANSITION',
          reasonCode: 'PAYMENT_NOT_PENDING',
          message: `Ride status '${status}' cannot create a payment QR`,
          rideId,
          status,
        });
      }
      if (status !== 'payment_pending') {
        throw new ConflictException({
          code: 'RIDE_INVALID_TRANSITION',
          reasonCode: 'PAYMENT_NOT_PENDING',
          message: `Ride status '${status}' cannot create a payment QR; expected 'payment_pending'`,
          rideId,
          status,
        });
      }
      if (resolvePaymentStatus(ride) === 'paid') {
        throw new ConflictException({
          code: 'RIDE_PAYMENT_ALREADY_PAID',
          message: 'Ride payment is already captured',
          rideId,
        });
      }

      assertRidePaymentModeAllowed(ride, 'company_qr');
      this.assertPaymentComplianceGate(ride, 'company_qr', env);
      const existingPayment: Record<string, any> =
        ride.payment && typeof ride.payment === 'object' ? ride.payment : {};
      const existingQr: Record<string, any> | null =
        existingPayment.qr && typeof existingPayment.qr === 'object' ? { ...existingPayment.qr } : null;

      if (action === 'expire') {
        if (!existingQr) {
          throw new ConflictException({
            code: 'RIDE_INVALID_TRANSITION',
            reasonCode: 'PAYMENT_QR_NOT_FOUND',
            message: 'No company payment QR exists for this ride',
            rideId,
          });
        }
        if (existingQr.status === 'paid') {
          throw new ConflictException({
            code: 'RIDE_PAYMENT_ALREADY_PAID',
            message: 'Ride payment is already captured',
            rideId,
          });
        }
        if (existingQr.status === 'expired' && existingQr.expiredAt) {
          return toRidePaymentQrDto(existingQr as RideDynamicQrView);
        }
        if (existingQr.status !== 'expired') {
          await this.qrProvider.expireQr({
            companyId,
            rideId,
            qrId: String(existingQr.qrId),
            env,
            now,
          });
        }
        const expiredQr: Record<string, any> = {
          ...existingQr,
          status: 'expired',
          expiredAt: existingQr.expiredAt ?? now.toISOString(),
        };
        const payment: Record<string, any> = {
          ...existingPayment,
          mode: 'company_qr',
          status: 'pending',
          amountDuePaise: Math.max(0, Number(existingPayment.amountDuePaise ?? ride.amountDuePaise ?? 0)),
          amountPaidPaise: 0,
          qr: expiredQr,
          provider: existingPayment.provider ?? existingQr.provider,
          live: existingPayment.live ?? existingQr.live,
          devMode: existingPayment.devMode ?? existingQr.devMode,
          disclosure: existingPayment.disclosure ?? existingQr.disclosure,
        };
        try {
          await this.persistPendingPayment(ride, {
            mode: 'company_qr',
            payment,
            amountDuePaise: payment.amountDuePaise,
            amountPaidPaise: 0,
            now,
          });
          await this.writeAudit({
            companyId,
            actorId: riderId,
            action: 'rides.payment.qr_expired',
            entity: 'rides.payment',
            entityId: rideId,
            after: {
              rideId,
              riderId,
              mode: 'company_qr',
              status: 'pending',
              qrId: expiredQr.qrId,
              qrStatus: 'expired',
              expiredAt: expiredQr.expiredAt,
              provider: expiredQr.provider,
              devMode: expiredQr.devMode,
              live: expiredQr.live,
            },
          });
          return toRidePaymentQrDto(expiredQr as RideDynamicQrView);
        } catch (error) {
          if (isRetryableRideConflict(error) && attempt < 2) continue;
          throw error;
        }
      }

      let previousQr: Record<string, any> | null = null;
      let oldExpiredProviderSide = false;
      if (existingQr) {
        const existingStatus = String(existingQr.status || 'active');
        const timeExpired = isRidePaymentQrExpired(existingQr.expiresAt, now);
        if (
          action !== 'regenerate' &&
          existingStatus === 'active' &&
          !timeExpired &&
          Number(existingQr.amountPaise) > 0
        ) {
          return toRidePaymentQrDto({ ...existingQr, status: 'active' } as RideDynamicQrView);
        }
        if (existingStatus === 'paid') {
          throw new ConflictException({
            code: 'RIDE_PAYMENT_ALREADY_PAID',
            message: 'Ride payment is already captured',
            rideId,
          });
        }
        const wasActive = existingStatus === 'active' && !timeExpired;
        if (wasActive) {
          await this.qrProvider.expireQr({
            companyId,
            rideId,
            qrId: String(existingQr.qrId),
            env,
            now,
          });
          oldExpiredProviderSide = true;
        }
        previousQr = {
          ...existingQr,
          status: 'expired',
          expiredAt: existingQr.expiredAt ?? now.toISOString(),
          ...(action === 'regenerate' ? { reason: 'regenerated' } : { reason: 'expired' }),
        };
      }

      let totalChargePaise = 0;
      if (this.intents) {
        const intent = await this.intents.findByRideMode(companyId, rideId, 'company_qr');
        if (intent) {
          if (intent.status === 'paid') {
            throw new ConflictException({
              code: 'RIDE_PAYMENT_ALREADY_PAID',
              message: 'Ride payment is already captured',
              rideId,
              mode: 'company_qr',
            });
          }
          const locked = Number(intent.amountPaise);
          if (Number.isSafeInteger(locked) && locked > 0) totalChargePaise = locked;
        }
      }
      if (!totalChargePaise) {
        const preview = await this.financials.previewFinancialForRide(ride, {
          completedAt: now,
          now,
          paymentMode: 'company_qr',
          paymentStatus: 'pending',
        });
        totalChargePaise = Number(preview?.totalChargePaise);
      }
      if (!Number.isSafeInteger(totalChargePaise) || totalChargePaise <= 0) {
        throw new BadRequestException('Locked ride charge must be a positive integer paise amount');
      }

      let qrResult;
      try {
        qrResult = await this.qrProvider.createQr({
          companyId,
          rideId,
          amountPaise: totalChargePaise,
          currency: 'INR',
          ttlSeconds: (dto as any)?.ttlSeconds,
          now,
          env,
          idempotencyKey: `ride_qr:${companyId}:${rideId}:${totalChargePaise}:${previousQr?.qrId ?? 'first'}:${action}:${now.getTime()}`,
        });
      } catch (error) {
        // If regeneration already expired the old QR provider-side, reflect
        // that local state before surfacing the new-QR failure.
        if (oldExpiredProviderSide && previousQr) {
          try {
            const current = await findOneLean(this.rides, { companyId, rideId });
            if (current && String(current.payment?.qr?.qrId ?? '') === String(previousQr.qrId)) {
              const version = Number.isFinite(Number(current.version)) ? Number(current.version) : 0;
              await findOneAndUpdateLean(
                this.rides,
                { companyId, rideId, status: 'payment_pending', version },
                {
                  $set: {
                    payment: { ...(current.payment || {}), qr: previousQr },
                    version: version + 1,
                  },
                },
                { new: true },
              );
            }
          } catch {
            /* best effort local expiry reflection */
          }
        }
        throw error;
      }

      const qrView: RideDynamicQrView = {
        qrId: qrResult.qrId,
        rideId,
        provider: qrResult.provider,
        upiUri: qrResult.upiUri,
        qrPayload: qrResult.qrPayload,
        amountPaise: qrResult.amountPaise,
        currency: 'INR',
        expiresAt: qrResult.expiresAt,
        status: 'active',
        createdAt: qrResult.createdAt ?? now.toISOString(),
        live: qrResult.live,
        devMode: qrResult.devMode,
        disclosure: qrResult.disclosure,
      };
      const priorHistory = Array.isArray(existingPayment.qrHistory) ? existingPayment.qrHistory : [];
      const qrHistory = previousQr
        ? [...priorHistory, { ...previousQr, replacedByQrId: qrView.qrId }].slice(-5)
        : priorHistory;
      const payment: Record<string, any> = {
        ...existingPayment,
        mode: 'company_qr',
        status: 'pending',
        amountDuePaise: totalChargePaise,
        amountPaidPaise: 0,
        selectedAt:
          existingPayment.mode === 'company_qr' && existingPayment.selectedAt
            ? existingPayment.selectedAt
            : now.toISOString(),
        qr: toRidePaymentQrDto(qrView),
        ...(qrHistory.length ? { qrHistory } : {}),
        provider: qrView.provider,
        live: qrView.live,
        devMode: qrView.devMode,
        disclosure: qrView.disclosure,
      };
      if (existingPayment.mode !== 'company_qr') {
        delete payment.order;
        delete payment.paymentId;
        delete payment.providerOrderId;
      }
      delete payment.paidAt;
      delete payment.paymentReference;
      delete payment.confirmedCashReceived;
      delete payment.providerPaymentId;
      delete payment.cashCollectedPaise;

      try {
        await this.persistPendingPayment(ride, {
          mode: 'company_qr',
          payment,
          amountDuePaise: totalChargePaise,
          amountPaidPaise: 0,
          now,
        });
        const regenerated = action === 'regenerate' || Boolean(previousQr);
        await this.writeAudit({
          companyId,
          actorId: riderId,
          action: regenerated ? 'rides.payment.qr_regenerated' : 'rides.payment.qr_created',
          entity: 'rides.payment',
          entityId: rideId,
          after: {
            rideId,
            riderId,
            mode: 'company_qr',
            status: 'pending',
            qrId: qrView.qrId,
            ...(previousQr?.qrId ? { previousQrId: previousQr.qrId } : {}),
            amountPaise: qrView.amountPaise,
            expiresAt: qrView.expiresAt,
            provider: qrView.provider,
            devMode: qrView.devMode,
            live: qrView.live,
            disclosure: qrView.disclosure,
            regenerated,
          },
        });
        return toRidePaymentQrDto(qrView);
      } catch (error) {
        if (isRetryableRideConflict(error) && attempt < 2) continue;
        throw error;
      }
    }
    throw new ConflictException({
      code: 'RIDE_INVALID_TRANSITION',
      reasonCode: 'RIDE_CHANGED',
      message: 'Could not create the payment QR due to concurrent ride changes; retry',
      rideId,
    });
  }

  /** Expire the current company QR provider-side + locally. */
  expirePaymentQr(
    rider: RideRiderPrincipal,
    rideIdInput: string,
    dto: RidePaymentQrRequestDto | Record<string, any> = {},
    options: RidePaymentOptions = {},
  ): Promise<Record<string, any>> {
    return this.createPaymentQr(rider, rideIdInput, { ...(dto || {}), action: 'expire' }, options);
  }

  /** Force regeneration of the company QR (old QR expired first). */
  regeneratePaymentQr(
    rider: RideRiderPrincipal,
    rideIdInput: string,
    dto: RidePaymentQrRequestDto | Record<string, any> = {},
    options: RidePaymentOptions = {},
  ): Promise<Record<string, any>> {
    return this.createPaymentQr(rider, rideIdInput, { ...(dto || {}), action: 'regenerate' }, options);
  }

  /**
   * Customer-side online payment order/intent for the locked ride charge.
   * Amount is always derived server-side from the ride financial/fare snapshot
   * (`RidePaymentIntent` amount lock); client-supplied amounts are rejected.
   * Supports end-of-ride (`payment_pending`) and prepaid (`prepaid: true`)
   * order creation while the ride is active/searching.
   */
  async createPaymentOrder(
    customer: RideCustomerPrincipal,
    rideIdInput: string,
    dto: RidePaymentOrderRequestDto | Record<string, any> = {},
    options: RidePaymentOptions = {},
  ): Promise<Record<string, any>> {
    const { companyId, customerId } = this.customerIdentity(customer);
    const rideId = clean(rideIdInput, 'rideId');
    this.assertNoClientSuppliedAmount(dto);
    const mode = normalizeRidePaymentMode(dto?.mode ?? 'online');
    if (!isOnlinePaymentMode(mode)) {
      throw new UnprocessableEntityException({
        code: 'RIDE_PAYMENT_MODE_NOT_ALLOWED',
        reasonCode: 'ONLINE_MODE_REQUIRED',
        message: 'Online payment orders require mode online or company_qr',
        mode,
      });
    }
    const requestedPhase: RidePaymentIntentPhase =
      (dto as any)?.prepaid === true ||
      String((dto as any)?.stage ?? (dto as any)?.phase ?? '').trim().toLowerCase() === 'prepaid'
        ? 'prepaid'
        : 'end_of_ride';
    const now = normalizeNow(options.now);
    const env = options.env ?? process.env;

    for (let attempt = 0; attempt < 3; attempt += 1) {
      const ride = await this.loadRideForCustomer(companyId, rideId, customerId);
      const status = String(ride.status ?? '');
      if (status === 'completed' || resolvePaymentStatus(ride) === 'paid') {
        throw new ConflictException({
          code: 'RIDE_PAYMENT_ALREADY_PAID',
          message: 'Ride payment is already captured',
          rideId,
          mode: resolvePaymentMode(ride) ?? null,
        });
      }
      if (requestedPhase === 'prepaid') {
        if (!PREPAID_ELIGIBLE_RIDE_STATUSES.has(status)) {
          throw new ConflictException({
            code: 'RIDE_INVALID_TRANSITION',
            reasonCode: 'PREPAID_NOT_ALLOWED',
            message: `Ride status '${status}' cannot create a prepaid payment order`,
            rideId,
            status,
          });
        }
      } else if (status !== 'payment_pending') {
        throw new ConflictException({
          code: 'RIDE_INVALID_TRANSITION',
          reasonCode: 'PAYMENT_NOT_PENDING',
          message: `Ride status '${status}' cannot create a payment order; expected 'payment_pending'`,
          rideId,
          status,
        });
      }

      assertRidePaymentModeAllowed(ride, mode);
      this.assertPaymentComplianceGate(ride, mode, env);
      const existingPayment: Record<string, any> =
        ride.payment && typeof ride.payment === 'object' ? ride.payment : {};
      const phase: RidePaymentIntentPhase =
        existingPayment.phase === 'prepaid' || existingPayment.prepaid === true
          ? 'prepaid'
          : requestedPhase;
      const order = await this.buildPaymentOrder({
        companyId,
        rideId,
        customerId,
        ride,
        mode,
        phase,
        now,
        env,
      });
      const totalChargePaise = Math.max(0, Math.trunc(Number(order.amountPaise) || 0));
      if (
        resolvePaymentMode(ride) === mode &&
        existingPayment.order &&
        this.orderMatchesForReplay(existingPayment.order, mode, totalChargePaise, order.providerOrderId)
      ) {
        return toRidePaymentOrderDto(existingPayment.order, rideId);
      }

      const payment: Record<string, any> = {
        ...existingPayment,
        mode,
        status: 'pending',
        amountDuePaise: totalChargePaise,
        amountPaidPaise: 0,
        selectedAt:
          existingPayment.mode === mode && existingPayment.selectedAt
            ? existingPayment.selectedAt
            : now.toISOString(),
        order,
        paymentId: order.paymentId,
        provider: order.provider,
        providerOrderId: order.providerOrderId,
        live: order.live,
        devMode: order.devMode,
        disclosure: order.disclosure,
        ...(order.intentId ? { intentId: order.intentId } : {}),
        phase: order.paymentStage ?? phase,
      };
      if (order.paymentStage === 'prepaid') payment.prepaid = true;
      else delete payment.prepaid;
      if (existingPayment.mode !== mode) delete payment.qr;
      delete payment.paidAt;
      delete payment.paymentReference;
      delete payment.confirmedCashReceived;
      delete payment.providerPaymentId;
      delete payment.cashCollectedPaise;

      try {
        await this.persistPendingPayment(ride, {
          mode,
          payment,
          amountDuePaise: totalChargePaise,
          amountPaidPaise: 0,
          now,
          expectedStatus: status,
        });
        await this.writeAudit({
          companyId,
          actorId: customerId,
          action: 'rides.payment.order_created',
          entity: 'rides.payment',
          entityId: rideId,
          after: {
            rideId,
            customerId,
            mode,
            status: 'pending',
            amountPaise: totalChargePaise,
            paymentId: order.paymentId,
            ...(order.intentId ? { intentId: order.intentId } : {}),
            providerOrderId: order.providerOrderId,
            provider: order.provider,
            paymentStage: order.paymentStage ?? phase,
            prepaid: order.paymentStage === 'prepaid',
            devMode: order.devMode,
            live: order.live,
            disclosure: order.disclosure,
          },
        });
        return toRidePaymentOrderDto(order, rideId);
      } catch (error) {
        if (isRetryableRideConflict(error) && attempt < 2) continue;
        throw error;
      }
    }
    throw new ConflictException({
      code: 'RIDE_INVALID_TRANSITION',
      reasonCode: 'RIDE_CHANGED',
      message: 'Could not create the payment order due to concurrent ride changes; retry',
      rideId,
      mode,
    });
  }

  /** Explicit prepaid payment order/intent helper (Phase 4.1). */
  createPrepaidPaymentOrder(
    customer: RideCustomerPrincipal,
    rideIdInput: string,
    dto: RidePaymentOrderRequestDto | Record<string, any> = {},
    options: RidePaymentOptions = {},
  ): Promise<Record<string, any>> {
    return this.createPaymentOrder(customer, rideIdInput, { ...(dto || {}), prepaid: true }, options);
  }

  /** Customer payment status / receipt reference / QR + polling fallback for one ride. */
  async getCustomerPaymentStatus(
    customer: RideCustomerPrincipal,
    rideIdInput: string,
    options: RidePaymentOptions = {},
  ): Promise<Record<string, any>> {
    const { companyId, customerId } = this.customerIdentity(customer);
    const rideId = clean(rideIdInput, 'rideId');
    const ride = await this.loadRideForCustomer(companyId, rideId, customerId);
    const financial = await this.financials.findFinancialByRideId(companyId, rideId).catch(() => null);
    return toRidePaymentStatusDto(ride, financial, {
      now: normalizeNow(options.now),
      env: options.env ?? process.env,
    });
  }

  /**
   * Customer ride receipt (Phase 4.5): deterministic receipt built from the
   * locked fare snapshot, persisted payment facts and any refund snapshot. No
   * tips or hidden fees are ever included; dev/test provider disclosure is
   * carried through unchanged.
   */
  async getCustomerReceipt(
    customer: RideCustomerPrincipal,
    rideIdInput: string,
    options: RidePaymentOptions = {},
  ): Promise<Record<string, any>> {
    const { companyId, customerId } = this.customerIdentity(customer);
    const rideId = clean(rideIdInput, 'rideId');
    const ride = await this.loadRideForCustomer(companyId, rideId, customerId);
    const financial = await this.financials.findFinancialByRideId(companyId, rideId).catch(() => null);
    return buildRideReceipt({
      companyId,
      ride,
      financial,
      now: normalizeNow(options.now),
    }) as unknown as Record<string, any>;
  }

  /** Generic tenant-scoped payment status read model (polling fallback). */
  async getPaymentStatus(
    companyIdInput: string,
    rideIdInput: string,
    options: RidePaymentOptions = {},
  ): Promise<Record<string, any>> {
    const companyId = clean(companyIdInput, 'companyId');
    const rideId = clean(rideIdInput, 'rideId');
    const ride = await findOneLean(this.rides, { companyId, rideId });
    if (!ride) {
      throw new NotFoundException({ code: 'RIDE_NOT_FOUND', message: 'Ride not found', rideId });
    }
    const financial = await this.financials.findFinancialByRideId(companyId, rideId).catch(() => null);
    return toRidePaymentStatusDto(ride, financial, {
      now: normalizeNow(options.now),
      env: options.env ?? process.env,
    });
  }

  /** Rider-namespace payment/QR status polling fallback (includes chime-pending status). */
  async getRiderPaymentStatus(
    rider: RideRiderPrincipal,
    rideIdInput: string,
    options: RidePaymentOptions = {},
  ): Promise<Record<string, any>> {
    const { companyId, riderId } = this.riderIdentity(rider);
    const rideId = clean(rideIdInput, 'rideId');
    const ride = await this.loadRideForRider(companyId, rideId, riderId);
    const financial = await this.financials.findFinancialByRideId(companyId, rideId).catch(() => null);
    const status = toRidePaymentStatusDto(ride, financial, {
      now: normalizeNow(options.now),
      env: options.env ?? process.env,
    });
    const chimeEmitted = Array.isArray(ride.events)
      ? ride.events.some((event: any) => event?.type === RIDE_PAYMENT_CHIME_EVENT_TYPE)
      : false;
    return {
      ...status,
      ...(status.qr ? { chimePending: status.status === 'paid' && !chimeEmitted } : {}),
    };
  }

  /**
   * Idempotent online/company_qr payment confirmation (gateway webhook hook).
   * Validates amount/currency/order against the locked ride charge and payment
   * intent, completes the ride once (or records a prepaid payment without
   * completing an in-progress ride), posts ledger entries once, and replays
   * safely if the ride is already completed/paid or confirmation arrives before
   * mode selection.
   */
  async confirmOnlinePayment(
    input: ConfirmRideOnlinePaymentInput,
  ): Promise<ConfirmRideOnlinePaymentResult> {
    if (!input || typeof input !== 'object') {
      throw new BadRequestException('payment confirmation input is required');
    }
    const companyId = clean(input.companyId, 'companyId');
    const rideId = clean(input.rideId, 'rideId');
    const now = normalizeNow(input.now);
    const env = input.env ?? process.env;
    const incomingMode =
      input.mode !== undefined && input.mode !== null && String(input.mode).trim() !== ''
        ? normalizeRidePaymentMode(input.mode)
        : undefined;
    if (incomingMode && !isOnlinePaymentMode(incomingMode)) {
      throw new UnprocessableEntityException({
        code: 'RIDE_PAYMENT_MODE_NOT_ALLOWED',
        reasonCode: 'ONLINE_MODE_REQUIRED',
        message: 'Only online/company_qr payments can be confirmed via gateway',
        mode: incomingMode,
      });
    }
    const actorId = input.actorId ?? 'payment_provider';
    const paidAt = parseOptionalDate(input.paidAt) ?? now;

    for (let attempt = 0; attempt < 3; attempt += 1) {
      const ride = await findOneLean(this.rides, { companyId, rideId });
      if (!ride) {
        throw new NotFoundException({ code: 'RIDE_NOT_FOUND', message: 'Ride not found', rideId });
      }
      const status = String(ride.status ?? '');
      const storedPayment: Record<string, any> =
        ride.payment && typeof ride.payment === 'object' ? ride.payment : {};
      const modeForIntent =
        incomingMode ??
        (isOnlinePaymentMode(storedPayment.mode)
          ? normalizeRidePaymentMode(storedPayment.mode)
          : isOnlinePaymentMode(ride.paymentMode)
            ? normalizeRidePaymentMode(ride.paymentMode)
            : undefined);
      const intent = await this.findIntentForConfirmation({
        companyId,
        rideId,
        mode: modeForIntent,
        providerOrderId: input.providerOrderId,
        ride,
      });

      if (status === 'completed') {
        const settledMode = resolvePaymentMode(ride);
        if (!settledMode || !isOnlinePaymentMode(settledMode)) {
          throw new ConflictException({
            code: 'RIDE_PAYMENT_ALREADY_PAID',
            reasonCode: 'PAYMENT_MODE_CONFLICT',
            message: `Ride was already completed with non-online payment mode ${settledMode ?? 'unknown'}`,
            rideId,
            mode: settledMode ?? null,
          });
        }
        if (incomingMode && incomingMode !== settledMode) {
          throw new ConflictException({
            code: 'RIDE_PAYMENT_ALREADY_PAID',
            reasonCode: 'PAYMENT_MODE_CONFLICT',
            message: `Ride was already completed with payment mode ${settledMode}`,
            rideId,
            mode: settledMode,
            requestedMode: incomingMode,
          });
        }
        const financial = await this.ensureFinancial(ride, { now, env });
        const expected = Number(financial?.totalChargePaise ?? resolveAmountDuePaise(ride, financial));
        this.assertConfirmedPayment(input, expected, ride, intent);
        await this.ensurePaidIntentForConfirmation({
          companyId,
          rideId,
          customerId: ride.customerId,
          riderId: ride.assignment?.riderId,
          mode: settledMode,
          phase:
            intent?.phase === 'prepaid' || storedPayment.prepaid === true || storedPayment.phase === 'prepaid'
              ? 'prepaid'
              : 'end_of_ride',
          amountPaise: expected,
          provider: storedPayment.provider ?? intent?.provider ?? 'payment_provider',
          providerOrderId:
            input.providerOrderId ?? storedPayment.order?.providerOrderId ?? intent?.providerOrderId,
          providerPaymentId: input.providerPaymentId,
          paymentReference: input.providerPaymentId ?? storedPayment.paymentReference,
          devMode: storedPayment.devMode ?? intent?.devMode,
          live: storedPayment.live ?? intent?.live,
          gatewayMode: intent?.gatewayMode,
          disclosure: storedPayment.disclosure ?? intent?.disclosure,
          intent,
          paidAt,
          env,
        });
        const ledgerResult = await this.ensureCompletionLedger(financial, {
          now,
          actorId,
          ...(input.session ? { session: input.session } : {}),
        });
        let resultRide = ride;
        if (settledMode === 'company_qr') {
          await this.ensureRidePaymentChimeEvent({
            companyId,
            rideId,
            mode: settledMode,
            amountPaise: expected,
            paymentReference:
              input.providerPaymentId ?? storedPayment.paymentReference ?? input.paymentId,
            qrId: storedPayment.qr?.qrId ?? intent?.qrId,
            paidAt:
              parseOptionalDate(storedPayment.paidAt) ??
              parseOptionalDate(ride.paidAt) ??
              parseOptionalDate(financial?.paidAt) ??
              paidAt,
            now,
          });
          resultRide = (await findOneLean(this.rides, { companyId, rideId })) ?? ride;
        }
        await this.ensureExistingTransferReleased({
          companyId,
          rideId,
          ride: resultRide,
          actorId,
          now,
          env,
        });
        return {
          ...toRidePaymentStatusDto(resultRide, financial, { now, env }),
          replayed: true,
          completed: true,
          financial,
          ride: resultRide,
          ledger: ledgerResult,
        };
      }

      const prepaidContext =
        intent?.phase === 'prepaid' ||
        storedPayment.prepaid === true ||
        storedPayment.phase === 'prepaid';

      // Prepaid payment: confirm capture while the ride is still active or
      // searching, without transitioning/completing the ride yet.
      if (status !== 'payment_pending') {
        if (!prepaidContext || !PREPAID_ELIGIBLE_RIDE_STATUSES.has(status)) {
          throw new ConflictException({
            code: 'RIDE_INVALID_TRANSITION',
            reasonCode: 'PAYMENT_NOT_PENDING',
            message: `Ride status '${status}' cannot confirm an online payment; expected 'payment_pending' or 'completed'`,
            rideId,
            status,
          });
        }
        const mode =
          incomingMode ??
          (intent && isOnlinePaymentMode(intent.mode)
            ? normalizeRidePaymentMode(intent.mode)
            : isOnlinePaymentMode(storedPayment.mode)
              ? normalizeRidePaymentMode(storedPayment.mode)
              : isOnlinePaymentMode(ride.paymentMode)
                ? normalizeRidePaymentMode(ride.paymentMode)
                : 'online');
        if (!isOnlinePaymentMode(mode)) {
          throw new UnprocessableEntityException({
            code: 'RIDE_PAYMENT_MODE_NOT_ALLOWED',
            reasonCode: 'ONLINE_MODE_REQUIRED',
            message: 'Only online/company_qr payments can be confirmed via gateway',
            mode,
          });
        }
        if (intent && isOnlinePaymentMode(intent.mode) && String(intent.mode) !== mode) {
          throw new UnprocessableEntityException({
            code: 'RIDE_PAYMENT_MODE_NOT_ALLOWED',
            reasonCode: 'PAYMENT_MODE_CONFLICT',
            message: `Prepaid payment intent is for mode ${intent.mode}`,
            rideId,
            mode,
            expectedMode: String(intent.mode),
          });
        }
        assertRidePaymentModeAllowed(ride, mode);
        const expected = Number(intent?.amountPaise ?? resolveAmountDuePaise(ride));
        if (!Number.isSafeInteger(expected) || expected <= 0) {
          throw paymentAmountMismatch('LOCKED_AMOUNT_INVALID', 'Locked prepaid amount is invalid', {
            rideId,
            expectedAmountPaise: expected,
          });
        }
        this.assertConfirmedPayment(input, expected, ride, intent);

        if (resolvePaymentStatus(ride) === 'paid') {
          const settledMode = resolvePaymentMode(ride);
          if (settledMode && settledMode !== mode) {
            throw new ConflictException({
              code: 'RIDE_PAYMENT_ALREADY_PAID',
              reasonCode: 'PAYMENT_MODE_CONFLICT',
              message: `Ride payment is already captured with mode ${settledMode}`,
              rideId,
              mode: settledMode,
              requestedMode: mode,
            });
          }
          await this.ensurePaidIntentForConfirmation({
            companyId,
            rideId,
            customerId: ride.customerId,
            riderId: ride.assignment?.riderId,
            mode,
            phase: 'prepaid',
            amountPaise: expected,
            provider: storedPayment.provider ?? intent?.provider ?? 'payment_provider',
            providerOrderId:
              input.providerOrderId ?? storedPayment.order?.providerOrderId ?? intent?.providerOrderId,
            providerPaymentId: input.providerPaymentId,
            paymentReference: input.providerPaymentId ?? storedPayment.paymentReference,
            devMode: storedPayment.devMode ?? intent?.devMode,
            live: storedPayment.live ?? intent?.live,
            gatewayMode: intent?.gatewayMode,
            disclosure: storedPayment.disclosure ?? intent?.disclosure,
            intent,
            paidAt: parseOptionalDate(storedPayment.paidAt) ?? paidAt,
            env,
          });
          await this.recordPrepaidCapturedTransfer({
            companyId,
            rideId,
            ride,
            mode,
            expectedPaise: expected,
            paymentReference: storedPayment.paymentReference ?? input.providerPaymentId ?? input.paymentId,
            paymentId: storedPayment.paymentId,
            ...(storedPayment.payoutSpeed ? { payoutSpeed: storedPayment.payoutSpeed } : {}),
            now,
            env,
            actorId,
          });
          return {
            ...toRidePaymentStatusDto(ride),
            replayed: true,
            completed: false,
            financial: null,
            ride,
            ledger: null,
          };
        }

        const paymentReference =
          input.providerPaymentId ??
          input.paymentId ??
          storedPayment.paymentReference ??
          storedPayment.paymentId ??
          storedPayment.providerOrderId;
        const paidQr = this.paidQrSnapshot(storedPayment, paidAt);
        const payment: Record<string, any> = {
          ...storedPayment,
          mode,
          status: 'paid',
          amountDuePaise: expected,
          amountPaidPaise: expected,
          selectedAt: storedPayment.selectedAt ?? now.toISOString(),
          paidAt: paidAt.toISOString(),
          prepaid: true,
          phase: 'prepaid',
          ...(paidQr ? { qr: paidQr } : {}),
          ...(paymentReference ? { paymentReference: String(paymentReference) } : {}),
          ...(input.providerPaymentId ? { providerPaymentId: String(input.providerPaymentId) } : {}),
          ...(input.providerOrderId ? { providerOrderId: String(input.providerOrderId) } : {}),
          ...(input.paymentId ? { paymentId: String(input.paymentId) } : {}),
          ...(intent?.intentId ? { intentId: String(intent.intentId) } : {}),
          confirmedByWebhook: true,
        };
        delete payment.confirmedCashReceived;
        delete payment.cashCollectedPaise;

        const version = Number.isFinite(Number(ride.version)) ? Number(ride.version) : 0;
        const updated = await findOneAndUpdateLean(
          this.rides,
          { companyId, rideId, status, version },
          {
            $set: {
              paymentMode: mode,
              paymentStatus: 'paid',
              payment,
              amountDuePaise: expected,
              amountPaidPaise: expected,
              paidAt,
              version: version + 1,
            },
          },
          { new: true },
        );
        if (!updated) {
          if (attempt < 2) continue;
          throw new ConflictException({
            code: 'RIDE_INVALID_TRANSITION',
            reasonCode: 'RIDE_CHANGED',
            message: 'Ride changed while recording the prepaid payment; refresh and retry',
            rideId,
          });
        }
        await this.ensurePaidIntentForConfirmation({
          companyId,
          rideId,
          customerId: ride.customerId,
          riderId: ride.assignment?.riderId,
          mode,
          phase: 'prepaid',
          amountPaise: expected,
          provider: storedPayment.provider ?? intent?.provider ?? 'payment_provider',
          providerOrderId:
            input.providerOrderId ?? storedPayment.order?.providerOrderId ?? intent?.providerOrderId,
          providerPaymentId: input.providerPaymentId,
          paymentReference,
          devMode: storedPayment.devMode ?? intent?.devMode,
          live: storedPayment.live ?? intent?.live,
          gatewayMode: intent?.gatewayMode,
          disclosure: storedPayment.disclosure ?? intent?.disclosure,
          intent,
          paidAt,
          env,
        });
        await this.writeAudit({
          companyId,
          actorId,
          action: 'rides.payment.prepaid_confirmed',
          entity: 'rides.payment',
          entityId: rideId,
          after: {
            rideId,
            mode,
            status: 'paid',
            prepaid: true,
            amountDuePaise: expected,
            amountPaidPaise: expected,
            paymentReference: payment.paymentReference ?? null,
            providerOrderId: payment.providerOrderId ?? input.providerOrderId ?? null,
            intentId: intent?.intentId ?? payment.intentId ?? null,
            paidAt: paidAt.toISOString(),
          },
        });
        await this.recordPrepaidCapturedTransfer({
          companyId,
          rideId,
          ride: updated,
          mode,
          expectedPaise: expected,
          paymentReference,
          paymentId: payment.paymentId,
          ...(payment.payoutSpeed ? { payoutSpeed: payment.payoutSpeed } : {}),
          now,
          env,
          actorId,
        });
        if (mode === 'company_qr') {
          await this.ensureRidePaymentChimeEvent({
            companyId,
            rideId,
            mode,
            amountPaise: expected,
            paymentReference,
            qrId: storedPayment.qr?.qrId ?? intent?.qrId,
            paidAt,
            now,
          });
        }
        const finalUpdated =
          mode === 'company_qr'
            ? (await findOneLean(this.rides, { companyId, rideId })) ?? updated
            : updated;
        return {
          ...toRidePaymentStatusDto(finalUpdated, undefined, { now, env }),
          replayed: false,
          completed: false,
          financial: null,
          ride: finalUpdated,
          ledger: null,
        };
      }

      const mode =
        incomingMode ??
        (isOnlinePaymentMode(ride.payment?.mode)
          ? normalizeRidePaymentMode(ride.payment.mode)
          : isOnlinePaymentMode(ride.paymentMode)
            ? normalizeRidePaymentMode(ride.paymentMode)
            : 'online');
      if (!isOnlinePaymentMode(mode)) {
        throw new UnprocessableEntityException({
          code: 'RIDE_PAYMENT_MODE_NOT_ALLOWED',
          reasonCode: 'ONLINE_MODE_REQUIRED',
          message: 'Only online/company_qr payments can be confirmed via gateway',
          mode,
        });
      }
      assertRidePaymentModeAllowed(ride, mode);
      const preview = await this.financials.previewFinancialForRide(ride, {
        completedAt: now,
        now,
        paymentMode: mode,
        paymentStatus: 'paid',
      });
      const expected = intent ? Number(intent.amountPaise) : preview.totalChargePaise;
      if (intent && Number(intent.amountPaise) !== preview.totalChargePaise) {
        throw paymentAmountMismatch(
          'LOCKED_AMOUNT_MISMATCH',
          `Payment intent amount ${intent.amountPaise} does not match the locked ride charge ${preview.totalChargePaise}`,
          {
            rideId,
            expectedAmountPaise: preview.totalChargePaise,
            lockedIntentAmountPaise: Number(intent.amountPaise),
          },
        );
      }
      this.assertConfirmedPayment(input, expected, ride, intent);

      const paymentReference =
        input.providerPaymentId ??
        input.paymentId ??
        storedPayment.paymentReference ??
        storedPayment.paymentId ??
        storedPayment.providerOrderId;
      const paidQr = this.paidQrSnapshot(storedPayment, paidAt);
      const payment: Record<string, any> = {
        ...storedPayment,
        mode,
        status: 'paid',
        amountDuePaise: expected,
        amountPaidPaise: expected,
        selectedAt: storedPayment.selectedAt ?? now.toISOString(),
        paidAt: paidAt.toISOString(),
        ...(paidQr ? { qr: paidQr } : {}),
        ...(paymentReference ? { paymentReference: String(paymentReference) } : {}),
        ...(input.providerPaymentId ? { providerPaymentId: String(input.providerPaymentId) } : {}),
        ...(input.providerOrderId ? { providerOrderId: String(input.providerOrderId) } : {}),
        ...(input.paymentId ? { paymentId: String(input.paymentId) } : {}),
        ...(intent?.intentId ? { intentId: String(intent.intentId) } : storedPayment.intentId ? { intentId: storedPayment.intentId } : {}),
        ...(intent?.phase === 'prepaid' || prepaidContext ? { prepaid: true, phase: 'prepaid' } : {}),
        confirmedByWebhook: true,
      };
      delete payment.confirmedCashReceived;
      delete payment.cashCollectedPaise;

      try {
        const outcome = await this.completeWithPayment({
          companyId,
          rideId,
          mode,
          payment,
          amountDuePaise: expected,
          amountPaidPaise: expected,
          paidAt,
          now,
          env,
          actor: { type: 'system', id: actorId },
          actorId,
          reasonCode: 'ONLINE_PAYMENT_CONFIRMED',
          note: 'Online payment confirmed; ride completed',
          session: input.session,
        });
        await this.ensurePaidIntentForConfirmation({
          companyId,
          rideId,
          customerId: ride.customerId,
          riderId: ride.assignment?.riderId,
          mode,
          phase: intent?.phase === 'prepaid' || prepaidContext ? 'prepaid' : 'end_of_ride',
          amountPaise: expected,
          provider: storedPayment.provider ?? intent?.provider ?? 'payment_provider',
          providerOrderId:
            input.providerOrderId ?? storedPayment.order?.providerOrderId ?? intent?.providerOrderId,
          providerPaymentId: input.providerPaymentId,
          paymentReference,
          devMode: storedPayment.devMode ?? intent?.devMode,
          live: storedPayment.live ?? intent?.live,
          gatewayMode: intent?.gatewayMode,
          disclosure: storedPayment.disclosure ?? intent?.disclosure,
          intent,
          paidAt,
          env,
        });
        let finalRide = outcome.ride;
        if (mode === 'company_qr') {
          await this.ensureRidePaymentChimeEvent({
            companyId,
            rideId,
            mode,
            amountPaise: expected,
            paymentReference,
            qrId: storedPayment.qr?.qrId ?? intent?.qrId,
            paidAt,
            now,
          });
          finalRide = (await findOneLean(this.rides, { companyId, rideId })) ?? outcome.ride;
        }
        return {
          ...toRidePaymentStatusDto(finalRide, outcome.financial, { now, env }),
          replayed: outcome.replayed,
          completed: true,
          financial: outcome.financial,
          ride: finalRide,
          ledger: outcome.ledger,
        };
      } catch (error) {
        if (isRetryableRideConflict(error) && attempt < 2) continue;
        throw error;
      }
    }
    throw new ConflictException({
      code: 'RIDE_INVALID_TRANSITION',
      reasonCode: 'RIDE_CHANGED',
      message: 'Could not confirm the online payment due to concurrent ride changes; retry',
      rideId,
    });
  }

  /**
   * Record a verified gateway failure webhook (Phase 4.3).
   *
   * Never moves money or downgrades a captured payment: it appends a bounded
   * failure snapshot to `ride.payment.lastFailure` and marks the matching
   * intent failed. A stale failure arriving after capture is ignored so
   * out-of-order delivery can never un-pay a ride.
   */
  async recordPaymentFailure(
    input: RecordRidePaymentFailureInput,
  ): Promise<RecordRidePaymentFailureResult> {
    if (!input || typeof input !== 'object') {
      throw new BadRequestException('payment failure input is required');
    }
    const companyId = clean(input.companyId, 'companyId');
    const rideId = clean(input.rideId, 'rideId');
    const now = normalizeNow(input.now);
    const ride = await findOneLean(this.rides, { companyId, rideId });
    if (!ride) {
      throw new NotFoundException({ code: 'RIDE_NOT_FOUND', message: 'Ride not found', rideId });
    }
    const storedPayment: Record<string, any> =
      ride.payment && typeof ride.payment === 'object' ? ride.payment : {};
    const mode = resolvePaymentMode(ride);
    if (mode && !isOnlinePaymentMode(mode)) {
      return { status: 'ignored', reason: 'NON_ONLINE_PAYMENT_MODE', ride };
    }
    if (resolvePaymentStatus(ride) === 'paid') {
      return { status: 'ignored', reason: 'PAYMENT_ALREADY_PAID', ride };
    }
    const attempts = Number(storedPayment.failedAttempts ?? 0) + 1;
    const lastFailure = {
      providerOrderId: input.providerOrderId ?? null,
      providerPaymentId: input.providerPaymentId ?? null,
      paymentId: input.paymentId ?? null,
      amountPaise:
        Number.isSafeInteger(Number(input.amountPaise)) && Number(input.amountPaise) >= 0
          ? Number(input.amountPaise)
          : null,
      reason: String(input.reason ?? 'PAYMENT_FAILED').trim().slice(0, 300) || 'PAYMENT_FAILED',
      failedAt: now.toISOString(),
      source: 'webhook',
    };
    const version = Number.isFinite(Number(ride.version)) ? Number(ride.version) : 0;
    const updated = await findOneAndUpdateLean(
      this.rides,
      { companyId, rideId, paymentStatus: { $ne: 'paid' } },
      {
        $set: {
          payment: { ...storedPayment, lastFailure, failedAttempts: attempts },
          version: version + 1,
        },
      },
      { new: true },
    );
    if (!updated) {
      return { status: 'ignored', reason: 'PAYMENT_ALREADY_PAID', ride };
    }
    await this.markIntentFailure(input, lastFailure.reason, now);
    await this.writeAudit({
      companyId,
      actorId: input.actorId ?? 'payment_webhook',
      action: 'rides.payment.failed_recorded',
      entity: 'rides.payment',
      entityId: rideId,
      after: { rideId, ...lastFailure, failedAttempts: attempts },
    });
    return { status: 'recorded', ride: updated };
  }

  private async markIntentFailure(
    input: RecordRidePaymentFailureInput,
    reason: string,
    now: Date,
  ): Promise<void> {
    if (!this.intents || !input.providerOrderId) return;
    try {
      const intent = await this.intents.findByProviderOrderId(input.providerOrderId);
      if (intent?.intentId) await this.intents.markIntentFailed(intent.intentId, reason, now);
    } catch {
      /* intent status mirror is best-effort; ride payment state is authoritative */
    }
  }

  /**
   * Reconcile a verified gateway refund webhook (Phase 4.3).
   *
   * Provider refunds are only ever *recorded* here: the immutable financial row
   * and append-only ledger are corrected by the Phase 3.5 refund flow, so a
   * webhook replay can never double-post a reversal. Refunds that arrive before
   * the capture are deferred (out-of-order safe).
   */
  async recordPaymentRefund(
    input: RecordRidePaymentRefundInput,
  ): Promise<RecordRidePaymentRefundResult> {
    if (!input || typeof input !== 'object') {
      throw new BadRequestException('payment refund input is required');
    }
    const companyId = clean(input.companyId, 'companyId');
    const rideId = clean(input.rideId, 'rideId');
    const refundId = clean(input.refundId, 'refundId');
    const now = normalizeNow(input.now);
    const ride = await findOneLean(this.rides, { companyId, rideId });
    if (!ride) {
      throw new NotFoundException({ code: 'RIDE_NOT_FOUND', message: 'Ride not found', rideId });
    }
    const storedPayment: Record<string, any> =
      ride.payment && typeof ride.payment === 'object' ? ride.payment : {};
    const mode = resolvePaymentMode(ride);
    if (mode && !isOnlinePaymentMode(mode)) {
      return { status: 'ignored', reason: 'NON_ONLINE_PAYMENT_MODE', ride };
    }
    const paidPaise = Math.max(
      0,
      Number(ride.amountPaidPaise ?? storedPayment.amountPaidPaise ?? 0) || 0,
    );
    if (resolvePaymentStatus(ride) !== 'paid' && paidPaise <= 0) {
      return { status: 'deferred', reason: 'PAYMENT_NOT_CAPTURED', ride };
    }
    const existingRefund: Record<string, any> =
      storedPayment.refund && typeof storedPayment.refund === 'object' ? storedPayment.refund : {};
    if (String(existingRefund.refundId ?? '') === refundId) {
      return { status: 'recorded', ride };
    }
    const requested = Number(input.amountPaise);
    const refundPaise =
      Number.isSafeInteger(requested) && requested > 0
        ? Math.min(requested, paidPaise || requested)
        : paidPaise;
    const previousRefunded = Math.max(
      0,
      Number(storedPayment.refundedPaise ?? existingRefund.amountPaise ?? 0) || 0,
    );
    const totalRefunded = Math.min(paidPaise || previousRefunded + refundPaise, previousRefunded + refundPaise);
    const refund = {
      refundId,
      amountPaise: refundPaise,
      refundedPaise: totalRefunded,
      status: String(input.providerStatus ?? 'processed').trim().toLowerCase() || 'processed',
      providerPaymentId: input.providerPaymentId ?? null,
      recordedAt: now.toISOString(),
      confirmedByWebhook: true,
    };
    const version = Number.isFinite(Number(ride.version)) ? Number(ride.version) : 0;
    const updated = await findOneAndUpdateLean(
      this.rides,
      { companyId, rideId },
      {
        $set: {
          payment: {
            ...storedPayment,
            refund,
            refundedPaise: totalRefunded,
            refundStatus: paidPaise > 0 && totalRefunded >= paidPaise ? 'refunded' : 'partially_refunded',
          },
          version: version + 1,
        },
      },
      { new: true },
    );
    if (this.intents) {
      try {
        const providerOrderId = String(
          storedPayment.order?.providerOrderId ?? storedPayment.providerOrderId ?? '',
        ).trim();
        const intent = providerOrderId
          ? await this.intents.findByProviderOrderId(providerOrderId)
          : null;
        if (intent?.intentId) {
          await this.intents.markIntentRefunded(intent.intentId, {
            refundId,
            refundedPaise: totalRefunded,
            status: refund.status,
            now,
          });
        }
      } catch {
        /* intent status mirror is best-effort */
      }
    }
    await this.writeAudit({
      companyId,
      actorId: input.actorId ?? 'payment_webhook',
      action: 'rides.payment.refund_recorded',
      entity: 'rides.payment',
      entityId: rideId,
      after: { rideId, ...refund, refundStatus: totalRefunded >= paidPaise ? 'refunded' : 'partially_refunded' },
    });
    return { status: 'recorded', ride: updated ?? ride };
  }

  private assertConfirmedPayment(
    input: ConfirmRideOnlinePaymentInput,
    expectedAmountPaise: number,
    ride: any,
    intent?: any | null,
  ): void {
    const actualAmount = Number(input?.amountPaise);
    if (!Number.isSafeInteger(actualAmount) || actualAmount !== expectedAmountPaise) {
      throw paymentAmountMismatch(
        'AMOUNT_MISMATCH',
        `Payment amount ${Number.isFinite(actualAmount) ? actualAmount : 'invalid'} does not match the locked ride charge ${expectedAmountPaise}`,
        {
          rideId: String(ride?.rideId ?? input.rideId ?? ''),
          expectedAmountPaise,
          receivedAmountPaise: Number.isFinite(actualAmount) ? actualAmount : null,
        },
      );
    }
    const currency = String(input?.currency ?? 'INR').trim().toUpperCase();
    if (currency !== 'INR') {
      throw paymentAmountMismatch('CURRENCY_MISMATCH', `Payment currency ${currency} does not match INR`, {
        rideId: String(ride?.rideId ?? input.rideId ?? ''),
        expectedCurrency: 'INR',
        receivedCurrency: currency,
      });
    }
    const storedOrder = ride?.payment?.order;
    const expectedProviderOrderId = storedOrder?.providerOrderId ?? intent?.providerOrderId;
    if (
      input?.providerOrderId &&
      expectedProviderOrderId &&
      String(input.providerOrderId) !== String(expectedProviderOrderId)
    ) {
      throw paymentAmountMismatch('ORDER_MISMATCH', 'Payment order does not match the ride payment order', {
        rideId: String(ride?.rideId ?? input.rideId ?? ''),
        expectedProviderOrderId: String(expectedProviderOrderId),
        receivedProviderOrderId: String(input.providerOrderId),
      });
    }
    const expectedPaymentId = ride?.payment?.paymentId ?? intent?.paymentId;
    if (input?.paymentId && expectedPaymentId && String(input.paymentId) !== String(expectedPaymentId)) {
      throw paymentAmountMismatch('ORDER_MISMATCH', 'Payment id does not match the ride payment order', {
        rideId: String(ride?.rideId ?? input.rideId ?? ''),
        expectedPaymentId: String(expectedPaymentId),
        receivedPaymentId: String(input.paymentId),
      });
    }
  }
}
