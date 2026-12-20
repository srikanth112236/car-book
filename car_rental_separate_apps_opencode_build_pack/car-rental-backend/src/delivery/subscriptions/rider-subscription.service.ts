import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { randomBytes } from 'node:crypto';
import { Model } from 'mongoose';
import { AuditLogService } from '../../common/audit/audit-log.service';
import type { AuthUser } from '../../common/decorators/current-user.decorator';
import type { PageQueryDto } from '../contracts/common.dto';
import type { RiderSubscriptionCancelDto, RiderPlanPurchaseDto } from '../contracts/rider.dto';
import type {
  RiderInvoiceDto,
  RiderSubscriptionDto,
  WebhookAckDto,
} from '../contracts/response.dto';
import { DeliveryPaymentService } from '../payments/delivery-payment.service';
import {
  classifyDeliveryWebhookEvent,
  normalizeDeliveryPaymentWebhook,
} from '../payments/delivery-payment-webhook.rules';
import { DeliveryProvidersService } from '../providers/delivery-providers.service';
import { evaluateFairUseUsage } from '../riders/rider-fair-use.rules';
import type { DeliveryRiderPrincipal } from '../riders/rider-bearer.guard';
import { Rider, RiderDocument } from '../riders/schemas/rider.schema';
import {
  RiderSubscription,
  RiderSubscriptionDocument,
} from '../riders/schemas/rider-subscription.schema';
import {
  RiderInvoice,
  RiderInvoiceDocument,
} from './schemas/rider-invoice.schema';
import { RiderPlan, RiderPlanDocument } from './schemas/rider-plan.schema';
import {
  computeRiderPlanTotals,
  isRiderPlanAvailableAt,
  isValidRiderPlanCode,
  normalizeRiderPlanCode,
  resolveRiderPlanDurationHours,
  roundRiderMoney,
} from './rider-plan.rules';
import {
  buildRiderInvoiceNumber,
  computeRenewalStart,
  computeSubscriptionPeriod,
  evaluateSubscriptionLifecycle,
  isSubscriptionActiveLike,
  isSubscriptionCancellable,
  resolveSubscriptionLifecyclePolicy,
  subscriptionIso,
} from './rider-subscription.rules';

export const DELIVERY_DEV_SUBSCRIPTION_DISCLOSURE =
  'Dev payment adapter (no-op): no real money was charged; subscription activates only after a verified payment webhook.';
export const DELIVERY_LIVE_SUBSCRIPTION_DISCLOSURE =
  'Live payment gateway order created; subscription activates only after a verified payment webhook.';
export const DELIVERY_NON_LIVE_SUBSCRIPTION_DISCLOSURE =
  'Payment adapter returned a non-live order; no real money was charged.';

export interface RiderSubscriptionOptions {
  now?: Date;
  env?: NodeJS.ProcessEnv;
  idempotencyKey?: string;
}

export interface PaymentWebhookInput {
  rawBody: string | Buffer;
  signature?: string;
  timestamp?: string;
  eventId?: string;
}

function plain(value: any): any {
  if (!value) return value;
  return typeof value.toObject === 'function' ? value.toObject() : value;
}

function iso(value: unknown): string | undefined {
  if (value === undefined || value === null || value === '') return undefined;
  const date = value instanceof Date ? value : new Date(String(value));
  return Number.isFinite(date.getTime()) ? date.toISOString() : undefined;
}

function asStringArray(value: unknown): string[] {
  return Array.isArray(value) ? value.map((entry) => String(entry)) : [];
}

/**
 * Rider subscription purchase/renewal/grace/expire lifecycle (Chunk 5.6).
 *
 * Purchase reserves provider order via the payment adapter, creates a
 * `scheduled` pending-payment subscription + issued invoice. Activation and
 * renewals happen only through the signed payment webhook (idempotent by
 * event id); time-based transitions (renewal_due/grace/past_due/expired) are
 * evaluated in UTC rolling hours (D5) and persisted on read/action/webhook.
 */
@Injectable()
export class RiderSubscriptionService {
  private readonly logger = new Logger(RiderSubscriptionService.name);

  constructor(
    @InjectModel(Rider.name) private readonly riders: Model<RiderDocument>,
    @InjectModel(RiderPlan.name) private readonly plans: Model<RiderPlanDocument>,
    @InjectModel(RiderSubscription.name)
    private readonly subscriptions: Model<RiderSubscriptionDocument>,
    @InjectModel(RiderInvoice.name)
    private readonly invoices: Model<RiderInvoiceDocument>,
    private readonly providers: DeliveryProvidersService,
    private readonly audit: AuditLogService,
    @Optional() private readonly bookingPayments?: DeliveryPaymentService,
  ) {}

  private now(options: RiderSubscriptionOptions = {}): Date {
    return options.now instanceof Date && Number.isFinite(options.now.getTime())
      ? options.now
      : new Date();
  }

  private env(options: RiderSubscriptionOptions = {}): NodeJS.ProcessEnv {
    return options.env ?? process.env;
  }

  private scope(actor: DeliveryRiderPrincipal): { companyId: string; riderId: string } {
    const companyId = String(actor?.companyId ?? '').trim();
    const riderId = String(actor?.riderId ?? '').trim();
    if (!companyId || !riderId) {
      throw new BadRequestException('Rider identity is required');
    }
    return { companyId, riderId };
  }

  private auditSummary(row: any): Record<string, any> {
    return {
      subscriptionId: String(row.subscriptionId ?? ''),
      planCode: String(row.planCode ?? ''),
      status: String(row.status ?? ''),
      ...(row.endsAt ? { endsAt: iso(row.endsAt) } : {}),
      ...(row.graceEndsAt ? { graceEndsAt: iso(row.graceEndsAt) } : {}),
      ...(row.paymentOrderId ? { paymentOrderId: String(row.paymentOrderId) } : {}),
      ...(row.paymentStatus ? { paymentStatus: String(row.paymentStatus) } : {}),
      ...(row.invoiceId ? { invoiceId: String(row.invoiceId) } : {}),
      ...(row.renewalCount !== undefined ? { renewalCount: Number(row.renewalCount) } : {}),
      ...(row.failureReason ? { failureReason: String(row.failureReason) } : {}),
      ...(row.cancelReason ? { cancelReason: String(row.cancelReason) } : {}),
    };
  }

  private async writeAudit(
    action: string,
    companyId: string,
    actorId: string,
    entityId: string,
    after: Record<string, any>,
    before?: Record<string, any>,
  ): Promise<void> {
    try {
      await this.audit.write({
        companyId,
        actorId,
        action,
        entity: 'delivery.riderSubscription',
        entityId,
        ...(before ? { before } : {}),
        after,
      });
    } catch (error: any) {
      this.logger.warn(`audit write failed for ${action}: ${error?.message || error}`);
    }
  }

  private subscriptionDto(row: any): RiderSubscriptionDto {
    const fairUse = evaluateFairUseUsage({
      jobsUsed: row.jobsUsed,
      jobQuotaFairUse: row.jobQuotaFairUse,
      endsAt: row.endsAt,
    });
    const out: RiderSubscriptionDto = {
      subscriptionId: String(row.subscriptionId ?? ''),
      planCode: String(row.planCode ?? ''),
      status: String(row.status ?? 'scheduled'),
      startsAt: iso(row.startsAt) ?? new Date(0).toISOString(),
      endsAt: iso(row.endsAt) ?? new Date(0).toISOString(),
      ...(iso(row.graceEndsAt) ? { graceEndsAt: iso(row.graceEndsAt) } : {}),
      autoRenew: row.autoRenew === true,
      jobsUsed: Number(row.jobsUsed ?? 0),
      ...(row.jobQuotaFairUse !== undefined && row.jobQuotaFairUse !== null
        ? { jobQuota: Number(row.jobQuotaFairUse) }
        : {}),
      ...(fairUse.quota !== null
        ? {
            fairUseRemaining: fairUse.remaining ?? 0,
            fairUseExhausted: fairUse.exhausted,
            fairUseOverLimit: fairUse.overLimit,
          }
        : {}),
      ...(row.planId ? { planId: String(row.planId) } : {}),
      ...(row.planName ? { planName: String(row.planName) } : {}),
      ...(row.durationType ? { durationType: String(row.durationType) } : {}),
      ...(row.durationHours !== undefined && row.durationHours !== null
        ? { durationHours: Number(row.durationHours) }
        : {}),
      ...(row.price !== undefined && row.price !== null ? { price: Number(row.price) } : {}),
      ...(row.gstPct !== undefined && row.gstPct !== null ? { gstPct: Number(row.gstPct) } : {}),
      ...(row.taxAmount !== undefined && row.taxAmount !== null
        ? { taxAmount: Number(row.taxAmount) }
        : {}),
      ...(row.totalAmount !== undefined && row.totalAmount !== null
        ? { totalAmount: Number(row.totalAmount) }
        : {}),
      ...(row.paymentStatus ? { paymentStatus: String(row.paymentStatus) } : {}),
      ...(row.paymentOrderId ? { paymentOrderId: String(row.paymentOrderId) } : {}),
      ...(row.provider ? { provider: String(row.provider) } : {}),
      ...(row.gateway ? { gateway: String(row.gateway) } : {}),
      ...(row.paymentReference ? { paymentReference: String(row.paymentReference) } : {}),
      ...(row.devMode !== undefined ? { devMode: row.devMode === true } : {}),
      ...(row.live !== undefined ? { live: row.live === true } : {}),
      ...(row.disclosure ? { disclosure: String(row.disclosure) } : {}),
      ...(row.renewalCount !== undefined && row.renewalCount !== null
        ? { renewalCount: Number(row.renewalCount) }
        : {}),
      ...(iso(row.activatedAt) ? { activatedAt: iso(row.activatedAt) } : {}),
      ...(iso(row.lastPaymentAt) ? { lastPaymentAt: iso(row.lastPaymentAt) } : {}),
      cancelAtPeriodEnd: row.cancelAtPeriodEnd === true,
      ...(iso(row.cancelledAt) ? { cancelledAt: iso(row.cancelledAt) } : {}),
      ...(row.cancelReason ? { cancelReason: String(row.cancelReason) } : {}),
      ...(row.failureReason ? { failureReason: String(row.failureReason) } : {}),
      ...(row.invoiceId ? { invoiceId: String(row.invoiceId) } : {}),
      ...(Array.isArray(row.vehicleClasses)
        ? { vehicleClasses: row.vehicleClasses.map(String) }
        : {}),
      ...(Array.isArray(row.zoneIds) ? { zoneIds: row.zoneIds.map(String) } : {}),
      ...(row.commissionRate !== undefined && row.commissionRate !== null
        ? { commissionRate: Number(row.commissionRate) }
        : {}),
      ...(row.priorityDispatchWeight !== undefined && row.priorityDispatchWeight !== null
        ? { priorityDispatchWeight: Number(row.priorityDispatchWeight) }
        : {}),
      ...(row.autoRenewAllowed !== undefined
        ? { autoRenewAllowed: row.autoRenewAllowed === true }
        : {}),
      ...(row.gracePeriodHours !== undefined && row.gracePeriodHours !== null
        ? { gracePeriodHours: Number(row.gracePeriodHours) }
        : {}),
      ...(row.refundPolicy ? { refundPolicy: String(row.refundPolicy) } : {}),
    };
    return out;
  }

  private invoiceDto(row: any): RiderInvoiceDto {
    const total =
      row.totalAmount !== undefined && row.totalAmount !== null
        ? Number(row.totalAmount)
        : Number(row.baseAmount ?? 0) + Number(row.taxAmount ?? 0);
    return {
      invoiceId: String(row.invoiceId ?? ''),
      invoiceNumber: String(row.invoiceNumber ?? ''),
      amount: roundRiderMoney(total),
      tax: roundRiderMoney(Number(row.taxAmount ?? 0)),
      status: String(row.status ?? 'issued'),
      issuedAt: iso(row.issuedAt) ?? new Date(0).toISOString(),
      ...(row.subscriptionId ? { subscriptionId: String(row.subscriptionId) } : {}),
      ...(row.planCode ? { planCode: String(row.planCode) } : {}),
      ...(row.planName ? { planName: String(row.planName) } : {}),
      ...(row.currency ? { currency: String(row.currency) } : {}),
      ...(row.baseAmount !== undefined && row.baseAmount !== null
        ? { baseAmount: Number(row.baseAmount) }
        : {}),
      ...(row.totalAmount !== undefined && row.totalAmount !== null
        ? { totalAmount: Number(row.totalAmount) }
        : {}),
      ...(row.gateway ? { gateway: String(row.gateway) } : {}),
      ...(row.providerOrderId ? { providerOrderId: String(row.providerOrderId) } : {}),
      ...(row.paymentReference ? { paymentReference: String(row.paymentReference) } : {}),
      ...(iso(row.periodStart) ? { periodStart: iso(row.periodStart) } : {}),
      ...(iso(row.periodEnd) ? { periodEnd: iso(row.periodEnd) } : {}),
      ...(iso(row.paidAt) ? { paidAt: iso(row.paidAt) } : {}),
      ...(row.failureReason ? { failureReason: String(row.failureReason) } : {}),
      ...(row.kind ? { kind: String(row.kind) } : {}),
      ...(row.devMode !== undefined ? { devMode: row.devMode === true } : {}),
      ...(row.live !== undefined ? { live: row.live === true } : {}),
      ...(row.disclosure ? { disclosure: String(row.disclosure) } : {}),
    };
  }

  private async findRider(companyId: string, riderId: string): Promise<any> {
    const rider: any = plain(await this.riders.findOne({ companyId, riderId }).lean());
    if (!rider) throw new NotFoundException('Rider profile not found');
    return rider;
  }

  private async syncRiderSnapshot(sub: any): Promise<void> {
    const setFields: Record<string, any> = {
      subscriptionStatus: String(sub.status ?? 'none'),
      subscriptionPlanCode: sub.planCode ? String(sub.planCode) : undefined,
      subscriptionExpiresAt: sub.endsAt ? new Date(sub.endsAt) : undefined,
      subscriptionGraceEndsAt: sub.graceEndsAt ? new Date(sub.graceEndsAt) : undefined,
      ...(sub.jobQuotaFairUse !== undefined && sub.jobQuotaFairUse !== null
        ? { jobQuotaFairUse: Number(sub.jobQuotaFairUse) }
        : {}),
      ...(sub.priorityDispatchWeight !== undefined && sub.priorityDispatchWeight !== null
        ? { priorityDispatchWeight: Number(sub.priorityDispatchWeight) }
        : {}),
      ...(sub.jobsUsed !== undefined && sub.jobsUsed !== null
        ? { jobsUsedInPeriod: Number(sub.jobsUsed) }
        : {}),
    };
    const unsetFields: Record<string, any> = {};
    if (!setFields.subscriptionPlanCode) delete setFields.subscriptionPlanCode;
    if (!setFields.subscriptionExpiresAt) {
      delete setFields.subscriptionExpiresAt;
      unsetFields.subscriptionExpiresAt = 1;
    }
    if (!setFields.subscriptionGraceEndsAt) {
      delete setFields.subscriptionGraceEndsAt;
      unsetFields.subscriptionGraceEndsAt = 1;
    }
    try {
      await this.riders.updateOne(
        { companyId: sub.companyId, riderId: sub.riderId },
        {
          $set: setFields,
          ...(Object.keys(unsetFields).length ? { $unset: unsetFields } : {}),
        },
      );
    } catch (error: any) {
      this.logger.warn(`rider snapshot sync failed: ${error?.message || error}`);
    }
  }

  private async refreshRowLifecycle(
    row: any,
    now: Date,
    env: NodeJS.ProcessEnv,
  ): Promise<any> {
    const life = evaluateSubscriptionLifecycle(row, now, env);
    if (!life.changed) {
      return {
        ...row,
        ...(life.graceEndsAt && !row.graceEndsAt ? { graceEndsAt: life.graceEndsAt } : {}),
      };
    }
    const setFields: Record<string, any> = { status: life.status };
    if (life.graceEndsAt) setFields.graceEndsAt = life.graceEndsAt;
    if (life.reason === 'PAYMENT_PENDING_EXPIRED' && !row.failureReason) {
      setFields.failureReason = life.reason;
    }
    const updated: any =
      plain(
        await this.subscriptions.findOneAndUpdate(
          { companyId: row.companyId, subscriptionId: row.subscriptionId },
          { $set: setFields },
          { new: true },
        ),
      ) ?? { ...row, ...setFields };
    await this.syncRiderSnapshot(updated);
    if (row.invoiceId && life.status === 'expired' && updated.paymentStatus === 'pending') {
      try {
        await this.invoices.updateOne(
          { companyId: row.companyId, invoiceId: row.invoiceId, status: 'issued' },
          { $set: { status: 'void', failureReason: life.reason ?? 'SUBSCRIPTION_EXPIRED' } },
        );
      } catch {
        /* invoice status is best-effort */
      }
    }
    await this.writeAudit(
      'delivery.riderSubscription.status_changed',
      row.companyId,
      'system',
      row.subscriptionId,
      { ...this.auditSummary(updated), reason: life.reason ?? 'LIFECYCLE' },
      this.auditSummary(row),
    );
    return updated;
  }

  private async latestSubscription(companyId: string, riderId: string): Promise<any | null> {
    const rows: any[] = await this.subscriptions
      .find({ companyId, riderId })
      .sort({ createdAt: -1, endsAt: -1 })
      .lean();
    return Array.isArray(rows) && rows.length > 0 ? rows[0] : null;
  }

  async purchase(
    actor: DeliveryRiderPrincipal,
    planCode: string,
    dto: RiderPlanPurchaseDto,
    options: RiderSubscriptionOptions = {},
  ): Promise<RiderSubscriptionDto> {
    const { companyId, riderId } = this.scope(actor);
    if (!dto || typeof dto !== 'object') {
      throw new BadRequestException('Purchase payload is required');
    }
    const now = this.now(options);
    const env = this.env(options);
    const rider = await this.findRider(companyId, riderId);
    if (String(rider.status) === 'blocked') {
      throw new ForbiddenException({
        code: 'RIDER_BLOCKED',
        message: 'Rider account is blocked; contact support',
      });
    }
    if (String(rider.status) === 'suspended') {
      throw new ForbiddenException({
        code: 'RIDER_SUSPENDED',
        message: 'Rider account is suspended',
      });
    }
    const code = normalizeRiderPlanCode(planCode);
    if (!isValidRiderPlanCode(code)) {
      throw new BadRequestException('Invalid plan code');
    }
    const plan: any = plain(await this.plans.findOne({ companyId, code }).lean());
    if (!plan) {
      throw new NotFoundException({
        code: 'RIDER_PLAN_NOT_FOUND',
        message: `Rider plan '${code}' was not found`,
      });
    }
    if (!isRiderPlanAvailableAt(plan, now)) {
      throw new ConflictException({
        code: 'RIDER_PLAN_UNAVAILABLE',
        message: `Rider plan '${code}' is not active for purchase right now`,
      });
    }
    const riderZones = asStringArray(rider.zoneIds);
    const planZones = asStringArray(plan.zoneIds);
    if (
      planZones.length > 0 &&
      riderZones.length > 0 &&
      !planZones.some((zoneId) => riderZones.includes(zoneId))
    ) {
      throw new BadRequestException({
        code: 'PLAN_ZONE_NOT_COVERED',
        message: 'This plan does not cover any of the rider service zones',
      });
    }
    const riderClasses = asStringArray(rider.vehicleClasses);
    const planClasses = asStringArray(plan.vehicleClasses);
    if (
      planClasses.length > 0 &&
      riderClasses.length > 0 &&
      !planClasses.some((vehicleClass) => riderClasses.includes(vehicleClass))
    ) {
      throw new BadRequestException({
        code: 'PLAN_CLASS_NOT_COVERED',
        message: 'This plan does not cover any of the rider vehicle classes',
      });
    }
    const autoRenew = dto.autoRenew === true;
    if (autoRenew && plan.autoRenewAllowed !== true) {
      throw new BadRequestException({
        code: 'AUTO_RENEW_NOT_ALLOWED',
        message: 'Auto-renew is not allowed for this plan',
      });
    }

    const existingRows: any[] = (await this.subscriptions.find({ companyId, riderId }).lean()) ?? [];
    for (const row of existingRows) {
      const life = evaluateSubscriptionLifecycle(row, now, env);
      if (life.status === 'scheduled' && row.paymentStatus !== 'failed') {
        throw new ConflictException({
          code: 'SUBSCRIPTION_PAYMENT_PENDING',
          message: 'A plan purchase is already awaiting payment confirmation',
          subscriptionId: row.subscriptionId,
          paymentOrderId: row.paymentOrderId ?? null,
        });
      }
      if (isSubscriptionActiveLike(life.status)) {
        throw new ConflictException({
          code: 'SUBSCRIPTION_ALREADY_ACTIVE',
          message: `Rider already has an active subscription (${life.status})`,
          subscriptionId: row.subscriptionId,
          status: life.status,
          ...(row.endsAt ? { endsAt: iso(row.endsAt) } : {}),
        });
      }
    }

    const price = roundRiderMoney(Number(plan.price ?? 0));
    const gstPct = roundRiderMoney(Number(plan.gstPct ?? 0));
    const totals = computeRiderPlanTotals(price, gstPct);
    const durationType = String(plan.durationType ?? 'daily').toLowerCase();
    const durationHours = Number(plan.durationHours ?? resolveRiderPlanDurationHours(durationType));
    const gracePeriodHours = Math.max(0, Number(plan.gracePeriodHours ?? 0) || 0);
    const durationMs = Math.max(1, durationHours) * 3_600_000;
    const subscriptionId = `rsub_${now.getTime().toString(36)}_${randomBytes(5).toString('hex')}`;
    const invoiceId = `rinv_${now.getTime().toString(36)}_${randomBytes(5).toString('hex')}`;
    const invoiceNumber = buildRiderInvoiceNumber(now, randomBytes(3).toString('hex'));
    const policy = resolveSubscriptionLifecyclePolicy(env);
    const idempotencyKey =
      String(options.idempotencyKey ?? '').trim() ||
      `rider-plan:${companyId}:${riderId}:${code}:${now.getTime()}`;
    const paymentReference = dto.paymentReference
      ? String(dto.paymentReference).trim().slice(0, 120)
      : undefined;

    const provider = this.providers.payment;
    const order = await provider.createOrder({
      amountPaise: Math.max(0, Math.round(totals.totalAmount * 100)),
      currency: 'INR',
      receipt: `rider_plan_${code}_${subscriptionId}`.slice(0, 100),
      notes: { companyId, riderId, subscriptionId, planCode: code, kind: 'rider_plan_purchase' },
      idempotencyKey: `${companyId}:rider-plan:${idempotencyKey}`,
    });
    const devMode = Boolean((provider as any).devMode || (order as any).devMode);
    const live = Boolean((provider as any).live) && !devMode;
    const disclosure = devMode
      ? DELIVERY_DEV_SUBSCRIPTION_DISCLOSURE
      : live
        ? DELIVERY_LIVE_SUBSCRIPTION_DISCLOSURE
        : DELIVERY_NON_LIVE_SUBSCRIPTION_DISCLOSURE;
    const providerName = String(order.provider || (provider as any).name || 'unknown');
    const gatewayLabel = String(dto.gateway || providerName);
    const orderId = String(order.orderId);
    const planId = plan.planId ? String(plan.planId) : undefined;
    const planName = String(plan.name ?? code);
    const vehicleClasses = planClasses.length ? planClasses : riderClasses.length ? riderClasses : ['2W', '3W'];
    const zoneIds = planZones;
    const commissionRate =
      plan.commissionRate !== undefined && plan.commissionRate !== null
        ? Number(plan.commissionRate)
        : undefined;
    const jobQuotaFairUse = Number(plan.jobQuotaFairUse ?? 50);
    const priorityDispatchWeight = Number(plan.priorityDispatchWeight ?? 5);
    const startsAt = now;
    const endsAt = new Date(now.getTime() + durationMs);

    const subscriptionRecord: Record<string, any> = {
      subscriptionId,
      riderId,
      companyId,
      planCode: code,
      ...(planId ? { planId } : {}),
      planName,
      durationType,
      durationHours,
      status: 'scheduled',
      startsAt,
      endsAt,
      autoRenew,
      jobsUsed: 0,
      jobQuotaFairUse,
      vehicleClasses,
      zoneIds,
      ...(commissionRate !== undefined ? { commissionRate } : {}),
      priorityDispatchWeight,
      price: totals.baseAmount,
      gstPct,
      taxAmount: totals.taxAmount,
      totalAmount: totals.totalAmount,
      gracePeriodHours,
      autoRenewAllowed: plan.autoRenewAllowed === true,
      ...(plan.refundPolicy ? { refundPolicy: String(plan.refundPolicy) } : {}),
      invoiceId,
      paymentOrderId: orderId,
      provider: providerName,
      gateway: gatewayLabel,
      ...(paymentReference ? { paymentReference } : {}),
      paymentStatus: 'pending',
      disclosure,
      devMode,
      live,
      paymentPendingExpiresAt: new Date(
        now.getTime() + policy.pendingPaymentTtlMinutes * 60_000,
      ),
      renewalCount: 0,
      cancelAtPeriodEnd: false,
      processedWebhookEvents: [],
    };
    const subscriptionRow: any = plain(await this.subscriptions.create(subscriptionRecord as any));

    const invoiceRecord: Record<string, any> = {
      invoiceId,
      companyId,
      riderId,
      invoiceNumber,
      subscriptionId,
      planCode: code,
      planName,
      durationType,
      durationHours,
      currency: 'INR',
      baseAmount: totals.baseAmount,
      gstPct,
      taxAmount: totals.taxAmount,
      totalAmount: totals.totalAmount,
      status: 'issued',
      kind: 'purchase',
      gateway: gatewayLabel,
      providerOrderId: orderId,
      ...(paymentReference ? { paymentReference } : {}),
      devMode,
      live,
      disclosure,
      issuedAt: now,
    };
    await this.invoices.create(invoiceRecord as any);
    await this.syncRiderSnapshot(subscriptionRow);
    await this.writeAudit(
      'delivery.riderSubscription.purchase',
      companyId,
      riderId,
      subscriptionId,
      {
        ...this.auditSummary(subscriptionRow),
        planName,
        totalAmount: totals.totalAmount,
        provider: providerName,
        devMode,
        live,
        disclosure,
      },
    );
    return this.subscriptionDto(subscriptionRow);
  }

  async getCurrent(
    actor: DeliveryRiderPrincipal,
    options: RiderSubscriptionOptions = {},
  ): Promise<RiderSubscriptionDto> {
    const { companyId, riderId } = this.scope(actor);
    const now = this.now(options);
    const env = this.env(options);
    const latest = await this.latestSubscription(companyId, riderId);
    if (!latest) {
      throw new NotFoundException({
        code: 'SUBSCRIPTION_NOT_FOUND',
        message: 'No rider subscription found',
      });
    }
    const fresh = await this.refreshRowLifecycle(latest, now, env);
    return this.subscriptionDto(fresh);
  }

  async cancel(
    actor: DeliveryRiderPrincipal,
    dto: RiderSubscriptionCancelDto,
    options: RiderSubscriptionOptions = {},
  ): Promise<RiderSubscriptionDto> {
    const { companyId, riderId } = this.scope(actor);
    if (!dto || typeof dto !== 'object') {
      throw new BadRequestException('Cancellation payload is required');
    }
    const reason = dto.reason !== undefined ? String(dto.reason ?? '').trim() : '';
    if (reason.length > 300) throw new BadRequestException('reason must be at most 300 characters');
    const atPeriodEnd = dto.atPeriodEnd !== false;
    const now = this.now(options);
    const env = this.env(options);
    const latest = await this.latestSubscription(companyId, riderId);
    if (!latest) {
      throw new NotFoundException({
        code: 'SUBSCRIPTION_NOT_FOUND',
        message: 'No rider subscription found',
      });
    }
    const row = await this.refreshRowLifecycle(latest, now, env);
    const status = String(row.status ?? '').toLowerCase();
    if (!isSubscriptionCancellable(status)) {
      throw new ConflictException({
        code: 'SUBSCRIPTION_NOT_CANCELLABLE',
        message: `Subscription status '${status}' cannot be cancelled`,
        status,
      });
    }
    if (atPeriodEnd && status === 'cancelled_at_period_end') {
      return this.subscriptionDto(row);
    }
    const before = this.auditSummary(row);
    const setFields: Record<string, any> = atPeriodEnd
      ? {
          status: 'cancelled_at_period_end',
          autoRenew: false,
          cancelAtPeriodEnd: true,
          cancelledAt: now,
          ...(reason ? { cancelReason: reason } : {}),
        }
      : {
          status: 'expired',
          autoRenew: false,
          cancelAtPeriodEnd: false,
          cancelledAt: now,
          endsAt: now,
          ...(reason ? { cancelReason: reason } : {}),
        };
    const update: Record<string, any> = { $set: setFields };
    if (!atPeriodEnd) update.$unset = { graceEndsAt: 1 };
    const updated: any = plain(
      await this.subscriptions.findOneAndUpdate(
        { companyId, riderId, subscriptionId: row.subscriptionId },
        update,
        { new: true },
      ),
    );
    if (!updated) {
      throw new NotFoundException({
        code: 'SUBSCRIPTION_NOT_FOUND',
        message: 'Subscription disappeared while cancelling',
      });
    }
    await this.syncRiderSnapshot(updated);
    await this.writeAudit(
      atPeriodEnd
        ? 'delivery.riderSubscription.cancel_at_period_end'
        : 'delivery.riderSubscription.cancelled_immediately',
      companyId,
      riderId,
      row.subscriptionId,
      this.auditSummary(updated),
      before,
    );
    return this.subscriptionDto(updated);
  }

  async listInvoices(
    actor: DeliveryRiderPrincipal,
    query: PageQueryDto = {},
    options: RiderSubscriptionOptions = {},
  ): Promise<RiderInvoiceDto[]> {
    const { companyId, riderId } = this.scope(actor);
    void options;
    const page = Math.max(1, Number(query.page) || 1);
    const limit = Math.min(100, Math.max(1, Number(query.limit) || 20));
    const rows: any[] = await this.invoices
      .find({ companyId, riderId })
      .sort({ issuedAt: -1, createdAt: -1 })
      .skip((page - 1) * limit)
      .limit(limit)
      .lean();
    return (rows ?? []).map((row) => this.invoiceDto(row));
  }

  async listAdminRiderSubscriptions(
    user: AuthUser,
    riderId: string,
    options: RiderSubscriptionOptions = {},
  ): Promise<RiderSubscriptionDto[]> {
    const companyId = String(user?.companyId ?? '').trim();
    if (!companyId) throw new ForbiddenException('No company scope');
    const id = String(riderId ?? '').trim();
    if (!id) throw new BadRequestException('riderId is required');
    const rider: any = await this.riders.findOne({ companyId, riderId: id }).lean();
    if (!rider) throw new NotFoundException('Rider not found');
    const now = this.now(options);
    const env = this.env(options);
    const rows: any[] = await this.subscriptions
      .find({ companyId, riderId: id })
      .sort({ createdAt: -1, endsAt: -1 })
      .lean();
    const out: RiderSubscriptionDto[] = [];
    for (const row of (rows ?? []).slice(0, 100)) {
      const fresh = await this.refreshRowLifecycle(row, now, env);
      out.push(this.subscriptionDto(fresh));
    }
    return out;
  }

  private async persistWebhookSubscription(
    row: any,
    setFields: Record<string, any>,
    eventId: string,
    unsetFields: Record<string, any> = {},
  ): Promise<any | null> {
    const update: Record<string, any> = {
      $set: setFields,
      $addToSet: { processedWebhookEvents: eventId },
      ...(Object.keys(unsetFields).length ? { $unset: unsetFields } : {}),
    };
    const updated: any = plain(
      await this.subscriptions.findOneAndUpdate(
        {
          companyId: row.companyId,
          subscriptionId: row.subscriptionId,
          processedWebhookEvents: { $ne: eventId },
        },
        update,
        { new: true },
      ),
    );
    return updated ?? null;
  }

  private async updateInvoiceForPayment(
    invoiceId: string,
    companyId: string,
    setFields: Record<string, any>,
  ): Promise<void> {
    if (!invoiceId) return;
    try {
      await this.invoices.updateOne({ companyId, invoiceId }, { $set: setFields });
    } catch (error: any) {
      this.logger.warn(`invoice update failed for ${invoiceId}: ${error?.message || error}`);
    }
  }

  private async createRenewalInvoice(
    row: any,
    input: {
      invoiceId: string;
      invoiceNumber: string;
      status: 'paid' | 'failed';
      now: Date;
      paymentReference?: string;
      providerOrderId?: string;
      paymentEventId?: string;
      periodStart?: Date;
      periodEnd?: Date;
      failureReason?: string;
    },
  ): Promise<void> {
    const baseAmount = roundRiderMoney(Number(row.price ?? 0));
    const gstPct = roundRiderMoney(Number(row.gstPct ?? 0));
    const fallbackTotals = computeRiderPlanTotals(baseAmount, gstPct);
    const record: Record<string, any> = {
      invoiceId: input.invoiceId,
      companyId: row.companyId,
      riderId: row.riderId,
      invoiceNumber: input.invoiceNumber,
      subscriptionId: row.subscriptionId,
      planCode: row.planCode,
      ...(row.planName ? { planName: String(row.planName) } : {}),
      durationType: row.durationType,
      ...(row.durationHours !== undefined ? { durationHours: Number(row.durationHours) } : {}),
      currency: 'INR',
      baseAmount,
      gstPct,
      taxAmount: Number(row.taxAmount ?? fallbackTotals.taxAmount),
      totalAmount: Number(row.totalAmount ?? fallbackTotals.totalAmount),
      status: input.status,
      kind: 'renewal',
      gateway: row.gateway || row.provider,
      ...(input.providerOrderId || row.paymentOrderId
        ? { providerOrderId: String(input.providerOrderId || row.paymentOrderId) }
        : {}),
      ...(input.paymentReference ? { paymentReference: input.paymentReference } : {}),
      ...(input.paymentEventId ? { paymentEventId: input.paymentEventId } : {}),
      devMode: row.devMode === true,
      live: row.live === true,
      ...(row.disclosure ? { disclosure: String(row.disclosure) } : {}),
      issuedAt: input.now,
      ...(input.status === 'paid' ? { paidAt: input.now } : {}),
      ...(input.periodStart ? { periodStart: input.periodStart } : {}),
      ...(input.periodEnd ? { periodEnd: input.periodEnd } : {}),
      ...(input.failureReason ? { failureReason: input.failureReason } : {}),
    };
    await this.invoices.create(record as any);
  }

  async handlePaymentWebhook(
    input: PaymentWebhookInput,
    options: RiderSubscriptionOptions = {},
  ): Promise<WebhookAckDto> {
    if (!input || input.rawBody === undefined || input.rawBody === null) {
      throw new BadRequestException({
        code: 'WEBHOOK_INVALID_PAYLOAD',
        message: 'Webhook raw body is required',
      });
    }
    const rawBody = Buffer.isBuffer(input.rawBody)
      ? input.rawBody.toString('utf8')
      : String(input.rawBody);
    const verification = await this.providers.payment.verifyWebhook({
      rawBody: input.rawBody,
      signature: input.signature,
      timestamp: input.timestamp,
      ...(input.eventId ? { eventId: input.eventId } : {}),
    });
    if (!verification?.valid) {
      const reason = String(verification?.reason ?? 'INVALID_SIGNATURE');
      if (reason.startsWith('PROVIDER_NOT_CONFIGURED')) {
        throw new ServiceUnavailableException({
          code: 'PROVIDER_NOT_CONFIGURED',
          provider: 'payment',
          reason,
          message: 'Delivery payment provider is not configured',
        });
      }
      throw new UnauthorizedException({
        code: 'WEBHOOK_SIGNATURE_INVALID',
        reason,
        message: 'Delivery payment webhook signature verification failed',
      });
    }
    let payload: any;
    try {
      payload = JSON.parse(rawBody);
    } catch {
      throw new BadRequestException({
        code: 'WEBHOOK_INVALID_PAYLOAD',
        message: 'Webhook payload must be valid JSON',
      });
    }
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
      throw new BadRequestException({
        code: 'WEBHOOK_INVALID_PAYLOAD',
        message: 'Webhook payload must be a JSON object',
      });
    }
    const normalized = normalizeDeliveryPaymentWebhook(payload);
    const eventId = String(
      verification.eventId ?? payload.id ?? payload.eventId ?? input.eventId ?? '',
    ).trim();
    if (!eventId) {
      throw new BadRequestException({
        code: 'WEBHOOK_EVENT_ID_REQUIRED',
        message: 'Webhook event id is required',
      });
    }
    const type = String(
      verification.type || normalized.eventType || payload.type || payload.event || '',
    )
      .trim()
      .toLowerCase();
    const eventKind = classifyDeliveryWebhookEvent(type);
    const companyId = normalized.companyId;
    const subscriptionId = normalized.subscriptionId;
    const providerOrderId = normalized.providerOrderId;
    const paymentReference = String(
      normalized.paymentReference || providerOrderId || eventId,
    )
      .trim()
      .slice(0, 120) || eventId;
    if (!subscriptionId && !providerOrderId) {
      throw new BadRequestException({
        code: 'WEBHOOK_SUBSCRIPTION_REFERENCE_REQUIRED',
        message: 'subscriptionId or providerOrderId is required',
      });
    }
    const now = this.now(options);
    const env = this.env(options);

    let row: any = null;
    if (subscriptionId) {
      row = plain(
        await this.subscriptions
          .findOne({
            subscriptionId,
            ...(companyId ? { companyId } : {}),
          })
          .lean(),
      );
    } else if (providerOrderId) {
      row = plain(
        await this.subscriptions
          .findOne({
            paymentOrderId: providerOrderId,
            ...(companyId ? { companyId } : {}),
          })
          .lean(),
      );
    }
    if (!row) {
      if (this.bookingPayments && providerOrderId) {
        const settled = await this.bookingPayments.settleBookingPaymentFromWebhook({
          eventId,
          eventType: type,
          providerOrderId,
          paymentReference,
          ...(normalized.amountPaise !== undefined ? { amountPaise: normalized.amountPaise } : {}),
          ...(normalized.currency ? { currency: normalized.currency } : {}),
          ...(companyId ? { companyId } : {}),
          ...(normalized.failureReason ? { failureReason: normalized.failureReason } : {}),
          now,
        });
        if (settled.handled || settled.reason !== 'PAYMENT_INTENT_NOT_FOUND') {
          return {
            received: true,
            eventId,
            duplicate: Boolean(settled.duplicate),
            handled: Boolean(settled.handled),
            ...(settled.paymentStatus ? { paymentStatus: settled.paymentStatus } : {}),
            ...(settled.intentId ? { intentId: settled.intentId } : {}),
            ...(settled.reason ? { reason: settled.reason } : {}),
          };
        }
      }
      return {
        received: true,
        eventId,
        duplicate: false,
        handled: false,
        reason: 'SUBSCRIPTION_NOT_FOUND',
      };
    }
    if (Array.isArray(row.processedWebhookEvents) && row.processedWebhookEvents.includes(eventId)) {
      return {
        received: true,
        eventId,
        duplicate: true,
        handled: true,
        subscriptionStatus: String(row.status ?? ''),
      };
    }
    const isSuccess = eventKind === 'success';
    const isFailure = eventKind === 'failure';
    if (!isSuccess && !isFailure) {
      return {
        received: true,
        eventId,
        duplicate: false,
        handled: false,
        subscriptionStatus: String(row.status ?? ''),
        reason: 'UNHANDLED_EVENT_TYPE',
      };
    }
    if (isSuccess) {
      const expectedPaise = Math.round(Number(row.totalAmount) * 100);
      if (normalized.currency && normalized.currency !== 'INR') {
        return {
          received: true,
          eventId,
          duplicate: false,
          handled: false,
          subscriptionStatus: String(row.status ?? ''),
          reason: 'PAYMENT_CURRENCY_MISMATCH',
        };
      }
      if (
        normalized.amountPaise !== undefined &&
        Number.isFinite(expectedPaise) &&
        expectedPaise > 0 &&
        normalized.amountPaise !== expectedPaise
      ) {
        return {
          received: true,
          eventId,
          duplicate: false,
          handled: false,
          subscriptionStatus: String(row.status ?? ''),
          reason: 'PAYMENT_AMOUNT_MISMATCH',
        };
      }
    }

    const life = evaluateSubscriptionLifecycle(row, now, env);
    const current: any = life.changed
      ? {
          ...row,
          status: life.status,
          ...(life.graceEndsAt ? { graceEndsAt: life.graceEndsAt } : {}),
          ...(life.reason === 'PAYMENT_PENDING_EXPIRED' && !row.failureReason
            ? { failureReason: life.reason }
            : {}),
        }
      : { ...row };
    const beforeSummary = this.auditSummary(row);
    const paymentOrderForRow = providerOrderId || String(row.paymentOrderId ?? '');

    if (isSuccess) {
      if (
        providerOrderId &&
        String(row.paymentOrderId ?? '') === providerOrderId &&
        row.paymentStatus === 'paid' &&
        row.activatedAt
      ) {
        return {
          received: true,
          eventId,
          duplicate: true,
          handled: true,
          subscriptionStatus: String(row.status ?? ''),
          reason: 'PAYMENT_ORDER_ALREADY_PROCESSED',
        };
      }
      if (String(current.status).toLowerCase() === 'scheduled') {
        // Activate initial purchase; ensure no other active subscription exists.
        const activeOthers: any[] = (await this.subscriptions
          .find({
            companyId: row.companyId,
            riderId: row.riderId,
            status: 'active',
          })
          .lean()) ?? [];
        if (activeOthers.some((other) => String(other.subscriptionId) !== String(row.subscriptionId))) {
          return {
            received: true,
            eventId,
            duplicate: false,
            handled: false,
            subscriptionStatus: String(row.status ?? ''),
            reason: 'ACTIVE_SUBSCRIPTION_EXISTS',
          };
        }
        const period = computeSubscriptionPeriod(current, now);
        const setFields: Record<string, any> = {
          status: 'active',
          startsAt: period.startsAt,
          endsAt: period.endsAt,
          ...(period.graceEndsAt ? { graceEndsAt: period.graceEndsAt } : {}),
          activatedAt: now,
          paymentStatus: 'paid',
          paymentReference,
          lastPaymentAt: now,
          lastPaymentEventId: eventId,
          renewalCount: Number(current.renewalCount ?? 0),
          paymentOrderId: paymentOrderForRow,
          cancelAtPeriodEnd: false,
          jobsUsed: 0,
        };
        const updated = await this.persistWebhookSubscription(row, setFields, eventId, {
          failureReason: 1,
          cancelledAt: 1,
          cancelReason: 1,
        });
        if (!updated) {
          const raced: any = plain(
            await this.subscriptions
              .findOne({ companyId: row.companyId, subscriptionId: row.subscriptionId })
              .lean(),
          );
          if (
            raced &&
            Array.isArray(raced.processedWebhookEvents) &&
            raced.processedWebhookEvents.includes(eventId)
          ) {
            return {
              received: true,
              eventId,
              duplicate: true,
              handled: true,
              subscriptionStatus: String(raced.status ?? ''),
            };
          }
          throw new ConflictException({
            code: 'SUBSCRIPTION_WEBHOOK_CONFLICT',
            message: 'Subscription changed concurrently while processing the payment webhook',
          });
        }
        await this.updateInvoiceForPayment(String(row.invoiceId ?? ''), row.companyId, {
          status: 'paid',
          paidAt: now,
          paymentReference,
          providerOrderId: paymentOrderForRow,
          paymentEventId: eventId,
          periodStart: period.startsAt,
          periodEnd: period.endsAt,
        });
        await this.syncRiderSnapshot(updated);
        await this.writeAudit(
          'delivery.riderSubscription.activated',
          row.companyId,
          'payment_webhook',
          row.subscriptionId,
          { ...this.auditSummary(updated), eventId, invoiceId: row.invoiceId ?? updated.invoiceId },
          beforeSummary,
        );
        return {
          received: true,
          eventId,
          duplicate: false,
          handled: true,
          subscriptionStatus: 'active',
        };
      }

      // Renewal / reactivation.
      if (
        ['expired', 'past_due'].includes(String(current.status).toLowerCase()) &&
        String(row.status ?? '').toLowerCase() !== 'scheduled'
      ) {
        const activeOthers: any[] = (await this.subscriptions
          .find({ companyId: row.companyId, riderId: row.riderId, status: 'active' })
          .lean()) ?? [];
        if (activeOthers.some((other) => String(other.subscriptionId) !== String(row.subscriptionId))) {
          return {
            received: true,
            eventId,
            duplicate: false,
            handled: false,
            subscriptionStatus: String(row.status ?? ''),
            reason: 'ACTIVE_SUBSCRIPTION_EXISTS',
          };
        }
      }
      const baseStart = computeRenewalStart(
        { status: current.status, endsAt: current.endsAt },
        now,
      );
      const period = computeSubscriptionPeriod(current, baseStart);
      const renewalInvoiceId = `rinv_${now.getTime().toString(36)}_${randomBytes(5).toString('hex')}`;
      const renewalInvoiceNumber = buildRiderInvoiceNumber(now, randomBytes(3).toString('hex'));
      await this.createRenewalInvoice(row, {
        invoiceId: renewalInvoiceId,
        invoiceNumber: renewalInvoiceNumber,
        status: 'paid',
        now,
        paymentReference,
        providerOrderId: paymentOrderForRow,
        paymentEventId: eventId,
        periodStart: period.startsAt,
        periodEnd: period.endsAt,
      });
      const setFields: Record<string, any> = {
        status: 'active',
        startsAt: period.startsAt,
        endsAt: period.endsAt,
        ...(period.graceEndsAt ? { graceEndsAt: period.graceEndsAt } : {}),
        activatedAt: current.activatedAt ?? now,
        paymentStatus: 'paid',
        paymentReference,
        paymentOrderId: paymentOrderForRow,
        lastPaymentAt: now,
        lastPaymentEventId: eventId,
        renewalCount: Number(current.renewalCount ?? 0) + 1,
        invoiceId: renewalInvoiceId,
        cancelAtPeriodEnd: false,
        jobsUsed: 0,
      };
      const updated = await this.persistWebhookSubscription(row, setFields, eventId, {
        failureReason: 1,
        cancelledAt: 1,
        cancelReason: 1,
      });
      if (!updated) {
        try {
          await (this.invoices as any).deleteOne?.({
            companyId: row.companyId,
            invoiceId: renewalInvoiceId,
          });
        } catch {
          /* best-effort cleanup */
        }
        const raced: any = plain(
          await this.subscriptions
            .findOne({ companyId: row.companyId, subscriptionId: row.subscriptionId })
            .lean(),
        );
        if (
          raced &&
          Array.isArray(raced.processedWebhookEvents) &&
          raced.processedWebhookEvents.includes(eventId)
        ) {
          return {
            received: true,
            eventId,
            duplicate: true,
            handled: true,
            subscriptionStatus: String(raced.status ?? ''),
          };
        }
        throw new ConflictException({
          code: 'SUBSCRIPTION_WEBHOOK_CONFLICT',
          message: 'Subscription changed concurrently while processing renewal webhook',
        });
      }
      await this.syncRiderSnapshot(updated);
      await this.writeAudit(
        'delivery.riderSubscription.renewed',
        row.companyId,
        'payment_webhook',
        row.subscriptionId,
        {
          ...this.auditSummary(updated),
          eventId,
          invoiceId: renewalInvoiceId,
        },
        beforeSummary,
      );
      return {
        received: true,
        eventId,
        duplicate: false,
        handled: true,
        subscriptionStatus: 'active',
      };
    }

    // Failure path: payment.failed / renewal failed.
    const failureReason =
      String(payload.reason ?? payload.failureReason ?? payload.error ?? 'PAYMENT_FAILED')
        .trim()
        .slice(0, 300) || 'PAYMENT_FAILED';
    const currentStatus = String(current.status ?? '').toLowerCase();
    const failedInvoiceId = `rinv_${now.getTime().toString(36)}_${randomBytes(5).toString('hex')}`;
    const failedInvoiceNumber = buildRiderInvoiceNumber(now, randomBytes(3).toString('hex'));

    if (currentStatus === 'scheduled') {
      const updated = await this.persistWebhookSubscription(
        row,
        {
          status: 'expired',
          paymentStatus: 'failed',
          failureReason,
          lastPaymentEventId: eventId,
          paymentReference,
        },
        eventId,
      );
      if (!updated) {
        return {
          received: true,
          eventId,
          duplicate: true,
          handled: true,
          subscriptionStatus: String(row.status ?? ''),
        };
      }
      await this.updateInvoiceForPayment(String(row.invoiceId ?? ''), row.companyId, {
        status: 'failed',
        failureReason,
        providerOrderId: paymentOrderForRow,
        paymentEventId: eventId,
      });
      await this.syncRiderSnapshot(updated);
      await this.writeAudit(
        'delivery.riderSubscription.payment_failed',
        row.companyId,
        'payment_webhook',
        row.subscriptionId,
        { ...this.auditSummary(updated), eventId, failureReason, invoiceId: row.invoiceId ?? null },
        beforeSummary,
      );
      return {
        received: true,
        eventId,
        duplicate: false,
        handled: true,
        subscriptionStatus: 'expired',
      };
    }

    let nextStatus = currentStatus;
    if (currentStatus === 'grace') nextStatus = 'past_due';
    else if (currentStatus === 'active' || currentStatus === 'renewal_due') nextStatus = currentStatus;
    else if (currentStatus === 'past_due' || currentStatus === 'cancelled_at_period_end') nextStatus = currentStatus;
    else nextStatus = currentStatus;

    // Failed attempt invoice: create unless subscription already expired and
    // there is no active coverage to record.
    if (currentStatus !== 'expired') {
      await this.createRenewalInvoice(row, {
        invoiceId: failedInvoiceId,
        invoiceNumber: failedInvoiceNumber,
        status: 'failed',
        now,
        paymentReference,
        providerOrderId: paymentOrderForRow,
        paymentEventId: eventId,
        failureReason,
      });
    }
    const setFields: Record<string, any> = {
      status: nextStatus,
      paymentStatus: 'failed',
      failureReason,
      lastPaymentEventId: eventId,
      paymentReference,
      ...(currentStatus === 'grace' && current.graceEndsAt
        ? { graceEndsAt: current.graceEndsAt }
        : {}),
    };
    const updated = await this.persistWebhookSubscription(row, setFields, eventId);
    if (!updated) {
      try {
        await (this.invoices as any).deleteOne?.({
          companyId: row.companyId,
          invoiceId: failedInvoiceId,
        });
      } catch {
        /* best-effort cleanup */
      }
      return {
        received: true,
        eventId,
        duplicate: true,
        handled: true,
        subscriptionStatus: String(row.status ?? ''),
      };
    }
    await this.syncRiderSnapshot(updated);
    await this.writeAudit(
      'delivery.riderSubscription.payment_failed',
      row.companyId,
      'payment_webhook',
      row.subscriptionId,
      {
        ...this.auditSummary(updated),
        eventId,
        failureReason,
        ...(currentStatus !== 'expired' ? { invoiceId: failedInvoiceId } : {}),
      },
      beforeSummary,
    );
    return {
      received: true,
      eventId,
      duplicate: false,
      handled: true,
      subscriptionStatus: nextStatus,
    };
  }
}
