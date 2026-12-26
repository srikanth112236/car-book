import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  Optional,
  ServiceUnavailableException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { AuditLogService } from '../../common/audit/audit-log.service';
import { RewardsPushService } from '../../delivery/rewards/rewards-push.service';
import { RIDES_FEATURE_FLAGS } from '../contracts/ride-domain';
import { RidesPaymentProviderService } from '../finance/ride-payment-provider.service';
import { RidePaymentService } from '../finance/ride-payment.service';
import {
  createDoc,
  findManyLean,
  findOneAndUpdateLean,
  findOneLean,
  normalizeNow,
} from '../rides/ride-store.utils';
import { isRideFeatureEnabled } from '../security/rides-feature-flags';
import type { RideCustomerPrincipal } from '../security/ride-customer-auth';
import {
  allocateRideSplitRefund,
  applyRideSplitInviteShortfall,
  buildRideSplitInviteToken,
  buildRideSplitReceiptId,
  deterministicRideSplitId,
  deterministicRideSplitInviteId,
  deterministicRideSplitPaymentId,
  hashRideSplitPhone,
  normalizeRideSplitPhone,
  resolveRideSplitConfig,
  validateRideSplitInvites,
  verifyRideSplitInviteToken,
  type RideSplitConfig,
} from './ride-split-fare.rules';
import {
  RideSplitInvite,
  type RideSplitInviteDocument,
} from './schemas/ride-split-invite.schema';
import { RideSplitPlan, type RideSplitPlanDocument } from './schemas/ride-split-plan.schema';

export interface RideSplitOptions {
  now?: Date;
  env?: NodeJS.ProcessEnv;
}

export interface RideSplitWebhookInput {
  eventKind: string;
  splitId?: string;
  splitInviteId?: string;
  rideId?: string;
  paymentId?: string;
  providerOrderId?: string;
  providerPaymentId?: string;
  amountPaise?: number;
  currency?: string;
  failureReason?: string;
  refundId?: string;
  eventId?: string;
  now?: Date;
  env?: NodeJS.ProcessEnv;
  actorId?: string;
}

export interface RideSplitWebhookResult {
  status: 'processed' | 'replayed' | 'ignored' | 'deferred';
  reason?: string;
  result?: Record<string, any>;
  companyId?: string;
  rideId?: string;
}

function clean(value: unknown): string {
  return typeof value === 'string' ? value.trim() : String(value ?? '').trim();
}

function safeInt(value: unknown): number {
  const num = Number(value);
  return Number.isSafeInteger(num) ? num : 0;
}

@Injectable()
export class RideSplitFareService {
  constructor(
    @InjectModel(RideSplitPlan.name)
    private readonly plans: Model<RideSplitPlanDocument>,
    @InjectModel(RideSplitInvite.name)
    private readonly invites: Model<RideSplitInviteDocument>,
    @Optional() private readonly payments?: RidePaymentService,
    @Optional() private readonly gateway?: RidesPaymentProviderService,
    @Optional() private readonly audit?: AuditLogService,
    @Optional() private readonly push?: RewardsPushService,
  ) {}

  private identity(customer: RideCustomerPrincipal): {
    companyId: string;
    customerId: string;
    userId?: string;
    phone?: string;
  } {
    const companyId = clean(customer?.companyId);
    const customerId = clean(customer?.customerId);
    if (!companyId || !customerId) {
      throw new ForbiddenException({
        code: 'RIDE_FORBIDDEN',
        message: 'Customer identity is incomplete',
      });
    }
    return {
      companyId,
      customerId,
      ...(clean(customer?.userId) ? { userId: clean(customer?.userId) } : {}),
      ...(clean(customer?.phone) ? { phone: clean(customer?.phone) } : {}),
    };
  }

  private assertFlag(env: NodeJS.ProcessEnv): void {
    if (!isRideFeatureEnabled(RIDES_FEATURE_FLAGS.ridesEnabled, env)) {
      throw new ServiceUnavailableException({
        code: 'RIDES_DISABLED',
        flag: RIDES_FEATURE_FLAGS.ridesEnabled,
        message: 'Local rides are disabled',
      });
    }
    if (!isRideFeatureEnabled(RIDES_FEATURE_FLAGS.splitFare, env)) {
      throw new ServiceUnavailableException({
        code: 'RIDES_DISABLED',
        flag: RIDES_FEATURE_FLAGS.splitFare,
        message: 'Split fare is disabled by feature flag RIDES_SPLIT_FARE_ENABLED',
      });
    }
  }

  private tokenSecret(env: NodeJS.ProcessEnv): string {
    const configured = clean(
      env?.RIDE_TRACKING_SECRET || env?.RIDE_QUOTE_SECRET || env?.RIDES_WEBHOOK_SECRET,
    );
    if (configured) return configured;
    if (String(env?.NODE_ENV || '').trim().toLowerCase() === 'production') return '';
    return 'rides-dev-split-invite-secret';
  }

  private inviteToken(plan: any, invite: any, env: NodeJS.ProcessEnv): string {
    return buildRideSplitInviteToken({
      rideId: String(plan.rideId),
      inviteId: String(invite.inviteId),
      expiresAt: invite.expiresAt,
      secret: this.tokenSecret(env),
    });
  }

  private invitePaymentLink(plan: any, invite: any, env: NodeJS.ProcessEnv): string {
    const token = this.inviteToken(plan, invite, env);
    return `wheelhouse://split/pay?rideId=${encodeURIComponent(String(plan.rideId))}&inviteId=${encodeURIComponent(String(invite.inviteId))}&token=${encodeURIComponent(token)}`;
  }

  private async writeAudit(entry: any): Promise<void> {
    if (!this.audit) return;
    try {
      await this.audit.write(entry);
    } catch {
      /* audit best-effort */
    }
  }

  private async notifyOwner(
    plan: any,
    input: { event: string; title: string; body: string; deepLink?: string; data?: Record<string, any> },
  ): Promise<void> {
    if (!this.push) return;
    try {
      await this.push.sendToCustomer({
        companyId: String(plan.companyId),
        customerId: String(plan.customerId),
        event: input.event,
        title: input.title,
        body: input.body,
        deepLink: input.deepLink ?? `wheelhouse://ride/payment/${String(plan.rideId)}`,
        data: {
          splitId: String(plan.splitId),
          rideId: String(plan.rideId),
          ...(input.data ?? {}),
        },
      });
    } catch {
      /* push is best-effort; split state is authoritative */
    }
  }

  private gatewayService(): RidesPaymentProviderService {
    if (!this.gateway) {
      throw new ServiceUnavailableException({
        code: 'RIDE_PAYMENT_PROVIDER_UNAVAILABLE',
        reasonCode: 'PAYMENT_PROVIDER_NOT_CONFIGURED',
        message: 'Payment gateway provider is not configured; no payment state was changed',
      });
    }
    return this.gateway;
  }

  private async loadPlan(companyId: string, rideId: string): Promise<any | null> {
    return findOneLean(this.plans, { companyId, rideId });
  }

  private async loadInvites(splitId: string): Promise<any[]> {
    return findManyLean(this.invites, { splitId }, undefined, {
      sort: { createdAt: 1 },
      limit: 50,
    });
  }

  private inviteView(
    plan: any,
    invite: any,
    env: NodeJS.ProcessEnv,
    options: { includeShareLink?: boolean } = {},
  ): Record<string, any> {
    return {
      inviteId: String(invite.inviteId),
      sharePaise: safeInt(invite.sharePaise),
      status: String(invite.status),
      expiresAt: new Date(invite.expiresAt).toISOString(),
      ...(invite.paymentId ? { paymentId: String(invite.paymentId) } : {}),
      ...(invite.provider ? { provider: String(invite.provider) } : {}),
      ...(invite.providerOrderId ? { providerOrderId: String(invite.providerOrderId) } : {}),
      ...(invite.providerPaymentId ? { providerPaymentId: String(invite.providerPaymentId) } : {}),
      ...(invite.paidAt ? { paidAt: new Date(invite.paidAt).toISOString() } : {}),
      ...(invite.receiptId ? { receiptId: String(invite.receiptId) } : {}),
      ...(safeInt(invite.refundedPaise) > 0 ? { refundedPaise: safeInt(invite.refundedPaise) } : {}),
      ...(invite.failureReason ? { failureReason: String(invite.failureReason) } : {}),
      ...(options.includeShareLink
        ? {
            inviteToken: this.inviteToken(plan, invite, env),
            paymentLink: this.invitePaymentLink(plan, invite, env),
          }
        : {}),
    };
  }

  private inviterPaymentView(entry: any): Record<string, any> {
    return {
      paymentId: String(entry.paymentId),
      amountPaise: safeInt(entry.amountPaise),
      status: String(entry.status),
      provider: String(entry.provider ?? ''),
      providerOrderId: String(entry.providerOrderId ?? ''),
      ...(entry.checkout && typeof entry.checkout === 'object'
        ? { checkout: { ...entry.checkout } }
        : {}),
      ...(entry.providerPaymentId ? { providerPaymentId: String(entry.providerPaymentId) } : {}),
      ...(entry.paidAt ? { paidAt: new Date(entry.paidAt).toISOString() } : {}),
      ...(entry.receiptId ? { receiptId: String(entry.receiptId) } : {}),
      ...(entry.failureReason ? { failureReason: String(entry.failureReason) } : {}),
      ...(safeInt(entry.refundedPaise) > 0 ? { refundedPaise: safeInt(entry.refundedPaise) } : {}),
    };
  }

  private planView(
    plan: any,
    invites: any[],
    env: NodeJS.ProcessEnv,
    config: RideSplitConfig,
    options: { includeShareLink?: boolean } = {},
  ): Record<string, any> {
    const inviterSharePaise = safeInt(plan.inviterSharePaise);
    const inviterPaidPaise = safeInt(plan.inviterPaidPaise);
    const collectedPaise = safeInt(plan.collectedPaise);
    const totalPayablePaise = safeInt(plan.totalPayablePaise);
    const inviterPayments = (Array.isArray(plan.payments) ? plan.payments : [])
      .filter((entry: any) => entry?.role === 'inviter')
      .map((entry: any) => this.inviterPaymentView(entry));
    return {
      splitId: String(plan.splitId),
      rideId: String(plan.rideId),
      status: String(plan.status),
      totalPayablePaise,
      inviterSharePaise,
      inviterPaidPaise,
      inviterOutstandingPaise: Math.max(0, inviterSharePaise - inviterPaidPaise),
      invitedTotalPaise: safeInt(plan.invitedTotalPaise),
      invitedPaidPaise: safeInt(plan.invitedPaidPaise),
      collectedPaise,
      remainingPaise: Math.max(0, totalPayablePaise - collectedPaise),
      totalRefundedPaise: safeInt(plan.totalRefundedPaise),
      failurePolicy: String(plan.failurePolicy || config.failurePolicy),
      currency: 'INR',
      expiresAt: new Date(plan.expiresAt).toISOString(),
      ...(plan.paidAt ? { paidAt: new Date(plan.paidAt).toISOString() } : {}),
      ...(plan.cancelledAt ? { cancelledAt: new Date(plan.cancelledAt).toISOString() } : {}),
      inviterPayments,
      invites: invites.map((invite) =>
        this.inviteView(plan, invite, env, { includeShareLink: options.includeShareLink !== false }),
      ),
      refunds: Array.isArray(plan.refunds) ? plan.refunds : [],
      disclosure: config.disclosure,
    };
  }

  private async persistPlan(plan: any, set: Record<string, any>): Promise<any | null> {
    return findOneAndUpdateLean(
      this.plans,
      { splitId: String(plan.splitId), version: Number(plan.version ?? 0) },
      { $set: { ...set, updatedAt: new Date() }, $inc: { version: 1 } },
      { new: true },
    );
  }

  private async persistInvite(invite: any, set: Record<string, any>): Promise<any | null> {
    return findOneAndUpdateLean(
      this.invites,
      { inviteId: String(invite.inviteId), version: Number(invite.version ?? 0) },
      { $set: { ...set, updatedAt: new Date() }, $inc: { version: 1 } },
      { new: true },
    );
  }

  private async createShareOrder(input: {
    companyId: string;
    rideId: string;
    splitId: string;
    customerId: string;
    role: 'inviter' | 'invitee';
    inviteId?: string;
    paymentId: string;
    amountPaise: number;
    env: NodeJS.ProcessEnv;
    now: Date;
  }): Promise<Record<string, any>> {
    const result = await this.gatewayService().createOrder({
      companyId: input.companyId,
      rideId: input.rideId,
      mode: 'online',
      amountPaise: input.amountPaise,
      receipt: `split_${input.paymentId}`.slice(0, 40),
      idempotencyKey: `rides_split:${input.splitId}:${input.paymentId}`,
      notes: {
        kind: input.role === 'invitee' ? 'split_invite' : 'split_inviter',
        splitId: input.splitId,
        ...(input.inviteId ? { inviteId: input.inviteId } : {}),
        rideId: input.rideId,
        companyId: input.companyId,
        customerId: input.customerId,
        paymentId: input.paymentId,
      },
      env: input.env,
      now: input.now,
    });
    if (Number(result.amountPaise) !== input.amountPaise) {
      throw new ServiceUnavailableException({
        code: 'RIDE_PAYMENT_PROVIDER_UNAVAILABLE',
        reasonCode: 'INVALID_ORDER_RESPONSE',
        message: 'Payment gateway returned an unexpected amount; no split state was changed',
      });
    }
    return {
      paymentId: input.paymentId,
      role: input.role,
      ...(input.inviteId ? { inviteId: input.inviteId } : {}),
      amountPaise: input.amountPaise,
      currency: 'INR',
      status: 'pending',
      provider: result.provider,
      providerOrderId: result.providerOrderId,
      ...(result.checkout ? { checkout: { ...result.checkout } } : {}),
      gatewayMode: result.gatewayMode,
      live: result.live === true,
      devMode: result.devMode === true,
      disclosure: result.disclosure,
      createdAt: input.now.toISOString(),
    };
  }

  /** Create/reuse a pending gateway order for an invitee's share. */
  private async ensureInvitePayment(
    plan: any,
    invite: any,
    env: NodeJS.ProcessEnv,
    now: Date,
  ): Promise<{ plan: any; invite: any; entry: any }> {
    if (String(invite.status) !== 'pending') {
      throw new ConflictException({
        code: 'RIDE_SPLIT_INVITE_NOT_PAYABLE',
        reasonCode: `INVITE_${String(invite.status).toUpperCase()}`,
        message: `Invite is ${String(invite.status)} and cannot be paid`,
        splitId: String(plan.splitId),
        inviteId: String(invite.inviteId),
      });
    }
    const payments: any[] = Array.isArray(plan.payments) ? plan.payments.map((p: any) => ({ ...p })) : [];
    const existing = [...payments]
      .reverse()
      .find(
        (entry: any) =>
          entry?.role === 'invitee' &&
          entry.inviteId === invite.inviteId &&
          entry.status === 'pending',
      );
    if (existing) {
      return { plan, invite, entry: existing };
    }
    const paymentId = deterministicRideSplitPaymentId({
      splitId: String(plan.splitId),
      role: 'invitee',
      inviteId: String(invite.inviteId),
      sequence: payments.length,
    });
    const entry = await this.createShareOrder({
      companyId: String(plan.companyId),
      rideId: String(plan.rideId),
      splitId: String(plan.splitId),
      customerId: String(plan.customerId),
      role: 'invitee',
      inviteId: String(invite.inviteId),
      paymentId,
      amountPaise: safeInt(invite.sharePaise),
      env,
      now,
    });
    payments.push(entry);
    const updatedPlan = await this.persistPlan(plan, { payments });
    if (!updatedPlan) {
      throw new ConflictException({
        code: 'RIDE_INVALID_TRANSITION',
        reasonCode: 'SPLIT_CHANGED',
        message: 'Split changed while creating the invite payment order; retry',
        splitId: String(plan.splitId),
      });
    }
    const updatedInvite =
      (await this.persistInvite(invite, {
        paymentId,
        provider: entry.provider,
        providerOrderId: entry.providerOrderId,
      })) ?? { ...invite, paymentId, provider: entry.provider, providerOrderId: entry.providerOrderId };
    return { plan: updatedPlan, invite: updatedInvite, entry };
  }

  /** Create/reuse a pending gateway order for the inviter's outstanding share. */
  private async ensureInviterPayment(
    plan: any,
    env: NodeJS.ProcessEnv,
    now: Date,
  ): Promise<{ plan: any; entry: any | null }> {
    const outstanding = Math.max(
      0,
      safeInt(plan.inviterSharePaise) - safeInt(plan.inviterPaidPaise),
    );
    if (outstanding <= 0) return { plan, entry: null };
    const payments: any[] = Array.isArray(plan.payments) ? plan.payments.map((p: any) => ({ ...p })) : [];
    const existing = [...payments]
      .reverse()
      .find(
        (entry: any) =>
          entry?.role === 'inviter' &&
          entry.status === 'pending' &&
          safeInt(entry.amountPaise) === outstanding,
      );
    if (existing) return { plan, entry: existing };
    // Any older pending inviter order for a different amount is superseded.
    for (const entry of payments) {
      if (entry?.role === 'inviter' && entry.status === 'pending') entry.status = 'superseded';
    }
    const paymentId = deterministicRideSplitPaymentId({
      splitId: String(plan.splitId),
      role: 'inviter',
      sequence: payments.length,
    });
    const entry = await this.createShareOrder({
      companyId: String(plan.companyId),
      rideId: String(plan.rideId),
      splitId: String(plan.splitId),
      customerId: String(plan.customerId),
      role: 'inviter',
      paymentId,
      amountPaise: outstanding,
      env,
      now,
    });
    payments.push(entry);
    const updatedPlan = await this.persistPlan(plan, { payments });
    if (!updatedPlan) {
      throw new ConflictException({
        code: 'RIDE_INVALID_TRANSITION',
        reasonCode: 'SPLIT_CHANGED',
        message: 'Split changed while creating the inviter payment order; retry',
        splitId: String(plan.splitId),
      });
    }
    return { plan: updatedPlan, entry };
  }

  /**
   * Expire unpaid invites past `expiresAt`; policy `inviter_covers` shifts the
   * unpaid share to the inviter so total collection still equals the fare.
   */
  private async reconcileExpiredInvites(
    plan: any,
    invites: any[],
    env: NodeJS.ProcessEnv,
    now: Date,
    actorId = 'split_expiry',
  ): Promise<{ plan: any; invites: any[]; expired: any[] }> {
    if (String(plan.status) !== 'pending') return { plan, invites, expired: [] };
    const config = resolveRideSplitConfig(env);
    const expiredInvites = invites.filter(
      (invite) =>
        String(invite.status) === 'pending' && new Date(invite.expiresAt).getTime() <= now.getTime(),
    );
    if (!expiredInvites.length) return { plan, invites, expired: [] };
    let inviterSharePaise = safeInt(plan.inviterSharePaise);
    let invitedTotalPaise = safeInt(plan.invitedTotalPaise);
    const payments: any[] = Array.isArray(plan.payments) ? plan.payments.map((p: any) => ({ ...p })) : [];
    const updatedInvites: any[] = [];
    for (const invite of expiredInvites) {
      const updatedInvite = await this.persistInvite(invite, {
        status: 'expired',
        failureReason: 'INVITE_EXPIRED',
      });
      if (!updatedInvite) continue;
      const shortfall = applyRideSplitInviteShortfall({
        inviterSharePaise,
        invitedTotalPaise,
        sharePaise: safeInt(invite.sharePaise),
      });
      inviterSharePaise = shortfall.inviterSharePaise;
      invitedTotalPaise = shortfall.invitedTotalPaise;
      for (const entry of payments) {
        if (entry?.role === 'invitee' && entry.inviteId === invite.inviteId && entry.status === 'pending') {
          entry.status = 'expired';
        }
      }
      updatedInvites.push(updatedInvite);
      await this.writeAudit({
        companyId: String(plan.companyId),
        actorId,
        action: 'rides.split.invite_expired',
        entity: 'rides.rideSplitInvite',
        entityId: String(invite.inviteId),
        before: { status: 'pending', sharePaise: safeInt(invite.sharePaise) },
        after: {
          status: 'expired',
          splitId: String(plan.splitId),
          rideId: String(plan.rideId),
          coveredByInviterPaise: shortfall.coveredPaise,
          policy: config.failurePolicy,
        },
      });
      await this.notifyOwner(plan, {
        event: 'ride.split_invite_expired',
        title: 'Split share expired',
        body: `An invite was not paid before expiry. You now cover that share under the inviter-covers policy.`,
        data: { inviteId: String(invite.inviteId) },
      });
    }
    if (!updatedInvites.length) return { plan, invites, expired: [] };
    let updatedPlan = await this.persistPlan(plan, {
      inviterSharePaise,
      invitedTotalPaise,
      payments,
    });
    if (!updatedPlan) {
      updatedPlan = (await findOneLean(this.plans, { splitId: String(plan.splitId) })) ?? plan;
    }
    // Lazily create a top-up inviter order covering the shifted shortfall.
    const ensured = await this.ensureInviterPayment(updatedPlan, env, now);
    const freshInvites = await this.loadInvites(String(updatedPlan.splitId));
    return { plan: ensured.plan, invites: freshInvites, expired: updatedInvites };
  }

  private async authorizeInviteAccess(
    plan: any,
    invite: any,
    identity: { customerId: string; phone?: string; companyId: string },
    inviteToken: string | undefined,
    now: Date,
    env: NodeJS.ProcessEnv,
  ): Promise<boolean> {
    if (String(plan.customerId) === identity.customerId) return true;
    if (inviteToken) {
      const valid = verifyRideSplitInviteToken({
        token: inviteToken,
        rideId: String(plan.rideId),
        inviteId: String(invite.inviteId),
        now,
        secret: this.tokenSecret(env),
      });
      if (valid) return true;
    }
    const local = normalizeRideSplitPhone(identity.phone);
    if (local) {
      const phoneHash = hashRideSplitPhone(String(plan.companyId), local);
      if (phoneHash === String(invite.inviteePhoneHash)) return true;
    }
    return false;
  }

  /** POST /portal/rides/{id}/split — create the split plan + invites. */
  async createSplit(
    customer: RideCustomerPrincipal,
    rideIdInput: string,
    dto: Record<string, any> = {},
    options: RideSplitOptions = {},
  ): Promise<Record<string, any>> {
    const { companyId, customerId, userId } = this.identity(customer);
    const rideId = clean(rideIdInput);
    if (!rideId) throw new BadRequestException('rideId is required');
    const now = normalizeNow(options.now);
    const env = options.env ?? process.env;
    this.assertFlag(env);
    if (!this.payments) {
      throw new ServiceUnavailableException({
        code: 'RIDE_SPLIT_UNAVAILABLE',
        message: 'Split fare payment service is not configured',
      });
    }
    const config = resolveRideSplitConfig(env);
    const context = await this.payments.getSplitRideContext({
      companyId,
      rideId,
      customerId,
      now,
      env,
    });
    const existing = await this.loadPlan(companyId, rideId);
    if (existing) {
      if (String(existing.status) === 'pending' || String(existing.status) === 'paid') {
        let plan = existing;
        let invites = await this.loadInvites(String(plan.splitId));
        if (String(plan.status) === 'pending') {
          const reconciled = await this.reconcileExpiredInvites(plan, invites, env, now, userId ?? customerId);
          plan = reconciled.plan;
          invites = reconciled.invites;
        }
        const view = this.planView(plan, invites, env, config);
        return {
          ...view,
          replayed: true,
          ...(String(plan.status) === 'pending'
            ? { inviterPayment: view.inviterPayments.find((p: any) => p.status === 'pending') ?? null }
            : {}),
        };
      }
      throw new ConflictException({
        code: 'RIDE_SPLIT_ALREADY_EXISTS',
        reasonCode: 'SPLIT_CLOSED',
        message: `A split for this ride already exists with status ${String(existing.status)}`,
        rideId,
      });
    }
    const splitId = deterministicRideSplitId(companyId, rideId);
    const draft = validateRideSplitInvites({
      companyId,
      splitId,
      totalPayablePaise: context.totalPayablePaise,
      invites: dto?.invites,
      config,
    });
    const expiresAt = new Date(now.getTime() + config.inviteTtlMinutes * 60_000);
    const planDoc: Record<string, any> = {
      splitId,
      companyId,
      rideId,
      customerId,
      totalPayablePaise: draft.totalPayablePaise,
      inviterSharePaise: draft.inviterSharePaise,
      invitedTotalPaise: draft.invitedTotalPaise,
      inviterPaidPaise: 0,
      invitedPaidPaise: 0,
      collectedPaise: 0,
      totalRefundedPaise: 0,
      status: 'pending',
      failurePolicy: config.failurePolicy,
      currency: 'INR',
      expiresAt,
      payments: [],
      refunds: [],
      createdBy: userId ?? customerId,
      version: 0,
      createdAt: now,
      updatedAt: now,
    };
    await createDoc(this.plans, planDoc);
    for (const invite of draft.invites) {
      await createDoc(this.invites, {
        inviteId: invite.inviteId,
        splitId,
        companyId,
        rideId,
        inviterId: customerId,
        inviteePhoneHash: invite.inviteePhoneHash,
        sharePaise: invite.sharePaise,
        status: 'pending',
        expiresAt,
        refundedPaise: 0,
        version: 0,
        createdAt: now,
        updatedAt: now,
      });
    }
    let plan = planDoc;
    const ensured = await this.ensureInviterPayment(plan, env, now);
    plan = ensured.plan;
    const invites = await this.loadInvites(splitId);
    await this.writeAudit({
      companyId,
      actorId: userId ?? customerId,
      action: 'rides.split.created',
      entity: 'rides.rideSplitPlan',
      entityId: splitId,
      after: {
        splitId,
        rideId,
        customerId,
        totalPayablePaise: draft.totalPayablePaise,
        inviterSharePaise: plan.inviterSharePaise,
        invitedTotalPaise: draft.invitedTotalPaise,
        inviteCount: draft.invites.length,
        inviteePhoneHashes: draft.invites.map((invite) => invite.inviteePhoneHash),
        failurePolicy: config.failurePolicy,
        expiresAt: expiresAt.toISOString(),
        inviterPaymentId: ensured.entry?.paymentId ?? null,
        inviterProviderOrderId: ensured.entry?.providerOrderId ?? null,
      },
    });
    const view = this.planView(plan, invites, env, config);
    return {
      ...view,
      inviterPayment: view.inviterPayments.find((p: any) => p.status === 'pending') ?? null,
    };
  }

  /** GET /portal/rides/{id}/split — inviter/ride owner view. */
  async getSplit(
    customer: RideCustomerPrincipal,
    rideIdInput: string,
    options: RideSplitOptions = {},
  ): Promise<Record<string, any>> {
    const { companyId, customerId, userId } = this.identity(customer);
    const rideId = clean(rideIdInput);
    const now = normalizeNow(options.now);
    const env = options.env ?? process.env;
    this.assertFlag(env);
    const config = resolveRideSplitConfig(env);
    const plan = await this.loadPlan(companyId, rideId);
    if (!plan) {
      throw new NotFoundException({
        code: 'RIDE_SPLIT_NOT_FOUND',
        message: 'No split fare plan exists for this ride',
        rideId,
      });
    }
    if (String(plan.customerId) !== customerId) {
      throw new ForbiddenException({
        code: 'RIDE_FORBIDDEN',
        message: 'Only the booking customer can view the split fare plan',
        rideId,
      });
    }
    let invites = await this.loadInvites(String(plan.splitId));
    const reconciled = await this.reconcileExpiredInvites(plan, invites, env, now, userId ?? customerId);
    const view = this.planView(reconciled.plan, reconciled.invites, env, config);
    return {
      ...view,
      inviterPayment:
        view.inviterPayments.find((p: any) => p.status === 'pending') ?? null,
    };
  }

  /** POST /portal/rides/{id}/split/invites/{inviteId}/pay — create/reuse invite share order. */
  async payInvite(
    customer: RideCustomerPrincipal,
    rideIdInput: string,
    inviteIdInput: string,
    dto: Record<string, any> = {},
    options: RideSplitOptions = {},
  ): Promise<Record<string, any>> {
    const identity = this.identity(customer);
    const rideId = clean(rideIdInput);
    const inviteId = clean(inviteIdInput);
    const now = normalizeNow(options.now);
    const env = options.env ?? process.env;
    this.assertFlag(env);
    const plan = await this.loadPlan(identity.companyId, rideId);
    if (!plan) {
      throw new NotFoundException({
        code: 'RIDE_SPLIT_NOT_FOUND',
        message: 'No split fare plan exists for this ride',
        rideId,
      });
    }
    const invite = await findOneLean(this.invites, {
      splitId: String(plan.splitId),
      inviteId,
    });
    if (!invite) {
      throw new NotFoundException({
        code: 'RIDE_SPLIT_INVITE_NOT_FOUND',
        message: 'Split invite not found',
        rideId,
        inviteId,
      });
    }
    const inviteToken = clean(dto?.inviteToken) || undefined;
    const allowed = await this.authorizeInviteAccess(plan, invite, identity, inviteToken, now, env);
    if (!allowed) {
      throw new ForbiddenException({
        code: 'RIDE_FORBIDDEN',
        message: 'A valid invite link or matching account is required to pay this split share',
        rideId,
        inviteId,
      });
    }
    const config = resolveRideSplitConfig(env);
    let currentPlan = plan;
    let currentInvite = invite;
    if (String(currentPlan.status) === 'pending') {
      const reconciled = await this.reconcileExpiredInvites(
        currentPlan,
        await this.loadInvites(String(currentPlan.splitId)),
        env,
        now,
        identity.userId ?? identity.customerId,
      );
      currentPlan = reconciled.plan;
      currentInvite =
        reconciled.invites.find((row) => String(row.inviteId) === inviteId) ?? currentInvite;
    }
    if (String(currentPlan.status) === 'paid') {
      const refreshed = await findOneLean(this.invites, { inviteId });
      return {
        splitId: String(currentPlan.splitId),
        rideId,
        inviteId,
        status: String((refreshed ?? currentInvite).status),
        sharePaise: safeInt(currentInvite.sharePaise),
        paid: true,
        replayed: true,
        disclosure: config.disclosure,
        ...this.inviteView(currentPlan, refreshed ?? currentInvite, env),
      };
    }
    if (String(currentPlan.status) !== 'pending') {
      throw new ConflictException({
        code: 'RIDE_SPLIT_NOT_PENDING',
        reasonCode: `SPLIT_${String(currentPlan.status).toUpperCase()}`,
        message: `Split is ${String(currentPlan.status)} and cannot be paid`,
        rideId,
        inviteId,
      });
    }
    if (String(currentInvite.status) === 'paid') {
      return {
        splitId: String(currentPlan.splitId),
        rideId,
        inviteId,
        status: 'paid',
        sharePaise: safeInt(currentInvite.sharePaise),
        paid: true,
        replayed: true,
        disclosure: config.disclosure,
        ...this.inviteView(currentPlan, currentInvite, env),
      };
    }
    const ensured = await this.ensureInvitePayment(currentPlan, currentInvite, env, now);
    const entry = ensured.entry;
    return {
      splitId: String(ensured.plan.splitId),
      rideId,
      inviteId,
      sharePaise: safeInt(currentInvite.sharePaise),
      status: 'pending',
      paymentId: String(entry.paymentId),
      provider: String(entry.provider ?? ''),
      providerOrderId: String(entry.providerOrderId ?? ''),
      amountPaise: safeInt(entry.amountPaise),
      currency: 'INR',
      live: entry.live === true,
      devMode: entry.devMode === true,
      ...(entry.checkout && typeof entry.checkout === 'object' ? { checkout: { ...entry.checkout } } : {}),
      expiresAt: new Date(currentInvite.expiresAt).toISOString(),
      disclosure: String(entry.disclosure ?? config.disclosure),
    };
  }

  /** GET /portal/rides/{id}/split/invites/{inviteId} — invite payment status. */
  async getInviteStatus(
    customer: RideCustomerPrincipal,
    rideIdInput: string,
    inviteIdInput: string,
    inviteTokenInput: unknown,
    options: RideSplitOptions = {},
  ): Promise<Record<string, any>> {
    const identity = this.identity(customer);
    const rideId = clean(rideIdInput);
    const inviteId = clean(inviteIdInput);
    const now = normalizeNow(options.now);
    const env = options.env ?? process.env;
    this.assertFlag(env);
    const config = resolveRideSplitConfig(env);
    const plan = await this.loadPlan(identity.companyId, rideId);
    if (!plan) {
      throw new NotFoundException({
        code: 'RIDE_SPLIT_NOT_FOUND',
        message: 'No split fare plan exists for this ride',
        rideId,
      });
    }
    const inviteToken = clean(inviteTokenInput) || undefined;
    let currentPlan = plan;
    let currentInvite = await findOneLean(this.invites, {
      splitId: String(plan.splitId),
      inviteId,
    });
    if (!currentInvite) {
      throw new NotFoundException({
        code: 'RIDE_SPLIT_INVITE_NOT_FOUND',
        message: 'Split invite not found',
        rideId,
        inviteId,
      });
    }
    const allowed = await this.authorizeInviteAccess(
      currentPlan,
      currentInvite,
      identity,
      inviteToken,
      now,
      env,
    );
    if (!allowed) {
      throw new ForbiddenException({
        code: 'RIDE_FORBIDDEN',
        message: 'A valid invite link or matching account is required to view this split share',
        rideId,
        inviteId,
      });
    }
    if (String(currentPlan.status) === 'pending') {
      const reconciled = await this.reconcileExpiredInvites(
        currentPlan,
        await this.loadInvites(String(currentPlan.splitId)),
        env,
        now,
        identity.userId ?? identity.customerId,
      );
      currentPlan = reconciled.plan;
      currentInvite =
        reconciled.invites.find((row) => String(row.inviteId) === inviteId) ?? currentInvite;
    }
    const payments: any[] = Array.isArray(currentPlan.payments) ? currentPlan.payments : [];
    const entry =
      [...payments]
        .reverse()
        .find((p: any) => p?.role === 'invitee' && p.inviteId === inviteId && p.status === 'pending') ??
      [...payments].reverse().find((p: any) => p?.role === 'invitee' && p.inviteId === inviteId) ??
      null;
    const converted = this.inviteView(currentPlan, currentInvite, env);
    return {
      splitId: String(currentPlan.splitId),
      rideId,
      ...converted,
      ...(entry
        ? {
            amountPaise: safeInt(entry.amountPaise),
            paymentId: String(entry.paymentId),
            provider: String(entry.provider ?? ''),
            providerOrderId: String(entry.providerOrderId ?? ''),
            live: entry.live === true,
            devMode: entry.devMode === true,
            ...(entry.checkout && typeof entry.checkout === 'object'
              ? { checkout: { ...entry.checkout } }
              : {}),
          }
        : {}),
      planStatus: String(currentPlan.status),
      disclosure: config.disclosure,
    };
  }

  /** POST /portal/rides/{id}/split/inviter/pay — create/reuse inviter share order. */
  async payInviter(
    customer: RideCustomerPrincipal,
    rideIdInput: string,
    options: RideSplitOptions = {},
  ): Promise<Record<string, any>> {
    const identity = this.identity(customer);
    const rideId = clean(rideIdInput);
    const now = normalizeNow(options.now);
    const env = options.env ?? process.env;
    this.assertFlag(env);
    const config = resolveRideSplitConfig(env);
    const plan = await this.loadPlan(identity.companyId, rideId);
    if (!plan) {
      throw new NotFoundException({
        code: 'RIDE_SPLIT_NOT_FOUND',
        message: 'No split fare plan exists for this ride',
        rideId,
      });
    }
    if (String(plan.customerId) !== identity.customerId) {
      throw new ForbiddenException({
        code: 'RIDE_FORBIDDEN',
        message: 'Only the booking customer can pay the inviter share',
        rideId,
      });
    }
    if (String(plan.status) === 'paid') {
      return {
        splitId: String(plan.splitId),
        rideId,
        status: 'paid',
        outstandingPaise: 0,
        paid: true,
        replayed: true,
        disclosure: config.disclosure,
      };
    }
    if (String(plan.status) !== 'pending') {
      throw new ConflictException({
        code: 'RIDE_SPLIT_NOT_PENDING',
        reasonCode: `SPLIT_${String(plan.status).toUpperCase()}`,
        message: `Split is ${String(plan.status)} and cannot be paid`,
        rideId,
      });
    }
    const reconciled = await this.reconcileExpiredInvites(
      plan,
      await this.loadInvites(String(plan.splitId)),
      env,
      now,
      identity.userId ?? identity.customerId,
    );
    const ensured = await this.ensureInviterPayment(reconciled.plan, env, now);
    if (!ensured.entry) {
      return {
        splitId: String(ensured.plan.splitId),
        rideId,
        status: 'inviter_share_paid',
        outstandingPaise: 0,
        amountPaise: 0,
        disclosure: config.disclosure,
      };
    }
    return {
      splitId: String(ensured.plan.splitId),
      rideId,
      status: 'pending',
      paymentId: String(ensured.entry.paymentId),
      provider: String(ensured.entry.provider ?? ''),
      providerOrderId: String(ensured.entry.providerOrderId ?? ''),
      amountPaise: safeInt(ensured.entry.amountPaise),
      outstandingPaise: Math.max(
        0,
        safeInt(ensured.plan.inviterSharePaise) - safeInt(ensured.plan.inviterPaidPaise),
      ),
      currency: 'INR',
      live: ensured.entry.live === true,
      devMode: ensured.entry.devMode === true,
      ...(ensured.entry.checkout && typeof ensured.entry.checkout === 'object'
        ? { checkout: { ...ensured.entry.checkout } }
        : {}),
      disclosure: String(ensured.entry.disclosure ?? config.disclosure),
    };
  }

  private async refundPayments(
    plan: any,
    payments: any[],
    entriesToRefund: any[],
    env: NodeJS.ProcessEnv,
    now: Date,
    reason: string,
    actorId: string,
  ): Promise<{ allocations: any[]; totalRefundedPaise: number }> {
    const allocations: any[] = [];
    let totalRefundedPaise = 0;
    for (const entry of entriesToRefund) {
      const paid = safeInt(entry.amountPaise);
      const already = safeInt(entry.refundedPaise);
      const refundable = Math.max(0, paid - already);
      if (!refundable || !entry.providerPaymentId) continue;
      let providerRefundId: string | undefined;
      let status = 'failed';
      try {
        const refund = await this.gatewayService().createRefund({
          companyId: String(plan.companyId),
          rideId: String(plan.rideId),
          refundId: `split_${String(entry.paymentId)}_${now.getTime().toString(36)}`,
          paymentReference: String(entry.providerPaymentId),
          amountPaise: refundable,
          currency: 'INR',
          receipt: `split_${String(entry.paymentId)}`.slice(0, 40),
          reason,
          idempotencyKey: `rides_split_refund:${String(plan.splitId)}:${String(entry.paymentId)}:${String(entry.providerPaymentId)}`,
          notes: {
            kind: 'split_refund',
            splitId: String(plan.splitId),
            ...(entry.inviteId ? { inviteId: String(entry.inviteId) } : {}),
            paymentId: String(entry.paymentId),
            rideId: String(plan.rideId),
          },
          env,
          now,
        });
        providerRefundId = refund.providerRefundId;
        status = refund.status === 'processed' || refund.status === 'pending' ? 'requested' : 'failed';
      } catch {
        status = 'failed';
      }
      entry.refundedPaise = already + (status === 'failed' ? 0 : refundable);
      if (status !== 'failed') {
        totalRefundedPaise += refundable;
        if (entry.role === 'invitee' && entry.inviteId) {
          const inviteRow = await findOneLean(this.invites, { inviteId: String(entry.inviteId) });
          if (inviteRow) {
            const nextRefunded = safeInt(inviteRow.refundedPaise) + refundable;
            await this.persistInvite(inviteRow, {
              refundedPaise: nextRefunded,
              ...(nextRefunded >= safeInt(inviteRow.sharePaise) ? { status: 'refunded' } : {}),
            });
          }
        }
      }
      allocations.push({
        paymentId: String(entry.paymentId),
        role: String(entry.role),
        ...(entry.inviteId ? { inviteId: String(entry.inviteId) } : {}),
        amountPaise: refundable,
        ...(providerRefundId ? { providerRefundId } : {}),
        status,
      });
      await this.writeAudit({
        companyId: String(plan.companyId),
        actorId,
        action: 'rides.split.refund_requested',
        entity: 'rides.rideSplitPlan',
        entityId: String(plan.splitId),
        after: {
          splitId: String(plan.splitId),
          rideId: String(plan.rideId),
          paymentId: String(entry.paymentId),
          amountPaise: refundable,
          status,
          providerRefundId: providerRefundId ?? null,
          reason,
        },
      });
    }
    void payments;
    return { allocations, totalRefundedPaise };
  }

  /** POST /portal/rides/{id}/split/cancel — cancel pending split + refund captured shares. */
  async cancelSplit(
    customer: RideCustomerPrincipal,
    rideIdInput: string,
    options: RideSplitOptions = {},
  ): Promise<Record<string, any>> {
    const identity = this.identity(customer);
    const rideId = clean(rideIdInput);
    const now = normalizeNow(options.now);
    const env = options.env ?? process.env;
    this.assertFlag(env);
    const config = resolveRideSplitConfig(env);
    const plan = await this.loadPlan(identity.companyId, rideId);
    if (!plan) {
      throw new NotFoundException({
        code: 'RIDE_SPLIT_NOT_FOUND',
        message: 'No split fare plan exists for this ride',
        rideId,
      });
    }
    if (String(plan.customerId) !== identity.customerId) {
      throw new ForbiddenException({
        code: 'RIDE_FORBIDDEN',
        message: 'Only the booking customer can cancel the split fare plan',
        rideId,
      });
    }
    const actorId = identity.userId ?? identity.customerId;
    let invites = await this.loadInvites(String(plan.splitId));
    if (String(plan.status) === 'cancelled') {
      return { ...this.planView(plan, invites, env, config), replayed: true };
    }
    if (String(plan.status) === 'paid') {
      throw new ConflictException({
        code: 'RIDE_SPLIT_ALREADY_PAID',
        message: 'A fully paid split cannot be cancelled',
        rideId,
      });
    }
    if (String(plan.status) === 'failed') {
      return { ...this.planView(plan, invites, env, config), replayed: true };
    }
    const payments: any[] = Array.isArray(plan.payments) ? plan.payments.map((p: any) => ({ ...p })) : [];
    const paidEntries = payments.filter((entry: any) => entry.status === 'paid');
    const refunded = await this.refundPayments(
      plan,
      payments,
      paidEntries,
      env,
      now,
      'SPLIT_CANCELLED',
      actorId,
    );
    for (const invite of invites) {
      if (String(invite.status) === 'pending') {
        await this.persistInvite(invite, { status: 'cancelled', failureReason: 'SPLIT_CANCELLED' });
      }
    }
    for (const entry of payments) {
      if (entry.status === 'pending' || entry.status === 'superseded') entry.status = 'cancelled';
    }
    const planRefunds = Array.isArray(plan.refunds) ? [...plan.refunds] : [];
    if (refunded.allocations.length) {
      planRefunds.push({
        refundId: `cancel_${String(plan.splitId)}_${now.getTime().toString(36)}`,
        amountPaise: refunded.totalRefundedPaise,
        allocations: refunded.allocations,
        status: refunded.allocations.every((a) => a.status === 'requested') ? 'requested' : 'partial',
        at: now.toISOString(),
        source: 'split_cancel',
      });
    }
    const updated = await this.persistPlan(plan, {
      status: 'cancelled',
      cancelledAt: now,
      payments,
      refunds: planRefunds,
      totalRefundedPaise: safeInt(plan.totalRefundedPaise) + refunded.totalRefundedPaise,
    });
    if (!updated) {
      throw new ConflictException({
        code: 'RIDE_INVALID_TRANSITION',
        reasonCode: 'SPLIT_CHANGED',
        message: 'Split changed while cancelling; retry',
        rideId,
      });
    }
    invites = await this.loadInvites(String(updated.splitId));
    await this.writeAudit({
      companyId: identity.companyId,
      actorId,
      action: 'rides.split.cancelled',
      entity: 'rides.rideSplitPlan',
      entityId: String(updated.splitId),
      before: { status: String(plan.status) },
      after: {
        status: 'cancelled',
        splitId: String(updated.splitId),
        rideId,
        refundedPaise: refunded.totalRefundedPaise,
        refundAllocations: refunded.allocations,
      },
    });
    return this.planView(updated, invites, env, config);
  }

  private locateEntry(
    plan: any,
    input: { splitInviteId?: string; paymentId?: string; providerOrderId?: string; amountPaise?: number },
  ): { entry: any | null; invite: any | null } {
    const payments: any[] = Array.isArray(plan.payments) ? plan.payments : [];
    const inviteId = clean(input.splitInviteId);
    const paymentId = clean(input.paymentId);
    const providerOrderId = clean(input.providerOrderId);
    const entries = payments.filter((entry: any) => {
      if (inviteId && !(entry?.role === 'invitee' && entry.inviteId === inviteId)) return false;
      if (!inviteId && entry?.role !== 'inviter') return false;
      return ['pending', 'superseded', 'paid', 'failed', 'refunded', 'cancelled', 'expired'].includes(
        String(entry?.status),
      );
    });
    const byPaymentId =
      (paymentId && entries.find((entry) => String(entry.paymentId) === paymentId)) || null;
    const byOrderId =
      (providerOrderId &&
        entries.find((entry) => String(entry.providerOrderId) === providerOrderId)) ||
      null;
    const byAmount =
      (input.amountPaise !== undefined &&
        [...entries]
          .reverse()
          .find(
            (entry) =>
              entry.status === 'pending' && safeInt(entry.amountPaise) === safeInt(input.amountPaise),
          )) ||
      null;
    const entry =
      byPaymentId ??
      byOrderId ??
      byAmount ??
      [...entries].reverse().find((item) => item.status === 'pending') ??
      [...entries].reverse()[0] ??
      null;
    return { entry, invite: null };
  }

  /** Verified split-share payment webhook (capture/failure/refund). */
  async handleSplitWebhook(input: RideSplitWebhookInput): Promise<RideSplitWebhookResult> {
    const now = normalizeNow(input?.now);
    const env = input?.env ?? process.env;
    const splitId = clean(input?.splitId);
    if (!this.plans || !splitId) {
      return { status: 'deferred', reason: 'SPLIT_NOT_FOUND' };
    }
    const plan = await findOneLean(this.plans, { splitId });
    if (!plan) {
      return {
        status: 'deferred',
        reason: 'SPLIT_NOT_FOUND',
        ...(clean(input?.rideId) ? { rideId: clean(input.rideId) } : {}),
      };
    }
    const companyId = String(plan.companyId);
    const rideId = String(plan.rideId);
    const common = { companyId, rideId };
    const kind = clean(input?.eventKind).toLowerCase();
    const actorId = clean(input?.actorId) || 'payment_webhook';
    const eventId = clean(input?.eventId);
    if (!['captured', 'failed', 'refunded'].includes(kind)) {
      return { ...common, status: 'ignored', reason: 'EVENT_TYPE_IGNORED', result: { splitId } };
    }
    const splitInviteId = clean(input?.splitInviteId) || undefined;
    const located = this.locateEntry(plan, {
      ...(splitInviteId ? { splitInviteId } : {}),
      paymentId: clean(input?.paymentId),
      providerOrderId: clean(input?.providerOrderId),
      ...(input?.amountPaise !== undefined ? { amountPaise: input.amountPaise } : {}),
    });
    let planDoc = { ...plan };
    let payments: any[] = Array.isArray(planDoc.payments)
      ? planDoc.payments.map((p: any) => ({ ...p }))
      : [];
    let entryIndex = located.entry
      ? payments.findIndex((p) => String(p.paymentId) === String(located.entry.paymentId))
      : -1;
    let entry = entryIndex >= 0 ? payments[entryIndex] : null;
    if (!entry) return { ...common, status: 'deferred', reason: 'SPLIT_PAYMENT_NOT_FOUND' };
    const invite =
      entry.role === 'invitee'
        ? await findOneLean(this.invites, {
            splitId,
            inviteId: String(entry.inviteId),
          })
        : null;
    const config = resolveRideSplitConfig(env);

    if (kind === 'captured') {
      const providerPaymentId = clean(input?.providerPaymentId) || clean(input?.eventId);
      if (!providerPaymentId) {
        return { ...common, status: 'deferred', reason: 'SPLIT_PAYMENT_NOT_FOUND' };
      }
      if (String(planDoc.status) !== 'pending') {
        if (entry.status === 'paid' && entry.providerPaymentId === providerPaymentId) {
          return {
            ...common,
            status: 'replayed',
            reason: 'SPLIT_PAYMENT_ALREADY_CAPTURED',
            result: { splitId, paymentId: entry.paymentId, receiptId: entry.receiptId ?? null },
          };
        }
        return {
          ...common,
          status: 'ignored',
          reason: 'SPLIT_NOT_PENDING',
          result: { splitId, planStatus: String(planDoc.status) },
        };
      }
      const currency = clean(input?.currency || 'INR').toUpperCase();
      if (currency !== 'INR') {
        throw new UnprocessableEntityException({
          code: 'RIDE_PAYMENT_AMOUNT_MISMATCH',
          reasonCode: 'SPLIT_CURRENCY_MISMATCH',
          message: 'Split payment currency must be INR',
          splitId,
          currency,
        });
      }
      const received = Number(input?.amountPaise);
      const expected = safeInt(entry.amountPaise);
      if (!Number.isSafeInteger(received) || received <= 0) {
        throw new UnprocessableEntityException({
          code: 'RIDE_PAYMENT_AMOUNT_MISMATCH',
          reasonCode: 'SPLIT_AMOUNT_REQUIRED',
          message: 'Split payment webhook requires a positive integer paise amount',
          splitId,
        });
      }
      if (received !== expected) {
        throw new UnprocessableEntityException({
          code: 'RIDE_PAYMENT_AMOUNT_MISMATCH',
          reasonCode: 'SPLIT_AMOUNT_MISMATCH',
          message: `Split share payment ${received} does not match the locked share ${expected}`,
          splitId,
          expectedAmountPaise: expected,
          receivedAmountPaise: received,
        });
      }
      if (entry.status === 'paid') {
        if (clean(entry.providerPaymentId) === providerPaymentId) {
          return {
            ...common,
            status: 'replayed',
            reason: 'SPLIT_PAYMENT_ALREADY_CAPTURED',
            result: { splitId, paymentId: entry.paymentId, receiptId: entry.receiptId ?? null },
          };
        }
        return {
          ...common,
          status: 'ignored',
          reason: 'SPLIT_PAYMENT_ALREADY_CAPTURED',
          result: { splitId, paymentId: entry.paymentId },
        };
      }
      let invites: any[] = [];
      if (entry.role === 'invitee') {
        if (!invite) return { ...common, status: 'deferred', reason: 'SPLIT_PAYMENT_NOT_FOUND' };
        // Invite expired/failed before capture: restore it if the inviter has
        // not yet covered the share; otherwise refund the late capture.
        if (invite.status !== 'pending' && invite.status !== 'paid') {
          const inviterOutstanding = Math.max(
            0,
            safeInt(planDoc.inviterSharePaise) - safeInt(planDoc.inviterPaidPaise),
          );
          if (
            (invite.status === 'expired' || invite.status === 'failed') &&
            inviterOutstanding >= safeInt(invite.sharePaise)
          ) {
            planDoc.inviterSharePaise = inviterOutstanding - safeInt(invite.sharePaise);
            planDoc.invitedTotalPaise = safeInt(planDoc.invitedTotalPaise) + safeInt(invite.sharePaise);
          } else {
            // Refund immediately via provider (dev/razorpay best-effort).
            try {
              await this.gatewayService().createRefund({
                companyId,
                rideId,
                refundId: `split_late_${String(entry.paymentId)}`,
                paymentReference: providerPaymentId,
                amountPaise: received,
                currency: 'INR',
                receipt: `split_${String(entry.paymentId)}`.slice(0, 40),
                reason: 'SPLIT_INVITE_EXPIRED',
                idempotencyKey: `rides_split_late_refund:${splitId}:${String(entry.paymentId)}`,
                notes: {
                  kind: 'split_refund',
                  splitId,
                  inviteId: String(invite.inviteId),
                  paymentId: String(entry.paymentId),
                  rideId,
                },
                env,
                now,
              });
              entry.refundedPaise = received;
              entry.status = 'refunded';
            } catch {
              entry.failureReason = 'LATE_CAPTURE_REFUND_FAILED';
            }
            const saved = await this.persistPlan(planDoc, { payments });
            return {
              ...common,
              status: 'processed',
              reason: 'SPLIT_INVITE_EXPIRED_REFUNDED',
              result: { splitId, refunded: true, amountPaise: received },
            };
          }
        }
        const receiptId = buildRideSplitReceiptId({
          splitId,
          paymentId: String(entry.paymentId),
          providerPaymentId,
        });
        entry.status = 'paid';
        entry.providerPaymentId = providerPaymentId;
        entry.paidAt = now.toISOString();
        entry.receiptId = receiptId;
        delete entry.failureReason;
        planDoc.invitedPaidPaise = safeInt(planDoc.invitedPaidPaise) + received;
        planDoc.collectedPaise = safeInt(planDoc.collectedPaise) + received;
        const updatedInvite = await this.persistInvite(invite, {
          status: 'paid',
          providerPaymentId,
          paidAt: now,
          receiptId,
          paymentId: String(entry.paymentId),
        });
        invites = await this.loadInvites(splitId);
        await this.writeAudit({
          companyId,
          actorId,
          action: 'rides.split.payment_captured',
          entity: 'rides.rideSplitInvite',
          entityId: String(invite.inviteId),
          after: {
            splitId,
            rideId,
            inviteId: String(invite.inviteId),
            paymentId: String(entry.paymentId),
            amountPaise: received,
            providerPaymentId,
            receiptId,
            shareStatus: 'paid',
            updatedInvite: Boolean(updatedInvite),
            eventId: eventId || null,
          },
        });
        await this.notifyOwner(planDoc, {
          event: 'ride.split_invite_paid',
          title: 'Split share paid',
          body: `An invitee paid ${received} paise toward your ride split.`,
          data: { inviteId: String(invite.inviteId), amountPaise: received },
        });
      } else {
        const receiptId = buildRideSplitReceiptId({
          splitId,
          paymentId: String(entry.paymentId),
          providerPaymentId,
        });
        entry.status = 'paid';
        entry.providerPaymentId = providerPaymentId;
        entry.paidAt = now.toISOString();
        entry.receiptId = receiptId;
        delete entry.failureReason;
        let added = received;
        if (safeInt(planDoc.inviterPaidPaise) + added > safeInt(planDoc.inviterSharePaise)) {
          const excess =
            safeInt(planDoc.inviterPaidPaise) + added - safeInt(planDoc.inviterSharePaise);
          try {
            await this.gatewayService().createRefund({
              companyId,
              rideId,
              refundId: `split_excess_${String(entry.paymentId)}`,
              paymentReference: providerPaymentId,
              amountPaise: excess,
              currency: 'INR',
              receipt: `split_${String(entry.paymentId)}`.slice(0, 40),
              reason: 'SPLIT_OVERPAYMENT',
              idempotencyKey: `rides_split_excess_refund:${splitId}:${String(entry.paymentId)}`,
              notes: { kind: 'split_refund', splitId, paymentId: String(entry.paymentId), rideId },
              env,
              now,
            });
            entry.refundedPaise = safeInt(entry.refundedPaise) + excess;
            added -= excess;
          } catch {
            /* overpayment remains recorded for reconciliation */
          }
        }
        planDoc.inviterPaidPaise = safeInt(planDoc.inviterPaidPaise) + added;
        planDoc.collectedPaise = safeInt(planDoc.collectedPaise) + added;
        await this.writeAudit({
          companyId,
          actorId,
          action: 'rides.split.payment_captured',
          entity: 'rides.rideSplitPlan',
          entityId: splitId,
          after: {
            splitId,
            rideId,
            role: 'inviter',
            paymentId: String(entry.paymentId),
            amountPaise: added,
            providerPaymentId,
            receiptId,
            eventId: eventId || null,
          },
        });
      }
      const totalPayable = safeInt(planDoc.totalPayablePaise);
      let finalizeOutcome: Record<string, any> | undefined;
      if (safeInt(planDoc.collectedPaise) === totalPayable) {
        // Persist capture first so a retry/replay never double-applies it.
        const persisted = await this.persistPlan(planDoc, {
          inviterSharePaise: planDoc.inviterSharePaise,
          invitedTotalPaise: planDoc.invitedTotalPaise,
          inviterPaidPaise: planDoc.inviterPaidPaise,
          invitedPaidPaise: planDoc.invitedPaidPaise,
          collectedPaise: planDoc.collectedPaise,
          payments,
        });
        if (!persisted) return { ...common, status: 'deferred', reason: 'SPLIT_CHANGED' };
        const paidShares = payments
          .filter((p) => p.status === 'paid')
          .map((p) => ({
            key: String(p.paymentId),
            role: p.role === 'inviter' ? ('inviter' as const) : ('invitee' as const),
            ...(p.inviteId ? { inviteId: String(p.inviteId) } : {}),
            amountPaise: safeInt(p.amountPaise),
            ...(p.providerPaymentId ? { providerPaymentId: String(p.providerPaymentId) } : {}),
            paymentId: String(p.paymentId),
            ...(p.paidAt ? { paidAt: String(p.paidAt) } : {}),
          }));
        try {
          const finalized = await this.payments!.finalizeSplitFarePayment({
            companyId,
            rideId,
            splitId,
            totalPayablePaise: totalPayable,
            shares: paidShares,
            now,
            env,
            actorId: 'split_fare',
          });
          const paidPlan = await this.persistPlan(persisted, {
            status: 'paid',
            paidAt: now,
          });
          await this.writeAudit({
            companyId,
            actorId,
            action: 'rides.split.paid',
            entity: 'rides.rideSplitPlan',
            entityId: splitId,
            after: {
              splitId,
              rideId,
              totalPayablePaise: totalPayable,
              shares: paidShares,
              platformFinalize: finalized.status,
              eventId: eventId || null,
            },
          });
          await this.notifyOwner(paidPlan ?? persisted, {
            event: 'ride.split_paid',
            title: 'Split fare complete',
            body: 'All shares were collected and your ride is paid. Tap to view the receipt.',
            deepLink: `wheelhouse://ride/receipt/${rideId}`,
            data: { totalPayablePaise: totalPayable },
          });
          finalizeOutcome = {
            status: 'paid',
            finalized: true,
            platformStatus: finalized.status,
            collectedPaise: totalPayable,
          };
        } catch (error: any) {
          const reason = String(error?.message ?? 'SPLIT_FINALIZE_FAILED').slice(0, 300);
          const refunded = await this.refundPayments(
            persisted,
            payments,
            payments.filter((p) => p.status === 'paid'),
            env,
            now,
            'SPLIT_FINALIZE_FAILED',
            actorId,
          );
          const refunds = Array.isArray(persisted.refunds) ? [...persisted.refunds] : [];
          refunds.push({
            refundId: `finalize_fail_${splitId}_${now.getTime().toString(36)}`,
            amountPaise: refunded.totalRefundedPaise,
            allocations: refunded.allocations,
            status: 'requested',
            at: now.toISOString(),
            source: 'split_finalize_failed',
          });
          const failedPlan = await this.persistPlan(persisted, {
            status: 'failed',
            failedAt: now,
            failureReason: reason,
            payments,
            refunds,
            totalRefundedPaise: safeInt(persisted.totalRefundedPaise) + refunded.totalRefundedPaise,
            collectedPaise: Math.max(0, safeInt(persisted.collectedPaise) - refunded.totalRefundedPaise),
          });
          await this.writeAudit({
            companyId,
            actorId,
            action: 'rides.split.finalize_failed',
            entity: 'rides.rideSplitPlan',
            entityId: splitId,
            after: {
              splitId,
              rideId,
              failureReason: reason,
              refundedPaise: refunded.totalRefundedPaise,
              refundAllocations: refunded.allocations,
            },
          });
          finalizeOutcome = {
            status: 'failed',
            reason: 'SPLIT_FINALIZE_FAILED',
            refundedPaise: refunded.totalRefundedPaise,
            failureReason: reason,
          };
          void failedPlan;
        }
        return {
          ...common,
          status: 'processed',
          result: {
            splitId,
            paid: finalizeOutcome.status === 'paid',
            ...finalizeOutcome,
          },
        };
      }
      const updatedPlan =
        (await this.persistPlan(planDoc, {
          inviterSharePaise: planDoc.inviterSharePaise,
          invitedTotalPaise: planDoc.invitedTotalPaise,
          inviterPaidPaise: planDoc.inviterPaidPaise,
          invitedPaidPaise: planDoc.invitedPaidPaise,
          collectedPaise: planDoc.collectedPaise,
          payments,
        })) ?? planDoc;
      return {
        ...common,
        status: 'processed',
        result: {
          splitId,
          paid: false,
          paymentId: String(entry.paymentId),
          amountPaise: received,
          receiptId: entry.receiptId,
          collectedPaise: safeInt(updatedPlan.collectedPaise),
          remainingPaise: Math.max(0, totalPayable - safeInt(updatedPlan.collectedPaise)),
        },
      };
    }

    if (kind === 'failed') {
      if (String(entry.status) === 'paid') {
        return { ...common, status: 'ignored', reason: 'SPLIT_PAYMENT_ALREADY_CAPTURED', result: { splitId } };
      }
      if (String(entry.status) === 'failed') {
        return { ...common, status: 'replayed', reason: 'SPLIT_PAYMENT_ALREADY_FAILED', result: { splitId } };
      }
      const failureReason =
        clean(input?.failureReason).slice(0, 300) || 'SPLIT_PAYMENT_FAILED';
      entry.status = 'failed';
      entry.failureReason = failureReason;
      entry.failedAt = now.toISOString();
      let planSet: Record<string, any> = { payments };
      if (entry.role === 'invitee' && invite && String(invite.status) === 'pending') {
        const shortfall = applyRideSplitInviteShortfall({
          inviterSharePaise: safeInt(planDoc.inviterSharePaise),
          invitedTotalPaise: safeInt(planDoc.invitedTotalPaise),
          sharePaise: safeInt(invite.sharePaise),
        });
        await this.persistInvite(invite, { status: 'failed', failureReason });
        for (const payment of payments) {
          if (
            payment?.role === 'invitee' &&
            payment.inviteId === invite.inviteId &&
            payment.status === 'pending' &&
            payment.paymentId !== entry.paymentId
          ) {
            payment.status = 'failed';
            payment.failureReason = 'INVITE_PAYMENT_FAILED';
          }
        }
        planSet = {
          ...planSet,
          inviterSharePaise: shortfall.inviterSharePaise,
          invitedTotalPaise: shortfall.invitedTotalPaise,
        };
        await this.writeAudit({
          companyId,
          actorId,
          action: 'rides.split.invite_failed',
          entity: 'rides.rideSplitInvite',
          entityId: String(invite.inviteId),
          after: {
            splitId,
            rideId,
            inviteId: String(invite.inviteId),
            paymentId: String(entry.paymentId),
            amountPaise: safeInt(entry.amountPaise),
            failureReason,
            coveredByInviterPaise: shortfall.coveredPaise,
            policy: config.failurePolicy,
            eventId: eventId || null,
          },
        });
        await this.notifyOwner(planDoc, {
          event: 'ride.split_invite_failed',
          title: 'Split share payment failed',
          body: 'An invitee payment failed. You now cover that share under the inviter-covers policy.',
          data: { inviteId: String(invite.inviteId), remainingPaise: safeInt(planDoc.collectedPaise) },
        });
      } else {
        await this.writeAudit({
          companyId,
          actorId,
          action: 'rides.split.inviter_payment_failed',
          entity: 'rides.rideSplitPlan',
          entityId: splitId,
          after: {
            splitId,
            rideId,
            paymentId: String(entry.paymentId),
            amountPaise: safeInt(entry.amountPaise),
            failureReason,
            eventId: eventId || null,
          },
        });
      }
      const updated = await this.persistPlan(planDoc, planSet);
      if (!updated) return { ...common, status: 'deferred', reason: 'SPLIT_CHANGED' };
      // For a failed invitee share, refresh inviter top-up order lazily so the
      // inviter can immediately pay the shifted share.
      if (entry.role === 'invitee' && invite) {
        await this.ensureInviterPayment(updated, env, now);
      }
      return {
        ...common,
        status: 'processed',
        result: {
          splitId,
          paymentId: String(entry.paymentId),
          paid: false,
          status: 'failed',
          failureReason,
          inviterSharePaise: safeInt(
            (await findOneLean(this.plans, { splitId }))?.inviterSharePaise ?? planDoc.inviterSharePaise,
          ),
        },
      };
    }

    // kind === 'refunded'
    const refundId = clean(input?.refundId) || eventId || `split_refund_${String(entry.paymentId)}`;
    entry.refundIds = Array.isArray(entry.refundIds) ? [...entry.refundIds] : [];
    if (entry.refundIds.includes(refundId)) {
      return {
        ...common,
        status: 'replayed',
        reason: 'SPLIT_REFUND_ALREADY_RECORDED',
        result: { splitId, refundId, paymentId: entry.paymentId },
      };
    }
    const requested = Number(input?.amountPaise);
    const refundable = Math.max(0, safeInt(entry.amountPaise) - safeInt(entry.refundedPaise));
    const refundPaise =
      Number.isSafeInteger(requested) && requested > 0
        ? Math.min(requested, refundable)
        : refundable;
    entry.refundIds.push(refundId);
    entry.refundedPaise = safeInt(entry.refundedPaise) + refundPaise;
    if (safeInt(entry.refundedPaise) >= safeInt(entry.amountPaise) && entry.status === 'paid') {
      entry.status = 'refunded';
    }
    if (entry.role === 'invitee' && invite) {
      const inviteRefunded = safeInt(invite.refundedPaise) + refundPaise;
      await this.persistInvite(invite, {
        refundedPaise: inviteRefunded,
        ...(inviteRefunded >= safeInt(invite.sharePaise) && invite.status === 'paid'
          ? { status: 'refunded' }
          : {}),
      });
    }
    const refunds = Array.isArray(planDoc.refunds) ? [...planDoc.refunds] : [];
    refunds.push({
      refundId,
      amountPaise: refundPaise,
      allocations: [
        {
          paymentId: String(entry.paymentId),
          role: String(entry.role),
          ...(entry.inviteId ? { inviteId: String(entry.inviteId) } : {}),
          amountPaise: refundPaise,
          status: 'confirmed',
        },
      ],
      status: 'confirmed',
      at: now.toISOString(),
      source: 'webhook',
    });
    const updated = await this.persistPlan(planDoc, {
      payments,
      refunds,
      totalRefundedPaise: safeInt(planDoc.totalRefundedPaise) + refundPaise,
    });
    if (!updated) return { ...common, status: 'deferred', reason: 'SPLIT_CHANGED' };
    await this.writeAudit({
      companyId,
      actorId,
      action: 'rides.split.refund_confirmed',
      entity: 'rides.rideSplitPlan',
      entityId: splitId,
      after: {
        splitId,
        rideId,
        refundId,
        paymentId: String(entry.paymentId),
        amountPaise: refundPaise,
        eventId: eventId || null,
      },
    });
    return {
      ...common,
      status: 'processed',
      result: { splitId, refundId, paymentId: String(entry.paymentId), amountPaise: refundPaise },
    };
  }

  /**
   * Allocate a ride refund proportionally across paid split shares and request
   * per-payer gateway refunds. Called after a verified ride refund webhook.
   */
  async applyRideRefundForRide(input: {
    companyId: string;
    rideId: string;
    refundPaise?: number;
    refundId: string;
    now?: Date;
    env?: NodeJS.ProcessEnv;
    actorId?: string;
  }): Promise<Record<string, any> | null> {
    const companyId = clean(input?.companyId);
    const rideId = clean(input?.rideId);
    const refundId = clean(input?.refundId);
    if (!companyId || !rideId || !refundId) return null;
    const now = normalizeNow(input?.now);
    const env = input?.env ?? process.env;
    const plan = await this.loadPlan(companyId, rideId);
    if (!plan || String(plan.status) !== 'paid') return null;
    const refunds: any[] = Array.isArray(plan.refunds) ? [...plan.refunds] : [];
    if (refunds.some((r) => String(r?.refundId) === refundId)) {
      return { splitId: String(plan.splitId), replayed: true, refundId };
    }
    const payments: any[] = Array.isArray(plan.payments)
      ? plan.payments.map((p: any) => ({ ...p }))
      : [];
    const paidEntries = payments.filter((p) => p.status === 'paid' && p.providerPaymentId);
    const totalPaid = paidEntries.reduce(
      (sum, p) => sum + Math.max(0, safeInt(p.amountPaise) - safeInt(p.refundedPaise)),
      0,
    );
    const requested = Number(input?.refundPaise);
    const refundPaise = Math.min(
      totalPaid,
      Number.isSafeInteger(requested) && requested > 0 ? requested : totalPaid,
    );
    if (totalPaid <= 0 || refundPaise <= 0) {
      return { splitId: String(plan.splitId), refundId, allocations: [], totalAllocated: 0 };
    }
    const allocations = allocateRideSplitRefund({
      parts: paidEntries.map((p) => ({
        key: String(p.paymentId),
        paidPaise: Math.max(0, safeInt(p.amountPaise) - safeInt(p.refundedPaise)),
      })),
      refundPaise,
    });
    const recorded: any[] = [];
    let totalAllocated = 0;
    for (const allocation of allocations) {
      if (allocation.refundPaise <= 0) continue;
      const entry = paidEntries.find((p) => String(p.paymentId) === allocation.key);
      if (!entry) continue;
      let providerRefundId: string | undefined;
      let status = 'failed';
      try {
        const refund = await this.gatewayService().createRefund({
          companyId,
          rideId,
          refundId: `split_${String(entry.paymentId)}_${refundId}`.slice(0, 120),
          paymentReference: String(entry.providerPaymentId),
          amountPaise: allocation.refundPaise,
          currency: 'INR',
          receipt: `split_${String(entry.paymentId)}`.slice(0, 40),
          reason: 'SPLIT_PROPORTIONAL_REFUND',
          idempotencyKey: `rides_split_ride_refund:${String(plan.splitId)}:${refundId}:${String(entry.paymentId)}`,
          notes: {
            kind: 'split_refund',
            splitId: String(plan.splitId),
            ...(entry.inviteId ? { inviteId: String(entry.inviteId) } : {}),
            paymentId: String(entry.paymentId),
            rideId,
          },
          env,
          now,
        });
        providerRefundId = refund.providerRefundId;
        status = refund.status === 'processed' || refund.status === 'pending' ? 'requested' : 'failed';
      } catch {
        status = 'failed';
      }
      if (status !== 'failed') {
        entry.refundedPaise = safeInt(entry.refundedPaise) + allocation.refundPaise;
        totalAllocated += allocation.refundPaise;
        if (safeInt(entry.refundedPaise) >= safeInt(entry.amountPaise) && entry.status === 'paid') {
          entry.status = 'refunded';
        }
      }
      recorded.push({
        paymentId: String(entry.paymentId),
        role: String(entry.role),
        ...(entry.inviteId ? { inviteId: String(entry.inviteId) } : {}),
        amountPaise: allocation.refundPaise,
        ...(providerRefundId ? { providerRefundId } : {}),
        status,
      });
    }
    for (const entry of paidEntries) {
      if (entry.role === 'invitee' && entry.inviteId) {
        const invite = await findOneLean(this.invites, { inviteId: String(entry.inviteId) });
        if (invite) {
          await this.persistInvite(invite, {
            refundedPaise: safeInt(entry.refundedPaise),
            ...(safeInt(entry.refundedPaise) >= safeInt(entry.amountPaise) && invite.status === 'paid'
              ? { status: 'refunded' }
              : {}),
          });
        }
      }
    }
    refunds.push({
      refundId,
      amountPaise: totalAllocated,
      requestedPaise: refundPaise,
      allocations: recorded,
      status: recorded.every((r) => r.status === 'requested') ? 'requested' : 'partial',
      at: now.toISOString(),
      source: 'ride_refund',
    });
    await this.persistPlan(plan, {
      payments,
      refunds,
      totalRefundedPaise: safeInt(plan.totalRefundedPaise) + totalAllocated,
    });
    await this.writeAudit({
      companyId,
      actorId: clean(input?.actorId) || 'payment_webhook',
      action: 'rides.split.refund_allocated',
      entity: 'rides.rideSplitPlan',
      entityId: String(plan.splitId),
      after: {
        splitId: String(plan.splitId),
        rideId,
        refundId,
        requestedPaise: refundPaise,
        totalAllocatedPaise: totalAllocated,
        allocations: recorded,
      },
    });
    return {
      splitId: String(plan.splitId),
      refundId,
      allocations: recorded,
      totalAllocated,
      replayed: false,
    };
  }
}
