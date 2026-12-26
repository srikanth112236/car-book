import {
  BadRequestException,
  ConflictException,
  Injectable,
  Optional,
  UnprocessableEntityException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { createHash } from 'crypto';
import { Model } from 'mongoose';
import { normalizeRidePaymentMode } from './ride-payment.rules';
import { RidesPaymentProviderService } from './ride-payment-provider.service';
import {
  RidePaymentIntent,
  type RidePaymentIntentDocument,
} from './schemas/ride-payment-intent.schema';
import { createDoc, deleteOneModel, findOneLean, toPlain, updateOneModel } from '../rides/ride-store.utils';

/**
 * Local Rides per-ride payment intent/order service (Phase 4.1).
 *
 * - Deterministic ids: one intent per `(companyId, rideId, mode)`.
 * - `amountPaise` locked from the server-side ride financial/fare snapshot and
 *   immutable once created (mismatch -> 422 RIDE_PAYMENT_AMOUNT_MISMATCH).
 * - Provider order creation goes through the shared `PaymentProvider`
 *   interface (dev no-op outside production; Razorpay via RIDES_GATEWAY_PROVIDER;
 *   production fail-closed) with deterministic idempotency keys.
 * - Concurrent create attempts collapse onto one placeholder row so the
 *   provider order is created exactly once; provider failure removes the
 *   placeholder and leaves ride/payment state untouched.
 */

export type RidePaymentIntentPhase = 'end_of_ride' | 'prepaid';

export interface CreateRidePaymentIntentInput {
  companyId: string;
  rideId: string;
  customerId?: string;
  riderId?: string;
  mode: string;
  phase?: RidePaymentIntentPhase;
  amountPaise: number;
  lockedAmountSource?: string;
  lockedFareSnapshotHash?: string;
  receipt?: string;
  notes?: Record<string, string>;
  idempotencyKey?: string;
  env?: NodeJS.ProcessEnv;
  now?: Date;
}

export interface RecordPaidRidePaymentIntentInput {
  companyId: string;
  rideId: string;
  customerId?: string;
  riderId?: string;
  mode: string;
  phase?: RidePaymentIntentPhase;
  amountPaise: number;
  provider?: string;
  providerOrderId?: string;
  providerPaymentId?: string;
  paymentReference?: string;
  devMode?: boolean;
  live?: boolean;
  gatewayMode?: 'dev' | 'test' | 'live';
  disclosure?: string;
  env?: NodeJS.ProcessEnv;
  now?: Date;
}

function clean(value: unknown, label: string): string {
  const text = typeof value === 'string' ? value.trim() : '';
  if (!text) throw new BadRequestException(`${label} is required`);
  return text;
}

function normalizeNow(value: unknown): Date {
  if (value instanceof Date && Number.isFinite(value.getTime())) return value;
  return new Date();
}

function isDuplicateKey(error: any): boolean {
  return error?.code === 11000 || Boolean(error?.keyPattern);
}

function hashHex(value: string, length = 24): string {
  return createHash('sha256').update(value).digest('hex').slice(0, length);
}

function waitTick(ms = 5): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function invalidLockedAmount(expected: number, received: number): UnprocessableEntityException {
  return new UnprocessableEntityException({
    code: 'RIDE_PAYMENT_AMOUNT_MISMATCH',
    reasonCode: 'LOCKED_AMOUNT_CHANGED',
    message: `Payment amount ${received} does not match the locked ride charge ${expected}`,
    expectedAmountPaise: expected,
    receivedAmountPaise: received,
  });
}

@Injectable()
export class RidePaymentIntentService {
  private readonly gateway: RidesPaymentProviderService;

  constructor(
    @InjectModel(RidePaymentIntent.name) private readonly intents: Model<RidePaymentIntentDocument>,
    @Optional() gateway?: RidesPaymentProviderService,
  ) {
    this.gateway = gateway ?? new RidesPaymentProviderService();
  }

  static intentIdFor(companyId: string, rideId: string, mode: string): string {
    return `rpi_${hashHex(`${companyId}|${rideId}|${mode}`, 24)}`;
  }

  static paymentIdFor(companyId: string, rideId: string, mode: string, amountPaise: number): string {
    return `rpay_${hashHex(`${companyId}|${rideId}|${mode}|${amountPaise}`, 16)}`;
  }

  static idempotencyKeyFor(companyId: string, rideId: string, mode: string, amountPaise: number): string {
    return `${companyId}|${rideId}|${mode}|${amountPaise}`;
  }

  async findByIntentId(intentId: string): Promise<any | null> {
    const id = String(intentId || '').trim();
    if (!id) return null;
    return findOneLean(this.intents, { intentId: id });
  }

  async findByRideMode(companyIdInput: string, rideIdInput: string, modeInput: string): Promise<any | null> {
    const companyId = String(companyIdInput || '').trim();
    const rideId = String(rideIdInput || '').trim();
    const mode = String(modeInput || '').trim().toLowerCase();
    if (!companyId || !rideId || !mode) return null;
    return findOneLean(this.intents, { companyId, rideId, mode });
  }

  async findByRide(companyIdInput: string, rideIdInput: string): Promise<any[]> {
    const companyId = String(companyIdInput || '').trim();
    const rideId = String(rideIdInput || '').trim();
    if (!companyId || !rideId) return [];
    const query: any = (this.intents as any).find({ companyId, rideId });
    if (query?.sort) query.sort({ createdAt: -1 });
    if (query?.lean) {
      const rows = await query.lean();
      return (Array.isArray(rows) ? rows : rows ? [rows] : []).map((row: any) => toPlain(row));
    }
    const rows = await query;
    return (Array.isArray(rows) ? rows : rows ? [rows] : []).map((row: any) => toPlain(row));
  }

  async findByProviderOrderId(providerOrderIdInput: string): Promise<any | null> {
    const providerOrderId = String(providerOrderIdInput || '').trim();
    if (!providerOrderId) return null;
    return findOneLean(this.intents, { providerOrderId });
  }

  private isStaleCreatingIntent(intent: any, maxAgeMs = 15_000): boolean {
    if (!intent || intent.providerState !== 'creating') return false;
    const raw = intent.updatedAt ?? intent.createdAt;
    if (!raw) return false;
    const ts = raw instanceof Date ? raw.getTime() : Date.parse(String(raw));
    if (!Number.isFinite(ts)) return false;
    return Date.now() - ts >= maxAgeMs;
  }

  private async waitForProviderOrder(existing: any): Promise<any | null> {
    let current = existing;
    if (this.isStaleCreatingIntent(current)) {
      await deleteOneModel(this.intents, { intentId: current.intentId, providerState: 'creating' }).catch(
        () => 0,
      );
      return null;
    }
    for (let attempt = 0; attempt < 60; attempt += 1) {
      if (!current) return null;
      if (current.providerState !== 'creating') return current;
      if (this.isStaleCreatingIntent(current)) {
        await deleteOneModel(this.intents, { intentId: current.intentId, providerState: 'creating' }).catch(
          () => 0,
        );
        return null;
      }
      await Promise.resolve();
      await waitTick(100);
      current = await this.findByIntentId(current.intentId);
    }
    if (current && current.providerState === 'creating') {
      throw new ConflictException({
        code: 'RIDE_PAYMENT_ORDER_PENDING',
        reasonCode: 'PROVIDER_ORDER_CREATING',
        message: 'Payment order creation is still in progress; retry shortly',
        intentId: current.intentId,
        rideId: current.rideId,
      });
    }
    return current;
  }

  private assertLockedAmountMatches(existing: any, amountPaise: number): void {
    const locked = Number(existing?.amountPaise);
    if (!Number.isSafeInteger(locked) || locked === amountPaise) return;
    throw invalidLockedAmount(locked, amountPaise);
  }

  /**
   * Ensure one idempotent payment intent/order exists for `(company, ride, mode)`.
   * Existing intents are returned without repricing or recalling the provider.
   */
  async createOrderIntent(input: CreateRidePaymentIntentInput): Promise<any> {
    if (!input || typeof input !== 'object') {
      throw new BadRequestException('payment intent input is required');
    }
    const companyId = clean(input.companyId, 'companyId');
    const rideId = clean(input.rideId, 'rideId');
    const mode = normalizeRidePaymentMode(input.mode);
    if (mode !== 'online' && mode !== 'company_qr') {
      throw new UnprocessableEntityException({
        code: 'RIDE_PAYMENT_MODE_NOT_ALLOWED',
        reasonCode: 'ONLINE_MODE_REQUIRED',
        message: 'Payment intents require mode online or company_qr',
        mode,
      });
    }
    const phase: RidePaymentIntentPhase = input.phase === 'prepaid' ? 'prepaid' : 'end_of_ride';
    const amountPaise = Number(input.amountPaise);
    if (!Number.isSafeInteger(amountPaise) || amountPaise <= 0) {
      throw new BadRequestException('amountPaise must be a positive integer paise amount');
    }
    const now = normalizeNow(input.now);
    const env = input.env ?? process.env;
    const existing = await this.findByRideMode(companyId, rideId, mode);
    if (existing) {
      this.assertLockedAmountMatches(existing, amountPaise);
      const ready = await this.waitForProviderOrder(existing);
      if (ready) {
        if (ready.status === 'paid') {
          throw new ConflictException({
            code: 'RIDE_PAYMENT_ALREADY_PAID',
            message: 'Ride payment is already captured',
            rideId,
            mode,
          });
        }
        return ready;
      }
    }

    // Fail closed before any placeholder/document is created when the gateway
    // is missing/misconfigured in production.
    const descriptor = this.gateway.describe(env);
    const intentId = RidePaymentIntentService.intentIdFor(companyId, rideId, mode);
    const paymentId = RidePaymentIntentService.paymentIdFor(companyId, rideId, mode, amountPaise);
    const idempotencyKey =
      String(input.idempotencyKey || '').trim() ||
      RidePaymentIntentService.idempotencyKeyFor(companyId, rideId, mode, amountPaise);
    const placeholderOrderId = `pending_${hashHex(`${intentId}|${amountPaise}`, 20)}`;

    let created: any;
    try {
      created = await createDoc(this.intents, {
        intentId,
        paymentId,
        companyId,
        rideId,
        ...(input.customerId ? { customerId: String(input.customerId) } : {}),
        ...(input.riderId ? { riderId: String(input.riderId) } : {}),
        mode,
        phase,
        status: 'pending',
        amountPaise,
        lockedAmountPaise: amountPaise,
        lockedAmountSource: input.lockedAmountSource || 'ride_financial_snapshot',
        currency: 'INR',
        ...(input.lockedFareSnapshotHash ? { lockedFareSnapshotHash: input.lockedFareSnapshotHash } : {}),
        provider: descriptor.providerName,
        providerOrderId: placeholderOrderId,
        providerState: 'creating',
        devMode: descriptor.devMode,
        live: descriptor.live,
        gatewayMode: descriptor.gatewayMode,
        disclosure: descriptor.disclosure,
        checkout: {},
        idempotencyKeyHash: hashHex(idempotencyKey, 64),
      });
    } catch (error) {
      if (!isDuplicateKey(error)) throw error;
      const racing = await this.findByRideMode(companyId, rideId, mode);
      if (racing) {
        this.assertLockedAmountMatches(racing, amountPaise);
        const ready = await this.waitForProviderOrder(racing);
        if (ready) {
          if (ready.status === 'paid') {
            throw new ConflictException({
              code: 'RIDE_PAYMENT_ALREADY_PAID',
              message: 'Ride payment is already captured',
              rideId,
              mode,
            });
          }
          return ready;
        }
      }
      // Winner cleaned up a failed placeholder; try one more time.
      return this.createOrderIntent(input);
    }

    let gatewayOrder;
    try {
      gatewayOrder = await this.gateway.createOrder({
        companyId,
        rideId,
        mode,
        amountPaise,
        receipt: input.receipt || `ride_${rideId}`.slice(0, 40),
        idempotencyKey,
        notes: {
          intentId,
          paymentId,
          ...(input.notes || {}),
        },
        env,
        now,
      });
    } catch (error: any) {
      console.error('[RidePaymentIntent] createOrder failed:', {
        intentId,
        rideId,
        mode,
        amountPaise,
        status: error?.statusCode ?? error?.status,
        message: error?.error?.description ?? error?.message ?? String(error),
      });
      await deleteOneModel(this.intents, { intentId, providerState: 'creating' }).catch(() => 0);
      throw error;
    }

    try {
      await updateOneModel(
        this.intents,
        { intentId, providerState: 'creating' },
        {
          $set: {
            provider: gatewayOrder.provider,
            providerOrderId: gatewayOrder.providerOrderId,
            providerState: 'created',
            currency: gatewayOrder.currency,
            gatewayMode: gatewayOrder.gatewayMode,
            live: gatewayOrder.live,
            devMode: gatewayOrder.devMode,
            disclosure: gatewayOrder.disclosure,
            checkout: gatewayOrder.checkout ? { ...gatewayOrder.checkout } : {},
          },
        },
      );
    } catch (error) {
      await deleteOneModel(this.intents, { intentId, providerState: 'creating' }).catch(() => 0);
      throw error;
    }
    const updated = await this.findByIntentId(created.intentId);
    if (!updated) {
      throw new ConflictException({
        code: 'RIDE_PAYMENT_ORDER_PENDING',
        reasonCode: 'INTENT_DISAPPEARED',
        message: 'Payment intent disappeared while creating the provider order; retry',
        rideId,
      });
    }
    return updated;
  }

  /** Alias for callers that prefer intent terminology. */
  createPaymentIntent(input: CreateRidePaymentIntentInput): Promise<any> {
    return this.createOrderIntent(input);
  }

  async markIntentPaid(
    intentOrId: any,
    input: {
      providerPaymentId?: string;
      paymentReference?: string;
      providerOrderId?: string;
      now?: Date;
    } = {},
  ): Promise<any | null> {
    const existing =
      typeof intentOrId === 'string'
        ? await this.findByIntentId(intentOrId)
        : intentOrId && typeof intentOrId === 'object'
          ? await this.findByIntentId(intentOrId.intentId)
          : null;
    if (!existing) return null;
    if (existing.status === 'paid') return existing;
    const paidAt = normalizeNow(input.now);
    const paymentReference =
      String(input.providerPaymentId || input.paymentReference || '').trim() || undefined;
    const update: Record<string, any> = {
      status: 'paid',
      paidAt,
      ...(input.providerOrderId ? { providerOrderId: String(input.providerOrderId) } : {}),
      ...(input.providerPaymentId ? { providerPaymentId: String(input.providerPaymentId) } : {}),
      ...(paymentReference ? { paymentReference } : {}),
      providerState: 'created',
    };
    await updateOneModel(
      this.intents,
      { intentId: existing.intentId, status: { $ne: 'paid' } },
      { $set: update },
    );
    return this.findByIntentId(existing.intentId);
  }

  /**
   * Ensure a webhook/confirmation mirrors to a paid intent row even when the
   * confirmation arrived before order creation (webhook-first ordering).
   */
  async recordPaidIntent(input: RecordPaidRidePaymentIntentInput): Promise<any | null> {
    if (!input || typeof input !== 'object') return null;
    const companyId = String(input.companyId || '').trim();
    const rideId = String(input.rideId || '').trim();
    const mode = normalizeRidePaymentMode(input.mode);
    const amountPaise = Number(input.amountPaise);
    if (!companyId || !rideId || !Number.isSafeInteger(amountPaise) || amountPaise <= 0) return null;
    const now = normalizeNow(input.now);
    const providerOrderIdInput = String(input.providerOrderId || '').trim();
    if (providerOrderIdInput) {
      const byOrder = await this.findByProviderOrderId(providerOrderIdInput);
      if (byOrder && String(byOrder.companyId) === companyId && String(byOrder.rideId) === rideId) {
        if (Number(byOrder.amountPaise) !== amountPaise) {
          throw invalidLockedAmount(Number(byOrder.amountPaise), amountPaise);
        }
        return this.markIntentPaid(byOrder, {
          providerPaymentId: input.providerPaymentId,
          paymentReference: input.paymentReference,
          providerOrderId: providerOrderIdInput,
          now,
        });
      }
    }
    const existing = await this.findByRideMode(companyId, rideId, mode);
    if (existing) {
      if (Number(existing.amountPaise) !== amountPaise) {
        throw invalidLockedAmount(Number(existing.amountPaise), amountPaise);
      }
      return this.markIntentPaid(existing, {
        providerPaymentId: input.providerPaymentId,
        paymentReference: input.paymentReference,
        providerOrderId: providerOrderIdInput || undefined,
        now,
      });
    }
    const phase: RidePaymentIntentPhase = input.phase === 'prepaid' ? 'prepaid' : 'end_of_ride';
    const intentId = RidePaymentIntentService.intentIdFor(companyId, rideId, mode);
    const paymentId = RidePaymentIntentService.paymentIdFor(companyId, rideId, mode, amountPaise);
    const providerOrderId =
      providerOrderIdInput || `late_${hashHex(`${companyId}|${rideId}|${mode}|${amountPaise}`, 20)}`;
    const provider = String(input.provider || 'payment_provider').trim() || 'payment_provider';
    const doc = {
      intentId,
      paymentId,
      companyId,
      rideId,
      ...(input.customerId ? { customerId: String(input.customerId) } : {}),
      ...(input.riderId ? { riderId: String(input.riderId) } : {}),
      mode,
      phase,
      status: 'paid',
      amountPaise,
      lockedAmountPaise: amountPaise,
      lockedAmountSource: 'ride_financial_snapshot',
      currency: 'INR',
      provider,
      providerOrderId,
      providerState: 'created',
      ...(input.providerPaymentId ? { providerPaymentId: String(input.providerPaymentId) } : {}),
      ...(input.paymentReference
        ? { paymentReference: String(input.paymentReference) }
        : input.providerPaymentId
          ? { paymentReference: String(input.providerPaymentId) }
          : {}),
      devMode: input.devMode === true,
      live: input.live === true,
      gatewayMode: input.gatewayMode || (input.live ? 'live' : input.devMode ? 'dev' : 'test'),
      disclosure: String(input.disclosure || '').slice(0, 500),
      checkout: {},
      paidAt: now,
    };
    try {
      const created = await createDoc(this.intents, doc);
      return created;
    } catch (error) {
      if (!isDuplicateKey(error)) throw error;
      const racing = await this.findByRideMode(companyId, rideId, mode);
      if (!racing) return null;
      if (Number(racing.amountPaise) !== amountPaise) {
        throw invalidLockedAmount(Number(racing.amountPaise), amountPaise);
      }
      return this.markIntentPaid(racing, {
        providerPaymentId: input.providerPaymentId,
        paymentReference: input.paymentReference,
        providerOrderId: providerOrderIdInput || undefined,
        now,
      });
    }
  }

  async markIntentFailed(
    intentOrId: any,
    failureReason?: string,
    nowInput?: Date,
  ): Promise<any | null> {
    const existing =
      typeof intentOrId === 'string'
        ? await this.findByIntentId(intentOrId)
        : intentOrId && typeof intentOrId === 'object'
          ? await this.findByIntentId(intentOrId.intentId)
          : null;
    if (!existing || existing.status === 'paid') return existing;
    const reason = String(failureReason || 'PAYMENT_FAILED').trim().slice(0, 300);
    await updateOneModel(
      this.intents,
      { intentId: existing.intentId, status: { $ne: 'paid' } },
      {
        $set: {
          status: 'failed',
          providerState: 'failed',
          failedAt: normalizeNow(nowInput),
          failureReason: reason,
        },
      },
    );
    return this.findByIntentId(existing.intentId);
  }

  /**
   * Mirror a verified gateway refund webhook onto the intent (Phase 4.3).
   * Never downgrades a paid intent's `status`; only records refund metadata.
   */
  async markIntentRefunded(
    intentOrId: any,
    input: {
      refundId: string;
      refundedPaise: number;
      status?: string;
      now?: Date;
    },
  ): Promise<any | null> {
    const existing =
      typeof intentOrId === 'string'
        ? await this.findByIntentId(intentOrId)
        : intentOrId && typeof intentOrId === 'object'
          ? await this.findByIntentId(intentOrId.intentId)
          : null;
    if (!existing) return null;
    const refunded = Math.max(0, Math.trunc(Number(input?.refundedPaise) || 0));
    const refundStatus =
      refunded >= Number(existing.amountPaise || 0) && refunded > 0
        ? 'refunded'
        : refunded > 0
          ? 'partially_refunded'
          : String(input?.status || 'processed');
    await updateOneModel(
      this.intents,
      { intentId: existing.intentId },
      {
        $set: {
          refundId: String(input?.refundId || '').trim(),
          refundedPaise: refunded,
          refundStatus,
          refundedAt: normalizeNow(input?.now),
        },
      },
    );
    return this.findByIntentId(existing.intentId);
  }
}
