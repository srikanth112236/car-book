import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
  Optional,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { DeliveryMetricsService } from '../observability/delivery-metrics.service';
import { DeliveryJob, type DeliveryJobDocument } from '../jobs/schemas/delivery-job.schema';
import { Ride, type RideDocument } from '../../rides/rides/schemas/ride.schema';
import { FreeDayCreditService } from './free-day-credit.service';
import { CustomerCashbackService } from './customer-cashback.service';
import { MilestoneEngineService } from './milestone-engine.service';
import { MilestoneProgress, type MilestoneProgressDocument } from './schemas/milestone-progress.schema';
import {
  resolveRewardPeriodBounds,
  type RewardPeriodType,
} from './reward-periods.rules';

export interface MilestoneReconciliationResult {
  reconciledAt: string;
  companies: number;
  subjectsEvaluated: number;
  rulesEvaluated: number;
  grantsCreated: number;
  grantsFulfilled: number;
  grantsCapped: number;
  grantsRevoked: number;
  closedActivations: number;
  expiredCredits: number;
  expiryRemindersSent: number;
  cashbackSettledWallets: number;
  cashbackExpiredWallets: number;
  cashbackEvaluatedCustomers: number;
  periodsReconciled: string[];
}

function clean(value: unknown): string {
  return String(value ?? '').trim();
}

/** Minutes elapsed since IST midnight (0-1439). */
function istMinutesSinceMidnight(now: Date): number {
  const shifted = new Date(now.getTime() + 330 * 60_000);
  return shifted.getUTCHours() * 60 + shifted.getUTCMinutes();
}

/**
 * Canonical milestone reconciler (Phase 3).
 *
 * Runs every 15 minutes (unref'd interval) and recomputes current-period
 * progress from canonical rides + qualifying delivery jobs + ratings for every
 * rider active in the period or with existing progress. Grants missed due to a
 * dropped outbox event, and delegates day-close free-day activation finalization
 * + credit expiry to FreeDayCreditService.runReconciliation (IST 00:05 close via
 * the 15-minute sweep). Safe and idempotent to run repeatedly.
 */
@Injectable()
export class MilestoneReconcilerService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(MilestoneReconcilerService.name);
  private timer: ReturnType<typeof setInterval> | null = null;
  private running = false;

  constructor(
    @InjectModel(Ride.name) private readonly rides: Model<RideDocument>,
    @InjectModel(DeliveryJob.name) private readonly deliveryJobs: Model<DeliveryJobDocument>,
    @InjectModel(MilestoneProgress.name)
    private readonly progress: Model<MilestoneProgressDocument>,
    private readonly engine: MilestoneEngineService,
    private readonly freeDays: FreeDayCreditService,
    @Optional() private readonly deliveryMetrics?: DeliveryMetricsService,
    @Optional() private readonly cashback?: CustomerCashbackService,
  ) {}

  onModuleInit(): void {
    if (this.timer) return;
    const raw = Number(process.env.REWARDS_RECONCILER_INTERVAL_MS);
    const intervalMs =
      Number.isFinite(raw) && raw >= 60_000 ? Math.floor(raw) : 15 * 60_000;
    this.timer = setInterval(() => {
      void this.runReconciliation(new Date()).catch((error: any) => {
        this.logger.warn(`milestone reconciliation failed: ${error?.message || error}`);
      });
    }, intervalMs);
    (this.timer as any).unref?.();
  }

  onModuleDestroy(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  private addRider(set: Set<string>, riderId: unknown): void {
    const id = clean(riderId);
    if (id) set.add(id);
  }

  private async collectRidersForBounds(input: {
    companyId: string;
    periodType: RewardPeriodType;
    bounds: { periodKey: string; start: Date; end: Date };
  }): Promise<Set<string>> {
    const { companyId, periodType, bounds } = input;
    const riders = new Set<string>();
    const rideRows: any[] = await this.rides
      .find({
        companyId,
        status: 'completed',
        completedAt: { $gte: bounds.start, $lt: bounds.end },
      })
      .lean();
    for (const ride of Array.isArray(rideRows) ? rideRows : []) {
      this.addRider(riders, ride?.assignment?.riderId);
    }

    const jobRows: any[] = await this.deliveryJobs
      .find({
        companyId,
        status: 'delivered',
        $or: [
          { deliveredAt: { $gte: bounds.start, $lt: bounds.end } },
          {
            deliveredAt: { $exists: false },
            updatedAt: { $gte: bounds.start, $lt: bounds.end },
          },
        ],
      })
      .lean();
    for (const job of Array.isArray(jobRows) ? jobRows : []) {
      this.addRider(riders, job?.assignment?.riderId);
    }

    const progressRows: any[] = await this.progress
      .find({
        companyId,
        audience: 'captain',
        periodType,
        periodKey: bounds.periodKey,
      })
      .lean();
    for (const row of Array.isArray(progressRows) ? progressRows : []) {
      this.addRider(riders, row?.subjectId);
    }
    return riders;
  }

  private async collectCompanyRiders(input: {
    companyId: string;
    rules: any[];
    now: Date;
  }): Promise<{
    riders: Set<string>;
    periodKeys: string[];
    previous: Array<{ periodType: RewardPeriodType; bounds: { periodKey: string; start: Date; end: Date }; riders: Set<string> }>;
  }> {
    const { companyId, rules, now } = input;
    const riders = new Set<string>();
    const periodKeys = new Set<string>();
    const periodTypes = new Set<RewardPeriodType>();
    for (const rule of Array.isArray(rules) ? rules : []) {
      const periodType = String(rule?.periodType ?? '') as RewardPeriodType;
      if (periodType) periodTypes.add(periodType);
    }

    const previous: Array<{
      periodType: RewardPeriodType;
      bounds: { periodKey: string; start: Date; end: Date };
      riders: Set<string>;
    }> = [];
    // IST day-close window: reconcile just-elapsed periods (day/week/month/
    // quarter/half/year) so late/missed events still grant for the closed period.
    const closeWindow = istMinutesSinceMidnight(now) < 30;
    const todayStart = resolveRewardPeriodBounds('day', now).start.getTime();

    for (const periodType of periodTypes) {
      const bounds = resolveRewardPeriodBounds(periodType, now);
      periodKeys.add(`${periodType}:${bounds.periodKey}`);
      const currentRiders = await this.collectRidersForBounds({
        companyId,
        periodType,
        bounds,
      });
      for (const riderId of currentRiders) riders.add(riderId);

      if (closeWindow && bounds.start.getTime() === todayStart) {
        const prevBounds = resolveRewardPeriodBounds(
          periodType,
          new Date(bounds.start.getTime() - 1),
        );
        const prevRiders = await this.collectRidersForBounds({
          companyId,
          periodType,
          bounds: prevBounds,
        });
        if (prevRiders.size > 0) {
          periodKeys.add(`${periodType}:${prevBounds.periodKey}`);
          previous.push({ periodType, bounds: prevBounds, riders: prevRiders });
        }
      }
    }
    return { riders, periodKeys: [...periodKeys].sort(), previous };
  }

  /** Recompute current-period progress + grant missed rewards for all tenants. */
  async runReconciliation(nowInput: Date = new Date()): Promise<MilestoneReconciliationResult> {
    const now = nowInput instanceof Date && Number.isFinite(nowInput.getTime())
      ? nowInput
      : new Date();
    const result: MilestoneReconciliationResult = {
      reconciledAt: now.toISOString(),
      companies: 0,
      subjectsEvaluated: 0,
      rulesEvaluated: 0,
      grantsCreated: 0,
      grantsFulfilled: 0,
      grantsCapped: 0,
      grantsRevoked: 0,
      closedActivations: 0,
      expiredCredits: 0,
      expiryRemindersSent: 0,
      cashbackSettledWallets: 0,
      cashbackExpiredWallets: 0,
      cashbackEvaluatedCustomers: 0,
      periodsReconciled: [],
    };
    if (this.running) return result;
    this.running = true;
    try {
      const programs = await this.engine.listActivePrograms(now);
      const allPeriodKeys = new Set<string>();
      for (const program of Array.isArray(programs) ? programs : []) {
        const companyId = clean(program?.companyId);
        if (!companyId) continue;
        const active = await this.engine.getActiveProgram(companyId, now);
        if (!active || active.rules.length === 0) continue;
        result.companies += 1;
        const { riders, periodKeys, previous } = await this.collectCompanyRiders({
          companyId,
          rules: active.rules,
          now,
        });
        for (const key of periodKeys) allPeriodKeys.add(key);
        const evaluatedRiderIds = new Set<string>();
        for (const riderId of riders) {
          const evaluated = await this.engine.evaluateSubject({
            companyId,
            riderId,
            now,
          });
          evaluatedRiderIds.add(riderId);
          result.subjectsEvaluated += 1;
          result.rulesEvaluated += evaluated.rulesEvaluated;
          result.grantsCreated += evaluated.grantsCreated;
          result.grantsFulfilled += evaluated.grantsFulfilled;
          result.grantsCapped += evaluated.grantsCapped;
          result.grantsRevoked += evaluated.grantsRevoked;
        }
        // Close just-elapsed periods at IST day rollover: grant missed rewards
        // for the previous period using its own anchor timestamp.
        for (const prev of previous) {
          const anchor = new Date(prev.bounds.end.getTime() - 1);
          for (const riderId of prev.riders) {
            const evaluated = await this.engine.evaluateSubject({
              companyId,
              riderId,
              now,
              anchor,
            });
            if (!evaluatedRiderIds.has(riderId)) {
              evaluatedRiderIds.add(riderId);
              result.subjectsEvaluated += 1;
            }
            result.rulesEvaluated += evaluated.rulesEvaluated;
            result.grantsCreated += evaluated.grantsCreated;
            result.grantsFulfilled += evaluated.grantsFulfilled;
            result.grantsCapped += evaluated.grantsCapped;
            result.grantsRevoked += evaluated.grantsRevoked;
          }
        }
      }
      const freeDay = await this.freeDays.runReconciliation(now);
      result.closedActivations = freeDay.closedActivations;
      result.expiredCredits = freeDay.expiredCredits;
      result.expiryRemindersSent = Number((freeDay as any).expiryRemindersSent ?? 0);
      if (this.cashback) {
        const cashbackResult = await this.cashback.runReconciliation(now);
        result.cashbackSettledWallets = cashbackResult.settledWallets;
        result.cashbackExpiredWallets = cashbackResult.expiredWallets;
        result.cashbackEvaluatedCustomers = cashbackResult.evaluatedCustomers;
      }
      result.periodsReconciled = [...allPeriodKeys].sort();
      this.deliveryMetrics?.inc('rewards_reconciler_runs_total', { result: 'ok' });
      if (result.grantsCreated > 0 || result.grantsRevoked > 0 || result.closedActivations > 0) {
        this.logger.log(
          `milestone reconcile: companies=${result.companies} subjects=${result.subjectsEvaluated} created=${result.grantsCreated} fulfilled=${result.grantsFulfilled} revoked=${result.grantsRevoked} closedActivations=${result.closedActivations}`,
        );
      }
      return result;
    } catch (error) {
      this.deliveryMetrics?.inc('rewards_reconciler_runs_total', { result: 'error' });
      throw error;
    } finally {
      this.running = false;
    }
  }
}
