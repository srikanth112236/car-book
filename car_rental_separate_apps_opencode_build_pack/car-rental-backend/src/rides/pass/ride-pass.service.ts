import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Optional,
  ServiceUnavailableException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { randomBytes } from 'node:crypto';
import { AuditLogService } from '../../common/audit/audit-log.service';
import { RIDES_FEATURE_FLAGS } from '../contracts/ride-domain';
import type { RidePassStatusDto, RidePassSubscribeRequestDto } from '../contracts/ride.dto';
import { isRideFeatureEnabled } from '../security/rides-feature-flags';
import type { RideCustomerPrincipal } from '../security/ride-customer-auth';
import { RidesPaymentProviderService } from '../finance/ride-payment-provider.service';
import { buildRidePassReceipt } from '../finance/ride-payment-ux.rules';
import {
  createDoc,
  findManyLean,
  findOneAndUpdateLean,
  findOneLean,
  normalizeNow,
} from '../rides/ride-store.utils';
import {
  addRidePassOneMonthIst,
  deterministicRidePassPaymentId,
  normalizeRidePassPlanSnapshot,
  normalizeRidePassSubscribeInput,
  resolveRidePassPlanConfig,
  type RidePassPlanConfig,
} from './ride-pass.rules';
import { RidePassEntitlementService } from './ride-pass-entitlement.service';
import { CustomerPass, type CustomerPassDocument } from './schemas/customer-pass.schema';

/**
 * WheelHouse Pass product service (Phase 6.1).
 *
 * - Purchase/renew creates a server-priced gateway order via the shared
 *   payment provider (`RIDES_GATEWAY_PROVIDER`; dev non-prod no-op / Razorpay;
 *   production fail-closed). No pass becomes active until a verified payment
 *   webhook confirms full payment.
 * - Period is one calendar month in IST wall-clock time from purchase (or
 *   extended from current `periodEnd` on renewal). Usage counters reset per
 *   IST calendar month independently (see `RidePassEntitlementService`).
 * - Cancel sets `autoRenew=false` + `cancelled_at_period_end` (entitlement
 *   remains until `periodEnd`, then expires; no silent renewal charge).
 * - Receipts are built from verified payment facts and remain queryable.
 */

function clean(value: unknown): string {
  return String(value ?? '').trim();
}

function asValidDate(value: unknown): Date | null {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(String(value));
  return Number.isFinite(date.getTime()) ? date : null;
}

function iso(value: unknown): string | undefined {
  const date = asValidDate(value);
  return date ? date.toISOString() : undefined;
}

function orderStatus(value: unknown): 'pending' | 'paid' | 'failed' | 'cancelled' {
  const raw = clean(value).toLowerCase();
  if (raw === 'paid' || raw === 'failed' || raw === 'cancelled') return raw;
  return 'pending';
}

export interface RidePassOptions {
  now?: Date;
  env?: NodeJS.ProcessEnv;
}

export interface RidePassWebhookPassResult {
  status: 'processed' | 'replayed' | 'ignored' | 'deferred';
  reason?: string;
  passId?: string;
  companyId?: string;
  customerId?: string;
  result?: Record<string, any>;
}

@Injectable()
export class RidePassService {
  constructor(
    @InjectModel(CustomerPass.name)
    private readonly passes: Model<CustomerPassDocument>,
    private readonly entitlements: RidePassEntitlementService,
    @Optional() private readonly gateway?: RidesPaymentProviderService,
    @Optional() private readonly audit?: AuditLogService,
  ) {}

  private gatewayService(): RidesPaymentProviderService {
    return this.gateway ?? new RidesPaymentProviderService();
  }

  private async writeAudit(entry: any): Promise<void> {
    if (!this.audit) return;
    try {
      await this.audit.write(entry);
    } catch {
      /* audit best-effort in unit harness */
    }
  }

  private customerIdentity(customer: RideCustomerPrincipal): {
    companyId: string;
    customerId: string;
    userId?: string;
  } {
    const companyId = clean(customer?.companyId);
    const customerId = clean(customer?.customerId);
    if (!companyId || !customerId) {
      throw new ForbiddenException({ code: 'RIDE_FORBIDDEN', message: 'Customer identity is incomplete' });
    }
    const userId = clean(customer?.userId) || undefined;
    return { companyId, customerId, ...(userId ? { userId } : {}) };
  }

  private newPassId(now: Date): string {
    return `ps_${now.getTime().toString(36)}_${randomBytes(6).toString('hex')}`;
  }

  private planForPass(pass: any, env: NodeJS.ProcessEnv): RidePassPlanConfig {
    return pass?.planSnapshot
      ? normalizeRidePassPlanSnapshot(pass.planSnapshot, env)
      : resolveRidePassPlanConfig(env);
  }

  private latestReceiptOf(pass: any): Record<string, any> | undefined {
    const receipts = Array.isArray(pass?.receipts) ? pass.receipts : [];
    if (!receipts.length) return undefined;
    return receipts[receipts.length - 1];
  }

  private orderDto(passId: string, order: any): Record<string, any> {
    return {
      paymentId: String(order?.paymentId ?? ''),
      passId: String(order?.passId ?? passId ?? ''),
      planId: String(order?.planId ?? ''),
      provider: String(order?.provider ?? ''),
      providerOrderId: String(order?.providerOrderId ?? ''),
      amountPaise: Math.max(0, Math.trunc(Number(order?.amountPaise) || 0)),
      currency: 'INR',
      status: orderStatus(order?.status),
      ...(iso(order?.periodStart) ? { periodStart: iso(order.periodStart) } : {}),
      ...(iso(order?.periodEnd) ? { periodEnd: iso(order.periodEnd) } : {}),
      renewal: order?.renewal === true,
      live: order?.live === true,
      devMode: order?.devMode === true,
      disclosure: String(order?.disclosure ?? ''),
      ...(order?.checkout && typeof order.checkout === 'object' ? { checkout: { ...order.checkout } } : {}),
      ...(iso(order?.createdAt) ? { createdAt: iso(order.createdAt) } : {}),
    };
  }

  private pendingPaymentOf(pass: any): Record<string, any> | undefined {
    if (!pass) return undefined;
    const order = pass.order && typeof pass.order === 'object' ? pass.order : null;
    if (!order || orderStatus(order.status) !== 'pending') return undefined;
    return this.orderDto(String(pass.passId ?? ''), order);
  }

  private async buildStatusDto(
    customer: RideCustomerPrincipal,
    options: RidePassOptions = {},
  ): Promise<RidePassStatusDto> {
    const { companyId, customerId } = this.customerIdentity(customer);
    const now = normalizeNow(options.now);
    const env = options.env ?? process.env;
    await this.entitlements.expireDuePass(companyId, customerId, now);
    const snapshot = await this.entitlements.getEntitlementSnapshot(companyId, customerId, {
      now,
      env,
    });
    const passRow = snapshot.pass;
    const latestReceipt = this.latestReceiptOf(passRow);
    const pendingPayment = this.pendingPaymentOf(passRow);
    const plan = snapshot.plan;
    const effectivePricePaise =
      snapshot.activePass?.pricePaise !== undefined
        ? Math.max(0, Math.trunc(Number(snapshot.activePass.pricePaise) || 0))
        : plan.pricePaise;
    const entitlements = {
      planId: snapshot.planId,
      planName: snapshot.planName,
      pricePaise: snapshot.pricePaise,
      currency: snapshot.currency,
      billingPeriodMonths: snapshot.billingPeriodMonths,
      active: snapshot.active,
      status: snapshot.status,
      autoRenew: snapshot.autoRenew,
      ...(snapshot.passId ? { passId: snapshot.passId } : {}),
      ...(snapshot.periodStart ? { periodStart: snapshot.periodStart } : {}),
      ...(snapshot.periodEnd ? { periodEnd: snapshot.periodEnd } : {}),
      istMonthKey: snapshot.istMonthKey,
      istMonthStart: snapshot.istMonthStart,
      istMonthEnd: snapshot.istMonthEnd,
      usage: { ...snapshot.usage },
      limits: { ...snapshot.limits },
      benefits: { ...snapshot.benefits },
      disclosure: snapshot.disclosure,
    };
    return {
      active: snapshot.active,
      status: snapshot.status,
      pricePaise: effectivePricePaise,
      ...(snapshot.periodStart ? { periodStart: snapshot.periodStart } : {}),
      ...(snapshot.periodEnd ? { periodEnd: snapshot.periodEnd } : {}),
      feeWaivedRidesUsed: snapshot.usage.feeWaivedRidesUsed,
      feeWaivedRidesLimit: snapshot.limits.feeWaivedRidesPerMonth,
      freeCancellationsUsed: snapshot.usage.freeCancellationsUsed,
      freeCancellationsLimit: snapshot.limits.freeCancellationsPerMonth,
      entitlements,
      ...(latestReceipt ? { latestReceipt: latestReceipt as any } : {}),
      planId: plan.planId,
      plan: { ...plan },
      autoRenew: snapshot.autoRenew,
      ...(iso(passRow?.cancelledAt) ? { cancelledAt: iso(passRow.cancelledAt) } : {}),
      ...(pendingPayment ? { pendingPayment: pendingPayment as any } : {}),
    };
  }

  async getStatus(
    customer: RideCustomerPrincipal,
    options: RidePassOptions = {},
  ): Promise<RidePassStatusDto> {
    return this.buildStatusDto(customer, options);
  }

  async listReceipts(
    customer: RideCustomerPrincipal,
    options: RidePassOptions = {},
  ): Promise<Record<string, any>[]> {
    const { companyId, customerId } = this.customerIdentity(customer);
    const now = normalizeNow(options.now);
    await this.entitlements.expireDuePass(companyId, customerId, now);
    const rows = await findManyLean(
      this.passes,
      { companyId, customerId },
      undefined,
      { sort: { createdAt: -1 }, limit: 200 },
    );
    const byId = new Map<string, Record<string, any>>();
    for (const row of rows) {
      const receipts = Array.isArray(row?.receipts) ? row.receipts : [];
      for (const receipt of receipts) {
        if (!receipt || typeof receipt !== 'object') continue;
        const id = clean(receipt.receiptId);
        if (id && !byId.has(id)) byId.set(id, { ...receipt });
      }
    }
    return [...byId.values()].sort((a, b) => {
      const at = Date.parse(String(a.issuedAt ?? '')) || 0;
      const bt = Date.parse(String(b.issuedAt ?? '')) || 0;
      return bt - at;
    });
  }

  private assertPassFlags(env: NodeJS.ProcessEnv): void {
    if (!isRideFeatureEnabled(RIDES_FEATURE_FLAGS.ridesEnabled, env)) {
      throw new ServiceUnavailableException({
        code: 'RIDES_DISABLED',
        flag: RIDES_FEATURE_FLAGS.ridesEnabled,
        message: 'Local rides are disabled',
      });
    }
    if (!isRideFeatureEnabled(RIDES_FEATURE_FLAGS.pass, env)) {
      throw new ServiceUnavailableException({
        code: 'RIDES_DISABLED',
        flag: RIDES_FEATURE_FLAGS.pass,
        message: 'WheelHouse Pass purchase is disabled by feature flag RIDES_PASS_ENABLED',
      });
    }
  }

  private orderMatchesHint(
    order: any,
    paymentOrderId?: string,
  ): boolean {
    const hint = clean(paymentOrderId);
    if (!hint || !order) return false;
    return clean(order.paymentId) === hint || clean(order.providerOrderId) === hint;
  }

  /**
   * Purchase or renew the pass: creates a gateway payment order and stores a
   * pending pass/order. Pass activation/renewal happens only in
   * `confirmPassPayment` from a verified webhook.
   */
  async subscribe(
    customer: RideCustomerPrincipal,
    dto: RidePassSubscribeRequestDto | Record<string, any> = {},
    options: RidePassOptions = {},
  ): Promise<RidePassStatusDto> {
    const { companyId, customerId, userId } = this.customerIdentity(customer);
    const now = normalizeNow(options.now);
    const env = options.env ?? process.env;
    this.assertPassFlags(env);
    const input = normalizeRidePassSubscribeInput(dto);
    const plan = resolveRidePassPlanConfig(env);
    if (!Number.isSafeInteger(plan.pricePaise) || plan.pricePaise <= 0) {
      throw new BadRequestException({
        code: 'RIDE_PASS_NOT_ACTIVE',
        message: 'Pass plan price is not configured',
      });
    }
    await this.entitlements.expireDuePass(companyId, customerId, now);
    const active = await findOneLean(this.passes, { companyId, customerId, isActive: true });
    const activeValid =
      active &&
      active.periodEnd &&
      new Date(active.periodEnd).getTime() > now.getTime() &&
      ['active', 'cancelled_at_period_end'].includes(clean(active.status).toLowerCase())
        ? active
        : null;

    if (activeValid) {
      const currentOrder =
        activeValid.order && typeof activeValid.order === 'object' ? activeValid.order : null;
      if (
        currentOrder &&
        orderStatus(currentOrder.status) === 'pending' &&
        clean(currentOrder.providerOrderId)
      ) {
        // Existing pending renewal order (e.g. retry/double click) is returned as-is.
        return this.buildStatusDto(customer, { now, env });
      }
      if (input.paymentOrderId && this.orderMatchesHint(currentOrder, input.paymentOrderId)) {
        return this.buildStatusDto(customer, { now, env });
      }
      const periodStart = new Date(activeValid.periodEnd);
      const periodEnd = addRidePassOneMonthIst(periodStart);
      const passId = String(activeValid.passId);
      const paymentId = deterministicRidePassPaymentId({
        companyId,
        customerId,
        passId,
        planId: plan.planId,
        amountPaise: plan.pricePaise,
        periodStart,
      });
      const orderResult = await this.gatewayService().createPassOrder({
        companyId,
        customerId,
        passId,
        planId: plan.planId,
        amountPaise: plan.pricePaise,
        receipt: `pass_${passId}`.slice(0, 40),
        idempotencyKey: `rides_pass_renew:${companyId}:${customerId}:${passId}:${paymentId}:${now.getTime()}`,
        notes: { paymentId, renewal: 'true' },
        env,
        now,
      });
      const order: Record<string, any> = {
        passId,
        paymentId,
        kind: 'pass',
        planId: plan.planId,
        planSnapshot: { ...plan },
        provider: orderResult.provider,
        providerOrderId: orderResult.providerOrderId,
        amountPaise: orderResult.amountPaise,
        currency: 'INR',
        status: 'pending',
        live: orderResult.live === true,
        devMode: orderResult.devMode === true,
        gatewayMode: orderResult.gatewayMode,
        disclosure: orderResult.disclosure,
        ...(orderResult.checkout ? { checkout: { ...orderResult.checkout } } : {}),
        periodStart: periodStart.toISOString(),
        periodEnd: periodEnd.toISOString(),
        renewal: true,
        autoRenew: input.autoRenew,
        createdAt: now.toISOString(),
      };
      const updated = await findOneAndUpdateLean(
        this.passes,
        { passId, version: Number(activeValid.version ?? 0) },
        {
          $set: {
            order,
            autoRenew: input.autoRenew,
            updatedAt: now,
          },
          $inc: { version: 1 },
        },
        { new: true },
      );
      if (!updated) {
        const fresh = await findOneLean(this.passes, { passId });
        if (fresh?.order && orderStatus(fresh.order.status) === 'pending') {
          return this.buildStatusDto(customer, { now, env });
        }
        throw new BadRequestException({
          code: 'RIDE_PASS_ALREADY_ACTIVE',
          message: 'Pass changed while creating the renewal order; refresh and retry',
        });
      }
      await this.writeAudit({
        companyId,
        actorId: userId ?? customerId,
        action: 'rides.pass.renew_order_created',
        entity: 'rides.customerPass',
        entityId: passId,
        after: {
          passId,
          customerId,
          planId: plan.planId,
          paymentId,
          providerOrderId: orderResult.providerOrderId,
          provider: orderResult.provider,
          amountPaise: orderResult.amountPaise,
          periodStart: periodStart.toISOString(),
          periodEnd: periodEnd.toISOString(),
          autoRenew: input.autoRenew,
          live: orderResult.live === true,
          devMode: orderResult.devMode === true,
        },
      });
      return this.buildStatusDto(customer, { now, env });
    }

    // No active pass: reuse an in-flight pending purchase order if still valid.
    const pendingRows = await findManyLean(
      this.passes,
      { companyId, customerId, status: 'pending_payment' },
      undefined,
      { sort: { createdAt: -1 }, limit: 1 },
    );
    const pending = pendingRows[0] ?? null;
    if (pending) {
      const pendingOrder = pending.order && typeof pending.order === 'object' ? pending.order : null;
      const pendingEnd = asValidDate(pending.periodEnd);
      if (
        pendingOrder &&
        orderStatus(pendingOrder.status) === 'pending' &&
        clean(pendingOrder.providerOrderId) &&
        (!pendingEnd || pendingEnd.getTime() > now.getTime())
      ) {
        return this.buildStatusDto(customer, { now, env });
      }
      if (input.paymentOrderId && this.orderMatchesHint(pendingOrder, input.paymentOrderId)) {
        return this.buildStatusDto(customer, { now, env });
      }
      await findOneAndUpdateLean(
        this.passes,
        { passId: String(pending.passId), isActive: false },
        {
          $set: {
            status: pendingOrder && orderStatus(pendingOrder.status) === 'failed' ? 'payment_failed' : 'expired',
            updatedAt: now,
          },
          $inc: { version: 1 },
        },
        { new: true },
      );
    }

    const passId = this.newPassId(now);
    const periodStart = now;
    const periodEnd = addRidePassOneMonthIst(periodStart);
    const paymentId = deterministicRidePassPaymentId({
      companyId,
      customerId,
      passId,
      planId: plan.planId,
      amountPaise: plan.pricePaise,
      periodStart,
    });
    const orderResult = await this.gatewayService().createPassOrder({
      companyId,
      customerId,
      passId,
      planId: plan.planId,
      amountPaise: plan.pricePaise,
      receipt: `pass_${passId}`.slice(0, 40),
      idempotencyKey: `rides_pass:${companyId}:${customerId}:${passId}:${paymentId}`,
      notes: { paymentId, renewal: 'false' },
      env,
      now,
    });
    const order: Record<string, any> = {
      passId,
      paymentId,
      kind: 'pass',
      planId: plan.planId,
      planSnapshot: { ...plan },
      provider: orderResult.provider,
      providerOrderId: orderResult.providerOrderId,
      amountPaise: orderResult.amountPaise,
      currency: 'INR',
      status: 'pending',
      live: orderResult.live === true,
      devMode: orderResult.devMode === true,
      gatewayMode: orderResult.gatewayMode,
      disclosure: orderResult.disclosure,
      ...(orderResult.checkout ? { checkout: { ...orderResult.checkout } } : {}),
      periodStart: periodStart.toISOString(),
      periodEnd: periodEnd.toISOString(),
      renewal: false,
      autoRenew: input.autoRenew,
      createdAt: now.toISOString(),
    };
    const doc = {
      passId,
      companyId,
      customerId,
      planId: plan.planId,
      planSnapshot: { ...plan },
      pricePaise: plan.pricePaise,
      currency: 'INR',
      status: 'pending_payment',
      autoRenew: input.autoRenew,
      periodStart,
      periodEnd,
      isActive: false,
      order,
      receipts: [],
      createdBy: userId ?? customerId,
      version: 0,
      createdAt: now,
      updatedAt: now,
    };
    await createDoc(this.passes, doc);
    await this.writeAudit({
      companyId,
      actorId: userId ?? customerId,
      action: 'rides.pass.purchase_order_created',
      entity: 'rides.customerPass',
      entityId: passId,
      after: {
        passId,
        customerId,
        planId: plan.planId,
        paymentId,
        providerOrderId: orderResult.providerOrderId,
        provider: orderResult.provider,
        pricePaise: plan.pricePaise,
        periodStart: periodStart.toISOString(),
        periodEnd: periodEnd.toISOString(),
        autoRenew: input.autoRenew,
        live: orderResult.live === true,
        devMode: orderResult.devMode === true,
      },
    });
    return this.buildStatusDto(customer, { now, env });
  }

  /** Cancel auto-renew at period end (entitlement stays until periodEnd). */
  async cancel(
    customer: RideCustomerPrincipal,
    options: RidePassOptions = {},
  ): Promise<RidePassStatusDto> {
    const { companyId, customerId, userId } = this.customerIdentity(customer);
    const now = normalizeNow(options.now);
    const env = options.env ?? process.env;
    await this.entitlements.expireDuePass(companyId, customerId, now);
    const active = await findOneLean(this.passes, { companyId, customerId, isActive: true });
    if (!active) {
      throw new UnprocessableEntityException({
        code: 'RIDE_PASS_NOT_ACTIVE',
        message: 'No active WheelHouse Pass to cancel',
      });
    }
    if (
      clean(active.status).toLowerCase() === 'cancelled_at_period_end' &&
      active.autoRenew === false
    ) {
      return this.buildStatusDto(customer, { now, env });
    }
    const existingOrder =
      active.order && typeof active.order === 'object' ? { ...active.order } : {};
    if (orderStatus(existingOrder.status) === 'pending') {
      existingOrder.status = 'cancelled';
      existingOrder.cancelledAt = now.toISOString();
    }
    const updated = await findOneAndUpdateLean(
      this.passes,
      { passId: String(active.passId), version: Number(active.version ?? 0) },
      {
        $set: {
          status: 'cancelled_at_period_end',
          autoRenew: false,
          cancelledAt: now,
          order: existingOrder,
          updatedAt: now,
        },
        $inc: { version: 1 },
      },
      { new: true },
    );
    if (!updated) {
      throw new BadRequestException({
        code: 'RIDE_PASS_NOT_ACTIVE',
        message: 'Pass changed while cancelling; refresh and retry',
      });
    }
    await this.writeAudit({
      companyId,
      actorId: userId ?? customerId,
      action: 'rides.pass.cancelled_at_period_end',
      entity: 'rides.customerPass',
      entityId: String(active.passId),
      before: { status: String(active.status ?? ''), autoRenew: active.autoRenew !== false },
      after: {
        status: 'cancelled_at_period_end',
        autoRenew: false,
        periodEnd: iso(active.periodEnd) ?? null,
        pendingRenewalOrderCancelled: active.order?.status === 'pending',
      },
    });
    return this.buildStatusDto(customer, { now, env });
  }

  /** Resolve a pass row by passId / order paymentId / provider order id. */
  async findPassForWebhook(input: {
    passId?: string;
    paymentId?: string;
    providerOrderId?: string;
  }): Promise<any | null> {
    const passId = clean(input?.passId);
    if (passId) {
      const byId = await findOneLean(this.passes, { passId });
      if (byId) return byId;
    }
    const paymentId = clean(input?.paymentId);
    const providerOrderId = clean(input?.providerOrderId);
    const or: Record<string, any>[] = [];
    if (paymentId) or.push({ 'order.paymentId': paymentId });
    if (providerOrderId) or.push({ 'order.providerOrderId': providerOrderId });
    if (!or.length) return null;
    return findOneLean(this.passes, { $or: or });
  }

  private async ensureNoOtherActivePass(
    companyId: string,
    customerId: string,
    keepPassId: string,
    now: Date,
  ): Promise<void> {
    const active = await findOneLean(this.passes, { companyId, customerId, isActive: true });
    if (!active || clean(active.passId) === keepPassId) return;
    const end = asValidDate(active.periodEnd);
    await findOneAndUpdateLean(
      this.passes,
      { passId: String(active.passId), isActive: true },
      {
        $set: {
          isActive: false,
          status: end && end.getTime() > now.getTime() ? 'cancelled_at_period_end' : 'expired',
          updatedAt: now,
        },
        $inc: { version: 1 },
      },
      { new: true },
    );
  }

  /**
   * Verified payment webhook: activate purchase or extend active renewal.
   * Replays for the same paid order are idempotent (one receipt, one period
   * extension); mismatched amount/order fail closed without mutation.
   */
  async confirmPassPayment(input: {
    passId?: string;
    paymentId?: string;
    providerOrderId?: string;
    providerPaymentId?: string;
    amountPaise?: number;
    currency?: string;
    eventId?: string;
    actorId?: string;
    paidAt?: Date;
    now?: Date;
    env?: NodeJS.ProcessEnv;
  }): Promise<RidePassWebhookPassResult> {
    const now = normalizeNow(input?.now);
    const env = input?.env ?? process.env;
    const paidAt = asValidDate(input?.paidAt) ?? now;
    const pass = await this.findPassForWebhook({
      passId: input?.passId,
      paymentId: input?.paymentId,
      providerOrderId: input?.providerOrderId,
    });
    if (!pass) {
      return {
        status: 'deferred',
        reason: 'PASS_NOT_FOUND',
        ...(clean(input?.passId) ? { passId: clean(input.passId) } : {}),
      };
    }
    const passId = String(pass.passId);
    const companyId = String(pass.companyId);
    const customerId = String(pass.customerId);
    const order = pass.order && typeof pass.order === 'object' ? pass.order : {};
    const common = { passId, companyId, customerId };
    if (
      clean(input?.providerOrderId) &&
      clean(order.providerOrderId) &&
      clean(input.providerOrderId) !== clean(order.providerOrderId)
    ) {
      return {
        ...common,
        status: 'ignored',
        reason: 'PASS_ORDER_MISMATCH',
        result: { orderStatus: orderStatus(order.status) },
      };
    }
    if (orderStatus(order.status) === 'paid') {
      if (clean(pass.status).toLowerCase() === 'refunded') {
        return {
          ...common,
          status: 'ignored',
          reason: 'PASS_ALREADY_REFUNDED',
          result: { passStatus: 'refunded' },
        };
      }
      return {
        ...common,
        status: 'replayed',
        reason: 'PASS_PAYMENT_ALREADY_CONFIRMED',
        result: {
          replayed: true,
          active: Boolean(pass.isActive),
          status: clean(pass.status),
          periodStart: iso(pass.periodStart) ?? null,
          periodEnd: iso(pass.periodEnd) ?? null,
        },
      };
    }
    if (orderStatus(order.status) === 'cancelled') {
      return {
        ...common,
        status: 'ignored',
        reason: 'PASS_ORDER_CANCELLED',
        result: { orderStatus: 'cancelled' },
      };
    }
    const receivedAmount = Number(input?.amountPaise);
    const expectedAmount = Number(order.amountPaise ?? pass.pricePaise);
    if (!Number.isSafeInteger(receivedAmount) || receivedAmount <= 0) {
      throw new UnprocessableEntityException({
        code: 'RIDE_PAYMENT_AMOUNT_MISMATCH',
        reasonCode: 'PASS_AMOUNT_REQUIRED',
        message: 'Pass payment webhook requires a positive integer paise amount',
        passId,
      });
    }
    const currency = clean(input?.currency || 'INR').toUpperCase();
    if (currency !== 'INR') {
      throw new UnprocessableEntityException({
        code: 'RIDE_PAYMENT_AMOUNT_MISMATCH',
        reasonCode: 'PASS_CURRENCY_MISMATCH',
        message: 'Pass payment currency must be INR',
        passId,
        currency,
      });
    }
    if (!Number.isSafeInteger(expectedAmount) || receivedAmount !== expectedAmount) {
      throw new UnprocessableEntityException({
        code: 'RIDE_PAYMENT_AMOUNT_MISMATCH',
        reasonCode: 'PASS_AMOUNT_MISMATCH',
        message: `Pass payment amount ${receivedAmount} does not match the locked pass price ${expectedAmount}`,
        passId,
        expectedAmountPaise: expectedAmount,
        receivedAmountPaise: receivedAmount,
      });
    }
    const planSnapshot = normalizeRidePassPlanSnapshot(
      order.planSnapshot ?? pass.planSnapshot,
      env,
    );
    const planId = clean(order.planId) || planSnapshot.planId;
    const orderPeriodStart = asValidDate(order.periodStart) ?? now;
    const orderPeriodEnd =
      asValidDate(order.periodEnd) ?? addRidePassOneMonthIst(orderPeriodStart);
    const isRenewal = order.renewal === true;
    const receipt = buildRidePassReceipt({
      companyId,
      customerId,
      planId,
      amountPaise: expectedAmount,
      periodStart: orderPeriodStart,
      periodEnd: orderPeriodEnd,
      status: 'paid',
      paymentReference: clean(input?.providerPaymentId) || clean(order.paymentId),
      provider: clean(order.provider) || 'rides-payment-gateway',
      live: order.live === true,
      devMode: order.devMode === true,
      disclosure: clean(order.disclosure) || undefined,
      now: paidAt,
    }) as unknown as Record<string, any>;
    const existingReceipts = Array.isArray(pass.receipts) ? pass.receipts.map((r: any) => ({ ...r })) : [];
    if (!existingReceipts.some((r: any) => clean(r.receiptId) === clean(receipt.receiptId))) {
      existingReceipts.push(receipt);
    }
    const nextPeriodStart = isRenewal
      ? (asValidDate(pass.periodStart) ?? orderPeriodStart)
      : orderPeriodStart;
    const currentEnd = asValidDate(pass.periodEnd);
    const nextPeriodEnd = isRenewal
      ? currentEnd && orderPeriodEnd.getTime() <= currentEnd.getTime()
        ? addRidePassOneMonthIst(currentEnd)
        : orderPeriodEnd
      : orderPeriodEnd;
    const paidOrder: Record<string, any> = {
      ...order,
      status: 'paid',
      ...(clean(input?.providerPaymentId) ? { providerPaymentId: clean(input.providerPaymentId) } : {}),
      providerReference: clean(input?.providerPaymentId) || clean(order.paymentId),
      paidAt: paidAt.toISOString(),
      receiptId: receipt.receiptId,
    };
    await this.ensureNoOtherActivePass(companyId, customerId, passId, now);
    const updated = await findOneAndUpdateLean(
      this.passes,
      { passId, version: Number(pass.version ?? 0) },
      {
        $set: {
          status: 'active',
          isActive: true,
          autoRenew: order.autoRenew !== false,
          periodStart: nextPeriodStart,
          periodEnd: nextPeriodEnd,
          planId,
          planSnapshot: { ...planSnapshot },
          order: paidOrder,
          ...(clean(input?.providerPaymentId)
            ? { providerPaymentId: clean(input.providerPaymentId) }
            : {}),
          paymentReference: clean(input?.providerPaymentId) || clean(order.paymentId),
          paidAt,
          receipts: existingReceipts,
          updatedAt: now,
        },
        $unset: { failureReason: '', failedAt: '' },
        $inc: { version: 1 },
      },
      { new: true },
    );
    if (!updated) {
      const fresh = await findOneLean(this.passes, { passId });
      if (fresh?.order && orderStatus(fresh.order.status) === 'paid') {
        return {
          ...common,
          status: 'replayed',
          reason: 'PASS_PAYMENT_ALREADY_CONFIRMED',
          result: {
            replayed: true,
            active: Boolean(fresh.isActive),
            status: clean(fresh.status),
            periodEnd: iso(fresh.periodEnd) ?? null,
          },
        };
      }
      return { ...common, status: 'deferred', reason: 'PASS_CHANGED' };
    }
    await this.writeAudit({
      companyId,
      actorId: clean(input?.actorId) || 'payment_webhook',
      action: isRenewal ? 'rides.pass.renewed' : 'rides.pass.activated',
      entity: 'rides.customerPass',
      entityId: passId,
      before: {
        status: String(pass.status ?? ''),
        isActive: pass.isActive === true,
        periodEnd: iso(pass.periodEnd) ?? null,
      },
      after: {
        status: 'active',
        isActive: true,
        autoRenew: order.autoRenew !== false,
        periodStart: nextPeriodStart.toISOString(),
        periodEnd: nextPeriodEnd.toISOString(),
        amountPaise: expectedAmount,
        planId,
        provider: clean(order.provider),
        paymentReference: clean(input?.providerPaymentId) || clean(order.paymentId),
        receiptId: receipt.receiptId,
        renewal: isRenewal,
        live: order.live === true,
        devMode: order.devMode === true,
        eventId: clean(input?.eventId) || null,
      },
    });
    return {
      ...common,
      status: 'processed',
      result: {
        replayed: false,
        active: true,
        status: 'active',
        autoRenew: order.autoRenew !== false,
        periodStart: nextPeriodStart.toISOString(),
        periodEnd: nextPeriodEnd.toISOString(),
        receiptId: receipt.receiptId,
        renewal: isRenewal,
      },
    };
  }

  /** Verified payment failure webhook: mark pending order failed; keep active pass entitlement. */
  async recordPassPaymentFailure(input: {
    passId?: string;
    paymentId?: string;
    providerOrderId?: string;
    reason?: string;
    eventId?: string;
    actorId?: string;
    now?: Date;
    env?: NodeJS.ProcessEnv;
  }): Promise<RidePassWebhookPassResult> {
    const now = normalizeNow(input?.now);
    const pass = await this.findPassForWebhook({
      passId: input?.passId,
      paymentId: input?.paymentId,
      providerOrderId: input?.providerOrderId,
    });
    if (!pass) {
      return {
        status: 'deferred',
        reason: 'PASS_NOT_FOUND',
        ...(clean(input?.passId) ? { passId: clean(input.passId) } : {}),
      };
    }
    const passId = String(pass.passId);
    const companyId = String(pass.companyId);
    const customerId = String(pass.customerId);
    const common = { passId, companyId, customerId };
    const order = pass.order && typeof pass.order === 'object' ? { ...pass.order } : {};
    if (orderStatus(order.status) === 'paid') {
      return {
        ...common,
        status: 'ignored',
        reason: 'PASS_PAYMENT_ALREADY_CAPTURED',
        result: { status: clean(pass.status) },
      };
    }
    if (orderStatus(order.status) === 'cancelled') {
      return { ...common, status: 'ignored', reason: 'PASS_ORDER_CANCELLED' };
    }
    if (orderStatus(order.status) === 'failed') {
      return {
        ...common,
        status: 'replayed',
        reason: 'PASS_PAYMENT_ALREADY_FAILED',
        result: { orderStatus: 'failed' },
      };
    }
    const failureReason = clean(input?.reason).slice(0, 300) || 'PASS_PAYMENT_FAILED';
    const failedOrder: Record<string, any> = {
      ...order,
      status: 'failed',
      failureReason,
      failedAt: now.toISOString(),
    };
    const updated = await findOneAndUpdateLean(
      this.passes,
      { passId, version: Number(pass.version ?? 0) },
      {
        $set: {
          order: failedOrder,
          ...(pass.isActive === true ? {} : { status: 'payment_failed' }),
          failedAt: now,
          failureReason,
          updatedAt: now,
        },
        $inc: { version: 1 },
      },
      { new: true },
    );
    if (!updated) {
      return { ...common, status: 'deferred', reason: 'PASS_CHANGED' };
    }
    await this.writeAudit({
      companyId,
      actorId: clean(input?.actorId) || 'payment_webhook',
      action: 'rides.pass.payment_failed',
      entity: 'rides.customerPass',
      entityId: passId,
      after: {
        orderStatus: 'failed',
        failureReason,
        renewal: order.renewal === true,
        activePassUnchanged: pass.isActive === true,
        status: updated.status,
        eventId: clean(input?.eventId) || null,
      },
    });
    return {
      ...common,
      status: 'processed',
      result: {
        orderStatus: 'failed',
        activePassUnchanged: pass.isActive === true,
        status: String(updated.status ?? ''),
      },
    };
  }

  /**
   * Verified refund/chargeback webhook: revoke the pass (isActive=false),
   * mark the latest receipt refunded and free the active-pass slot.
   */
  async recordPassPaymentRefund(input: {
    passId?: string;
    paymentId?: string;
    providerOrderId?: string;
    refundId?: string;
    amountPaise?: number;
    providerPaymentId?: string;
    providerStatus?: string;
    eventId?: string;
    actorId?: string;
    now?: Date;
    env?: NodeJS.ProcessEnv;
  }): Promise<RidePassWebhookPassResult> {
    const now = normalizeNow(input?.now);
    const pass = await this.findPassForWebhook({
      passId: input?.passId,
      paymentId: input?.paymentId,
      providerOrderId: input?.providerOrderId,
    });
    if (!pass) {
      return {
        status: 'deferred',
        reason: 'PASS_NOT_FOUND',
        ...(clean(input?.passId) ? { passId: clean(input.passId) } : {}),
      };
    }
    const passId = String(pass.passId);
    const companyId = String(pass.companyId);
    const customerId = String(pass.customerId);
    const common = { passId, companyId, customerId };
    const refundId = clean(input?.refundId) || `rfnd_${passId}`;
    if (clean(pass.status).toLowerCase() === 'refunded') {
      if (!clean(pass.refundId) || clean(pass.refundId) === refundId) {
        return {
          ...common,
          status: 'replayed',
          reason: 'PASS_ALREADY_REFUNDED',
          result: { passStatus: 'refunded', refundId: clean(pass.refundId) || refundId },
        };
      }
      return { ...common, status: 'ignored', reason: 'PASS_ALREADY_REFUNDED' };
    }
    const order = pass.order && typeof pass.order === 'object' ? pass.order : {};
    const receipts = Array.isArray(pass.receipts) ? pass.receipts : [];
    if (orderStatus(order.status) !== 'paid' && receipts.length === 0) {
      return { ...common, status: 'deferred', reason: 'PASS_PAYMENT_NOT_CAPTURED' };
    }
    const amount = Number(input?.amountPaise);
    const refundedPaise =
      Number.isSafeInteger(amount) && amount > 0
        ? amount
        : Math.max(0, Math.trunc(Number(order.amountPaise ?? pass.pricePaise) || 0));
    const updatedReceipts = receipts.map((receipt: any, index: number) => {
      if (index !== receipts.length - 1) return { ...receipt };
      return { ...receipt, status: 'refunded' };
    });
    const updated = await findOneAndUpdateLean(
      this.passes,
      { passId, version: Number(pass.version ?? 0) },
      {
        $set: {
          status: 'refunded',
          isActive: false,
          autoRenew: false,
          refundId,
          refundedPaise,
          refundStatus: clean(input?.providerStatus) || 'refunded',
          refundedAt: now,
          receipts: updatedReceipts,
          updatedAt: now,
        },
        $inc: { version: 1 },
      },
      { new: true },
    );
    if (!updated) {
      return { ...common, status: 'deferred', reason: 'PASS_CHANGED' };
    }
    await this.writeAudit({
      companyId,
      actorId: clean(input?.actorId) || 'payment_webhook',
      action: 'rides.pass.refunded',
      entity: 'rides.customerPass',
      entityId: passId,
      before: {
        status: String(pass.status ?? ''),
        isActive: pass.isActive === true,
      },
      after: {
        status: 'refunded',
        isActive: false,
        autoRenew: false,
        refundId,
        refundedPaise,
        refundStatus: clean(input?.providerStatus) || 'refunded',
        receiptId: receipts.length ? clean(receipts[receipts.length - 1]?.receiptId) || null : null,
        eventId: clean(input?.eventId) || null,
      },
    });
    return {
      ...common,
      status: 'processed',
      result: {
        passStatus: 'refunded',
        active: false,
        refundId,
        refundedPaise,
        receiptStatus: 'refunded',
      },
    };
  }
}
