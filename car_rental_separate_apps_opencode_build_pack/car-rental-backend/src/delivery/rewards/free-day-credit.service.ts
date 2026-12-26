import {
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
  Optional,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { createHash, randomBytes } from 'node:crypto';
import { Model } from 'mongoose';
import { AuditLogService } from '../../common/audit/audit-log.service';
import { computeCommissionPaise } from '../../rides/contracts/ride-money.rules';
import { CaptainKycService } from '../../captain-kyc/captain-kyc.service';
import { MobilityLedgerService } from '../../rides/finance/mobility-ledger.service';
import { RideFinancial, type RideFinancialDocument } from '../../rides/finance/schemas/ride-financial.schema';
import { computeJobEarning, roundRiderMoney } from '../finance/rider-finance.rules';
import { RiderLedgerService } from '../finance/rider-ledger.service';
import { DeliveryJob, type DeliveryJobDocument } from '../jobs/schemas/delivery-job.schema';
import type { DeliveryRiderPrincipal } from '../riders/rider-bearer.guard';
import type {
  FreeDayActivationDto,
  FreeDayActivationResultDto,
  FreeDayCreditDto,
  FreeDayWalletDto,
} from '../contracts/rewards.dto';
import { resolveRewardPeriodBounds, rewardPeriodKey } from './reward-periods.rules';
import {
  toFreeDayActivationDto,
  toFreeDayCreditDto,
} from './reward-mappers';
import { FreeDayActivation, type FreeDayActivationDocument } from './schemas/free-day-activation.schema';
import { FreeDayCredit, type FreeDayCreditDocument } from './schemas/free-day-credit.schema';
import { RewardsRealtimePublisherService } from './rewards-realtime-publisher.service';
import { RewardsPushService } from './rewards-push.service';
import { RewardNotificationsService } from './reward-notifications.service';

function newId(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}_${randomBytes(4).toString('hex')}`;
}

function plain(value: any): any {
  if (!value) return value;
  return typeof value.toObject === 'function' ? value.toObject() : value;
}

function isDuplicateKey(error: any): boolean {
  return error?.code === 11000 || Boolean(error?.keyPattern);
}

function dayBoundsForIstDate(istDate: string): { start: Date; end: Date } {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(istDate ?? '').trim());
  if (!match) throw new Error('istDate must be YYYY-MM-DD');
  const start = new Date(
    Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])) - 330 * 60_000,
  );
  return { start, end: new Date(start.getTime() + 86_400_000) };
}

/**
 * Commission-free day credit wallet + activation engine (Phase 2).
 *
 * - Credits are issued by the Phase 3 milestone engine (or tests/admin tools);
 *   they are not date-locked and can be activated on any IST day.
 * - Activating consumes one available credit, creates one activation per
 *   rider per IST day, and immediately refunds commission for qualifying trips
 *   already completed earlier that day (idempotent append-only ledger entries).
 * - Later trips that day are charged 0% by CommissionSlabService.
 * - A lightweight reconciler closes previous-day activations at IST day
 *   rollover (interval every 5 minutes; 00:05 IST day close) and expires
 *   time-limited credits.
 */
@Injectable()
export class FreeDayCreditService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(FreeDayCreditService.name);
  private reconcileTimer: ReturnType<typeof setInterval> | null = null;

  constructor(
    @InjectModel(FreeDayCredit.name)
    private readonly credits: Model<FreeDayCreditDocument>,
    @InjectModel(FreeDayActivation.name)
    private readonly activations: Model<FreeDayActivationDocument>,
    @InjectModel(RideFinancial.name)
    private readonly rideFinancials: Model<RideFinancialDocument>,
    @InjectModel(DeliveryJob.name)
    private readonly deliveryJobs: Model<DeliveryJobDocument>,
    private readonly mobilityLedger: MobilityLedgerService,
    private readonly riderLedger: RiderLedgerService,
    @Optional() private readonly audit?: AuditLogService,
    @Optional() private readonly rewardsRealtime?: RewardsRealtimePublisherService,
    @Optional() private readonly rewardsPush?: RewardsPushService,
    @Optional() private readonly rewardNotifications?: RewardNotificationsService,
    @Optional() private readonly captainKyc?: CaptainKycService,
  ) {}

  onModuleInit(): void {
    if (this.reconcileTimer) return;
    this.reconcileTimer = setInterval(() => {
      void this.runReconciliation(new Date()).catch((error: any) => {
        this.logger.warn(`free-day reconciliation failed: ${error?.message || error}`);
      });
    }, 5 * 60_000);
    (this.reconcileTimer as any).unref?.();
  }

  onModuleDestroy(): void {
    if (this.reconcileTimer) {
      clearInterval(this.reconcileTimer);
      this.reconcileTimer = null;
    }
  }

  private scope(actor: DeliveryRiderPrincipal): { companyId: string; riderId: string } {
    const companyId = String(actor?.companyId ?? '').trim();
    const riderId = String(actor?.riderId ?? '').trim();
    if (!companyId || !riderId) {
      throw new ForbiddenException('Rider identity is required');
    }
    return { companyId, riderId };
  }

  private async writeAudit(entry: {
    companyId: string;
    actorId?: string;
    action: string;
    entity: string;
    entityId: string;
    after?: Record<string, any>;
  }): Promise<void> {
    if (!this.audit) return;
    try {
      await this.audit.write(entry);
    } catch {
      /* audit best-effort in unit harness */
    }
  }

  private deterministicCreditId(input: {
    companyId: string;
    riderId: string;
    sourceRuleId?: string;
    sourcePeriodKey?: string;
    sequence?: number;
  }): string {
    if (input.sourceRuleId && input.sourcePeriodKey) {
      const digest = createHash('sha256')
        .update(
          [
            'free_day_credit_v1',
            input.companyId,
            input.riderId,
            input.sourceRuleId,
            input.sourcePeriodKey,
            String(Math.max(0, Math.floor(Number(input.sequence) || 0))),
          ].join('|'),
        )
        .digest('hex')
        .slice(0, 24);
      return `fdc_${digest}`;
    }
    return newId('fdc');
  }

  /** Issue one commission-free day credit (idempotent for rule+period+sequence). */
  async issueCredit(input: {
    companyId: string;
    riderId: string;
    sourceRuleId?: string;
    sourcePeriodKey?: string;
    sequence?: number;
    expiresAt?: Date | string;
    actorId?: string;
    now?: Date;
  }): Promise<{ credit: FreeDayCreditDto; created: boolean }> {
    const companyId = String(input?.companyId ?? '').trim();
    const riderId = String(input?.riderId ?? '').trim();
    if (companyId.length < 2 || riderId.length < 2) {
      throw new ForbiddenException('companyId and riderId are required');
    }
    const now = input?.now instanceof Date ? input.now : new Date();
    if (this.captainKyc) {
      await this.captainKyc.ensureBankVerifiedForPayout(riderId, companyId, { now });
    }
    const creditId = this.deterministicCreditId({
      companyId,
      riderId,
      sourceRuleId: input?.sourceRuleId,
      sourcePeriodKey: input?.sourcePeriodKey,
      sequence: input?.sequence,
    });
    const existing: any = await this.credits.findOne({ creditId }).lean();
    if (existing) return { credit: toFreeDayCreditDto(existing), created: false };
    const expiresAt =
      input?.expiresAt !== undefined
        ? input.expiresAt instanceof Date
          ? input.expiresAt
          : new Date(String(input.expiresAt))
        : undefined;
    try {
      const created: any = await this.credits.create({
        creditId,
        companyId,
        riderId,
        ...(input?.sourceRuleId ? { sourceRuleId: String(input.sourceRuleId) } : {}),
        ...(input?.sourcePeriodKey ? { sourcePeriodKey: String(input.sourcePeriodKey) } : {}),
        status: 'available',
        grantedAt: now,
        ...(expiresAt && Number.isFinite(expiresAt.getTime()) ? { expiresAt } : {}),
        version: 0,
      } as any);
      const dto = toFreeDayCreditDto(created);
      await this.writeAudit({
        companyId,
        actorId: input?.actorId ?? 'reward_engine',
        action: 'delivery.freeDayCredit.issue',
        entity: 'delivery.freeDayCredit',
        entityId: creditId,
        after: { ...dto },
      });
      return { credit: dto, created: true };
    } catch (error) {
      if (isDuplicateKey(error)) {
        const raced: any = await this.credits.findOne({ creditId }).lean();
        if (raced) return { credit: toFreeDayCreditDto(raced), created: false };
      }
      throw error;
    }
  }

  private async expireCredits(filter: Record<string, any>, now: Date): Promise<number> {
    const result: any = await this.credits.updateMany(
      { ...filter, status: 'available', expiresAt: { $lte: now } },
      { $set: { status: 'expired' }, $inc: { version: 1 } },
    );
    return Number(result?.modifiedCount ?? result?.nModified ?? 0) || 0;
  }

  async listWallet(
    actor: DeliveryRiderPrincipal,
    nowInput: Date = new Date(),
  ): Promise<FreeDayWalletDto> {
    const { companyId, riderId } = this.scope(actor);
    const now = nowInput instanceof Date && Number.isFinite(nowInput.getTime())
      ? nowInput
      : new Date();
    const istDate = rewardPeriodKey('day', now);
    await this.expireCredits({ companyId, riderId }, now);

    const creditRows: any[] = await this.credits
      .find({ companyId, riderId })
      .sort({ grantedAt: -1 })
      .lean();
    const credits = (Array.isArray(creditRows) ? creditRows : []).map((row) => toFreeDayCreditDto(row));
    const availableCredits = credits
      .filter((credit) => credit.status === 'available')
      .sort((a, b) => String(a.grantedAt).localeCompare(String(b.grantedAt)));
    const history = credits.filter((credit) => credit.status !== 'available');

    const activationRows: any[] = await this.activations
      .find({ companyId, riderId })
      .sort({ activatedAt: -1 })
      .lean();
    const activations = (Array.isArray(activationRows) ? activationRows : []).map((row) =>
      toFreeDayActivationDto(row),
    );
    const activeToday = activations.find(
      (activation) => activation.istDate === istDate && activation.status === 'active',
    );

    const totalCommissionSavedPaise = Math.max(
      credits.reduce((sum, credit) => sum + (credit.commissionSavedPaise ?? 0), 0),
      activations.reduce((sum, activation) => sum + (activation.commissionSavedPaise ?? 0), 0),
    );

    return {
      companyId,
      riderId,
      istDate,
      availableCount: availableCredits.length,
      availableCredits,
      ...(activeToday ? { activeToday } : {}),
      activations,
      history,
      totalCommissionSavedPaise: Math.max(0, Math.round(totalCommissionSavedPaise)),
      generatedAt: now.toISOString(),
    };
  }

  /** Refund commission already charged today (rides + delivery) idempotently. */
  private async refundSameDayCommission(input: {
    companyId: string;
    riderId: string;
    istDate: string;
    activationId: string;
    now: Date;
  }): Promise<{
    savedPaise: number;
    coveredRideIds: string[];
    coveredJobIds: string[];
  }> {
    const { companyId, riderId, istDate, activationId, now } = input;
    const { start, end } = dayBoundsForIstDate(istDate);
    const coveredRideIds: string[] = [];
    const coveredJobIds: string[] = [];
    let savedPaise = 0;

    // Local rides: refund immutable financial snapshot commission.
    const rideRows: any[] = await this.rideFinancials
      .find({
        companyId,
        riderId,
        completedAt: { $gte: start, $lt: end },
        commissionPaise: { $gt: 0 },
      })
      .lean();
    for (const row of Array.isArray(rideRows) ? rideRows : []) {
      const rideId = String(row?.rideId ?? '').trim();
      const refundPaise = Math.max(0, Math.trunc(Number(row?.commissionPaise) || 0));
      if (!rideId || refundPaise <= 0) continue;
      await this.mobilityLedger.postEntry({
        companyId,
        riderId,
        type: 'adjustment',
        amountPaise: refundPaise,
        referenceType: 'free_day_refund',
        referenceId: `${istDate}:${rideId}`,
        rideId,
        description: `Commission-free day ${istDate}: refund for ride ${rideId}`,
        occurredAt: now,
        createdBy: 'free_day_activation',
        metadata: {
          istDate,
          activationId,
          originalCommissionPaise: refundPaise,
        },
        now,
      });
      coveredRideIds.push(rideId);
      savedPaise += refundPaise;
    }

    // Delivery jobs delivered earlier today: refund actual ledger commission (rupees).
    const jobRows: any[] = await this.deliveryJobs
      .find({
        companyId,
        'assignment.riderId': riderId,
        status: 'delivered',
        $or: [
          { deliveredAt: { $gte: start, $lt: end } },
          {
            deliveredAt: { $exists: false },
            updatedAt: { $gte: start, $lt: end },
          },
        ],
      })
      .lean();
    let dayLedgerEntries: any[] = [];
    try {
      dayLedgerEntries = await this.riderLedger.getEntriesRaw(companyId, riderId, {
        from: start,
        to: end,
      });
    } catch {
      dayLedgerEntries = [];
    }
    const jobEarningByJobId = new Map<string, any>();
    for (const entry of Array.isArray(dayLedgerEntries) ? dayLedgerEntries : []) {
      if (String(entry?.type ?? '') === 'job_earning' && entry?.referenceId) {
        jobEarningByJobId.set(String(entry.referenceId), entry);
      }
    }
    for (const job of Array.isArray(jobRows) ? jobRows : []) {
      const jobId = String(job?.jobId ?? '').trim();
      if (!jobId) continue;
      const earning = computeJobEarning(job);
      const subtotal = Number(earning.snapshot.subtotal) || 0;
      const ledgerEntry = jobEarningByJobId.get(jobId);
      const actualPayout = Number.isFinite(Number(ledgerEntry?.amount))
        ? Number(ledgerEntry.amount)
        : earning.amount;
      const commissionRupees = roundRiderMoney(Math.max(0, subtotal - actualPayout));
      if (commissionRupees <= 0) continue;
      await this.riderLedger.appendEntry({
        companyId,
        riderId,
        type: 'adjustment',
        amount: commissionRupees,
        referenceType: 'free_day_refund',
        referenceId: `${istDate}:${jobId}`,
        jobId,
        description: `Commission-free day ${istDate}: refund for delivery ${job?.jobNumber || jobId}`,
        snapshot: {
          istDate,
          activationId,
          originalCommissionAmount: commissionRupees,
        },
        createdBy: 'free_day_activation',
        now,
      });
      coveredJobIds.push(jobId);
      savedPaise += Math.round(commissionRupees * 100);
    }

    return { savedPaise, coveredRideIds, coveredJobIds };
  }

  /**
   * Activate one available free-day credit for today (IST). Idempotent when an
   * activation is already active today; otherwise consumes the oldest credit,
   * creates the day activation and posts retro refund adjustments.
   */
  async activate(
    actor: DeliveryRiderPrincipal,
    nowInput: Date = new Date(),
  ): Promise<FreeDayActivationResultDto> {
    const { companyId, riderId } = this.scope(actor);
    const now = nowInput instanceof Date && Number.isFinite(nowInput.getTime())
      ? nowInput
      : new Date();
    const istDate = rewardPeriodKey('day', now);

    // Stage 2 payout gate: claiming/activating a Free-Day credit requires KYC + bank verification.
    if (this.captainKyc) {
      await this.captainKyc.ensureBankVerifiedForPayout(riderId, companyId, { now });
    }

    const existingToday: any = await this.activations
      .findOne({ companyId, riderId, istDate })
      .lean();
    if (existingToday) {
      if (String(existingToday.status) === 'active') {
        const credit: any = await this.credits.findOne({ creditId: existingToday.creditId }).lean();
        return {
          ok: true,
          replayed: true,
          activation: toFreeDayActivationDto(existingToday),
          credit: toFreeDayCreditDto(credit ?? { creditId: existingToday.creditId }),
          retroRefundPaise: Math.max(0, Math.round(Number(existingToday.commissionSavedPaise) || 0)),
          wallet: await this.listWallet(actor, now),
        };
      }
      throw new ConflictException({
        code: 'FREE_DAY_ALREADY_CLOSED',
        message: `A commission-free day activation already exists for ${istDate}`,
      });
    }

    await this.expireCredits({ companyId, riderId }, now);
    const availableRows: any[] = await this.credits
      .find({ companyId, riderId, status: 'available' })
      .sort({ grantedAt: 1 })
      .lean();
    const credit = (Array.isArray(availableRows) ? availableRows : []).find((row) => {
      if (!row?.expiresAt) return true;
      const expires = new Date(row.expiresAt).getTime();
      return !Number.isFinite(expires) || expires > now.getTime();
    });
    if (!credit) {
      throw new ConflictException({
        code: 'NO_FREE_DAY_CREDITS',
        message: 'No commission-free day credits are available to activate',
      });
    }

    const consumed: any = await this.credits.findOneAndUpdate(
      { companyId, riderId, creditId: credit.creditId, status: 'available' },
      {
        $set: { status: 'used', usedIstDate: istDate, usedAt: now },
        $inc: { version: 1 },
      },
      { new: true },
    );
    if (!consumed) {
      throw new ConflictException({
        code: 'FREE_DAY_CREDIT_CONTENTION',
        message: 'Credit was consumed concurrently; retry',
      });
    }

    const activationId = newId('fda');
    let activationDoc: any;
    try {
      activationDoc = await this.activations.create({
        activationId,
        companyId,
        riderId,
        istDate,
        creditId: credit.creditId,
        status: 'active',
        activatedAt: now,
        commissionSavedPaise: 0,
        coveredRideIds: [],
        coveredJobIds: [],
        version: 0,
      } as any);
    } catch (error) {
      if (isDuplicateKey(error)) {
        const raced: any = await this.activations.findOne({ companyId, riderId, istDate }).lean();
        if (raced && String(raced.creditId) === String(credit.creditId)) {
          return {
            ok: true,
            replayed: true,
            activation: toFreeDayActivationDto(raced),
            credit: toFreeDayCreditDto(consumed),
            retroRefundPaise: Math.max(0, Math.round(Number(raced.commissionSavedPaise) || 0)),
            wallet: await this.listWallet(actor, now),
          };
        }
        await this.credits.updateOne(
          { companyId, riderId, creditId: credit.creditId, status: 'used' },
          {
            $set: { status: 'available' },
            $unset: { usedIstDate: 1, usedAt: 1 },
            $inc: { version: 1 },
          },
        );
        throw new ConflictException({
          code: 'FREE_DAY_ALREADY_ACTIVE',
          message: `A commission-free day is already active for ${istDate}`,
        });
      }
      await this.credits.updateOne(
        { companyId, riderId, creditId: credit.creditId, status: 'used' },
        {
          $set: { status: 'available' },
          $unset: { usedIstDate: 1, usedAt: 1 },
          $inc: { version: 1 },
        },
      );
      throw error;
    }

    const refund = await this.refundSameDayCommission({
      companyId,
      riderId,
      istDate,
      activationId,
      now,
    });
    const updatedActivation: any = await this.activations.findOneAndUpdate(
      { companyId, riderId, activationId },
      {
        $set: {
          commissionSavedPaise: refund.savedPaise,
          coveredRideIds: refund.coveredRideIds,
          coveredJobIds: refund.coveredJobIds,
        },
        $inc: { version: 1 },
      },
      { new: true },
    );
    await this.credits.updateOne(
      { companyId, riderId, creditId: credit.creditId },
      { $set: { commissionSavedPaise: refund.savedPaise } },
    );
    const creditAfter: any = await this.credits.findOne({ creditId: credit.creditId }).lean();
    const activationDto = toFreeDayActivationDto(updatedActivation ?? activationDoc);
    await this.writeAudit({
      companyId,
      actorId: riderId,
      action: 'delivery.rewardFreeDay.activate',
      entity: 'delivery.freeDayActivation',
      entityId: activationDto.activationId,
      after: {
        istDate,
        creditId: activationDto.creditId,
        retroRefundPaise: refund.savedPaise,
        coveredRideCount: refund.coveredRideIds.length,
        coveredJobCount: refund.coveredJobIds.length,
      },
    });
    try {
      await this.rewardsRealtime?.publishCaptain(
        companyId,
        riderId,
        'commission.free_day_activated',
        {
          activationId: activationDto.activationId,
          istDate,
          status: activationDto.status,
          freeDayActive: true,
          retroRefundPaise: refund.savedPaise,
          coveredRideCount: refund.coveredRideIds.length,
          coveredJobCount: refund.coveredJobIds.length,
          asOf: now.toISOString(),
        },
        now,
      );
      await this.rewardsRealtime?.publishCaptain(
        companyId,
        riderId,
        'commission.slab_changed',
        {
          activationId: activationDto.activationId,
          istDate,
          rateBps: 0,
          freeDayActive: true,
          overrideReason: 'commission_free_day',
          asOf: now.toISOString(),
        },
        now,
      );
    } catch {
      /* realtime hints are best-effort */
    }
    if (this.rewardsPush) {
      try {
        await this.rewardsPush.sendToCaptain({
          companyId,
          riderId,
          event: 'commission.free_day_activated',
          notificationId: `free_day_activated:${activationDto.activationId}`,
          title: 'Commission-free day activated',
          body: `Today (${istDate}) is commission-free. Commission saved so far: Rs ${Math.round(refund.savedPaise / 100)}.`,
          deepLink: 'wheelhouse-captain://rewards',
          data: {
            activationId: activationDto.activationId,
            istDate,
            retroRefundPaise: refund.savedPaise,
            deepLink: 'wheelhouse-captain://rewards',
          },
        });
      } catch (error: any) {
        this.logger.warn(`free-day activation push failed: ${error?.message || error}`);
      }
    }
    return {
      ok: true,
      replayed: false,
      activation: activationDto,
      credit: toFreeDayCreditDto(creditAfter ?? consumed),
      retroRefundPaise: refund.savedPaise,
      wallet: await this.listWallet(actor, now),
    };
  }

  /** Compute total commission saved for one activation (retro + same-day 0%). */
  private async computeActivationSavedPaise(
    activation: any,
    now: Date,
  ): Promise<number> {
    const companyId = String(activation.companyId);
    const riderId = String(activation.riderId);
    const istDate = String(activation.istDate);
    const { start, end } = dayBoundsForIstDate(istDate);
    let savedPaise = 0;

    // Same-day trips completed after activation with 0% override snapshot.
    const rideRows: any[] = await this.rideFinancials
      .find({
        companyId,
        riderId,
        completedAt: { $gte: start, $lt: end },
        'commissionSlab.freeDayActive': true,
      })
      .lean();
    for (const row of Array.isArray(rideRows) ? rideRows : []) {
      const baseRateBps = Math.max(
        0,
        Math.trunc(Number(row?.commissionSlab?.baseRateBps ?? row?.commissionSlab?.rateBps ?? 0) || 0),
      );
      const basePaise = Math.max(0, Math.trunc(Number(row?.commissionBasePaise) || 0));
      if (baseRateBps > 0 && basePaise > 0) {
        savedPaise += computeCommissionPaise(basePaise, baseRateBps);
      }
    }

    // Retro refund ledger entries (rides mobility ledger, paise).
    try {
      const entries = await this.mobilityLedger.listEntries(companyId, riderId, {
        page: 1,
        limit: 200,
        type: 'adjustment',
      });
      for (const entry of Array.isArray(entries) ? entries : []) {
        if (
          String(entry?.referenceType ?? '') === 'free_day_refund' &&
          String(entry?.referenceId ?? '').startsWith(`${istDate}:`) &&
          Number(entry?.amountPaise) > 0
        ) {
          savedPaise += Math.trunc(Number(entry.amountPaise));
        }
      }
    } catch {
      /* best-effort reconciliation */
    }

    // Delivery ledger refunds + zero-commission same-day job earnings (rupees).
    try {
      const entries: any[] = await this.riderLedger.getEntriesRaw(companyId, riderId, {
        from: start,
        to: end,
      });
      for (const entry of Array.isArray(entries) ? entries : []) {
        const type = String(entry?.type ?? '');
        if (
          type === 'adjustment' &&
          String(entry?.referenceType ?? '') === 'free_day_refund' &&
          String(entry?.referenceId ?? '').startsWith(`${istDate}:`) &&
          Number(entry?.amount) > 0
        ) {
          savedPaise += Math.round(Number(entry.amount) * 100);
        }
        if (type === 'job_earning' && entry?.snapshot?.commissionSlab?.freeDayActive === true) {
          const subtotal = Number(entry?.snapshot?.subtotal) || 0;
          const baseRateBps = Number(entry?.snapshot?.commissionSlab?.baseRateBps) || 0;
          if (subtotal > 0 && baseRateBps > 0) {
            savedPaise += Math.round(roundRiderMoney((subtotal * baseRateBps) / 10_000) * 100);
          }
        }
      }
    } catch {
      /* best-effort reconciliation */
    }

    // Fallback to the value already persisted on the activation.
    return Math.max(savedPaise, Math.round(Number(activation?.commissionSavedPaise) || 0));
  }

  /**
   * Expire still-available credits issued for a specific rule+period source
   * (used when a milestone grant is revoked after a trip reversal).
   */
  async revokeUnusedCreditsForSource(input: {
    companyId: string;
    riderId: string;
    sourceRuleId: string;
    sourcePeriodKey: string;
    now?: Date;
  }): Promise<number> {
    const companyId = String(input?.companyId ?? '').trim();
    const riderId = String(input?.riderId ?? '').trim();
    if (!companyId || !riderId) return 0;
    const result: any = await this.credits.updateMany(
      {
        companyId,
        riderId,
        sourceRuleId: String(input.sourceRuleId),
        sourcePeriodKey: String(input.sourcePeriodKey),
        status: 'available',
      },
      { $set: { status: 'expired' }, $inc: { version: 1 } },
    );
    return Number(result?.modifiedCount ?? result?.nModified ?? 0) || 0;
  }

  /**
   * Day-close reconciler: closes activations from previous IST days, finalizes
   * commission saved and expires time-limited credits. Safe to call repeatedly.
   */
  async runReconciliation(nowInput: Date = new Date()): Promise<{
    closedActivations: number;
    expiredCredits: number;
    expiryRemindersSent: number;
    closedAt: string;
  }> {
    const now = nowInput instanceof Date && Number.isFinite(nowInput.getTime())
      ? nowInput
      : new Date();
    const todayKey = rewardPeriodKey('day', now);
    const staleRows: any[] = await this.activations
      .find({ status: 'active', istDate: { $lt: todayKey } })
      .lean();
    let closedActivations = 0;
    for (const activation of Array.isArray(staleRows) ? staleRows : []) {
      const savedPaise = await this.computeActivationSavedPaise(activation, now);
      await this.activations.updateOne(
        { companyId: activation.companyId, activationId: activation.activationId, status: 'active' },
        {
          $set: {
            status: 'closed',
            closedAt: now,
            commissionSavedPaise: savedPaise,
          },
          $inc: { version: 1 },
        },
      );
      await this.credits.updateOne(
        { companyId: activation.companyId, creditId: activation.creditId },
        { $set: { commissionSavedPaise: savedPaise } },
      );
      closedActivations += 1;
    }
    const expiredCredits = await this.expireCredits({}, now);
    const expiryRemindersSent = await this.sendExpiryReminders(now);
    if (closedActivations > 0 || expiredCredits > 0) {
      this.logger.log(
        `free-day reconciliation closed=${closedActivations} expiredCredits=${expiredCredits} at=${now.toISOString()}`,
      );
    }
    return {
      closedActivations,
      expiredCredits,
      expiryRemindersSent,
      closedAt: now.toISOString(),
    };
  }

  /** Send one 7-day expiry reminder per available credit (deduped). */
  private async sendExpiryReminders(now: Date): Promise<number> {
    if (!this.rewardNotifications) return 0;
    const soon = new Date(now.getTime() + 7 * 86_400_000);
    let sentCount = 0;
    try {
      const rows: any[] = await this.credits
        .find({
          status: 'available',
          expiresAt: { $gt: now, $lte: soon },
        })
        .lean();
      for (const credit of Array.isArray(rows) ? rows : []) {
        const creditId = String(credit?.creditId ?? '').trim();
        const companyId = String(credit?.companyId ?? '').trim();
        const riderId = String(credit?.riderId ?? '').trim();
        const expiresAt = credit?.expiresAt ? new Date(credit.expiresAt) : null;
        if (!creditId || !companyId || !riderId || !expiresAt || !Number.isFinite(expiresAt.getTime())) {
          continue;
        }
        const daysLeft = Math.max(1, Math.ceil((expiresAt.getTime() - now.getTime()) / 86_400_000));
        const result = await this.rewardNotifications.sendOnce({
          companyId,
          audience: 'captain',
          subjectId: riderId,
          eventType: 'free_day.expiry_reminder',
          dedupeKey: `${creditId}:7d`,
          event: 'free_day.expiry_reminder',
          title: 'Free-day credit expiring soon',
          body: `Your commission-free day credit expires in ${daysLeft} day${daysLeft === 1 ? '' : 's'}. Activate it before it expires.`,
          deepLink: 'wheelhouse-captain://rewards/free-day',
          data: {
            creditId,
            expiresAt: expiresAt.toISOString(),
            daysLeft,
            deepLink: 'wheelhouse-captain://rewards/free-day',
          },
          now,
        });
        if (result.sent) sentCount += 1;
      }
    } catch (error: any) {
      this.logger.warn(`free-day expiry reminder failed: ${error?.message || error}`);
    }
    return sentCount;
  }
}
