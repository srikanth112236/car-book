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
import { Model } from 'mongoose';
import { AuditLogService } from '../../common/audit/audit-log.service';
import {
  RiderComplianceState,
  type RiderComplianceStateDocument,
} from '../compliance/schemas/rider-compliance-state.schema';
import type { RidePaymentModeSelectDto, RidePaymentQrRequestDto } from '../contracts/rider-ride.dto';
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
} from '../rides/ride-store.utils';
import { MobilityLedgerService } from './mobility-ledger.service';
import { RideFinancialService } from './ride-financial.service';
import { isOnlineOnlyPolicy } from '../compliance/rider-compliance.rules';
import {
  assertRideCashModeEnabled,
  assertRidePaymentModeAllowed,
  assertRidePaymentSettlementGate,
  buildDevRidePaymentOrder,
  buildDevRideUpiQr,
  evaluateRideCashPaymentEligibility,
  normalizeRidePaymentMode,
  type RideDynamicQrView,
  type RidePaymentPendingOrder,
} from './ride-payment.rules';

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

interface CompleteWithPaymentInput {
  companyId: string;
  rideId: string;
  mode: string;
  payment: Record<string, any>;
  amountDuePaise: number;
  amountPaidPaise: number;
  paidAt: Date;
  now: Date;
  env?: NodeJS.ProcessEnv;
  actor: { type: string; id?: string };
  actorId: string;
  reasonCode: string;
  note: string;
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
export function toRidePaymentStatusDto(ride: any, financial?: any): Record<string, any> {
  const mode = resolvePaymentMode(ride);
  const status = resolvePaymentStatus(ride);
  const amountDuePaise = resolveAmountDuePaise(ride, financial);
  const amountPaidPaise = resolveAmountPaidPaise(ride, financial);
  const payment = ride?.payment && typeof ride.payment === 'object' ? ride.payment : {};
  const dto: Record<string, any> = {
    rideId: String(ride?.rideId ?? ''),
    ...(mode ? { mode } : {}),
    status,
    amountDuePaise,
    amountPaidPaise,
  };
  const paymentReference = payment.paymentReference ?? ride?.paymentReference ?? financial?.paymentReference;
  if (paymentReference !== undefined && paymentReference !== null && String(paymentReference).trim()) {
    dto.paymentReference = String(paymentReference);
  }
  if (payment.qr && typeof payment.qr === 'object') {
    dto.qr = { ...payment.qr };
  }
  const paidAt = iso(payment.paidAt) ?? iso(ride?.paidAt) ?? iso(financial?.paidAt);
  if (paidAt) dto.paidAt = paidAt;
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
    status: String(order?.status ?? 'pending'),
    live: order?.live === true,
    devMode: order?.devMode === true,
  };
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
    live: qr.live === true,
    devMode: qr.devMode === true,
    ...(qr.disclosure ? { disclosure: qr.disclosure } : {}),
  };
}

@Injectable()
export class RidePaymentService {
  constructor(
    @InjectModel(Ride.name) private readonly rides: Model<RideDocument>,
    @InjectModel(RideAssignment.name) private readonly assignments: Model<RideAssignmentDocument>,
    @InjectModel(RiderComplianceState.name) private readonly states: Model<RiderComplianceStateDocument>,
    private readonly financials: RideFinancialService,
    private readonly ledger: MobilityLedgerService,
    @Optional() private readonly audit?: AuditLogService,
  ) {}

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
    },
  ): Promise<any> {
    const companyId = String(ride.companyId);
    const rideId = String(ride.rideId);
    const version = Number.isFinite(Number(ride.version)) ? Number(ride.version) : 0;
    const updated = await findOneAndUpdateLean(
      this.rides,
      { companyId, rideId, status: 'payment_pending', version },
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

  private async completeWithPayment(input: CompleteWithPaymentInput): Promise<CompleteWithPaymentResult> {
    const patch = {
      paymentMode: input.mode,
      paymentStatus: 'paid',
      payment: input.payment,
      amountDuePaise: input.amountDuePaise,
      amountPaidPaise: input.amountPaidPaise,
      paidAt: input.paidAt,
    };
    const work = async (session?: any): Promise<CompleteWithPaymentResult> => {
      const completed = await this.financials.completeRideAndRecordFinancial({
        companyId: input.companyId,
        rideId: input.rideId,
        actor: input.actor,
        reasonCode: input.reasonCode,
        note: input.note,
        completedAt: input.paidAt,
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
    return result;
  }

  private async loadComplianceState(companyId: string, riderId: string): Promise<Record<string, any>> {
    const state = await findOneLean(this.states, { companyId, riderId });
    return state ?? {};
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
        assertRideCashModeEnabled(env);
        assertRidePaymentSettlementGate('cash', env);
        const preview = await this.financials.previewFinancialForRide(ride, {
          completedAt: now,
          now,
          paymentMode: 'cash',
          paymentStatus: 'paid',
        });
        const compliance = await this.loadComplianceState(companyId, riderId);
        const balance = await this.ledger.getBalance(companyId, riderId);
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

      // online / company_qr -> pending state + dev pending order (prod fail-closed).
      assertRidePaymentSettlementGate(mode, env);
      const preview = await this.financials.previewFinancialForRide(ride, {
        completedAt: now,
        now,
        paymentMode: mode,
        paymentStatus: 'pending',
      });
      const totalChargePaise = preview.totalChargePaise;
      const rawOrder: RidePaymentPendingOrder = buildDevRidePaymentOrder({
        companyId,
        rideId,
        mode,
        amountPaise: totalChargePaise,
        now,
        env,
      });
      const order = { ...rawOrder, rideId, mode };
      const existingPayment: Record<string, any> =
        ride.payment && typeof ride.payment === 'object' ? ride.payment : {};
      const existingOrder = existingPayment.order;
      if (
        String(ride.paymentStatus ?? '').toLowerCase() === 'pending' &&
        resolvePaymentMode(ride) === mode &&
        existingOrder &&
        Number(existingOrder.amountPaise) === totalChargePaise &&
        String(existingOrder.providerOrderId) === order.providerOrderId
      ) {
        return toRidePaymentStatusDto(ride);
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
            amountDuePaise: totalChargePaise,
            paymentId: order.paymentId,
            providerOrderId: order.providerOrderId,
            provider: order.provider,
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
   * Create/refresh the company dynamic UPI QR for a pending company_qr ride.
   */
  async createPaymentQr(
    rider: RideRiderPrincipal,
    rideIdInput: string,
    dto: RidePaymentQrRequestDto | Record<string, any> = {},
    options: RidePaymentOptions = {},
  ): Promise<Record<string, any>> {
    const { companyId, riderId } = this.riderIdentity(rider);
    const rideId = clean(rideIdInput, 'rideId');
    const now = normalizeNow(options.now);
    const env = options.env ?? process.env;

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
      assertRidePaymentSettlementGate('company_qr', env);
      const preview = await this.financials.previewFinancialForRide(ride, {
        completedAt: now,
        now,
        paymentMode: 'company_qr',
        paymentStatus: 'pending',
      });
      const totalChargePaise = preview.totalChargePaise;
      const qr = buildDevRideUpiQr({
        companyId,
        rideId,
        amountPaise: totalChargePaise,
        ttlSeconds: (dto as any)?.ttlSeconds,
        now,
        env,
      });
      const existingPayment: Record<string, any> =
        ride.payment && typeof ride.payment === 'object' ? ride.payment : {};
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
        qr: toRidePaymentQrDto(qr),
        provider: qr.provider,
        live: qr.live,
        devMode: qr.devMode,
        disclosure: qr.disclosure,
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
        await this.writeAudit({
          companyId,
          actorId: riderId,
          action: 'rides.payment.qr_created',
          entity: 'rides.payment',
          entityId: rideId,
          after: {
            rideId,
            riderId,
            mode: 'company_qr',
            status: 'pending',
            qrId: qr.qrId,
            amountPaise: qr.amountPaise,
            expiresAt: qr.expiresAt,
            provider: qr.provider,
            devMode: qr.devMode,
            live: qr.live,
            disclosure: qr.disclosure,
          },
        });
        return toRidePaymentQrDto(qr);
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

  /**
   * Customer-side online payment order for the locked ride charge. Amount is
   * always derived from the ride snapshot; client-supplied amounts are not accepted.
   */
  async createPaymentOrder(
    customer: RideCustomerPrincipal,
    rideIdInput: string,
    dto: RidePaymentOrderRequestDto | Record<string, any> = {},
    options: RidePaymentOptions = {},
  ): Promise<Record<string, any>> {
    const { companyId, customerId } = this.customerIdentity(customer);
    const rideId = clean(rideIdInput, 'rideId');
    const mode = normalizeRidePaymentMode(dto?.mode ?? 'online');
    if (!isOnlinePaymentMode(mode)) {
      throw new UnprocessableEntityException({
        code: 'RIDE_PAYMENT_MODE_NOT_ALLOWED',
        reasonCode: 'ONLINE_MODE_REQUIRED',
        message: 'Online payment orders require mode online or company_qr',
        mode,
      });
    }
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
      if (status !== 'payment_pending') {
        throw new ConflictException({
          code: 'RIDE_INVALID_TRANSITION',
          reasonCode: 'PAYMENT_NOT_PENDING',
          message: `Ride status '${status}' cannot create a payment order; expected 'payment_pending'`,
          rideId,
          status,
        });
      }

      assertRidePaymentModeAllowed(ride, mode);
      assertRidePaymentSettlementGate(mode, env);
      const preview = await this.financials.previewFinancialForRide(ride, {
        completedAt: now,
        now,
        paymentMode: mode,
        paymentStatus: 'pending',
      });
      const totalChargePaise = preview.totalChargePaise;
      const rawOrder: RidePaymentPendingOrder = buildDevRidePaymentOrder({
        companyId,
        rideId,
        mode,
        amountPaise: totalChargePaise,
        now,
        env,
      });
      const order = { ...rawOrder, rideId, mode };
      const existingPayment: Record<string, any> =
        ride.payment && typeof ride.payment === 'object' ? ride.payment : {};
      if (
        resolvePaymentMode(ride) === mode &&
        existingPayment.order &&
        Number(existingPayment.order.amountPaise) === totalChargePaise &&
        String(existingPayment.order.providerOrderId) === order.providerOrderId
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
      };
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
            providerOrderId: order.providerOrderId,
            provider: order.provider,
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

  /** Customer payment status / receipt reference / QR for one ride. */
  async getCustomerPaymentStatus(
    customer: RideCustomerPrincipal,
    rideIdInput: string,
  ): Promise<Record<string, any>> {
    const { companyId, customerId } = this.customerIdentity(customer);
    const rideId = clean(rideIdInput, 'rideId');
    const ride = await this.loadRideForCustomer(companyId, rideId, customerId);
    const financial = await this.financials.findFinancialByRideId(companyId, rideId).catch(() => null);
    return toRidePaymentStatusDto(ride, financial);
  }

  /** Generic tenant-scoped payment status read model. */
  async getPaymentStatus(companyIdInput: string, rideIdInput: string): Promise<Record<string, any>> {
    const companyId = clean(companyIdInput, 'companyId');
    const rideId = clean(rideIdInput, 'rideId');
    const ride = await findOneLean(this.rides, { companyId, rideId });
    if (!ride) {
      throw new NotFoundException({ code: 'RIDE_NOT_FOUND', message: 'Ride not found', rideId });
    }
    const financial = await this.financials.findFinancialByRideId(companyId, rideId).catch(() => null);
    return toRidePaymentStatusDto(ride, financial);
  }

  /**
   * Idempotent online/company_qr payment confirmation (gateway webhook hook).
   * Validates amount/currency/order against the locked ride charge, completes
   * the ride once, posts ledger entries once, and replays safely if the ride is
   * already completed or the confirmation arrives before mode selection.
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
        this.assertConfirmedPayment(input, expected, ride);
        const ledgerResult = await this.ensureCompletionLedger(financial, {
          now,
          actorId,
          ...(input.session ? { session: input.session } : {}),
        });
        return {
          ...toRidePaymentStatusDto(ride, financial),
          replayed: true,
          completed: true,
          financial,
          ride,
          ledger: ledgerResult,
        };
      }

      if (status !== 'payment_pending') {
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
      const expected = preview.totalChargePaise;
      this.assertConfirmedPayment(input, expected, ride);

      const storedPayment: Record<string, any> =
        ride.payment && typeof ride.payment === 'object' ? ride.payment : {};
      const paymentReference =
        input.providerPaymentId ??
        input.paymentId ??
        storedPayment.paymentReference ??
        storedPayment.paymentId ??
        storedPayment.providerOrderId;
      const payment: Record<string, any> = {
        ...storedPayment,
        mode,
        status: 'paid',
        amountDuePaise: expected,
        amountPaidPaise: expected,
        selectedAt: storedPayment.selectedAt ?? now.toISOString(),
        paidAt: paidAt.toISOString(),
        ...(paymentReference ? { paymentReference: String(paymentReference) } : {}),
        ...(input.providerPaymentId ? { providerPaymentId: String(input.providerPaymentId) } : {}),
        ...(input.providerOrderId ? { providerOrderId: String(input.providerOrderId) } : {}),
        ...(input.paymentId ? { paymentId: String(input.paymentId) } : {}),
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
        return {
          ...toRidePaymentStatusDto(outcome.ride, outcome.financial),
          replayed: outcome.replayed,
          completed: true,
          financial: outcome.financial,
          ride: outcome.ride,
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

  private assertConfirmedPayment(input: ConfirmRideOnlinePaymentInput, expectedAmountPaise: number, ride: any): void {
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
    if (
      input?.providerOrderId &&
      storedOrder?.providerOrderId &&
      String(input.providerOrderId) !== String(storedOrder.providerOrderId)
    ) {
      throw paymentAmountMismatch('ORDER_MISMATCH', 'Payment order does not match the ride payment order', {
        rideId: String(ride?.rideId ?? input.rideId ?? ''),
        expectedProviderOrderId: String(storedOrder.providerOrderId),
        receivedProviderOrderId: String(input.providerOrderId),
      });
    }
    if (input?.paymentId && ride?.payment?.paymentId && String(input.paymentId) !== String(ride.payment.paymentId)) {
      throw paymentAmountMismatch('ORDER_MISMATCH', 'Payment id does not match the ride payment order', {
        rideId: String(ride?.rideId ?? input.rideId ?? ''),
        expectedPaymentId: String(ride.payment.paymentId),
        receivedPaymentId: String(input.paymentId),
      });
    }
  }
}
