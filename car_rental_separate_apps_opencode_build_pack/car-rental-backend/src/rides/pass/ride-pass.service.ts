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
import { RidePassEntitlementService } from './ride-pass-entitlement.service';
import { NotificationDispatchService } from '../../push/notification-dispatch.service';
import { dispatchNotificationBestEffort } from '../../push/notification-dispatch.helper';
import {
  addRidePassDaysIst,
  buildRidePassAutopayView,
  buildRidePassDiscountMath,
  buildRidePassTrialView,
  computeRidePassAutopayGraceUntil,
  computeRidePassAutopayRetryAt,
  deterministicRidePassAutopayId,
  deterministicRidePassTrialId,
  normalizeRidePassPlanChoice,
  resolveRidePassAutopayConfig,
  resolveRidePassTrialConfig,
} from './ride-pass-autopay.rules';
import {
  addRidePassOneMonthIst,
  deterministicRidePassPaymentId,
  normalizeRidePassPlanSnapshot,
  normalizeRidePassSubscribeInput,
  resolveRidePassPlanConfig,
  resolveRidePassPublicStatus,
  type RidePassPlanConfig,
} from './ride-pass.rules';
import { CustomerPass, type CustomerPassDocument } from './schemas/customer-pass.schema';
import {
  CustomerPassAutopay,
  type CustomerPassAutopayDocument,
} from './schemas/customer-pass-autopay.schema';
import {
  CustomerPassTrial,
  type CustomerPassTrialDocument,
} from './schemas/customer-pass-trial.schema';

/**
 * Kwiqdo Pass product service (Phase 6.1).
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
    @Optional()
    @InjectModel(CustomerPassTrial.name)
    private readonly trials?: Model<CustomerPassTrialDocument>,
    @Optional()
    @InjectModel(CustomerPassAutopay.name)
    private readonly autopays?: Model<CustomerPassAutopayDocument>,
    @Optional() private readonly notifications?: NotificationDispatchService,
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
    const trialConfig = resolveRidePassTrialConfig(env);
    const autopayConfig = resolveRidePassAutopayConfig(env);
    const trialRowRaw = this.trials
      ? await findOneLean(this.trials, { companyId, customerId })
      : null;
    const trialRow = this.trials
      ? await this.syncTrialRow(companyId, customerId, trialRowRaw, now)
      : null;
    const trialView = buildRidePassTrialView({
      trial: trialRow,
      hasActivePass: Boolean(snapshot.active),
      now,
      config: trialConfig,
    });
    const autopayRow = this.autopays
      ? await this.findPreferredAutopay(companyId, customerId)
      : null;
    const autopayView = buildRidePassAutopayView({
      autopay: autopayRow,
      planId: plan.planId,
      amountPaise: plan.pricePaise,
      config: autopayConfig,
    });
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
    const passEnabled = isRideFeatureEnabled(RIDES_FEATURE_FLAGS.pass, env);
    return {
      enabled: passEnabled,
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
      trial: (passEnabled ? trialView : { ...trialView, eligible: false }) as any,
      autopay: autopayView as any,
      discountMath: buildRidePassDiscountMath() as any,
      disclosures: {
        trial: trialConfig.disclosure,
        autopay: autopayConfig.disclosure,
      },
    };
  }

  // -------------------------------------------------------------------------
  // P1.5 helpers: trial lifecycle + autopay views
  // -------------------------------------------------------------------------

  private async syncTrialRow(
    companyId: string,
    customerId: string,
    trialRow: any | null,
    now: Date,
  ): Promise<any | null> {
    if (!trialRow || !this.trials) return trialRow ?? null;
    const status = clean(trialRow.status).toLowerCase();
    if (status !== 'active') return trialRow;
    const passRow = await findOneLean(this.passes, {
      companyId,
      customerId,
      passId: clean(trialRow.passId),
    });
    if (!passRow) return trialRow;
    const passStatus = clean(passRow.status).toLowerCase();
    let nextStatus: string | null = null;
    if (passStatus === 'refunded') nextStatus = 'refunded';
    else if (passStatus !== 'active') nextStatus = 'expired';
    else {
      const state = resolveRidePassPublicStatus(passRow, now);
      if (!state.active) nextStatus = 'expired';
    }
    if (!nextStatus) return trialRow;
    const updated = await findOneAndUpdateLean(
      this.trials,
      { trialId: String(trialRow.trialId), version: Number(trialRow.version ?? 0) },
      {
        $set: {
          status: nextStatus,
          ...(nextStatus === 'refunded' ? { refundedAt: now } : { expiredAt: now }),
          updatedAt: now,
        },
        $inc: { version: 1 },
      },
      { new: true },
    );
    return updated ?? { ...trialRow, status: nextStatus };
  }

  private async findPreferredAutopay(
    companyId: string,
    customerId: string,
  ): Promise<any | null> {
    if (!this.autopays) return null;
    const live = await findOneLean(this.autopays, { companyId, customerId, isLive: true });
    if (live) return live;
    const latest = await findManyLean(
      this.autopays,
      { companyId, customerId },
      undefined,
      { sort: { createdAt: -1 }, limit: 1 },
    );
    return latest[0] ?? null;
  }

  private async findAutopayForWebhook(input: {
    autopayId?: string;
    providerSubscriptionId?: string;
  }): Promise<any | null> {
    if (!this.autopays) return null;
    const or: Record<string, any>[] = [];
    const autopayId = clean(input?.autopayId);
    const providerSubscriptionId = clean(input?.providerSubscriptionId);
    if (autopayId) or.push({ autopayId });
    if (providerSubscriptionId) or.push({ providerSubscriptionId });
    if (!or.length) return null;
    return findOneLean(this.autopays, { $or: or });
  }

  private async findTrialByPassId(companyId: string, passId: string): Promise<any | null> {
    if (!this.trials) return null;
    const cleanPassId = clean(passId);
    if (!cleanPassId) return null;
    return findOneLean(this.trials, { companyId, passId: cleanPassId });
  }

  private async findTrialByCustomer(companyId: string, customerId: string): Promise<any | null> {
    if (!this.trials) return null;
    return findOneLean(this.trials, { companyId, customerId });
  }

  /** Mark a trial activated (verified capture or free trial) / converted on renewal. */
  private async syncTrialOnPassActivation(input: {
    companyId: string;
    customerId: string;
    passId: string;
    order: Record<string, any>;
    isRenewal: boolean;
    now: Date;
  }): Promise<void> {
    if (!this.trials) return;
    const { companyId, customerId, passId, order, isRenewal, now } = input;
    const trialRow = await this.findTrialByPassId(companyId, passId);
    if (!trialRow) return;
    const status = clean(trialRow.status).toLowerCase();
    if (isRenewal) {
      if (status === 'active') {
        const updated = await findOneAndUpdateLean(
          this.trials,
          { trialId: String(trialRow.trialId), version: Number(trialRow.version ?? 0), status: 'active' },
          {
            $set: {
              status: 'converted',
              convertedAt: now,
              convertedPassId: passId,
              updatedAt: now,
            },
            $inc: { version: 1 },
          },
          { new: true },
        );
        if (updated) {
          await this.writeAudit({
            companyId,
            actorId: 'payment_webhook',
            action: 'rides.pass.trial_converted',
            entity: 'rides.customerPassTrial',
            entityId: String(trialRow.trialId),
            before: { status },
            after: { status: 'converted', passId, convertedPassId: passId },
          });
        }
      }
      return;
    }
    if (status !== 'pending_payment') return;
    const updated = await findOneAndUpdateLean(
      this.trials,
      { trialId: String(trialRow.trialId), version: Number(trialRow.version ?? 0) },
      {
        $set: {
          status: 'active',
          activatedAt: now,
          updatedAt: now,
        },
        $inc: { version: 1 },
      },
      { new: true },
    );
    if (updated) {
      await this.writeAudit({
        companyId,
        actorId: clean(order?.kind === 'trial' && order?.provider === 'trial_free' ? 'trial_free' : 'payment_webhook'),
        action: 'rides.pass.trial_activated',
        entity: 'rides.customerPassTrial',
        entityId: String(trialRow.trialId),
        before: { status },
        after: {
          status: 'active',
          passId,
          pricePaise: Math.max(0, Math.trunc(Number(order?.amountPaise ?? trialRow.pricePaise) || 0)),
          periodEnd: iso(trialRow.periodEnd) ?? null,
        },
      });
    }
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
        message: 'Kwiqdo Pass purchase is disabled by feature flag RIDES_PASS_ENABLED',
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

  private assertAutopayFlag(env: NodeJS.ProcessEnv): void {
    this.assertPassFlags(env);
    if (!isRideFeatureEnabled(RIDES_FEATURE_FLAGS.passAutopay, env)) {
      throw new ServiceUnavailableException({
        code: 'RIDES_DISABLED',
        flag: RIDES_FEATURE_FLAGS.passAutopay,
        message: 'Kwiqdo Pass autopay is disabled by feature flag RIDES_PASS_AUTOPAY_ENABLED',
      });
    }
  }

  private async subscribeTrial(
    customer: RideCustomerPrincipal,
    input: { autoConvert: boolean; paymentOrderId?: string },
    options: RidePassOptions,
  ): Promise<RidePassStatusDto> {
    const { companyId, customerId, userId } = this.customerIdentity(customer);
    const now = normalizeNow(options.now);
    const env = options.env ?? process.env;
    this.assertPassFlags(env);
    if (!this.trials) {
      throw new ServiceUnavailableException({
        code: 'RIDE_PASS_TRIAL_UNAVAILABLE',
        message: 'Pass trial storage is not configured',
      });
    }
    const plan = resolveRidePassPlanConfig(env);
    const trialConfig = resolveRidePassTrialConfig(env);
    await this.entitlements.expireDuePass(companyId, customerId, now);
    const active = await findOneLean(this.passes, { companyId, customerId, isActive: true });
    const existingTrial = await findOneLean(this.trials, { companyId, customerId });
    if (existingTrial) {
      const status = clean(existingTrial.status).toLowerCase();
      const trialPass = await findOneLean(this.passes, {
        companyId,
        customerId,
        passId: clean(existingTrial.passId),
      });
      const order =
        trialPass?.order && typeof trialPass.order === 'object' ? trialPass.order : null;
      if (
        status === 'pending_payment' &&
        trialPass &&
        order &&
        orderStatus(order.status) === 'pending' &&
        clean(order.providerOrderId)
      ) {
        // Idempotent retry of the same pending trial claim.
        return this.buildStatusDto(customer, { now, env });
      }
      if (status === 'active' && active && clean(active.passId) === clean(existingTrial.passId)) {
        return this.buildStatusDto(customer, { now, env });
      }
      throw new UnprocessableEntityException({
        code: 'RIDE_PASS_TRIAL_NOT_ELIGIBLE',
        reasonCode: 'TRIAL_ALREADY_CLAIMED',
        message: 'The one-time Kwiqdo Pass trial has already been claimed for this customer',
      });
    }
    if (active) {
      throw new UnprocessableEntityException({
        code: 'RIDE_PASS_TRIAL_NOT_ELIGIBLE',
        reasonCode: 'ACTIVE_PASS_EXISTS',
        message: 'A trial cannot be claimed while a Kwiqdo Pass is already active',
      });
    }
    const passId = this.newPassId(now);
    const trialId = deterministicRidePassTrialId(companyId, customerId);
    const periodStart = now;
    const periodEnd = addRidePassDaysIst(periodStart, trialConfig.trialDays);
    const trialPricePaise = trialConfig.pricePaise;
    const paymentId = deterministicRidePassPaymentId({
      companyId,
      customerId,
      passId,
      planId: plan.planId,
      amountPaise: trialPricePaise,
      periodStart,
    });
    let orderResult: Awaited<ReturnType<RidesPaymentProviderService['createPassOrder']>> | null =
      null;
    if (trialPricePaise > 0) {
      orderResult = await this.gatewayService().createPassOrder({
        companyId,
        customerId,
        passId,
        planId: plan.planId,
        amountPaise: trialPricePaise,
        receipt: `trial_${passId}`.slice(0, 40),
        idempotencyKey: `rides_pass_trial:${companyId}:${customerId}:${passId}:${paymentId}`,
        notes: { paymentId, renewal: 'false', plan: 'trial' },
        env,
        now,
      });
    }
    const order: Record<string, any> = trialPricePaise > 0
      ? {
          passId,
          paymentId,
          kind: 'trial',
          planId: plan.planId,
          planSnapshot: { ...plan },
          provider: orderResult!.provider,
          providerOrderId: orderResult!.providerOrderId,
          amountPaise: orderResult!.amountPaise,
          currency: 'INR',
          status: 'pending',
          live: orderResult!.live === true,
          devMode: orderResult!.devMode === true,
          gatewayMode: orderResult!.gatewayMode,
          disclosure: orderResult!.disclosure,
          ...(orderResult!.checkout ? { checkout: { ...orderResult!.checkout } } : {}),
          periodStart: periodStart.toISOString(),
          periodEnd: periodEnd.toISOString(),
          renewal: false,
          autoRenew: false,
          trial: true,
          trialDays: trialConfig.trialDays,
          autoConvert: input.autoConvert,
          createdAt: now.toISOString(),
        }
      : {
          passId,
          paymentId,
          kind: 'trial',
          planId: plan.planId,
          planSnapshot: { ...plan },
          provider: 'trial_free',
          providerOrderId: `trial_free_${passId}`,
          amountPaise: 0,
          currency: 'INR',
          status: 'paid',
          live: false,
          devMode: true,
          gatewayMode: 'dev',
          disclosure: resolveRidePassTrialConfig(env).disclosure,
          periodStart: periodStart.toISOString(),
          periodEnd: periodEnd.toISOString(),
          renewal: false,
          autoRenew: false,
          trial: true,
          trialDays: trialConfig.trialDays,
          autoConvert: input.autoConvert,
          createdAt: now.toISOString(),
          paidAt: now.toISOString(),
          freeTrial: true,
        };
    const freeTrial = trialPricePaise === 0;
    const passDoc = {
      passId,
      companyId,
      customerId,
      planId: plan.planId,
      planSnapshot: { ...plan },
      pricePaise: trialPricePaise,
      currency: 'INR',
      status: freeTrial ? 'active' : 'pending_payment',
      autoRenew: false,
      periodStart,
      periodEnd,
      isActive: freeTrial,
      order,
      ...(freeTrial
        ? { paymentReference: `trial_free_${passId}`, paidAt: now }
        : {}),
      receipts: [],
      createdBy: userId ?? customerId,
      version: 0,
      createdAt: now,
      updatedAt: now,
    };
    await createDoc(this.passes, passDoc);
    await createDoc(this.trials, {
      trialId,
      companyId,
      customerId,
      passId,
      planId: plan.planId,
      pricePaise: trialPricePaise,
      trialDays: trialConfig.trialDays,
      autoConvert: input.autoConvert,
      status: freeTrial ? 'active' : 'pending_payment',
      periodStart,
      periodEnd,
      ...(freeTrial ? { activatedAt: now } : {}),
      createdBy: userId ?? customerId,
      version: 0,
      createdAt: now,
      updatedAt: now,
    });
    await this.writeAudit({
      companyId,
      actorId: userId ?? customerId,
      action: freeTrial ? 'rides.pass.trial_activated' : 'rides.pass.trial_claim_started',
      entity: 'rides.customerPassTrial',
      entityId: trialId,
      after: {
        trialId,
        passId,
        customerId,
        planId: plan.planId,
        pricePaise: trialPricePaise,
        trialDays: trialConfig.trialDays,
        autoConvert: input.autoConvert,
        freeTrial,
        paymentId,
        providerOrderId: order.providerOrderId,
        provider: order.provider,
        periodStart: periodStart.toISOString(),
        periodEnd: periodEnd.toISOString(),
      },
    });
    return this.buildStatusDto(customer, { now, env });
  }

  /** GET /portal/pass/autopay — mandate status, disclosure and verified charge history. */
  async getAutopayStatus(
    customer: RideCustomerPrincipal,
    options: RidePassOptions = {},
  ): Promise<Record<string, any>> {
    const { companyId, customerId } = this.customerIdentity(customer);
    const now = normalizeNow(options.now);
    const env = options.env ?? process.env;
    await this.entitlements.expireDuePass(companyId, customerId, now);
    const plan = resolveRidePassPlanConfig(env);
    const row = await this.findPreferredAutopay(companyId, customerId);
    return buildRidePassAutopayView({
      autopay: row,
      planId: plan.planId,
      amountPaise: plan.pricePaise,
      config: resolveRidePassAutopayConfig(env),
    }) as unknown as Record<string, any>;
  }

  /**
   * POST /portal/pass/autopay/start — create a UPI autopay mandate/subscription
   * pending customer authorization. Activation happens only on a verified
   * webhook; no charge happens here.
   */
  async startAutopay(
    customer: RideCustomerPrincipal,
    options: RidePassOptions = {},
  ): Promise<Record<string, any>> {
    const { companyId, customerId, userId } = this.customerIdentity(customer);
    const now = normalizeNow(options.now);
    const env = options.env ?? process.env;
    this.assertAutopayFlag(env);
    if (!this.autopays) {
      throw new ServiceUnavailableException({
        code: 'RIDE_PASS_AUTOPAY_UNAVAILABLE',
        message: 'Pass autopay storage is not configured',
      });
    }
    const plan = resolveRidePassPlanConfig(env);
    const autopayConfig = resolveRidePassAutopayConfig(env);
    await this.entitlements.expireDuePass(companyId, customerId, now);
    const existingLive = await findOneLean(this.autopays, {
      companyId,
      customerId,
      isLive: true,
    });
    if (existingLive) {
      const existingStatus = clean(existingLive.status).toLowerCase();
      if (existingStatus === 'pending_authorization' || existingStatus === 'active') {
        return buildRidePassAutopayView({
          autopay: existingLive,
          planId: plan.planId,
          amountPaise: plan.pricePaise,
          config: autopayConfig,
        }) as unknown as Record<string, any>;
      }
    }
    const previousRows = await findManyLean(
      this.autopays,
      { companyId, customerId },
      undefined,
      { limit: 200 },
    );
    const autopayId = deterministicRidePassAutopayId({
      companyId,
      customerId,
      sequence: previousRows.length,
    });
    const mandate = await this.gatewayService().createPassAutopayMandate({
      companyId,
      customerId,
      autopayId,
      planId: plan.planId,
      planName: plan.planName,
      amountPaise: plan.pricePaise,
      maxCycles: autopayConfig.maxCycles,
      idempotencyKey: `rides_pass_autopay:${companyId}:${customerId}:${autopayId}`,
      notes: { paymentId: autopayId },
      env,
      now,
    });
    if (mandate.amountPaise !== plan.pricePaise) {
      throw new BadRequestException({
        code: 'RIDE_PASS_NOT_ACTIVE',
        reasonCode: 'AUTOPAY_AMOUNT_MISMATCH',
        message: 'Provider mandate amount does not match the locked pass price',
      });
    }
    const doc = {
      autopayId,
      companyId,
      customerId,
      status: 'pending_authorization',
      isLive: true,
      provider: mandate.provider,
      providerSubscriptionId: mandate.providerSubscriptionId,
      planId: plan.planId,
      planSnapshot: { ...plan },
      amountPaise: mandate.amountPaise,
      currency: 'INR',
      maxCycles: autopayConfig.maxCycles,
      cancelAtPeriodEnd: false,
      authorization: mandate.authorization ?? {},
      live: mandate.live === true,
      devMode: mandate.devMode === true,
      startedAt: now,
      consecutiveFailures: 0,
      charges: [],
      createdBy: userId ?? customerId,
      version: 0,
      createdAt: now,
      updatedAt: now,
    };
    await createDoc(this.autopays, doc);
    await this.writeAudit({
      companyId,
      actorId: userId ?? customerId,
      action: 'rides.pass.autopay_started',
      entity: 'rides.customerPassAutopay',
      entityId: autopayId,
      after: {
        autopayId,
        customerId,
        planId: plan.planId,
        amountPaise: mandate.amountPaise,
        maxCycles: autopayConfig.maxCycles,
        provider: mandate.provider,
        providerSubscriptionId: mandate.providerSubscriptionId,
        live: mandate.live === true,
        devMode: mandate.devMode === true,
      },
    });
    return buildRidePassAutopayView({
      autopay: doc,
      planId: plan.planId,
      amountPaise: plan.pricePaise,
      config: autopayConfig,
    }) as unknown as Record<string, any>;
  }

  /** Best-effort local + provider cancel-at-period-end for a live autopay mandate. */
  private async stopLiveAutopay(
    companyId: string,
    customerId: string,
    now: Date,
    env: NodeJS.ProcessEnv,
    actorId: string,
    reasonAction: string,
  ): Promise<void> {
    if (!this.autopays) return;
    const live = await findOneLean(this.autopays, { companyId, customerId, isLive: true });
    if (!live) return;
    let providerCancel: Record<string, any> = { ok: false, status: 'skipped' };
    try {
      providerCancel = await this.gatewayService().cancelPassAutopayMandate({
        providerSubscriptionId: String(live.providerSubscriptionId ?? ''),
        autopayId: String(live.autopayId ?? ''),
        cancelAtCycleEnd: true,
        env,
      });
    } catch {
      providerCancel = { ok: false, status: 'provider_error' };
    }
    await findOneAndUpdateLean(
      this.autopays,
      { autopayId: String(live.autopayId), version: Number(live.version ?? 0) },
      {
        $set: {
          status: 'cancel_at_period_end',
          cancelAtPeriodEnd: true,
          isLive: false,
          cancelledAt: now,
          updatedAt: now,
        },
        $unset: { nextRetryAt: '', nextChargeAt: '' },
        $inc: { version: 1 },
      },
      { new: true },
    );
    await this.writeAudit({
      companyId,
      actorId,
      action: reasonAction,
      entity: 'rides.customerPassAutopay',
      entityId: String(live.autopayId),
      before: { status: String(live.status ?? ''), isLive: live.isLive === true },
      after: {
        status: 'cancel_at_period_end',
        cancelAtPeriodEnd: true,
        isLive: false,
        providerCancel,
      },
    });
  }

  /**
   * POST /portal/pass/autopay/cancel — stop future charges; benefits remain
   * until the current period end (pass row moves to cancelled_at_period_end).
   */
  async cancelAutopay(
    customer: RideCustomerPrincipal,
    options: RidePassOptions = {},
  ): Promise<Record<string, any>> {
    const { companyId, customerId, userId } = this.customerIdentity(customer);
    const now = normalizeNow(options.now);
    const env = options.env ?? process.env;
    if (!this.autopays) {
      throw new UnprocessableEntityException({
        code: 'RIDE_PASS_NOT_ACTIVE',
        reasonCode: 'AUTOPAY_NOT_ACTIVE',
        message: 'No Kwiqdo Pass autopay mandate to cancel',
      });
    }
    const live = await findOneLean(this.autopays, { companyId, customerId, isLive: true });
    if (!live) {
      const latestRows = await findManyLean(
        this.autopays,
        { companyId, customerId },
        undefined,
        { sort: { createdAt: -1 }, limit: 1 },
      );
      const latest = latestRows[0];
      if (latest && (latest.cancelAtPeriodEnd === true || clean(latest.status).toLowerCase() === 'cancel_at_period_end')) {
        return buildRidePassAutopayView({
          autopay: latest,
          planId: resolveRidePassPlanConfig(env).planId,
          amountPaise: resolveRidePassPlanConfig(env).pricePaise,
          config: resolveRidePassAutopayConfig(env),
        }) as unknown as Record<string, any>;
      }
      throw new UnprocessableEntityException({
        code: 'RIDE_PASS_NOT_ACTIVE',
        reasonCode: 'AUTOPAY_NOT_ACTIVE',
        message: 'No live Kwiqdo Pass autopay mandate to cancel',
      });
    }
    await this.stopLiveAutopay(
      companyId,
      customerId,
      now,
      env,
      userId ?? customerId,
      'rides.pass.autopay_cancelled',
    );
    // Keep entitlement until period end, matching POST /portal/pass/cancel.
    const activePass = await findOneLean(this.passes, { companyId, customerId, isActive: true });
    if (activePass && clean(activePass.status).toLowerCase() === 'active') {
      const existingOrder =
        activePass.order && typeof activePass.order === 'object' ? { ...activePass.order } : {};
      if (orderStatus(existingOrder.status) === 'pending') {
        existingOrder.status = 'cancelled';
        existingOrder.cancelledAt = now.toISOString();
      }
      await findOneAndUpdateLean(
        this.passes,
        { passId: String(activePass.passId), version: Number(activePass.version ?? 0) },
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
      await this.writeAudit({
        companyId,
        actorId: userId ?? customerId,
        action: 'rides.pass.cancelled_at_period_end',
        entity: 'rides.customerPass',
        entityId: String(activePass.passId),
        before: { status: String(activePass.status ?? ''), autoRenew: activePass.autoRenew !== false },
        after: {
          status: 'cancelled_at_period_end',
          autoRenew: false,
          periodEnd: iso(activePass.periodEnd) ?? null,
          source: 'autopay_cancel',
        },
      });
    }
    const updated = await findOneLean(this.autopays, { autopayId: String(live.autopayId) });
    const plan = resolveRidePassPlanConfig(env);
    return buildRidePassAutopayView({
      autopay: updated ?? { ...live, status: 'cancel_at_period_end', cancelAtPeriodEnd: true, isLive: false, cancelledAt: now },
      planId: plan.planId,
      amountPaise: plan.pricePaise,
      config: resolveRidePassAutopayConfig(env),
    }) as unknown as Record<string, any>;
  }

  /**
   * Verified provider webhook handling for Pass autopay: activation,
   * renewal/charge, failure retry+grace, cancel, revoke. Activation and
   * charges ONLY happen here from verified webhook facts.
   */
  async handleAutopayWebhook(input: {
    eventKind: string;
    autopayId?: string;
    providerSubscriptionId?: string;
    providerPaymentId?: string;
    amountPaise?: number;
    currency?: string;
    failureReason?: string;
    eventId?: string;
    actorId?: string;
    now?: Date;
    env?: NodeJS.ProcessEnv;
  }): Promise<RidePassWebhookPassResult> {
    const now = normalizeNow(input?.now);
    const env = input?.env ?? process.env;
    const autopay = await this.findAutopayForWebhook({
      autopayId: input?.autopayId,
      providerSubscriptionId: input?.providerSubscriptionId,
    });
    if (!autopay) {
      return { status: 'deferred', reason: 'AUTOPAY_NOT_FOUND' };
    }
    const autopayId = String(autopay.autopayId);
    const companyId = String(autopay.companyId);
    const customerId = String(autopay.customerId);
    const common = { companyId };
    const kind = clean(input?.eventKind).toLowerCase();
    const status = clean(autopay.status).toLowerCase();
    const eventId = clean(input?.eventId);
    const actor = clean(input?.actorId) || 'payment_webhook';

    if (kind === 'autopay_authorized') {
      if (status === 'active') {
        return {
          ...common,
          status: 'replayed',
          reason: 'AUTOPAY_ALREADY_ACTIVE',
          result: { autopayId, status: 'active', replayed: true },
        };
      }
      if (['cancelled', 'revoked', 'failed', 'cancel_at_period_end'].includes(status)) {
        return {
          ...common,
          status: 'ignored',
          reason: 'AUTOPAY_NOT_ACTIVE',
          result: { autopayId, status },
        };
      }
      const updated = await findOneAndUpdateLean(
        this.autopays!,
        { autopayId, version: Number(autopay.version ?? 0) },
        {
          $set: {
            status: 'active',
            isLive: true,
            authorizedAt: now,
            updatedAt: now,
          },
          $inc: { version: 1 },
        },
        { new: true },
      );
      if (!updated) return { ...common, status: 'deferred', reason: 'AUTOPAY_CHANGED' };
      await this.writeAudit({
        companyId,
        actorId: actor,
        action: 'rides.pass.autopay_activated',
        entity: 'rides.customerPassAutopay',
        entityId: autopayId,
        before: { status },
        after: { status: 'active', providerSubscriptionId: autopay.providerSubscriptionId, eventId: eventId || null },
      });
      return {
        ...common,
        status: 'processed',
        result: { autopayId, status: 'active', active: true },
      };
    }

    if (kind === 'autopay_charged') {
      if (status === 'pending_authorization') {
        return { ...common, status: 'deferred', reason: 'AUTOPAY_NOT_AUTHORIZED' };
      }
      if (['cancelled', 'revoked', 'failed', 'cancel_at_period_end'].includes(status)) {
        return {
          ...common,
          status: 'ignored',
          reason: 'AUTOPAY_CANCELLED',
          result: { autopayId, status },
        };
      }
      const currency = clean(input?.currency || 'INR').toUpperCase();
      if (currency !== 'INR') {
        throw new UnprocessableEntityException({
          code: 'RIDE_PAYMENT_AMOUNT_MISMATCH',
          reasonCode: 'AUTOPAY_CURRENCY_MISMATCH',
          message: 'Autopay charge currency must be INR',
          autopayId,
          currency,
        });
      }
      const expectedAmount = Math.max(0, Math.trunc(Number(autopay.amountPaise) || 0));
      const receivedAmount = Number(input?.amountPaise);
      if (!Number.isSafeInteger(receivedAmount) || receivedAmount <= 0) {
        throw new UnprocessableEntityException({
          code: 'RIDE_PAYMENT_AMOUNT_MISMATCH',
          reasonCode: 'AUTOPAY_AMOUNT_REQUIRED',
          message: 'Autopay charge webhook requires a positive integer paise amount',
          autopayId,
        });
      }
      if (!Number.isSafeInteger(expectedAmount) || receivedAmount !== expectedAmount) {
        throw new UnprocessableEntityException({
          code: 'RIDE_PAYMENT_AMOUNT_MISMATCH',
          reasonCode: 'AUTOPAY_AMOUNT_MISMATCH',
          message: `Autopay charge ${receivedAmount} does not match the locked pass price ${expectedAmount}`,
          autopayId,
          expectedAmountPaise: expectedAmount,
          receivedAmountPaise: receivedAmount,
        });
      }
      const providerPaymentId =
        clean(input?.providerPaymentId) ||
        clean(input?.eventId) ||
        `autopay_${autopayId}_${now.getTime()}`;
      const charges = Array.isArray(autopay.charges) ? autopay.charges.map((c: any) => ({ ...c })) : [];
      const replay = charges.find(
        (charge: any) =>
          (clean(charge.providerPaymentId) && clean(charge.providerPaymentId) === providerPaymentId) ||
          (eventId && clean(charge.eventId) === eventId),
      );
      if (replay) {
        return {
          ...common,
          status: 'replayed',
          reason: 'AUTOPAY_CHARGE_REPLAYED',
          result: {
            autopayId,
            passId: clean(replay.passId) || undefined,
            receiptId: clean(replay.receiptId) || undefined,
            replayed: true,
          },
        };
      }
      const planSnapshot = normalizeRidePassPlanSnapshot(autopay.planSnapshot, env);
      const planId = clean(autopay.planId) || planSnapshot.planId;
      const trialRow = await this.findTrialByCustomer(companyId, customerId);
      const trialActive = Boolean(trialRow && clean(trialRow.status).toLowerCase() === 'active');
      let passRow: any;
      let nextPeriodStart: Date;
      let nextPeriodEnd: Date;
      let renewal = false;
      let passId: string;

      // Resolve the current pass WITHOUT prematurely expiring an active trial.
      if (trialActive && trialRow?.passId) {
        passRow = await findOneLean(this.passes, {
          companyId,
          customerId,
          passId: clean(trialRow.passId),
        });
      } else {
        passRow = await findOneLean(this.passes, { companyId, customerId, isActive: true });
      }
      const passStillActive =
        passRow &&
        resolveRidePassPublicStatus(passRow, now).active === true &&
        !(trialActive && passRow.passId === trialRow?.passId);
      if (passRow && passStillActive) {
        passId = String(passRow.passId);
        const baseEnd = asValidDate(passRow.periodEnd) ?? now;
        nextPeriodStart = baseEnd.getTime() > now.getTime() ? baseEnd : now;
        nextPeriodEnd = addRidePassOneMonthIst(nextPeriodStart);
        renewal = true;
      } else if (trialActive && passRow) {
        passId = String(passRow.passId);
        const trialEnd = asValidDate(passRow.periodEnd) ?? now;
        nextPeriodStart = trialEnd.getTime() > now.getTime() ? trialEnd : now;
        nextPeriodEnd = addRidePassOneMonthIst(nextPeriodStart);
        renewal = false;
      } else {
        passId = this.newPassId(now);
        nextPeriodStart = now;
        nextPeriodEnd = addRidePassOneMonthIst(now);
        renewal = false;
      }
      const receipt = buildRidePassReceipt({
        companyId,
        customerId,
        planId,
        amountPaise: receivedAmount,
        periodStart: nextPeriodStart,
        periodEnd: nextPeriodEnd,
        status: 'paid',
        paymentReference: providerPaymentId,
        provider: clean(autopay.provider) || 'rides-payment-gateway',
        live: autopay.live === true,
        devMode: autopay.devMode !== false,
        disclosure: clean(planSnapshot.disclosure) || undefined,
        now,
      }) as unknown as Record<string, any>;
      const existingReceipts = Array.isArray(passRow?.receipts)
        ? passRow.receipts.map((r: any) => ({ ...r }))
        : [];
      if (!existingReceipts.some((r: any) => clean(r.receiptId) === clean(receipt.receiptId))) {
        existingReceipts.push(receipt);
      }
      const paidOrder: Record<string, any> = {
        ...(passRow?.order && typeof passRow.order === 'object' ? passRow.order : {}),
        passId,
        paymentId: providerPaymentId,
        providerPaymentId,
        kind: 'autopay',
        planId,
        planSnapshot: { ...planSnapshot },
        provider: clean(autopay.provider) || 'rides-payment-gateway',
        providerOrderId: clean(autopay.providerSubscriptionId),
        amountPaise: receivedAmount,
        currency: 'INR',
        status: 'paid',
        live: autopay.live === true,
        devMode: autopay.devMode !== false,
        disclosure: clean(planSnapshot.disclosure) || receipt.disclosure,
        periodStart: nextPeriodStart.toISOString(),
        periodEnd: nextPeriodEnd.toISOString(),
        renewal,
        autoRenew: true,
        createdAt: passRow?.order?.createdAt ?? now.toISOString(),
        paidAt: now.toISOString(),
        receiptId: receipt.receiptId,
      };
      if (passRow) {
        const updatedPass = await findOneAndUpdateLean(
          this.passes,
          { passId, version: Number(passRow.version ?? 0) },
          {
            $set: {
              status: 'active',
              isActive: true,
              autoRenew: true,
              planId,
              planSnapshot: { ...planSnapshot },
              pricePaise: receivedAmount,
              periodEnd: nextPeriodEnd,
              order: paidOrder,
              providerPaymentId,
              paymentReference: providerPaymentId,
              paidAt: now,
              receipts: existingReceipts,
              updatedAt: now,
            },
            $unset: { graceUntil: '', failureReason: '', failedAt: '' },
            $inc: { version: 1 },
          },
          { new: true },
        );
        if (!updatedPass) return { ...common, status: 'deferred', reason: 'AUTOPAY_CHANGED' };
      } else {
        await createDoc(this.passes, {
          passId,
          companyId,
          customerId,
          planId,
          planSnapshot: { ...planSnapshot },
          pricePaise: receivedAmount,
          currency: 'INR',
          status: 'active',
          autoRenew: true,
          periodStart: nextPeriodStart,
          periodEnd: nextPeriodEnd,
          isActive: true,
          order: paidOrder,
          providerPaymentId,
          paymentReference: providerPaymentId,
          paidAt: now,
          receipts: existingReceipts,
          createdBy: 'autopay',
          version: 0,
          createdAt: now,
          updatedAt: now,
        });
      }
      const nextChargeCount = charges.length + 1;
      const charge = {
        chargeId: `rpc_${autopayId.slice(-8)}_${nextChargeCount}`,
        providerPaymentId,
        paymentId: providerPaymentId,
        passId,
        amountPaise: receivedAmount,
        receiptId: receipt.receiptId,
        periodStart: nextPeriodStart.toISOString(),
        periodEnd: nextPeriodEnd.toISOString(),
        chargedAt: now.toISOString(),
        renewal,
        eventId: eventId || null,
      };
      charges.push(charge);
      const updatedAutopay = await findOneAndUpdateLean(
        this.autopays!,
        { autopayId, version: Number(autopay.version ?? 0) },
        {
          $set: {
            status: 'active',
            isLive: true,
            cancelAtPeriodEnd: false,
            lastChargeAt: now,
            lastPaymentId: providerPaymentId,
            lastChargeAmountPaise: receivedAmount,
            consecutiveFailures: 0,
            nextChargeAt: nextPeriodEnd,
            charges,
            updatedAt: now,
          },
          $unset: {
            lastFailureReason: '',
            lastFailureAt: '',
            nextRetryAt: '',
            graceUntil: '',
            failedAt: '',
          },
          $inc: { version: 1 },
        },
        { new: true },
      );
      if (!updatedAutopay) return { ...common, status: 'deferred', reason: 'AUTOPAY_CHANGED' };
      if (trialActive && trialRow) {
        await findOneAndUpdateLean(
          this.trials!,
          { trialId: String(trialRow.trialId), version: Number(trialRow.version ?? 0) },
          {
            $set: {
              status: 'converted',
              convertedAt: now,
              convertedPassId: passId,
              updatedAt: now,
            },
            $inc: { version: 1 },
          },
          { new: true },
        );
        await this.writeAudit({
          companyId,
          actorId: actor,
          action: 'rides.pass.trial_converted',
          entity: 'rides.customerPassTrial',
          entityId: String(trialRow.trialId),
          before: { status: 'active' },
          after: { status: 'converted', passId, convertedPassId: passId, source: 'autopay_charge' },
        });
      }
      await this.writeAudit({
        companyId,
        actorId: actor,
        action: 'rides.pass.autopay_charged',
        entity: 'rides.customerPassAutopay',
        entityId: autopayId,
        after: {
          autopayId,
          passId,
          receiptId: receipt.receiptId,
          amountPaise: receivedAmount,
          periodStart: nextPeriodStart.toISOString(),
          periodEnd: nextPeriodEnd.toISOString(),
          renewal,
          providerPaymentId,
          eventId: eventId || null,
        },
      });
      const periodKey = nextPeriodStart.toISOString().slice(0, 7);
      await dispatchNotificationBestEffort(this.notifications, {
        companyId,
        audience: 'customer',
        principalId: customerId,
        event: 'pass.autopay_success',
        data: {
          passId,
          planId,
          periodKey,
          amountPaise: receivedAmount,
          renewal,
        },
        dedupeKey: `pass:${passId}:autopay:${periodKey}`,
        now,
        env,
      });
      return {
        ...common,
        status: 'processed',
        result: {
          autopayId,
          passId,
          receiptId: receipt.receiptId,
          amountPaise: receivedAmount,
          periodStart: nextPeriodStart.toISOString(),
          periodEnd: nextPeriodEnd.toISOString(),
          renewal,
        },
      };
    }

    if (kind === 'autopay_failed' || kind === 'failed') {
      if (['cancelled', 'revoked', 'cancel_at_period_end'].includes(status)) {
        return {
          ...common,
          status: 'ignored',
          reason: 'AUTOPAY_NOT_ACTIVE',
          result: { autopayId, status },
        };
      }
      if (status === 'pending_authorization') {
        return {
          ...common,
          status: 'ignored',
          reason: 'AUTOPAY_NOT_AUTHORIZED',
          result: { autopayId, status },
        };
      }
      const cfg = resolveRidePassAutopayConfig(env);
      const reason = clean(input?.failureReason).slice(0, 300) || 'AUTOPAY_CHARGE_FAILED';
      const attempts = Math.max(0, Math.trunc(Number(autopay.consecutiveFailures) || 0)) + 1;
      const exhausted = attempts >= cfg.maxRetries;
      const activePass = await findOneLean(this.passes, {
        companyId,
        customerId,
        isActive: true,
      });
      const passStatus = clean(activePass?.status).toLowerCase();
      let graceUntil: Date | undefined;
      if (activePass && (passStatus === 'active' || passStatus === 'cancelled_at_period_end')) {
        if (passStatus === 'active') {
          graceUntil = computeRidePassAutopayGraceUntil(activePass.periodEnd, now, cfg.graceDays);
          await findOneAndUpdateLean(
            this.passes,
            { passId: String(activePass.passId), version: Number(activePass.version ?? 0) },
            {
              $set: {
                ...(graceUntil ? { graceUntil } : {}),
                ...(exhausted ? { autoRenew: false } : {}),
                updatedAt: now,
              },
              $inc: { version: 1 },
            },
            { new: true },
          );
        }
      }
      const nextRetryAt = exhausted
        ? undefined
        : computeRidePassAutopayRetryAt(now, attempts, cfg.retryBaseHours);
      const updated = await findOneAndUpdateLean(
        this.autopays!,
        { autopayId, version: Number(autopay.version ?? 0) },
        {
          $set: {
            ...(exhausted
              ? { status: 'failed', isLive: false, failedAt: now }
              : { status: 'active', isLive: true }),
            consecutiveFailures: attempts,
            lastFailureReason: reason,
            lastFailureAt: now,
            ...(graceUntil ? { graceUntil } : {}),
            ...(nextRetryAt ? { nextRetryAt } : {}),
            updatedAt: now,
          },
          ...(exhausted ? { $unset: { nextRetryAt: '' } } : {}),
          $inc: { version: 1 },
        },
        { new: true },
      );
      if (!updated) return { ...common, status: 'deferred', reason: 'AUTOPAY_CHANGED' };
      await this.writeAudit({
        companyId,
        actorId: actor,
        action: 'rides.pass.autopay_charge_failed',
        entity: 'rides.customerPassAutopay',
        entityId: autopayId,
        after: {
          autopayId,
          status: exhausted ? 'failed' : 'active',
          attempts,
          retryLimit: cfg.maxRetries,
          failureReason: reason,
          graceUntil: graceUntil ? graceUntil.toISOString() : null,
          nextRetryAt: nextRetryAt ? nextRetryAt.toISOString() : null,
          eventId: eventId || null,
        },
      });
      const failedPassId = String(activePass?.passId ?? (autopay as any).passId ?? '').trim();
      if (failedPassId) {
        const periodKey = now.toISOString().slice(0, 7);
        await dispatchNotificationBestEffort(this.notifications, {
          companyId,
          audience: 'customer',
          principalId: customerId,
          event: 'pass.autopay_failed',
          data: {
            passId: failedPassId,
            periodKey,
            attempts,
            reason,
          },
          dedupeKey: `pass:${failedPassId}:autopay_failed:${periodKey}`,
          now,
          env,
        });
      }
      return {
        ...common,
        status: 'processed',
        result: {
          autopayId,
          status: exhausted ? 'failed' : 'active',
          attempts,
          retryLimit: cfg.maxRetries,
          ...(graceUntil ? { graceUntil: graceUntil.toISOString() } : {}),
          ...(nextRetryAt ? { nextRetryAt: nextRetryAt.toISOString() } : {}),
        },
      };
    }

    if (kind === 'autopay_cancelled' || kind === 'autopay_revoked') {
      const revoked = kind === 'autopay_revoked';
      const targetStatus = revoked ? 'revoked' : 'cancelled';
      if (status === targetStatus) {
        return {
          ...common,
          status: 'replayed',
          reason: revoked ? 'AUTOPAY_ALREADY_REVOKED' : 'AUTOPAY_ALREADY_CANCELLED',
          result: { autopayId, status: targetStatus, replayed: true },
        };
      }
      const updated = await findOneAndUpdateLean(
        this.autopays!,
        { autopayId, version: Number(autopay.version ?? 0) },
        {
          $set: {
            status: targetStatus,
            cancelAtPeriodEnd: true,
            isLive: false,
            ...(revoked ? { revokedAt: now } : { cancelledAt: now }),
            updatedAt: now,
          },
          $unset: { nextRetryAt: '', nextChargeAt: '' },
          $inc: { version: 1 },
        },
        { new: true },
      );
      if (!updated) return { ...common, status: 'deferred', reason: 'AUTOPAY_CHANGED' };
      const activePass = await findOneLean(this.passes, { companyId, customerId, isActive: true });
      if (activePass && clean(activePass.status).toLowerCase() === 'active') {
        await findOneAndUpdateLean(
          this.passes,
          { passId: String(activePass.passId), version: Number(activePass.version ?? 0) },
          {
            $set: {
              status: 'cancelled_at_period_end',
              autoRenew: false,
              cancelledAt: now,
              updatedAt: now,
            },
            $inc: { version: 1 },
          },
          { new: true },
        );
      }
      await this.writeAudit({
        companyId,
        actorId: actor,
        action: revoked ? 'rides.pass.autopay_revoked' : 'rides.pass.autopay_cancelled',
        entity: 'rides.customerPassAutopay',
        entityId: autopayId,
        before: { status },
        after: {
          status: targetStatus,
          cancelAtPeriodEnd: true,
          isLive: false,
          eventId: eventId || null,
        },
      });
      return {
        ...common,
        status: 'processed',
        result: { autopayId, status: targetStatus, cancelAtPeriodEnd: true },
      };
    }

    return { ...common, status: 'ignored', reason: 'EVENT_TYPE_IGNORED', result: { autopayId } };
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
    const planChoice = normalizeRidePassPlanChoice(dto);
    if (planChoice.plan === 'trial') {
      return this.subscribeTrial(
        customer,
        { autoConvert: planChoice.autoConvert, ...(input.paymentOrderId ? { paymentOrderId: input.paymentOrderId } : {}) },
        { now, env },
      );
    }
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
    if (pending && !(pending.order && pending.order.kind === 'trial')) {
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
        message: 'No active Kwiqdo Pass to cancel',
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
    await this.stopLiveAutopay(
      companyId,
      customerId,
      now,
      env,
      userId ?? customerId,
      'rides.pass.autopay_cancelled',
    );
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
    await this.syncTrialOnPassActivation({
      companyId,
      customerId,
      passId,
      order,
      isRenewal,
      now,
    });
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
    await dispatchNotificationBestEffort(this.notifications, {
      companyId,
      audience: 'customer',
      principalId: customerId,
      event: 'pass.purchased',
      data: {
        passId,
        planId,
        periodStart: nextPeriodStart.toISOString(),
        periodEnd: nextPeriodEnd.toISOString(),
        renewal: isRenewal,
      },
      dedupeKey: `pass:${passId}:purchased`,
      now,
      env,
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
    if (this.trials) {
      const trialRow = await this.findTrialByPassId(companyId, passId);
      if (
        trialRow &&
        ['active', 'pending_payment', 'converted'].includes(clean(trialRow.status).toLowerCase())
      ) {
        await findOneAndUpdateLean(
          this.trials,
          { trialId: String(trialRow.trialId), version: Number(trialRow.version ?? 0) },
          {
            $set: { status: 'refunded', refundedAt: now, updatedAt: now },
            $inc: { version: 1 },
          },
          { new: true },
        );
      }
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
