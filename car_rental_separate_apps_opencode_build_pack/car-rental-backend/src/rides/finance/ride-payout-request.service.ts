import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
  Optional,
  UnprocessableEntityException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { AuditLogService } from '../../common/audit/audit-log.service';
import { istDayKey } from '../contracts/ride-money.rules';
import type { RideRiderPrincipal } from '../security/ride-rider-auth';
import { parseRideFlag, isRideFeatureEnabled } from '../security/rides-feature-flags';
import { RIDES_FEATURE_FLAGS } from '../contracts/ride-domain';
import {
  createDoc,
  findManyLean,
  findOneAndUpdateLean,
  findOneLean,
  normalizeNow,
} from '../rides/ride-store.utils';
import { MobilityLedgerService } from './mobility-ledger.service';
import { RIDE_LEDGER_REFERENCE_TYPES } from './mobility-ledger.rules';
import { RideFinanceSummaryService } from './ride-finance-summary.service';
import { RideLinkedAccountService } from './ride-linked-account.service';
import {
  RIDE_PAYOUT_DAILY_LIMIT_CODE,
  RIDE_PAYOUT_SLAB_ARRIVAL_LABELS,
  RIDE_PAYOUT_SLAB_LABELS,
  RIDE_PAYOUT_SLABS_DISCLOSURE,
  RIDE_PAYOUT_SPEED_SLABS,
  buildPayoutDailyLimitError,
  evaluatePayoutSpeedSlabQuote,
  isPayoutDailyLimitReached,
  isRidePayoutSpeedSlab,
  normalizeRidePayoutSpeedSlab,
  payoutSlabToLegacySpeed,
  payoutSlabToProviderSpeed,
  resolveInstantPayoutFeePaise,
  resolveNextPayoutAllowedAt,
  resolvePayoutIstDayBounds,
  resolvePayoutSlabEligibleAt,
  resolvePayoutSlabFeePaise,
  type RidePayoutSpeedSlab,
} from './ride-payout-speed-slabs.rules';
import { RidesPayoutProviderService } from './ride-payout-provider';
import { RewardsPushService } from '../../delivery/rewards/rewards-push.service';
import { NotificationDispatchService } from '../../push/notification-dispatch.service';
import { dispatchNotificationBestEffort } from '../../push/notification-dispatch.helper';
import { CaptainKycService } from '../../captain-kyc/captain-kyc.service';
import { extractKycErrorCode } from '../../captain-kyc/captain-kyc.rules';
import {
  normalizeRideTransferProviderStatus,
  rideTransferStatusFromWebhookKind,
} from './ride-settlement-transfer.rules';
import {
  RidePayoutRequest,
  type RidePayoutRequestDocument,
} from './schemas/rider-payout-request.schema';
import {
  RidePayoutSchedule,
  type RidePayoutScheduleDocument,
} from './schemas/rider-payout-schedule.schema';
import {
  computeNextPayoutScheduleRun,
  deterministicRidePayoutId,
  normalizeRidePayoutScheduleType,
  payoutSchedulePeriodKey,
  resolveRideInstantPayoutConfig,
  RIDE_PAYOUT_CONSUMED_STATUSES,
  RIDE_PAYOUT_RESERVED_STATUSES,
  type RidePayoutRequestStatus,
} from './ride-payout-request.rules';

/**
 * Rider instant payout + payout schedule service (P1.1).
 *
 * - Withdraws settled ledger payable (`payablePaise`) minus amounts reserved
 *   by requested/processing payouts. Fees/free-instant use the locked Phase
 *   5.4 instant quote; min/max/per-day velocity come from `RIDE_PAYOUT_*`.
 * - Provider transfer is created+released with a stable payout-derived
 *   idempotency key. Ledger debits (`payout` net + `payout_fee`) post exactly
 *   once on `paid` — from the release response, a verified webhook, or the
 *   stale reconciler. Provider/validation failures never post ledger entries
 *   and release the reservation (failed rows are excluded from pending sums).
 * - A background ticker (5 min default) reconciles stale pending payouts
 *   against provider status and executes due daily/weekly schedules with
 *   deterministic period idempotency keys.
 */

export const RIDE_PAYOUT_AUDIT_ACTIONS = {
  requested: 'rider.payout.requested',
  processing: 'rider.payout.processing',
  paid: 'rider.payout.paid',
  failed: 'rider.payout.failed',
  scheduleChanged: 'rider.payout.schedule_changed',
  reconciliationMismatch: 'rider.payout.reconciliation_mismatch',
} as const;

export interface RidePayoutOptions {
  now?: Date;
  env?: NodeJS.ProcessEnv;
  idempotencyKey?: string;
  actorId?: string;
}

function clean(value: unknown): string {
  return String(value ?? '').trim();
}

function iso(value: unknown): string | undefined {
  if (!value) return undefined;
  const date = value instanceof Date ? value : new Date(String(value));
  return Number.isFinite(date.getTime()) ? date.toISOString() : undefined;
}

function intOr0(value: unknown): number {
  const num = Number(value);
  return Number.isSafeInteger(num) ? num : 0;
}

function auditReason(error: any): string {
  const response = typeof error?.getResponse === 'function' ? error.getResponse() : undefined;
  return (
    clean(response?.reasonCode ?? response?.reason ?? error?.code) ||
    String(error?.message ?? 'PAYOUT_FAILED').slice(0, 200)
  );
}

@Injectable()
export class RidePayoutRequestService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(RidePayoutRequestService.name);
  private timer: ReturnType<typeof setInterval> | null = null;
  private running = false;

  constructor(
    @InjectModel(RidePayoutRequest.name)
    private readonly requests: Model<RidePayoutRequestDocument>,
    @InjectModel(RidePayoutSchedule.name)
    private readonly schedules: Model<RidePayoutScheduleDocument>,
    private readonly ledger: MobilityLedgerService,
    private readonly financeSummary: RideFinanceSummaryService,
    @Optional() private readonly linkedAccounts?: RideLinkedAccountService,
    @Optional() private readonly payoutProvider?: RidesPayoutProviderService,
    @Optional() private readonly audit?: AuditLogService,
    @Optional() private readonly rewardsPush?: RewardsPushService,
    @Optional() private readonly captainKyc?: CaptainKycService,
    @Optional() private readonly notifications?: NotificationDispatchService,
  ) {}

  onModuleInit(): void {
    if (this.timer) return;
    const intervalMs = resolveRideInstantPayoutConfig(process.env).reconcilerIntervalMs;
    this.timer = setInterval(() => {
      void this.runScheduledAndReconcile(new Date(), process.env).catch((error: any) => {
        this.logger.warn(`payout reconciliation tick failed: ${error?.message ?? error}`);
      });
    }, intervalMs);
    (this.timer as any).unref?.();
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  private providerService(): RidesPayoutProviderService {
    return this.payoutProvider ?? new RidesPayoutProviderService();
  }

  private async writeAudit(entry: any): Promise<void> {
    if (!this.audit) return;
    try {
      await this.audit.write(entry);
    } catch {
      /* audit best-effort */
    }
  }

  private identity(rider: RideRiderPrincipal): { companyId: string; riderId: string } {
    const companyId = clean((rider as any)?.companyId);
    const riderId = clean((rider as any)?.riderId);
    if (!companyId || !riderId) {
      throw new ForbiddenException({ code: 'RIDE_FORBIDDEN', message: 'Rider identity is incomplete' });
    }
    return { companyId, riderId };
  }

  private async updatePayout(
    payoutId: string,
    set: Record<string, any>,
    unset?: Record<string, 1>,
  ): Promise<any | null> {
    const update: Record<string, any> = { $set: { ...set }, $inc: { version: 1 } };
    if (unset && Object.keys(unset).length) update.$unset = unset;
    const updated = await findOneAndUpdateLean(this.requests, { payoutId }, update, { new: true });
    return updated ?? (await findOneLean(this.requests, { payoutId }));
  }

  toPayoutDto(row: any): Record<string, any> {
    if (!row) return null;
    return {
      payoutId: String(row.payoutId ?? ''),
      riderId: String(row.riderId ?? ''),
      amountPaise: intOr0(row.amountPaise),
      feePaise: intOr0(row.feePaise),
      netPayoutPaise: intOr0(row.netPayoutPaise),
      currency: 'INR',
      status: String(row.status ?? 'requested'),
      payoutSpeed: String(row.payoutSpeed ?? 'instant'),
      speedSlab: (() => {
        if (isRidePayoutSpeedSlab(row.speedSlab)) return row.speedSlab;
        const raw = String(row.payoutSpeed ?? '').trim().toLowerCase();
        if (raw === 'instant' || raw === 'same_day') return 'instant_15m';
        if (raw === 'standard') return 't_plus_1';
        return 'instant_15m';
      })(),
      ...(iso(row.eligibleAt) ? { eligibleAt: iso(row.eligibleAt) } : {}),
      freeInstantApplied: row.freeInstantApplied === true,
      ...(row.provider ? { provider: String(row.provider) } : {}),
      ...(row.providerReference ? { providerReference: String(row.providerReference) } : {}),
      live: row.live === true,
      devMode: row.devMode === true,
      ...(row.disclosure ? { disclosure: String(row.disclosure) } : {}),
      ...(row.failureReason ? { failureReason: String(row.failureReason) } : {}),
      ...(row.ledgerEntryId ? { ledgerEntryId: String(row.ledgerEntryId) } : {}),
      requestedAt: iso(row.createdAt) ?? iso(row.requestedAt) ?? new Date(0).toISOString(),
      ...(iso(row.settledAt) ? { settledAt: iso(row.settledAt) } : {}),
      ...(iso(row.updatedAt) ? { updatedAt: iso(row.updatedAt) } : {}),
    };
  }

  toScheduleDto(row: any, riderId: string): Record<string, any> {
    if (!row) {
      return { riderId, schedule: 'manual', enabled: false, minAmountPaise: 0 };
    }
    return {
      riderId: String(row.riderId ?? riderId),
      schedule: String(row.schedule ?? 'manual'),
      enabled: row.enabled === true,
      ...(row.weeklyDay !== undefined && row.weeklyDay !== null
        ? { weeklyDay: intOr0(row.weeklyDay) }
        : {}),
      minAmountPaise: intOr0(row.minAmountPaise),
      ...(iso(row.nextRunAt) ? { nextRunAt: iso(row.nextRunAt) } : {}),
      ...(iso(row.lastRunAt) ? { lastRunAt: iso(row.lastRunAt) } : {}),
      ...(row.lastPayoutId ? { lastPayoutId: String(row.lastPayoutId) } : {}),
      ...(iso(row.updatedAt) ? { updatedAt: iso(row.updatedAt) } : {}),
    };
  }

  private async loadPending(companyId: string, riderId: string) {
    const rows = await findManyLean(this.requests, {
      companyId,
      riderId,
      status: { $in: [...RIDE_PAYOUT_RESERVED_STATUSES] },
    });
    return {
      rows,
      pendingPaise: rows.reduce((sum: number, row: any) => sum + Math.max(0, intOr0(row.amountPaise)), 0),
    };
  }

  private async countToday(companyId: string, riderId: string, now: Date) {
    const { start, end } = resolvePayoutIstDayBounds(now);
    const rows = await findManyLean(this.requests, {
      companyId,
      riderId,
      status: { $in: [...RIDE_PAYOUT_CONSUMED_STATUSES] },
      createdAt: { $gte: start, $lt: end },
    });
    return {
      count: rows.length,
      rows,
    };
  }

  /** GET /rider/rides/finance/payouts — history + availability + schedule in one snapshot. */
  async listPayouts(
    rider: RideRiderPrincipal,
    query: { page?: number; limit?: number } = {},
    options: { now?: Date; env?: NodeJS.ProcessEnv } = {},
  ): Promise<Record<string, any>> {
    const { companyId, riderId } = this.identity(rider);
    const now = normalizeNow(options.now);
    const env = options.env ?? process.env;
    const page = Math.max(1, Math.trunc(Number(query?.page) || 1));
    const limit = Math.min(100, Math.max(1, Math.trunc(Number(query?.limit) || 20)));
    const [summary, pending, today, rows] = await Promise.all([
      this.financeSummary.getFinanceSummary({ companyId, riderId } as any, { now, env }),
      this.loadPending(companyId, riderId),
      this.countToday(companyId, riderId, now),
      findManyLean(this.requests, { companyId, riderId }, undefined, {
        sort: { createdAt: -1 },
        skip: (page - 1) * limit,
        limit,
      }),
    ]);
    const payablePaise = Math.max(0, intOr0(summary?.payablePaise));
    const availablePaise = Math.max(0, payablePaise - pending.pendingPaise);
    const scheduleRow = await findOneLean(this.schedules, { companyId, riderId });
    const config = resolveRideInstantPayoutConfig(env);
    const instantFeePaise = resolveInstantPayoutFeePaise(env);
    const maxPerDay = config.maxPerDay;
    const payoutsToday = today.count;
    const dailyLimitReached = isPayoutDailyLimitReached(payoutsToday, maxPerDay);
    const nextAllowedAt = resolveNextPayoutAllowedAt(now);
    const remainingToday = Math.max(0, maxPerDay - payoutsToday);
    const instantPayoutEnabled = isRideFeatureEnabled(RIDES_FEATURE_FLAGS.instantPayout, env);
    const blockers: string[] = [];
    if (availablePaise < config.minAmountPaise) blockers.push('BELOW_MINIMUM_AMOUNT');
    if (dailyLimitReached) blockers.push(RIDE_PAYOUT_DAILY_LIMIT_CODE);
    const defaultSlab: RidePayoutSpeedSlab = 'instant_15m';
    const speedSlabs = RIDE_PAYOUT_SPEED_SLABS.map((slab) => ({
      speedSlab: slab,
      label: RIDE_PAYOUT_SLAB_LABELS[slab],
      arrivalLabel: RIDE_PAYOUT_SLAB_ARRIVAL_LABELS[slab],
      feePaise: resolvePayoutSlabFeePaise(slab, env),
      available: !dailyLimitReached && (slab !== 'instant_15m' || instantPayoutEnabled),
      providerSpeed: payoutSlabToProviderSpeed(slab),
      disclosure: RIDE_PAYOUT_SLABS_DISCLOSURE,
    }));
    return {
      items: rows.map((row: any) => this.toPayoutDto(row)),
      schedule: this.toScheduleDto(scheduleRow, riderId),
      availablePaise,
      pendingPaise: pending.pendingPaise,
      payablePaise,
      minAmountPaise: config.minAmountPaise,
      maxAmountPaise: config.maxAmountPaise,
      maxPerDay,
      payoutsToday,
      remainingToday,
      nextAllowedAt,
      dailyQuota: {
        used: payoutsToday,
        max: maxPerDay,
        remaining: remainingToday,
        label: `${payoutsToday}/${maxPerDay}`,
        resetsAt: nextAllowedAt,
        resetsAtLabel: '12:00 AM IST',
        limitReached: dailyLimitReached,
      },
      defaultSlab,
      speedSlabs,
      instantPayoutFeePaise: instantFeePaise,
      estimatedFeePaise: instantFeePaise,
      estNetPayoutPaise: Math.max(0, availablePaise - instantFeePaise),
      freeInstantApplied: false,
      instantPayoutEnabled,
      disclosure: RIDE_PAYOUT_SLABS_DISCLOSURE,
      blockers: [...new Set(blockers)],
    };
  }

  /**
   * POST /rider/rides/finance/payouts/instant.
   * Same Idempotency-Key + same payload returns the same payout row. Validation
   * blocks persist a `failed` row and throw 422 (replayed by the idempotency
   * interceptor); provider failures persist a `failed` row and return it (201)
   * so the captain sees the failure in history and can retry with a new key —
   * the reservation is released either way because failed rows never count as
   * pending and no ledger entry is posted.
   */
  private async releaseProviderTransfer(
    row: any,
    args: {
      providerReference: string;
      amountPaise: number;
      speedSlab: RidePayoutSpeedSlab;
      now: Date;
      env: NodeJS.ProcessEnv;
      actorId: string;
      source: string;
    },
  ): Promise<any> {
    const payoutId = String(row.payoutId);
    const companyId = String(row.companyId);
    const riderId = String(row.riderId);
    const payoutSpeed = payoutSlabToProviderSpeed(args.speedSlab);
    let releaseResult: any;
    try {
      releaseResult = await this.providerService().releaseTransfer({
        companyId,
        riderId,
        transferId: payoutId,
        providerReference: args.providerReference,
        idempotencyKey: `rider_payout:${payoutId}:release:1`,
        amountPaise: args.amountPaise,
        payoutSpeed,
        env: args.env,
        now: args.now,
      });
    } catch (error: any) {
      const reasonCode = auditReason(error).slice(0, 200) || 'PROVIDER_RELEASE_FAILED';
      const updated =
        (await this.updatePayout(payoutId, {
          status: 'failed',
          failureReason: reasonCode,
          lastCheckedAt: args.now,
        })) ?? row;
      await this.writeAudit({
        companyId,
        actorId: args.actorId,
        action: RIDE_PAYOUT_AUDIT_ACTIONS.failed,
        entity: 'rides.riderPayoutRequest',
        entityId: payoutId,
        after: { payoutId, riderId, reasonCode, stage: 'provider_release' },
      });
      return updated;
    }
    const applied = await this.applyProviderStatus(row, {
      providerStatus: releaseResult?.status,
      failureReason: releaseResult?.failureReason,
      providerReference: releaseResult?.providerReference ?? args.providerReference,
      now: args.now,
      actorId: args.actorId,
      source: args.source,
    });
    return applied ?? row;
  }

  /**
   * POST /rider/rides/finance/payouts/instant.
   *
   * Payout speed slabs (`instant_15m | t_plus_1 | t_plus_2`) with a hard limit
   * of 1 request per IST calendar day. Failed/cancelled requests free the daily
   * slot; blocked attempts persist a `failed` row and throw 422; provider
   * failures persist a `failed` row and return it (201). A second request on
   * the same IST day is rejected with HTTP 429 `PAYOUT_DAILY_LIMIT_REACHED`
   * and `nextAllowedAt` = next IST midnight.
   *
   * - instant_15m: flat configurable fee, held transfer released immediately.
   * - t_plus_1 / t_plus_2: Rs 0 fee, transfer held now and released by the
   *   reconciler at `eligibleAt` (next IST day / day after next).
   *
   * Same Idempotency-Key + same payload returns the same payout row (checked
   * before the daily quota so client retries stay idempotent).
   */
  async requestInstantPayout(
    rider: RideRiderPrincipal,
    dto: { amountPaise?: number; speedSlab?: string; payoutSpeed?: string } | Record<string, any>,
    options: RidePayoutOptions = {},
  ): Promise<Record<string, any>> {
    const { companyId, riderId } = this.identity(rider);
    const now = normalizeNow(options.now);
    const env = options.env ?? process.env;
    const idempotencyKey = clean(options.idempotencyKey);
    if (!idempotencyKey) {
      throw new BadRequestException({
        code: 'RIDE_PAYOUT_INVALID',
        reasonCode: 'IDEMPOTENCY_KEY_REQUIRED',
        message: 'Idempotency-Key header is required',
      });
    }
    if (idempotencyKey.length > 120) {
      throw new BadRequestException({
        code: 'RIDE_PAYOUT_INVALID',
        reasonCode: 'INVALID_IDEMPOTENCY_KEY',
        message: 'Idempotency-Key must be 120 characters or fewer',
      });
    }
    let speedSlab: RidePayoutSpeedSlab;
    try {
      speedSlab = normalizeRidePayoutSpeedSlab(dto, { fallback: 'instant_15m' })!;
    } catch (error: any) {
      const response = typeof error?.getResponse === 'function' ? error.getResponse() : undefined;
      throw new BadRequestException({
        code: 'RIDE_PAYOUT_INVALID',
        reasonCode: response?.reasonCode ?? 'INVALID_SPEED_SLAB',
        message: response?.message ?? 'speedSlab is invalid',
      });
    }
    const actorId = clean(options.actorId) || riderId;
    const payoutId = deterministicRidePayoutId({ companyId, riderId, idempotencyKey });
    const requestedAmountRaw = (dto as any)?.amountPaise;
    const hasAmount = requestedAmountRaw !== undefined && requestedAmountRaw !== null && requestedAmountRaw !== '';
    if (hasAmount && (!Number.isSafeInteger(Number(requestedAmountRaw)) || Number(requestedAmountRaw) <= 0)) {
      throw new BadRequestException({
        code: 'RIDE_PAYOUT_INVALID',
        reasonCode: 'INVALID_AMOUNT',
        message: 'amountPaise must be a positive safe integer paise amount',
      });
    }

    const existing =
      (await findOneLean(this.requests, { companyId, idempotencyKey })) ??
      (await findOneLean(this.requests, { payoutId }));
    if (existing) {
      if (hasAmount && Number(requestedAmountRaw) !== intOr0(existing.amountPaise)) {
        throw new ConflictException({
          code: 'RIDE_PAYOUT_IDEMPOTENCY_CONFLICT',
          reasonCode: 'IDEMPOTENCY_KEY_REUSED',
          message: 'Idempotency-Key was already used with a different amount',
          payoutId,
        });
      }
      return this.toPayoutDto(existing);
    }

    const summary = await this.financeSummary.getFinanceSummary({ companyId, riderId } as any, {
      now,
      env,
    });
    const payablePaise = Math.max(0, intOr0(summary?.payablePaise));
    const pending = await this.loadPending(companyId, riderId);
    const availablePaise = Math.max(0, payablePaise - pending.pendingPaise);
    const amountPaise = hasAmount ? Number(requestedAmountRaw) : availablePaise;
    const config = resolveRideInstantPayoutConfig(env);
    const today = await this.countToday(companyId, riderId, now);

    // Hard quota: 1 payout request per IST calendar day (requested/processing/paid
    // count; failed/cancelled rows free the slot). Rejected before any row is
    // created so the Idempotency-Key is not burned and nextAllowedAt is explicit.
    if (isPayoutDailyLimitReached(today.count, config.maxPerDay)) {
      throw buildPayoutDailyLimitError({
        now,
        payoutsToday: today.count,
        maxPerDay: config.maxPerDay,
      });
    }

    const slabQuote = evaluatePayoutSpeedSlabQuote({
      speedSlab,
      amountPaise: Math.max(0, amountPaise),
      env,
    });
    const feePaise = slabQuote.feePaise;
    const netPayoutPaise = Math.max(0, amountPaise - feePaise);
    const eligibleAt = resolvePayoutSlabEligibleAt(speedSlab, now);

    const blockers: string[] = [];
    if (!parseRideFlag(env?.RIDES_ENABLED)) blockers.push('RIDES_DISABLED');
    if (!isRideFeatureEnabled(RIDES_FEATURE_FLAGS.instantPayout, env)) {
      blockers.push('INSTANT_PAYOUT_DISABLED');
    }
    if (amountPaise <= 0) blockers.push('ZERO_AVAILABLE_BALANCE');
    if (amountPaise < config.minAmountPaise) blockers.push('BELOW_MINIMUM_AMOUNT');
    if (amountPaise > config.maxAmountPaise) blockers.push('ABOVE_MAXIMUM_AMOUNT');
    if (amountPaise > availablePaise) blockers.push('INSUFFICIENT_AVAILABLE_BALANCE');
    if (amountPaise > 0 && feePaise >= amountPaise) {
      blockers.push('PAYOUT_FEE_EXCEEDS_AMOUNT');
    }

    let readiness: any = null;
    if (this.linkedAccounts) {
      readiness = await this.linkedAccounts
        .getPayoutReadiness(companyId, riderId, { env, now })
        .catch(() => null);
      if (!readiness?.ready) {
        for (const blocker of readiness?.blockers ?? ['LINKED_ACCOUNT_NOT_READY']) {
          if (!blockers.includes(blocker)) blockers.push(blocker);
        }
      }
    } else {
      blockers.push('LINKED_ACCOUNT_NOT_READY');
    }

    // Stage 2 KYC gate: bank/UPI verification is required before payout release.
    if (this.captainKyc) {
      try {
        await this.captainKyc.ensureBankVerifiedForPayout(riderId, companyId, { now, env });
      } catch (error: any) {
        const code = extractKycErrorCode(error, 'BANK_VERIFICATION_REQUIRED');
        if (!blockers.includes(code)) blockers.unshift(code);
      }
    }

    const doc: Record<string, any> = {
      payoutId,
      idempotencyKey,
      companyId,
      riderId,
      amountPaise: Math.max(0, amountPaise),
      feePaise,
      netPayoutPaise,
      currency: 'INR',
      status: 'requested',
      payoutSpeed: payoutSlabToLegacySpeed(speedSlab),
      speedSlab,
      eligibleAt,
      freeInstantApplied: false,
      live: false,
      devMode: true,
      disclosure: slabQuote.disclosure,
      appliedEventIds: [],
      lastCheckedAt: now,
      policySnapshot: {
        speedSlab,
        feeReasonCode: slabQuote.feeReasonCode,
        feePaise,
        eligibleAt: eligibleAt.toISOString(),
        providerSpeed: slabQuote.providerSpeed,
        payablePaise,
        pendingPaise: pending.pendingPaise,
        availablePaise,
        config,
      },
      createdBy: actorId,
      version: 0,
      createdAt: now,
      updatedAt: now,
    };

    let row: any;
    try {
      row = await createDoc(this.requests, doc);
    } catch (error: any) {
      if (error?.code === 11000 || error?.keyPattern) {
        const raced =
          (await findOneLean(this.requests, { companyId, idempotencyKey })) ??
          (await findOneLean(this.requests, { payoutId }));
        if (raced) return this.toPayoutDto(raced);
      }
      throw error;
    }

    await this.writeAudit({
      companyId,
      actorId,
      action: RIDE_PAYOUT_AUDIT_ACTIONS.requested,
      entity: 'rides.riderPayoutRequest',
      entityId: payoutId,
      after: {
        payoutId,
        riderId,
        amountPaise: doc.amountPaise,
        feePaise,
        netPayoutPaise,
        speedSlab,
        eligibleAt: eligibleAt.toISOString(),
        freeInstantApplied: false,
      },
    });

    const failBlocked = async (reasonCode: string) => {
      const updated =
        (await this.updatePayout(payoutId, {
          status: 'failed',
          failureReason: reasonCode,
          lastCheckedAt: now,
        })) ?? row;
      await this.writeAudit({
        companyId,
        actorId,
        action: RIDE_PAYOUT_AUDIT_ACTIONS.failed,
        entity: 'rides.riderPayoutRequest',
        entityId: payoutId,
        after: { payoutId, riderId, reasonCode, blockers },
      });
      throw new UnprocessableEntityException({
        code: 'RIDE_PAYOUT_BLOCKED',
        reasonCode,
        message: 'Payout is blocked; no money was moved',
        payoutId,
        availablePaise,
        pendingPaise: pending.pendingPaise,
        blockers,
      });
    };

    if (blockers.length > 0) {
      await failBlocked(blockers[0]);
    }

    // Provider path: create held transfer (net amount). Instant releases now;
    // T+1/T+2 stay `requested` (reserved) until eligibleAt and are released by
    // the reconciler ticker.
    const providerKey = `rider_payout:${payoutId}`;
    const providerSpeed = payoutSlabToProviderSpeed(speedSlab);
    let providerResult: any;
    try {
      providerResult = await this.providerService().createTransfer({
        companyId,
        riderId,
        transferId: payoutId,
        idempotencyKey: providerKey,
        ...(readiness?.providerAccountId ? { providerAccountId: readiness.providerAccountId } : {}),
        amountPaise: netPayoutPaise,
        currency: 'INR',
        payoutSpeed: providerSpeed,
        env,
        now,
      });
      if (providerResult?.status !== 'on_hold') {
        throw new Error('PROVIDER_TRANSFER_NOT_HELD');
      }
    } catch (error: any) {
      const reasonCode = auditReason(error).slice(0, 200) || 'PROVIDER_CREATE_FAILED';
      const updated =
        (await this.updatePayout(payoutId, {
          status: 'failed',
          failureReason: reasonCode,
          lastCheckedAt: now,
        })) ?? row;
      await this.writeAudit({
        companyId,
        actorId,
        action: RIDE_PAYOUT_AUDIT_ACTIONS.failed,
        entity: 'rides.riderPayoutRequest',
        entityId: payoutId,
        after: { payoutId, riderId, reasonCode, stage: 'provider_create' },
      });
      return this.toPayoutDto(updated);
    }

    const providerFields: Record<string, any> = {
      provider: providerResult.provider,
      providerReference: providerResult.providerReference,
      ...(readiness?.providerAccountId ? { providerAccountId: readiness.providerAccountId } : {}),
      live: providerResult.live === true,
      devMode: providerResult.devMode === true || providerResult.live !== true,
      disclosure: providerResult.disclosure || slabQuote.disclosure,
      lastCheckedAt: now,
    };

    if (speedSlab !== 'instant_15m') {
      row = (await this.updatePayout(payoutId, providerFields)) ?? row;
      await dispatchNotificationBestEffort(this.notifications, {
        companyId,
        audience: 'captain',
        principalId: riderId,
        event: 'payout.scheduled',
        data: {
          payoutId,
          eligibleAt: eligibleAt.toISOString(),
          speedSlab,
          amountPaise: doc.amountPaise,
          feePaise,
          netPayoutPaise,
        },
        dedupeKey: `payout:${payoutId}:scheduled`,
        now,
        env,
      });
      return this.toPayoutDto(row);
    }

    row = (await this.updatePayout(payoutId, { ...providerFields, status: 'processing' })) ?? row;
    await this.writeAudit({
      companyId,
      actorId,
      action: RIDE_PAYOUT_AUDIT_ACTIONS.processing,
      entity: 'rides.riderPayoutRequest',
      entityId: payoutId,
      after: {
        payoutId,
        riderId,
        speedSlab,
        providerReference: providerResult.providerReference,
        providerStatus: providerResult.status,
      },
    });

    const released = await this.releaseProviderTransfer(row, {
      providerReference: String(providerResult.providerReference),
      amountPaise: netPayoutPaise,
      speedSlab,
      now,
      env,
      actorId,
      source: 'release_response',
    });
    return this.toPayoutDto(released ?? row);
  }

  /** POST /rider/rides/finance/payouts/schedule — daily/weekly/manual toggle. */
  async setSchedule(
    rider: RideRiderPrincipal,
    dto: Record<string, any>,
    options: RidePayoutOptions = {},
  ): Promise<Record<string, any>> {
    const { companyId, riderId } = this.identity(rider);
    const now = normalizeNow(options.now);
    const actorId = clean(options.actorId) || riderId;
    let schedule: string;
    try {
      schedule = normalizeRidePayoutScheduleType((dto as any)?.schedule);
    } catch {
      throw new BadRequestException({
        code: 'RIDE_PAYOUT_INVALID',
        reasonCode: 'INVALID_SCHEDULE',
        message: 'schedule must be one of manual, daily, weekly',
      });
    }
    const enabled = schedule === 'manual' ? false : (dto as any)?.enabled !== false;
    let weeklyDay: number | undefined;
    if (schedule === 'weekly') {
      const raw = Number((dto as any)?.weeklyDay ?? 1);
      if (!Number.isInteger(raw) || raw < 0 || raw > 6) {
        throw new BadRequestException({
          code: 'RIDE_PAYOUT_INVALID',
          reasonCode: 'INVALID_WEEKLY_DAY',
          message: 'weeklyDay must be an integer 0 (Sunday) to 6 (Saturday)',
        });
      }
      weeklyDay = raw;
    }
    const minRaw = (dto as any)?.minAmountPaise;
    const minAmountPaise =
      minRaw === undefined || minRaw === null || minRaw === ''
        ? 0
        : Number(minRaw);
    if (!Number.isSafeInteger(minAmountPaise) || minAmountPaise < 0) {
      throw new BadRequestException({
        code: 'RIDE_PAYOUT_INVALID',
        reasonCode: 'INVALID_MIN_AMOUNT',
        message: 'minAmountPaise must be a non-negative safe integer',
      });
    }
    const nextRunAt = computeNextPayoutScheduleRun({ schedule, enabled, weeklyDay, from: now });
    const existing = await findOneLean(this.schedules, { companyId, riderId });
    const update: Record<string, any> = {
      $set: {
        schedule,
        enabled,
        minAmountPaise,
        updatedBy: actorId,
        updatedAt: now,
        ...(weeklyDay !== undefined ? { weeklyDay } : {}),
        ...(nextRunAt ? { nextRunAt } : {}),
      },
      $setOnInsert: { createdAt: now, version: 0 },
      $inc: { version: 1 },
    };
    if (!nextRunAt) update.$unset = { nextRunAt: 1 };
    if (weeklyDay === undefined) {
      update.$unset = { ...(update.$unset ?? {}), weeklyDay: 1 };
    }
    const row =
      (await findOneAndUpdateLean(this.schedules, { companyId, riderId }, update, {
        upsert: true,
        new: true,
      })) ?? existing;
    await this.writeAudit({
      companyId,
      actorId,
      action: RIDE_PAYOUT_AUDIT_ACTIONS.scheduleChanged,
      entity: 'rides.riderPayoutSchedule',
      entityId: riderId,
      before: existing
        ? { schedule: existing.schedule, enabled: existing.enabled === true }
        : null,
      after: {
        schedule,
        enabled,
        weeklyDay: weeklyDay ?? null,
        minAmountPaise,
        nextRunAt: nextRunAt?.toISOString() ?? null,
      },
    });
    return this.toScheduleDto(row, riderId);
  }

  private async postPayoutLedger(
    row: any,
    args: { now: Date; actorId?: string },
  ): Promise<{ ledgerEntryId?: string; payoutFeeLedgerEntryId?: string }> {
    const result: { ledgerEntryId?: string; payoutFeeLedgerEntryId?: string } = {
      ...(row.ledgerEntryId ? { ledgerEntryId: String(row.ledgerEntryId) } : {}),
      ...(row.payoutFeeLedgerEntryId
        ? { payoutFeeLedgerEntryId: String(row.payoutFeeLedgerEntryId) }
        : {}),
    };
    const netPayoutPaise = intOr0(row.netPayoutPaise);
    const feePaise = intOr0(row.feePaise);
    const metadata = {
      payoutId: String(row.payoutId),
      providerReference: row.providerReference ?? null,
      amountPaise: intOr0(row.amountPaise),
      feePaise,
      netPayoutPaise,
      freeInstantApplied: row.freeInstantApplied === true,
      live: row.live === true,
      devMode: row.devMode === true,
    };
    if (netPayoutPaise > 0 && !result.ledgerEntryId) {
      const posted = await this.ledger.postEntry({
        companyId: String(row.companyId),
        riderId: String(row.riderId),
        type: 'payout',
        amountPaise: -netPayoutPaise,
        referenceType: RIDE_LEDGER_REFERENCE_TYPES.payout,
        referenceId: String(row.payoutId),
        description: 'Instant payout to bank/UPI',
        occurredAt: args.now,
        createdBy: args.actorId ?? 'payout_service',
        metadata,
        now: args.now,
      });
      if (posted.entry?.entryId) result.ledgerEntryId = String(posted.entry.entryId);
    }
    if (feePaise > 0 && !result.payoutFeeLedgerEntryId) {
      const posted = await this.ledger.postEntry({
        companyId: String(row.companyId),
        riderId: String(row.riderId),
        type: 'payout_fee',
        amountPaise: -feePaise,
        referenceType: RIDE_LEDGER_REFERENCE_TYPES.payout,
        referenceId: String(row.payoutId),
        description: 'Instant payout fee',
        occurredAt: args.now,
        createdBy: args.actorId ?? 'payout_service',
        metadata,
        now: args.now,
      });
      if (posted.entry?.entryId) result.payoutFeeLedgerEntryId = String(posted.entry.entryId);
    }
    return result;
  }

  private async applyProviderStatus(
    row: any,
    args: {
      providerStatus?: string | null;
      failureReason?: string;
      providerReference?: string;
      now: Date;
      actorId?: string;
      source: string;
    },
  ): Promise<any> {
    const status = normalizeRideTransferProviderStatus(args.providerStatus);
    const companyId = String(row.companyId);
    const payoutId = String(row.payoutId);
    const actorId = args.actorId ?? 'payout_service';
    if (!status) return row;

    if (status === 'paid') {
      if (row.status === 'paid') {
        await this.postPayoutLedger(row, { now: args.now, actorId });
        return (await findOneLean(this.requests, { payoutId })) ?? row;
      }
      if (row.status === 'failed' || row.status === 'cancelled') return row;
      const posted = await this.postPayoutLedger(row, { now: args.now, actorId });
      const updated =
        (await this.updatePayout(payoutId, {
          status: 'paid',
          settledAt: args.now,
          lastCheckedAt: args.now,
          ...(args.providerReference ? { providerReference: args.providerReference } : {}),
          ...(posted.ledgerEntryId ? { ledgerEntryId: posted.ledgerEntryId } : {}),
          ...(posted.payoutFeeLedgerEntryId
            ? { payoutFeeLedgerEntryId: posted.payoutFeeLedgerEntryId }
            : {}),
        })) ?? row;
      await this.writeAudit({
        companyId,
        actorId,
        action: RIDE_PAYOUT_AUDIT_ACTIONS.paid,
        entity: 'rides.riderPayoutRequest',
        entityId: payoutId,
        after: {
          payoutId,
          riderId: String(row.riderId),
          source: args.source,
          netPayoutPaise: intOr0(row.netPayoutPaise),
          ledgerEntryId: posted.ledgerEntryId ?? null,
        },
      });
      // P1.4: notify the captain (push respects notification preferences;
      // the deterministic notificationId dedupes webhook/release replays).
      if (this.rewardsPush) {
        const netPayoutPaise = intOr0(row.netPayoutPaise);
        await this.rewardsPush
          .sendToCaptain({
            companyId,
            riderId: String(row.riderId),
            event: 'payout.credited',
            title: 'Payout credited',
            body: `Rs ${((netPayoutPaise / 100).toLocaleString('en-IN', { maximumFractionDigits: 2 }))} instant payout credited to your account.`,
            data: {
              payoutId,
              amountPaise: netPayoutPaise,
              feePaise: intOr0(row.feePaise),
            },
            deepLink: 'wheelhouse-captain://earnings',
            notificationId: `payout_credited:${payoutId}`,
          })
          .catch(() => undefined);
      }
      return updated;
    }

    if (status === 'failed') {
      if (row.status === 'paid') return row;
      const failureReason = clean(args.failureReason).slice(0, 200) || 'PROVIDER_PAYOUT_FAILED';
      const updated =
        (await this.updatePayout(payoutId, {
          status: 'failed',
          failureReason,
          lastCheckedAt: args.now,
          ...(args.providerReference ? { providerReference: args.providerReference } : {}),
        })) ?? row;
      await this.writeAudit({
        companyId,
        actorId,
        action: RIDE_PAYOUT_AUDIT_ACTIONS.failed,
        entity: 'rides.riderPayoutRequest',
        entityId: payoutId,
        after: { payoutId, riderId: String(row.riderId), reasonCode: failureReason, source: args.source },
      });
      await dispatchNotificationBestEffort(this.notifications, {
        companyId,
        audience: 'captain',
        principalId: String(row.riderId),
        event: 'payout.failed',
        data: {
          payoutId,
          reasonCode: failureReason,
          amountPaise: intOr0(row.amountPaise),
          netPayoutPaise: intOr0(row.netPayoutPaise),
        },
        dedupeKey: `payout:${payoutId}:failed`,
        now: args.now,
        env: process.env,
      });
      return updated;
    }

    if (status === 'reversed') {
      // Provider reversed a paid payout: append ledger reversals so the
      // payable balance is restored; the payout row ends `failed`.
      if (row.status === 'paid') {
        for (const entryId of [row.ledgerEntryId, row.payoutFeeLedgerEntryId]) {
          if (entryId) {
            await this.ledger
              .reverseEntry({
                companyId,
                entryId: String(entryId),
                riderId: String(row.riderId),
                reason: clean(args.failureReason) || 'Provider payout reversed',
                actorId,
                now: args.now,
              })
              .catch(() => undefined);
          }
        }
      }
      const failureReason = clean(args.failureReason).slice(0, 200) || 'PROVIDER_PAYOUT_REVERSED';
      const updated =
        (await this.updatePayout(payoutId, {
          status: 'failed',
          failureReason,
          lastCheckedAt: args.now,
        })) ?? row;
      await this.writeAudit({
        companyId,
        actorId,
        action: RIDE_PAYOUT_AUDIT_ACTIONS.failed,
        entity: 'rides.riderPayoutRequest',
        entityId: payoutId,
        after: { payoutId, riderId: String(row.riderId), reasonCode: failureReason, source: args.source },
      });
      await dispatchNotificationBestEffort(this.notifications, {
        companyId,
        audience: 'captain',
        principalId: String(row.riderId),
        event: 'payout.failed',
        data: {
          payoutId,
          reasonCode: failureReason,
          amountPaise: intOr0(row.amountPaise),
          netPayoutPaise: intOr0(row.netPayoutPaise),
        },
        dedupeKey: `payout:${payoutId}:failed`,
        now: args.now,
        env: process.env,
      });
      return updated;
    }

    if (status === 'cancelled') {
      if (row.status === 'paid') return row;
      const updated =
        (await this.updatePayout(payoutId, {
          status: 'cancelled',
          lastCheckedAt: args.now,
        })) ?? row;
      await this.writeAudit({
        companyId,
        actorId,
        action: RIDE_PAYOUT_AUDIT_ACTIONS.failed,
        entity: 'rides.riderPayoutRequest',
        entityId: payoutId,
        after: { payoutId, riderId: String(row.riderId), reasonCode: 'PROVIDER_PAYOUT_CANCELLED', source: args.source },
      });
      return updated;
    }

    // on_hold / processing / not_found-note: keep pending, refresh check time.
    if (row.status === 'paid' || row.status === 'failed' || row.status === 'cancelled') return row;
    const updated =
      (await this.updatePayout(payoutId, {
        ...(row.status === 'requested' ? { status: 'processing' } : {}),
        lastCheckedAt: args.now,
        ...(args.providerReference ? { providerReference: args.providerReference } : {}),
      })) ?? row;
    return updated;
  }

  /** Verified settlement-webhook application for rider payout requests. */
  async applyPayoutWebhook(input: {
    companyId?: string;
    transferId?: string;
    providerReference?: string;
    eventId?: string;
    eventKind?: string;
    providerStatus?: string;
    amountPaise?: number;
    failureReason?: string;
    actorId?: string;
    now?: Date;
    env?: NodeJS.ProcessEnv;
  }): Promise<{ status: 'processed' | 'replayed' | 'ignored' | 'not_found'; payout?: any; reason?: string }> {
    const now = normalizeNow(input.now);
    const transferId = clean(input.transferId);
    const providerReference = clean(input.providerReference);
    let row: any = null;
    if (transferId) row = await findOneLean(this.requests, { payoutId: transferId });
    if (!row && providerReference) row = await findOneLean(this.requests, { providerReference });
    if (!row) return { status: 'not_found', reason: 'PAYOUT_NOT_FOUND' };
    if (clean(input.companyId) && clean(input.companyId) !== String(row.companyId)) {
      return { status: 'ignored', reason: 'PAYOUT_COMPANY_MISMATCH' };
    }
    const eventId = clean(input.eventId);
    if (
      eventId &&
      Array.isArray(row.appliedEventIds) &&
      row.appliedEventIds.map((entry: any) => String(entry)).includes(eventId)
    ) {
      return { status: 'replayed', payout: this.toPayoutDto(row), reason: 'EVENT_ALREADY_APPLIED' };
    }
    const rawAmount = Number(input.amountPaise);
    if (
      Number.isFinite(rawAmount) &&
      Number.isSafeInteger(rawAmount) &&
      rawAmount > 0 &&
      rawAmount !== intOr0(row.netPayoutPaise)
    ) {
      await this.writeAudit({
        companyId: String(row.companyId),
        actorId: clean(input.actorId) || 'payout_webhook',
        action: RIDE_PAYOUT_AUDIT_ACTIONS.reconciliationMismatch,
        entity: 'rides.riderPayoutRequest',
        entityId: String(row.payoutId),
        after: {
          payoutId: String(row.payoutId),
          reasonCode: 'WEBHOOK_AMOUNT_MISMATCH',
          expectedAmountPaise: intOr0(row.netPayoutPaise),
          receivedAmountPaise: rawAmount,
        },
      });
      throw new UnprocessableEntityException({
        code: 'RIDE_PAYOUT_INVALID',
        reasonCode: 'PAYOUT_AMOUNT_MISMATCH',
        message: 'Payout webhook amount does not match the locked net payout amount',
        payoutId: String(row.payoutId),
      });
    }
    const nextStatus =
      rideTransferStatusFromWebhookKind(input.eventKind) ??
      normalizeRideTransferProviderStatus(input.providerStatus);
    if (!nextStatus) return { status: 'ignored', payout: this.toPayoutDto(row), reason: 'STATUS_UNMAPPED' };
    const actorId = clean(input.actorId) || 'payout_webhook';
    const applied = await this.applyProviderStatus(row, {
      providerStatus: nextStatus,
      failureReason: input.failureReason,
      providerReference: providerReference || undefined,
      now,
      actorId,
      source: 'webhook',
    });
    const eventIds = Array.isArray(row.appliedEventIds)
      ? row.appliedEventIds.map((entry: any) => String(entry))
      : [];
    if (eventId && !eventIds.includes(eventId)) {
      await this.updatePayout(String(row.payoutId), {
        appliedEventIds: [...eventIds, eventId].slice(-100),
      });
    }
    const fresh = (await findOneLean(this.requests, { payoutId: String(row.payoutId) })) ?? applied;
    return { status: 'processed', payout: this.toPayoutDto(fresh) };
  }

  /**
   * Reconcile stale pending payouts against provider status and execute due
   * schedules. Safe to call repeatedly; provider failures only audit-log.
   */
  async runScheduledAndReconcile(
    nowInput?: Date,
    env: NodeJS.ProcessEnv = process.env,
  ): Promise<{ checked: number; paid: number; failed: number; processing: number; mismatches: number; schedulesRun: number; released: number }> {
    if (this.running) {
      return { checked: 0, paid: 0, failed: 0, processing: 0, mismatches: 0, schedulesRun: 0, released: 0 };
    }
    this.running = true;
    const now = normalizeNow(nowInput);
    const config = resolveRideInstantPayoutConfig(env);
    let checked = 0;
    let paid = 0;
    let failed = 0;
    let processing = 0;
    let mismatches = 0;
    let schedulesRun = 0;
    let released = 0;
    try {
      const staleBefore = new Date(now.getTime() - config.staleMinutes * 60_000);
      const stale = await findManyLean(
        this.requests,
        {
          status: { $in: [...RIDE_PAYOUT_RESERVED_STATUSES] },
          createdAt: { $lt: staleBefore },
        },
        undefined,
        { sort: { createdAt: 1 }, limit: 100 },
      );
      for (const row of stale) {
        // T+1 / T+2 rows still `requested` are held for their explicit
        // eligibleAt release and handled by the scheduled-release loop below.
        if (
          row.status === 'requested' &&
          (row.speedSlab === 't_plus_1' || row.speedSlab === 't_plus_2')
        ) {
          continue;
        }
        checked += 1;
        const payoutId = String(row.payoutId);
        try {
          if (!clean(row.providerReference)) {
            mismatches += 1;
            await this.writeAudit({
              companyId: String(row.companyId),
              actorId: 'payout_reconciler',
              action: RIDE_PAYOUT_AUDIT_ACTIONS.reconciliationMismatch,
              entity: 'rides.riderPayoutRequest',
              entityId: payoutId,
              after: { payoutId, reasonCode: 'PROVIDER_REFERENCE_MISSING' },
            });
            continue;
          }
          const result = await this.providerService().queryTransferStatus({
            companyId: String(row.companyId),
            riderId: String(row.riderId),
            transferId: payoutId,
            providerReference: String(row.providerReference),
            ...(intOr0(row.netPayoutPaise) > 0 ? { amountPaise: intOr0(row.netPayoutPaise) } : {}),
            env,
            now,
          });
          if (result?.status === 'not_found') {
            mismatches += 1;
            await this.updatePayout(payoutId, { lastCheckedAt: now });
            await this.writeAudit({
              companyId: String(row.companyId),
              actorId: 'payout_reconciler',
              action: RIDE_PAYOUT_AUDIT_ACTIONS.reconciliationMismatch,
              entity: 'rides.riderPayoutRequest',
              entityId: payoutId,
              after: { payoutId, reasonCode: 'PROVIDER_TRANSFER_NOT_FOUND' },
            });
            continue;
          }
          const applied = await this.applyProviderStatus(row, {
            providerStatus: result?.status,
            failureReason: result?.failureReason,
            providerReference: result?.providerReference,
            now,
            actorId: 'payout_reconciler',
            source: 'reconciler',
          });
          const status = String(applied?.status ?? row.status);
          if (status === 'paid') paid += 1;
          else if (status === 'failed' || status === 'cancelled') failed += 1;
          else processing += 1;
        } catch (error: any) {
          mismatches += 1;
          await this.writeAudit({
            companyId: String(row.companyId),
            actorId: 'payout_reconciler',
            action: RIDE_PAYOUT_AUDIT_ACTIONS.reconciliationMismatch,
            entity: 'rides.riderPayoutRequest',
            entityId: payoutId,
            after: { payoutId, reasonCode: auditReason(error).slice(0, 200) },
          }).catch(() => undefined);
          await this.updatePayout(payoutId, { lastCheckedAt: now }).catch(() => undefined);
        }
      }

      // Scheduled release for T+1 / T+2 slabs: held transfers whose eligibleAt
      // has arrived are released through the provider's standard cycle.
      const dueReleases = await findManyLean(
        this.requests,
        {
          status: 'requested',
          speedSlab: { $in: ['t_plus_1', 't_plus_2'] },
          eligibleAt: { $lte: now },
        },
        undefined,
        { sort: { eligibleAt: 1 }, limit: 100 },
      );
      for (const row of dueReleases) {
        checked += 1;
        const payoutId = String(row.payoutId);
        const providerReference = clean(row.providerReference);
        if (!providerReference) {
          mismatches += 1;
          await this.writeAudit({
            companyId: String(row.companyId),
            actorId: 'payout_reconciler',
            action: RIDE_PAYOUT_AUDIT_ACTIONS.reconciliationMismatch,
            entity: 'rides.riderPayoutRequest',
            entityId: payoutId,
            after: { payoutId, reasonCode: 'PROVIDER_REFERENCE_MISSING', stage: 'scheduled_release' },
          }).catch(() => undefined);
          continue;
        }
        const slab: RidePayoutSpeedSlab = isRidePayoutSpeedSlab(row.speedSlab)
          ? row.speedSlab
          : 't_plus_1';
        try {
          const applied = await this.releaseProviderTransfer(row, {
            providerReference,
            amountPaise: intOr0(row.netPayoutPaise),
            speedSlab: slab,
            now,
            env,
            actorId: 'payout_reconciler',
            source: 'scheduled_release',
          });
          released += 1;
          const status = String(applied?.status ?? row.status);
          if (status === 'paid') paid += 1;
          else if (status === 'failed' || status === 'cancelled') failed += 1;
          else processing += 1;
        } catch (error: any) {
          mismatches += 1;
          await this.writeAudit({
            companyId: String(row.companyId),
            actorId: 'payout_reconciler',
            action: RIDE_PAYOUT_AUDIT_ACTIONS.reconciliationMismatch,
            entity: 'rides.riderPayoutRequest',
            entityId: payoutId,
            after: { payoutId, reasonCode: auditReason(error).slice(0, 200), stage: 'scheduled_release' },
          }).catch(() => undefined);
          await this.updatePayout(payoutId, { lastCheckedAt: now }).catch(() => undefined);
        }
      }

      const due = await findManyLean(
        this.schedules,
        { enabled: true, nextRunAt: { $lte: now } },
        undefined,
        { sort: { nextRunAt: 1 }, limit: 100 },
      );
      for (const scheduleRow of due) {
        schedulesRun += 1;
        const companyId = String(scheduleRow.companyId);
        const riderId = String(scheduleRow.riderId);
        const periodKey = payoutSchedulePeriodKey({
          schedule: String(scheduleRow.schedule),
          runAt: scheduleRow.nextRunAt instanceof Date ? scheduleRow.nextRunAt : now,
        });
        let payoutId: string | undefined;
        try {
          const result = await this.requestInstantPayout(
            { companyId, riderId } as any,
            {},
            {
              now,
              env,
              idempotencyKey: `schedule:${companyId}:${riderId}:${periodKey}`,
              actorId: 'payout_schedule',
            },
          );
          payoutId = String(result?.payoutId ?? '') || undefined;
        } catch {
          payoutId = undefined;
        }
        const nextFrom = scheduleRow.nextRunAt instanceof Date ? scheduleRow.nextRunAt : now;
        const nextRunAt = computeNextPayoutScheduleRun({
          schedule: String(scheduleRow.schedule),
          enabled: true,
          weeklyDay: scheduleRow.weeklyDay,
          from: nextFrom.getTime() > now.getTime() ? nextFrom : now,
        });
        await findOneAndUpdateLean(
          this.schedules,
          { companyId, riderId },
          {
            $set: {
              lastRunAt: now,
              updatedAt: now,
              ...(payoutId ? { lastPayoutId: payoutId } : {}),
              ...(nextRunAt ? { nextRunAt } : {}),
            },
            $inc: { version: 1 },
          },
          { new: true },
        ).catch(() => undefined);
      }
      return { checked, paid, failed, processing, mismatches, schedulesRun, released };
    } finally {
      this.running = false;
    }
  }
}

export type { RidePayoutRequestStatus };
