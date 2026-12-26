import { BadRequestException, Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import type {
  RewardGrantListDto,
  RiderCommissionCurrentDto,
  RiderRewardRuleProgressDto,
  RiderRewardsSnapshotDto,
} from '../contracts/rewards.dto';
import type { DeliveryRiderPrincipal } from '../riders/rider-bearer.guard';
import { CommissionSlabService } from './commission-slab.service';
import { FreeDayCreditService } from './free-day-credit.service';
import { MilestoneEngineService } from './milestone-engine.service';
import {
  DEFAULT_PARCEL_MIN_VALUE_PAISE,
  type RewardRuleDefinition,
} from './reward-eligibility.rules';
import { buildDefaultCaptainRules, buildKwiqdoCaptainRules } from './reward-defaults';
import { resolveRewardPeriodBounds } from './reward-periods.rules';
import { toGrantDto, toRuleDefinition } from './reward-mappers';
import { RewardGrant, type RewardGrantDocument } from './schemas/reward-grant.schema';
import { evaluateCaptainRule } from './milestone-engine.rules';
import type { CaptainPeriodMetrics } from './milestone-engine.rules';

function clean(value: unknown): string {
  return String(value ?? '').trim();
}

/**
 * Captain rewards snapshot + history service (Phase 3).
 *
 * Read-only REST view backing `GET /api/v1/rider/rewards` and
 * `/rider/rewards/history`. Progress is computed from canonical rides +
 * qualifying delivery jobs + ratings so the client never sees fabricated
 * numbers; grant rows reflect real idempotent engine output.
 */
@Injectable()
export class RiderRewardsSnapshotService {
  constructor(
    @InjectModel(RewardGrant.name)
    private readonly grants: Model<RewardGrantDocument>,
    private readonly commission: CommissionSlabService,
    private readonly freeDays: FreeDayCreditService,
    private readonly engine: MilestoneEngineService,
  ) {}

  private scope(actor: DeliveryRiderPrincipal): { companyId: string; riderId: string } {
    const companyId = clean(actor?.companyId);
    const riderId = clean(actor?.riderId);
    if (!companyId || !riderId) {
      throw new BadRequestException('Rider scope is required');
    }
    return { companyId, riderId };
  }

  async getSnapshot(
    actor: DeliveryRiderPrincipal,
    nowInput: Date = new Date(),
  ): Promise<RiderRewardsSnapshotDto> {
    const { companyId, riderId } = this.scope(actor);
    const now =
      nowInput instanceof Date && Number.isFinite(nowInput.getTime())
        ? nowInput
        : new Date();

    const active = await this.engine.getActiveProgram(companyId, now);
    const program = active?.program ?? null;
    const ruleDocs = active?.rules ?? [];
    const riderVehicleCategory = await this.engine.resolveRiderVehicleCategory(companyId, riderId);
    const baseDefinitions: RewardRuleDefinition[] =
      ruleDocs.length > 0
        ? ruleDocs.map((row) => toRuleDefinition(row))
        : riderVehicleCategory
          ? buildKwiqdoCaptainRules('default').filter(
              (rule) => rule.vehicleCategory === riderVehicleCategory,
            )
          : buildDefaultCaptainRules('default');
    const definitions: RewardRuleDefinition[] = baseDefinitions
      .map((rule) => ({
        ...rule,
        ruleId: rule.ruleId ?? `default_${rule.code.toLowerCase()}`,
      }))
      .filter(
        (rule) =>
          !rule.vehicleCategory ||
          !riderVehicleCategory ||
          rule.vehicleCategory === riderVehicleCategory,
      );
    const parcelMin = Number(program?.parcelMinValuePaise ?? DEFAULT_PARCEL_MIN_VALUE_PAISE);

    const grantRows: any[] = await this.grants
      .find({ companyId, audience: 'captain', subjectId: riderId })
      .sort({ createdAt: -1 })
      .lean();
    const grants = (Array.isArray(grantRows) ? grantRows : []).map((row) => toGrantDto(row));
    const grantByKey = new Map<string, (typeof grants)[number]>();
    for (const grant of grants) {
      grantByKey.set(`${grant.ruleId}|${grant.periodKey}`, grant);
    }

    const metricsCache = new Map<string, CaptainPeriodMetrics>();
    const rules: RiderRewardRuleProgressDto[] = [];
    for (const definition of definitions) {
      if (definition.audience !== 'captain') continue;
      const ruleId = definition.ruleId ?? `default_${definition.code.toLowerCase()}`;
      const scope = definition.serviceScope ?? 'all';
      const cacheKey = `${definition.periodType}|${scope}|${definition.minRideFarePaise ?? ''}|${definition.minTripsPerDay ?? ''}|${definition.vehicleCategory ?? ''}`;
      let metrics = metricsCache.get(cacheKey);
      if (!metrics) {
        metrics = await this.engine.computeMetricsForPeriod({
          companyId,
          riderId,
          periodType: definition.periodType,
          now,
          parcelMinValuePaise: parcelMin,
          serviceScope: scope,
          ...(definition.minRideFarePaise !== undefined
            ? { minRideFarePaise: definition.minRideFarePaise }
            : {}),
          ...(definition.minTripsPerDay !== undefined
            ? { minTripsPerDay: definition.minTripsPerDay }
            : {}),
          ...(definition.vehicleCategory
            ? { vehicleCategory: definition.vehicleCategory }
            : {}),
        });
        metricsCache.set(cacheKey, metrics);
      }
      const evaluation = evaluateCaptainRule(
        { ...definition, ruleId },
        metrics,
        now,
      );
      const grant = grantByKey.get(`${ruleId}|${evaluation.periodKey}`);
      rules.push({
        ruleId,
        code: definition.code,
        title: definition.title,
        ...(definition.description ? { description: definition.description } : {}),
        metric: definition.metric,
        serviceScope: scope,
        periodType: definition.periodType,
        periodKey: evaluation.periodKey,
        periodStart: evaluation.periodStart,
        periodEnd: evaluation.periodEnd,
        resetsAt: evaluation.resetsAt,
        countdownSeconds: evaluation.countdownSeconds,
        current: evaluation.current,
        target: evaluation.target,
        ...(evaluation.minSample !== undefined ? { minSample: evaluation.minSample } : {}),
        sampleMet: evaluation.sampleMet,
        progressPct: evaluation.progressPct,
        achieved: evaluation.achieved,
        rewardType: evaluation.rewardType,
        ...(evaluation.rewardValuePaise !== undefined
          ? { rewardValuePaise: evaluation.rewardValuePaise }
          : {}),
        ...(evaluation.rewardDays !== undefined ? { rewardDays: evaluation.rewardDays } : {}),
        ...(evaluation.maxRides !== undefined ? { maxRides: evaluation.maxRides } : {}),
        ...(evaluation.requiresPass !== undefined
          ? { requiresPass: evaluation.requiresPass }
          : {}),
        estimatedPayoutPaise: evaluation.estimatedPayoutPaise,
        estimatedFreeDayCredits: evaluation.estimatedFreeDayCredits,
        ...(evaluation.minAcceptanceRateBps !== undefined
          ? { minAcceptanceRateBps: evaluation.minAcceptanceRateBps }
          : {}),
        ...(evaluation.maxCancelRateBps !== undefined
          ? { maxCancelRateBps: evaluation.maxCancelRateBps }
          : {}),
        ...(evaluation.acceptanceRateBps !== undefined
          ? { acceptanceRateBps: evaluation.acceptanceRateBps }
          : {}),
        ...(evaluation.cancelRateBps !== undefined
          ? { cancelRateBps: evaluation.cancelRateBps }
          : {}),
        ...(evaluation.gateMet !== undefined ? { gateMet: evaluation.gateMet } : {}),
        ...(evaluation.gateFailureReason
          ? { gateFailureReason: evaluation.gateFailureReason }
          : {}),
        ...(definition.creditExpiryDays !== undefined
          ? { creditExpiryDays: definition.creditExpiryDays }
          : {}),
        ...(grant ? { grantId: grant.grantId, grantStatus: grant.status } : {}),
      });
    }

    const nextTargets = rules
      .filter((rule) => !rule.achieved)
      .slice()
      .sort(
        (a, b) =>
          b.progressPct - a.progressPct ||
          a.target - b.target ||
          a.code.localeCompare(b.code),
      )
      .slice(0, 5);

    const commission = (await this.commission.getCurrentCommission(actor, now)) as RiderCommissionCurrentDto;
    const freeDays = await this.freeDays.listWallet(actor, now);
    const recentGrants = grants.slice(0, 10);
    const bonusEarnedPaise = grants
      .filter(
        (grant) =>
          grant.rewardType === 'bonus_paise' &&
          (grant.status === 'credited' || grant.status === 'used'),
      )
      .reduce((sum, grant) => sum + Math.max(0, Math.round(Number(grant.rewardValuePaise) || 0)), 0);
    const commissionSavedPaise = Math.max(0, Math.round(freeDays.totalCommissionSavedPaise));
    const ruleVersion = Math.max(
      1,
      ...ruleDocs.map((row) => Math.max(1, Math.floor(Number(row?.version) || 1))),
    );
    const programVersion = Math.max(1, Math.floor(Number(program?.version) || 1));
    const dayBounds = resolveRewardPeriodBounds('day', now);

    return {
      companyId,
      riderId,
      asOf: now.toISOString(),
      timezone: 'Asia/Kolkata',
      ...(program?.programId ? { programId: String(program.programId) } : {}),
      ...(program?.code ? { programCode: String(program.code) } : {}),
      programVersion,
      ruleVersion,
      commission,
      rules,
      nextTargets,
      freeDays,
      recentGrants,
      bonusEarnedPaise,
      commissionSavedPaise,
      totalEarnedPaise: bonusEarnedPaise + commissionSavedPaise,
      freeDayActive: commission.freeDayActive === true,
      nextResetAt: dayBounds.end.toISOString(),
    };
  }

  async getHistory(
    actor: DeliveryRiderPrincipal,
    query: { page?: number | string; limit?: number | string } = {},
  ): Promise<RewardGrantListDto> {
    const { companyId, riderId } = this.scope(actor);
    const page = Math.max(1, Math.floor(Number(query?.page) || 1));
    const limit = Math.min(100, Math.max(1, Math.floor(Number(query?.limit) || 20)));
    const filter = { companyId, audience: 'captain', subjectId: riderId };
    const total = await this.grants.countDocuments(filter);
    const rows: any[] = await this.grants
      .find(filter)
      .sort({ createdAt: -1 })
      .skip((page - 1) * limit)
      .limit(limit)
      .lean();
    return {
      items: (Array.isArray(rows) ? rows : []).map((row) => toGrantDto(row)),
      total: Math.max(0, Math.floor(Number(total) || 0)),
      page,
      limit,
    };
  }
}
