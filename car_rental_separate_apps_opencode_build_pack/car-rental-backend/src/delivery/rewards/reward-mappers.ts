import type {
  CommissionSlabConfigDto,
  RewardGrantDto,
  RewardProgramDto,
  RewardRuleDto,
} from '../contracts/rewards.dto';
import type { CommissionSlabTier } from './commission-slabs.rules';
import { customerDiscountConfigFromProgram } from './customer-discount.rules';
import type { RewardRuleDefinition } from './reward-eligibility.rules';

export function plain(value: any): any {
  if (!value) return value;
  return typeof value.toObject === 'function' ? value.toObject() : value;
}

export function isoDate(value: unknown): string | undefined {
  if (!value) return undefined;
  const date = value instanceof Date ? value : new Date(String(value));
  return Number.isFinite(date.getTime()) ? date.toISOString() : undefined;
}

export function toProgramDto(doc: any, ruleCount?: number): RewardProgramDto {
  const src = plain(doc) ?? {};
  const effectiveFrom = isoDate(src.effectiveFrom);
  const effectiveTo = isoDate(src.effectiveTo);
  const createdAt = isoDate(src.createdAt);
  const updatedAt = isoDate(src.updatedAt);
  const discount = customerDiscountConfigFromProgram(src);
  return {
    programId: String(src.programId ?? ''),
    companyId: String(src.companyId ?? ''),
    code: String(src.code ?? ''),
    name: String(src.name ?? ''),
    ...(src.description ? { description: String(src.description) } : {}),
    audience: String(src.audience ?? 'both'),
    status: String(src.status ?? 'draft'),
    currency: String(src.currency ?? 'INR'),
    ...(effectiveFrom ? { effectiveFrom } : {}),
    ...(effectiveTo ? { effectiveTo } : {}),
    monthlyBudgetCapPaise: Math.max(0, Math.floor(Number(src.monthlyBudgetCapPaise) || 0)),
    monthlyCashbackBudgetCapPaise: Math.max(
      0,
      Math.floor(Number(src.monthlyCashbackBudgetCapPaise) || 0),
    ),
    parcelMinValuePaise: Math.max(0, Math.floor(Number(src.parcelMinValuePaise) || 0)),
    settleRemainderAtMonthEnd: src.settleRemainderAtMonthEnd === true,
    creditExpiryDays:
      src.creditExpiryDays !== undefined && src.creditExpiryDays !== null
        ? Math.max(0, Math.min(3650, Math.floor(Number(src.creditExpiryDays) || 0)))
        : 90,
    customerDiscountNoPassBps: discount.noPassBps,
    customerDiscountPassBps: discount.passBps,
    customerDiscountNoPassRideOrdinals: discount.noPassRideOrdinals,
    customerDiscountPassAllRides: discount.passAllRides,
    customerDiscountNoPassPerRideCapPaise: discount.noPassPerRideCapPaise,
    customerDiscountNoPassMonthlyCapPaise: discount.noPassMonthlyCapPaise,
    customerDiscountPassPerRideCapPaise: discount.passPerRideCapPaise,
    customerDiscountPassMonthlyCapPaise: discount.passMonthlyCapPaise,
    customerDiscountFunding: discount.funding,
    customerDiscountBase: discount.base,
    active: src.active !== false,
    version: Math.max(1, Math.floor(Number(src.version) || 1)),
    ...(ruleCount !== undefined ? { ruleCount: Math.max(0, Math.floor(Number(ruleCount) || 0)) } : {}),
    ...(createdAt ? { createdAt } : {}),
    ...(updatedAt ? { updatedAt } : {}),
  };
}

export function toRuleDto(doc: any): RewardRuleDto {
  const src = plain(doc) ?? {};
  const effectiveFrom = isoDate(src.effectiveFrom);
  const effectiveTo = isoDate(src.effectiveTo);
  const createdAt = isoDate(src.createdAt);
  const updatedAt = isoDate(src.updatedAt);
  return {
    ruleId: String(src.ruleId ?? ''),
    companyId: String(src.companyId ?? ''),
    programId: String(src.programId ?? ''),
    code: String(src.code ?? ''),
    title: String(src.title ?? ''),
    ...(src.description ? { description: String(src.description) } : {}),
    audience: String(src.audience ?? 'captain'),
    metric: String(src.metric ?? 'completed_trips'),
    serviceScope: String(src.serviceScope ?? 'all'),
    periodType: String(src.periodType ?? 'week'),
    threshold: Math.max(0, Number(src.threshold) || 0),
    ...(src.minSample !== undefined && src.minSample !== null
      ? { minSample: Math.max(0, Math.floor(Number(src.minSample) || 0)) }
      : {}),
    ...(src.minRideFarePaise !== undefined && src.minRideFarePaise !== null
      ? { minRideFarePaise: Math.max(0, Math.floor(Number(src.minRideFarePaise) || 0)) }
      : {}),
    ...(['bike', 'auto', 'cab'].includes(String(src.vehicleCategory ?? ''))
      ? { vehicleCategory: String(src.vehicleCategory) as 'bike' | 'auto' | 'cab' }
      : {}),
    ...(src.minTripsPerDay !== undefined && src.minTripsPerDay !== null
      ? { minTripsPerDay: Math.max(0, Math.floor(Number(src.minTripsPerDay) || 0)) }
      : {}),
    rewardType: String(src.rewardType ?? 'bonus_paise'),
    ...(src.rewardValuePaise !== undefined && src.rewardValuePaise !== null
      ? { rewardValuePaise: Math.max(0, Math.floor(Number(src.rewardValuePaise) || 0)) }
      : {}),
    ...(src.rewardDays !== undefined && src.rewardDays !== null
      ? { rewardDays: Math.max(0, Math.floor(Number(src.rewardDays) || 0)) }
      : {}),
    ...(src.maxRides !== undefined && src.maxRides !== null
      ? { maxRides: Math.max(0, Math.floor(Number(src.maxRides) || 0)) }
      : {}),
    ...(src.requiresPass !== undefined ? { requiresPass: src.requiresPass === true } : {}),
    ...(src.minAcceptanceRateBps !== undefined && src.minAcceptanceRateBps !== null
      ? {
          minAcceptanceRateBps: Math.max(
            0,
            Math.min(10_000, Math.floor(Number(src.minAcceptanceRateBps) || 0)),
          ),
        }
      : {}),
    ...(src.maxCancelRateBps !== undefined && src.maxCancelRateBps !== null
      ? {
          maxCancelRateBps: Math.max(
            0,
            Math.min(10_000, Math.floor(Number(src.maxCancelRateBps) || 0)),
          ),
        }
      : {}),
    ...(src.creditExpiryDays !== undefined && src.creditExpiryDays !== null
      ? {
          creditExpiryDays: Math.max(
            0,
            Math.min(3650, Math.floor(Number(src.creditExpiryDays) || 0)),
          ),
        }
      : {}),
    maxPerPeriod: Math.max(1, Math.floor(Number(src.maxPerPeriod) || 1)),
    stackable: src.stackable !== false,
    active: src.active !== false,
    ...(effectiveFrom ? { effectiveFrom } : {}),
    ...(effectiveTo ? { effectiveTo } : {}),
    displayOrder: Math.max(0, Math.floor(Number(src.displayOrder) || 100)),
    version: Math.max(1, Math.floor(Number(src.version) || 1)),
    ...(createdAt ? { createdAt } : {}),
    ...(updatedAt ? { updatedAt } : {}),
  };
}

export function toSlabConfigDto(doc: any): CommissionSlabConfigDto {
  const src = plain(doc) ?? {};
  const slabs: CommissionSlabTier[] = Array.isArray(src.slabs)
    ? src.slabs.map((slab: any) => ({
        fromRide: Math.max(1, Math.floor(Number(slab?.fromRide) || 1)),
        toRide:
          slab?.toRide === null || slab?.toRide === undefined
            ? null
            : Math.max(1, Math.floor(Number(slab.toRide) || 1)),
        rateBps: Math.max(0, Math.min(10_000, Math.floor(Number(slab?.rateBps) || 0))),
      }))
    : [];
  const effectiveFrom = isoDate(src.effectiveFrom) ?? new Date(0).toISOString();
  const effectiveTo = isoDate(src.effectiveTo);
  const createdAt = isoDate(src.createdAt);
  const updatedAt = isoDate(src.updatedAt);
  return {
    configId: String(src.configId ?? ''),
    companyId: String(src.companyId ?? ''),
    version: Math.max(1, Math.floor(Number(src.version) || 1)),
    mode: String(src.mode ?? 'marginal_per_ride'),
    slabs,
    effectiveFrom,
    ...(effectiveTo ? { effectiveTo } : {}),
    active: src.active !== false,
    ...(src.notes ? { notes: String(src.notes) } : {}),
    ...(createdAt ? { createdAt } : {}),
    ...(updatedAt ? { updatedAt } : {}),
  };
}

export function toGrantDto(doc: any): RewardGrantDto {
  const src = plain(doc) ?? {};
  const grantedAt = isoDate(src.grantedAt ?? src.createdAt);
  const revokedAt = isoDate(src.revokedAt);
  const createdAt = isoDate(src.createdAt);
  const updatedAt = isoDate(src.updatedAt);
  return {
    grantId: String(src.grantId ?? ''),
    companyId: String(src.companyId ?? ''),
    audience: String(src.audience ?? 'captain'),
    subjectId: String(src.subjectId ?? ''),
    ruleId: String(src.ruleId ?? ''),
    ruleCode: String(src.ruleCode ?? ''),
    ...(src.programId ? { programId: String(src.programId) } : {}),
    ...(src.periodType ? { periodType: String(src.periodType) } : {}),
    periodKey: String(src.periodKey ?? ''),
    monthKey: String(src.monthKey ?? ''),
    rewardType: String(src.rewardType ?? 'bonus_paise'),
    ...(src.rewardValuePaise !== undefined && src.rewardValuePaise !== null
      ? { rewardValuePaise: Math.max(0, Math.floor(Number(src.rewardValuePaise) || 0)) }
      : {}),
    ...(src.rewardDays !== undefined && src.rewardDays !== null
      ? { rewardDays: Math.max(0, Math.floor(Number(src.rewardDays) || 0)) }
      : {}),
    ...(src.maxRides !== undefined && src.maxRides !== null
      ? { maxRides: Math.max(0, Math.floor(Number(src.maxRides) || 0)) }
      : {}),
    status: String(src.status ?? 'pending'),
    ...(src.note ? { note: String(src.note) } : {}),
    ...(src.ledgerEntryId ? { ledgerEntryId: String(src.ledgerEntryId) } : {}),
    ...(src.voucherId ? { voucherId: String(src.voucherId) } : {}),
    ...(Array.isArray(src.creditIds) && src.creditIds.length
      ? { creditIds: src.creditIds.map(String) }
      : {}),
    ...(grantedAt ? { grantedAt } : {}),
    ...(revokedAt ? { revokedAt } : {}),
    ...(src.revokedBy ? { revokedBy: String(src.revokedBy) } : {}),
    ...(src.revokeReason ? { revokeReason: String(src.revokeReason) } : {}),
    version: Math.max(1, Math.floor(Number(src.version) || 1)),
    ...(createdAt ? { createdAt } : {}),
    ...(updatedAt ? { updatedAt } : {}),
  };
}

/** Convert a persisted rule doc to the pure-rules definition shape. */export function toRuleDefinition(doc: any): RewardRuleDefinition {
  const dto = toRuleDto(doc);
  return {
    ruleId: dto.ruleId,
    code: dto.code,
    title: dto.title,
    ...(dto.description ? { description: dto.description } : {}),
    audience: dto.audience as RewardRuleDefinition['audience'],
    metric: dto.metric as RewardRuleDefinition['metric'],
    serviceScope: dto.serviceScope as RewardRuleDefinition['serviceScope'],
    periodType: dto.periodType as RewardRuleDefinition['periodType'],
    threshold: dto.threshold,
    ...(dto.minSample !== undefined ? { minSample: dto.minSample } : {}),
    ...(dto.minRideFarePaise !== undefined ? { minRideFarePaise: dto.minRideFarePaise } : {}),
    ...(dto.vehicleCategory !== undefined
      ? { vehicleCategory: dto.vehicleCategory as 'bike' | 'auto' | 'cab' }
      : {}),
    ...(dto.minTripsPerDay !== undefined ? { minTripsPerDay: dto.minTripsPerDay } : {}),
    rewardType: dto.rewardType as RewardRuleDefinition['rewardType'],
    ...(dto.rewardValuePaise !== undefined ? { rewardValuePaise: dto.rewardValuePaise } : {}),
    ...(dto.rewardDays !== undefined ? { rewardDays: dto.rewardDays } : {}),
    ...(dto.maxRides !== undefined ? { maxRides: dto.maxRides } : {}),
    ...(dto.requiresPass !== undefined ? { requiresPass: dto.requiresPass } : {}),
    ...(dto.minAcceptanceRateBps !== undefined
      ? { minAcceptanceRateBps: dto.minAcceptanceRateBps }
      : {}),
    ...(dto.maxCancelRateBps !== undefined ? { maxCancelRateBps: dto.maxCancelRateBps } : {}),
    ...(dto.creditExpiryDays !== undefined ? { creditExpiryDays: dto.creditExpiryDays } : {}),
    active: dto.active,
    displayOrder: dto.displayOrder,
  };
}

export function toFreeDayCreditDto(doc: any): import('../contracts/rewards.dto').FreeDayCreditDto {
  const src = plain(doc) ?? {};
  const grantedAt = isoDate(src.grantedAt ?? src.createdAt) ?? new Date(0).toISOString();
  const expiresAt = isoDate(src.expiresAt);
  const usedAt = isoDate(src.usedAt);
  return {
    creditId: String(src.creditId ?? ''),
    companyId: String(src.companyId ?? ''),
    riderId: String(src.riderId ?? ''),
    ...(src.sourceRuleId ? { sourceRuleId: String(src.sourceRuleId) } : {}),
    ...(src.sourcePeriodKey ? { sourcePeriodKey: String(src.sourcePeriodKey) } : {}),
    status: String(src.status ?? 'available'),
    ...(src.usedIstDate ? { usedIstDate: String(src.usedIstDate) } : {}),
    ...(src.commissionSavedPaise !== undefined && src.commissionSavedPaise !== null
      ? { commissionSavedPaise: Math.max(0, Math.round(Number(src.commissionSavedPaise) || 0)) }
      : {}),
    grantedAt,
    ...(expiresAt ? { expiresAt } : {}),
    ...(usedAt ? { usedAt } : {}),
    version: Math.max(0, Math.floor(Number(src.version) || 0)),
  };
}

export function toFreeDayActivationDto(
  doc: any,
): import('../contracts/rewards.dto').FreeDayActivationDto {
  const src = plain(doc) ?? {};
  const activatedAt = isoDate(src.activatedAt ?? src.createdAt) ?? new Date(0).toISOString();
  const closedAt = isoDate(src.closedAt);
  return {
    activationId: String(src.activationId ?? ''),
    companyId: String(src.companyId ?? ''),
    riderId: String(src.riderId ?? ''),
    istDate: String(src.istDate ?? ''),
    creditId: String(src.creditId ?? ''),
    status: String(src.status ?? 'active'),
    activatedAt,
    ...(closedAt ? { closedAt } : {}),
    commissionSavedPaise: Math.max(0, Math.round(Number(src.commissionSavedPaise) || 0)),
    ...(Array.isArray(src.coveredRideIds)
      ? { coveredRideIds: src.coveredRideIds.map(String) }
      : {}),
    ...(Array.isArray(src.coveredJobIds) ? { coveredJobIds: src.coveredJobIds.map(String) } : {}),
    version: Math.max(0, Math.floor(Number(src.version) || 0)),
  };
}
