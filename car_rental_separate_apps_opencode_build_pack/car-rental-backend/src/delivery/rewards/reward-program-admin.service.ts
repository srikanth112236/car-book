import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { randomBytes } from 'node:crypto';
import { Model } from 'mongoose';
import { AuditLogService } from '../../common/audit/audit-log.service';
import type { AuthUser } from '../../common/decorators/current-user.decorator';
import type {
  CommissionSlabConfigCreateDto,
  CommissionSlabConfigDto,
  CommissionSlabConfigPatchDto,
  RewardBudgetDto,
  RewardBudgetQueryDto,
  RewardGrantDto,
  RewardGrantListDto,
  RewardGrantsQueryDto,
  RewardProgramDto,
  RewardProgramUpsertDto,
  RewardRuleDto,
  RewardRuleUpsertDto,
  RewardSimulateDto,
  RewardSimulationDto,
  SuperadminRewardBudgetOverviewDto,
  SuperadminRewardProgramUpsertDto,
} from '../contracts/rewards.dto';
import {
  DEFAULT_COMMISSION_SLAB_MODE,
  DEFAULT_COMMISSION_SLABS,
  buildCommissionSnapshot,
  normalizeCommissionSlabs,
  previewCommissionPaise,
  validateCommissionSlabMode,
} from './commission-slabs.rules';
import {
  cashbackRedemptionWindow,
  normalizeCustomerCashbackTiers,
  resolveCustomerCashback,
  type CustomerCashbackTier,
} from './customer-cashback.rules';
import {
  DEFAULT_CUSTOMER_DISCOUNT_CONFIG,
  customerDiscountConfigFromProgram,
  normalizeCustomerDiscountConfig,
  normalizeCustomerDiscountOrdinals,
  resolveCustomerDiscount,
} from './customer-discount.rules';
import {
  DEFAULT_PARCEL_MIN_VALUE_PAISE,
  evaluateRewardRules,
  type RewardAudience,
  type RewardMetric,
  type RewardRuleDefinition,
  type RewardServiceScope,
  type RewardType,
} from './reward-eligibility.rules';
import {
  REWARD_PERIOD_TYPES,
  formatRewardPeriodLabel,
  rewardPeriodKey,
  type RewardPeriodType,
} from './reward-periods.rules';
import {
  DEFAULT_CREDIT_EXPIRY_DAYS,
  DEFAULT_MONTHLY_BUDGET_CAP_PAISE,
  DEFAULT_MONTHLY_CASHBACK_BUDGET_CAP_PAISE,
  DEFAULT_REWARD_PROGRAM_CODE,
  buildDefaultCustomerRules,
  buildKwiqdoCaptainRules,
  buildDefaultRewardProgram,
  buildDefaultSlabConfig,
} from './reward-defaults';
import {
  isoDate,
  plain,
  toGrantDto,
  toProgramDto,
  toRuleDefinition,
  toRuleDto,
  toSlabConfigDto,
} from './reward-mappers';
import {
  resolveCaptainRewardsAlert,
  resolveMonthlyCashbackBudgetCap,
  summarizeRewardBudget,
} from './reward-budget.rules';
import { CommissionSlabConfig, type CommissionSlabConfigDocument } from './schemas/commission-slab-config.schema';
import { RewardGrant, type RewardGrantDocument } from './schemas/reward-grant.schema';
import { RewardProgram, type RewardProgramDocument } from './schemas/reward-program.schema';
import { RewardRule, type RewardRuleDocument } from './schemas/reward-rule.schema';
import {
  FreeDayActivation,
  type FreeDayActivationDocument,
} from './schemas/free-day-activation.schema';
import {
  RideFinancial,
  type RideFinancialDocument,
} from '../../rides/finance/schemas/ride-financial.schema';
import {
  RiderLedgerEntry,
  type RiderLedgerEntryDocument,
} from '../finance/schemas/rider-ledger-entry.schema';

const OBJECT_ID_RE = /^[a-fA-F0-9]{24}$/;
const PROGRAM_CODE_RE = /^[A-Z0-9][A-Z0-9_-]{1,39}$/;
const RULE_CODE_RE = /^[A-Z0-9][A-Z0-9_-]{1,47}$/;
const MONTH_KEY_RE = /^\d{4}-(0[1-9]|1[0-2])$/;
const PROGRAM_AUDIENCES = ['captain', 'customer', 'both'] as const;
const PROGRAM_STATUSES = ['draft', 'active', 'paused', 'archived'] as const;
const RULE_METRICS = [
  'completed_trips',
  'rated_trips',
  'rating_avg',
  'active_days',
  'streak_days',
  'completed_rides',
  'value_rides',
] as const;
const RULE_REWARD_TYPES = ['bonus_paise', 'commission_free_day', 'cashback_paise'] as const;
const RULE_SCOPES = ['all', 'rides', 'delivery'] as const;
const GRANT_STATUSES = ['pending', 'credited', 'issued', 'used', 'expired', 'revoked', 'capped'];

function newId(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}_${randomBytes(4).toString('hex')}`;
}

function parseDate(value: unknown, label: string): Date | undefined {
  if (value === undefined || value === null || String(value).trim() === '') return undefined;
  const date = value instanceof Date ? value : new Date(String(value));
  if (!Number.isFinite(date.getTime())) {
    throw new BadRequestException(`${label} must be a valid ISO date`);
  }
  return date;
}

function normalizeMonthKey(value: unknown, now: Date = new Date()): string {
  const raw = String(value ?? '').trim();
  if (!raw) return rewardPeriodKey('month', now);
  if (!MONTH_KEY_RE.test(raw)) {
    throw new BadRequestException('monthKey must be YYYY-MM');
  }
  return raw;
}

function requireString(value: unknown, label: string, min: number, max: number): string {
  const text = String(value ?? '').trim();
  if (text.length < min || text.length > max) {
    throw new BadRequestException(`${label} must be ${min}-${max} characters`);
  }
  return text;
}

function optionalText(value: unknown, label: string, max: number): string | undefined {
  if (value === undefined || value === null) return undefined;
  const text = String(value).trim();
  if (text.length > max) throw new BadRequestException(`${label} must be at most ${max} characters`);
  return text || undefined;
}

function finiteInt(value: unknown, label: string, min: number, max: number): number {
  const num = Number(value);
  if (!Number.isInteger(num) || num < min || num > max) {
    throw new BadRequestException(`${label} must be an integer between ${min} and ${max}`);
  }
  return num;
}

/**
 * Tenant-admin + superadmin reward program configuration service (Phase 1).
 *
 * Owns programs, rules, versioned commission slab configs, simulation,
 * monthly budget reporting and grant listing/revocation. Runtime reward
 * granting is implemented in later phases; this service never fabricates
 * grants or credits.
 */
@Injectable()
export class RewardProgramAdminService {
  constructor(
    @InjectModel(RewardProgram.name)
    private readonly programs: Model<RewardProgramDocument>,
    @InjectModel(RewardRule.name)
    private readonly rules: Model<RewardRuleDocument>,
    @InjectModel(CommissionSlabConfig.name)
    private readonly slabConfigs: Model<CommissionSlabConfigDocument>,
    @InjectModel(RewardGrant.name)
    private readonly grants: Model<RewardGrantDocument>,
    private readonly audit: AuditLogService,
    @Optional() @InjectModel(FreeDayActivation.name)
    private readonly freeDayActivations?: Model<FreeDayActivationDocument>,
    @Optional() @InjectModel(RideFinancial.name)
    private readonly rideFinancials?: Model<RideFinancialDocument>,
    @Optional() @InjectModel(RiderLedgerEntry.name)
    private readonly riderLedgerEntries?: Model<RiderLedgerEntryDocument>,
  ) {}

  private actorId(user: AuthUser): string {
    return String(user?.sub ?? (user as any)?.id ?? user?.email ?? 'system');
  }

  private resolveCompanyId(user: AuthUser, override?: string): string {
    const id = String(override ?? user?.companyId ?? '').trim();
    if (!id) throw new ForbiddenException('No company scope');
    return id;
  }

  private async writeAudit(entry: {
    companyId: string;
    actorId?: string;
    action: string;
    entity: string;
    entityId: string;
    before?: Record<string, any>;
    after?: Record<string, any>;
  }): Promise<void> {
    try {
      await this.audit.write(entry);
    } catch {
      /* audit is best-effort in unit harness */
    }
  }

  private async findProgram(
    idInput: string,
    companyId?: string,
  ): Promise<any> {
    const id = String(idInput ?? '').trim();
    if (!id) throw new BadRequestException('program id is required');
    const base: Record<string, any> = companyId ? { companyId } : {};
    let doc: any = await this.programs.findOne({ ...base, programId: id }).lean();
    if (!doc && OBJECT_ID_RE.test(id)) {
      doc = await this.programs.findOne({ ...base, _id: id }).lean();
    }
    if (!doc) throw new NotFoundException('Reward program not found');
    return doc;
  }

  private async findRuleDoc(
    program: any,
    ruleIdInput: string,
  ): Promise<any> {
    const ruleId = String(ruleIdInput ?? '').trim();
    if (!ruleId) throw new BadRequestException('rule id is required');
    const base = { companyId: program.companyId, programId: program.programId };
    let doc: any = await this.rules.findOne({ ...base, ruleId }).lean();
    if (!doc && OBJECT_ID_RE.test(ruleId)) {
      doc = await this.rules.findOne({ ...base, _id: ruleId }).lean();
    }
    if (!doc) throw new NotFoundException('Reward rule not found');
    return doc;
  }

  private normalizeProgramInput(
    companyId: string,
    dto: Partial<RewardProgramUpsertDto>,
    existing?: any,
  ): Record<string, any> {
    const codeRaw = dto?.code !== undefined ? dto.code : existing?.code;
    const code = String(codeRaw ?? '').trim().toUpperCase();
    if (!PROGRAM_CODE_RE.test(code)) {
      throw new BadRequestException('code must be 2-40 uppercase letters, digits, underscore or hyphen');
    }
    const name = requireString(dto?.name !== undefined ? dto.name : existing?.name, 'name', 2, 80);
    const description = optionalText(
      dto?.description !== undefined ? dto.description : existing?.description,
      'description',
      500,
    );
    const audience = String(dto?.audience !== undefined ? dto.audience : existing?.audience ?? 'both');
    if (!(PROGRAM_AUDIENCES as readonly string[]).includes(audience)) {
      throw new BadRequestException(`audience must be one of ${PROGRAM_AUDIENCES.join(', ')}`);
    }
    const status = String(dto?.status !== undefined ? dto.status : existing?.status ?? 'draft');
    if (!(PROGRAM_STATUSES as readonly string[]).includes(status)) {
      throw new BadRequestException(`status must be one of ${PROGRAM_STATUSES.join(', ')}`);
    }
    const effectiveFrom =
      dto?.effectiveFrom !== undefined
        ? parseDate(dto.effectiveFrom, 'effectiveFrom')
        : existing?.effectiveFrom
          ? new Date(existing.effectiveFrom)
          : undefined;
    const effectiveTo =
      dto?.effectiveTo !== undefined
        ? parseDate(dto.effectiveTo, 'effectiveTo')
        : existing?.effectiveTo
          ? new Date(existing.effectiveTo)
          : undefined;
    if (effectiveFrom && effectiveTo && effectiveFrom.getTime() >= effectiveTo.getTime()) {
      throw new BadRequestException('effectiveFrom must be before effectiveTo');
    }
    const monthlyBudgetCapPaise =
      dto?.monthlyBudgetCapPaise !== undefined
        ? finiteInt(dto.monthlyBudgetCapPaise, 'monthlyBudgetCapPaise', 0, 1_000_000_000)
        : existing?.monthlyBudgetCapPaise !== undefined
          ? Number(existing.monthlyBudgetCapPaise)
          : DEFAULT_MONTHLY_BUDGET_CAP_PAISE;
    const monthlyCashbackBudgetCapPaise =
      dto?.monthlyCashbackBudgetCapPaise !== undefined
        ? finiteInt(
            dto.monthlyCashbackBudgetCapPaise,
            'monthlyCashbackBudgetCapPaise',
            0,
            1_000_000_000,
          )
        : existing?.monthlyCashbackBudgetCapPaise !== undefined
          ? Number(existing.monthlyCashbackBudgetCapPaise)
          : DEFAULT_MONTHLY_CASHBACK_BUDGET_CAP_PAISE;
    const parcelMinValuePaise =
      dto?.parcelMinValuePaise !== undefined
        ? finiteInt(dto.parcelMinValuePaise, 'parcelMinValuePaise', 0, 1_000_000)
        : existing?.parcelMinValuePaise !== undefined
          ? Number(existing.parcelMinValuePaise)
          : DEFAULT_PARCEL_MIN_VALUE_PAISE;
    const settleRemainderAtMonthEnd =
      dto?.settleRemainderAtMonthEnd !== undefined
        ? Boolean(dto.settleRemainderAtMonthEnd)
        : existing?.settleRemainderAtMonthEnd !== undefined
          ? existing.settleRemainderAtMonthEnd === true
          : false;
    const creditExpiryDays =
      dto?.creditExpiryDays !== undefined
        ? finiteInt(dto.creditExpiryDays, 'creditExpiryDays', 0, 3650)
        : existing?.creditExpiryDays !== undefined
          ? Number(existing.creditExpiryDays)
          : DEFAULT_CREDIT_EXPIRY_DAYS;
    const discountOrdinals = this.normalizeDiscountOrdinals(
      dto?.customerDiscountNoPassRideOrdinals !== undefined
        ? dto.customerDiscountNoPassRideOrdinals
        : existing?.customerDiscountNoPassRideOrdinals,
    );
    const discountFundingRaw =
      dto?.customerDiscountFunding !== undefined
        ? dto.customerDiscountFunding
        : existing?.customerDiscountFunding ?? DEFAULT_CUSTOMER_DISCOUNT_CONFIG.funding;
    if (discountFundingRaw !== 'platform') {
      throw new BadRequestException('customerDiscountFunding must be platform');
    }
    const discountBaseRaw =
      dto?.customerDiscountBase !== undefined
        ? dto.customerDiscountBase
        : existing?.customerDiscountBase ?? DEFAULT_CUSTOMER_DISCOUNT_CONFIG.base;
    if (discountBaseRaw !== 'fare_before_tax') {
      throw new BadRequestException('customerDiscountBase must be fare_before_tax');
    }
    const discountConfig = normalizeCustomerDiscountConfig({
      noPassBps:
        dto?.customerDiscountNoPassBps !== undefined
          ? finiteInt(dto.customerDiscountNoPassBps, 'customerDiscountNoPassBps', 0, 10_000)
          : existing?.customerDiscountNoPassBps ?? DEFAULT_CUSTOMER_DISCOUNT_CONFIG.noPassBps,
      passBps:
        dto?.customerDiscountPassBps !== undefined
          ? finiteInt(dto.customerDiscountPassBps, 'customerDiscountPassBps', 0, 10_000)
          : existing?.customerDiscountPassBps ?? DEFAULT_CUSTOMER_DISCOUNT_CONFIG.passBps,
      noPassRideOrdinals: discountOrdinals,
      passAllRides:
        dto?.customerDiscountPassAllRides !== undefined
          ? Boolean(dto.customerDiscountPassAllRides)
          : existing?.customerDiscountPassAllRides !== undefined
            ? Boolean(existing.customerDiscountPassAllRides)
            : DEFAULT_CUSTOMER_DISCOUNT_CONFIG.passAllRides,
      noPassPerRideCapPaise:
        dto?.customerDiscountNoPassPerRideCapPaise !== undefined
          ? finiteInt(
              dto.customerDiscountNoPassPerRideCapPaise,
              'customerDiscountNoPassPerRideCapPaise',
              0,
              1_000_000_000,
            )
          : existing?.customerDiscountNoPassPerRideCapPaise ??
            DEFAULT_CUSTOMER_DISCOUNT_CONFIG.noPassPerRideCapPaise,
      noPassMonthlyCapPaise:
        dto?.customerDiscountNoPassMonthlyCapPaise !== undefined
          ? finiteInt(
              dto.customerDiscountNoPassMonthlyCapPaise,
              'customerDiscountNoPassMonthlyCapPaise',
              0,
              1_000_000_000,
            )
          : existing?.customerDiscountNoPassMonthlyCapPaise ??
            DEFAULT_CUSTOMER_DISCOUNT_CONFIG.noPassMonthlyCapPaise,
      passPerRideCapPaise:
        dto?.customerDiscountPassPerRideCapPaise !== undefined
          ? finiteInt(
              dto.customerDiscountPassPerRideCapPaise,
              'customerDiscountPassPerRideCapPaise',
              0,
              1_000_000_000,
            )
          : existing?.customerDiscountPassPerRideCapPaise ??
            DEFAULT_CUSTOMER_DISCOUNT_CONFIG.passPerRideCapPaise,
      passMonthlyCapPaise:
        dto?.customerDiscountPassMonthlyCapPaise !== undefined
          ? finiteInt(
              dto.customerDiscountPassMonthlyCapPaise,
              'customerDiscountPassMonthlyCapPaise',
              0,
              1_000_000_000,
            )
          : existing?.customerDiscountPassMonthlyCapPaise ??
            DEFAULT_CUSTOMER_DISCOUNT_CONFIG.passMonthlyCapPaise,
      funding: discountFundingRaw,
      base: discountBaseRaw,
    });
    const active =
      dto?.active !== undefined ? Boolean(dto.active) : existing?.active !== undefined ? Boolean(existing.active) : true;
    return {
      companyId,
      code,
      name,
      ...(description ? { description } : {}),
      audience,
      status,
      currency: 'INR',
      ...(effectiveFrom ? { effectiveFrom } : {}),
      ...(effectiveTo ? { effectiveTo } : {}),
      monthlyBudgetCapPaise,
      monthlyCashbackBudgetCapPaise,
      parcelMinValuePaise,
      settleRemainderAtMonthEnd,
      creditExpiryDays,
      customerDiscountNoPassBps: discountConfig.noPassBps,
      customerDiscountPassBps: discountConfig.passBps,
      customerDiscountNoPassRideOrdinals: discountConfig.noPassRideOrdinals,
      customerDiscountPassAllRides: discountConfig.passAllRides,
      customerDiscountNoPassPerRideCapPaise: discountConfig.noPassPerRideCapPaise,
      customerDiscountNoPassMonthlyCapPaise: discountConfig.noPassMonthlyCapPaise,
      customerDiscountPassPerRideCapPaise: discountConfig.passPerRideCapPaise,
      customerDiscountPassMonthlyCapPaise: discountConfig.passMonthlyCapPaise,
      customerDiscountFunding: discountConfig.funding,
      customerDiscountBase: discountConfig.base,
      active,
    };
  }

  private normalizeDiscountOrdinals(value: unknown): number[] {
    if (value === undefined || value === null) {
      return [...DEFAULT_CUSTOMER_DISCOUNT_CONFIG.noPassRideOrdinals];
    }
    if (!Array.isArray(value) || value.length === 0) {
      throw new BadRequestException(
        'customerDiscountNoPassRideOrdinals must be a non-empty array of integers 1-100',
      );
    }
    const parsed = value.map((entry) => Number(entry));
    if (
      parsed.some(
        (entry) => !Number.isInteger(entry) || entry < 1 || entry > 100,
      )
    ) {
      throw new BadRequestException(
        'customerDiscountNoPassRideOrdinals must be a non-empty array of integers 1-100',
      );
    }
    return normalizeCustomerDiscountOrdinals(parsed);
  }

  private programAuditSummary(dto: RewardProgramDto): Record<string, any> {
    return {
      programId: dto.programId,
      companyId: dto.companyId,
      code: dto.code,
      name: dto.name,
      audience: dto.audience,
      status: dto.status,
      monthlyBudgetCapPaise: dto.monthlyBudgetCapPaise,
      monthlyCashbackBudgetCapPaise: dto.monthlyCashbackBudgetCapPaise,
      parcelMinValuePaise: dto.parcelMinValuePaise,
      settleRemainderAtMonthEnd: dto.settleRemainderAtMonthEnd,
      creditExpiryDays: dto.creditExpiryDays,
      customerDiscountNoPassBps: dto.customerDiscountNoPassBps,
      customerDiscountPassBps: dto.customerDiscountPassBps,
      customerDiscountNoPassRideOrdinals: dto.customerDiscountNoPassRideOrdinals,
      customerDiscountPassAllRides: dto.customerDiscountPassAllRides,
      customerDiscountNoPassPerRideCapPaise: dto.customerDiscountNoPassPerRideCapPaise,
      customerDiscountNoPassMonthlyCapPaise: dto.customerDiscountNoPassMonthlyCapPaise,
      customerDiscountPassPerRideCapPaise: dto.customerDiscountPassPerRideCapPaise,
      customerDiscountPassMonthlyCapPaise: dto.customerDiscountPassMonthlyCapPaise,
      customerDiscountFunding: dto.customerDiscountFunding,
      customerDiscountBase: dto.customerDiscountBase,
      active: dto.active,
      version: dto.version,
      ...(dto.effectiveFrom ? { effectiveFrom: dto.effectiveFrom } : {}),
      ...(dto.effectiveTo ? { effectiveTo: dto.effectiveTo } : {}),
    };
  }

  private normalizeRuleInput(
    program: any,
    dto: Partial<RewardRuleUpsertDto>,
    existing?: any,
  ): Record<string, any> {
    const source = existing ?? {};
    const pick = <T>(key: string, fallback?: T): any =>
      (dto as any)?.[key] !== undefined ? (dto as any)[key] : source[key] !== undefined ? source[key] : fallback;

    const code = String(pick('code', '')).trim().toUpperCase();
    if (!RULE_CODE_RE.test(code)) {
      throw new BadRequestException('code must be 2-48 uppercase letters, digits, underscore or hyphen');
    }
    const title = requireString(pick('title'), 'title', 2, 120);
    const description = optionalText(pick('description'), 'description', 500);
    const audience = String(pick('audience', ''));
    if (audience !== 'captain' && audience !== 'customer') {
      throw new BadRequestException('audience must be pilot or customer');
    }
    const metric = String(pick('metric', ''));
    if (!(RULE_METRICS as readonly string[]).includes(metric)) {
      throw new BadRequestException(`metric must be one of ${RULE_METRICS.join(', ')}`);
    }
    const serviceScope = String(pick('serviceScope', audience === 'customer' ? 'rides' : 'all'));
    if (!(RULE_SCOPES as readonly string[]).includes(serviceScope)) {
      throw new BadRequestException(`serviceScope must be one of ${RULE_SCOPES.join(', ')}`);
    }
    const periodType = String(pick('periodType', ''));
    if (!(REWARD_PERIOD_TYPES as readonly string[]).includes(periodType)) {
      throw new BadRequestException(`periodType must be one of ${REWARD_PERIOD_TYPES.join(', ')}`);
    }
    const thresholdRaw = Number(pick('threshold'));
    if (!Number.isFinite(thresholdRaw) || thresholdRaw < 0) {
      throw new BadRequestException('threshold must be a non-negative number');
    }
    const threshold = metric === 'rating_avg' ? Math.round(thresholdRaw * 100) / 100 : thresholdRaw;
    if (metric === 'rating_avg' && threshold > 5) {
      throw new BadRequestException('rating_avg threshold must be between 0 and 5');
    }
    const rewardType = String(pick('rewardType', ''));
    if (!(RULE_REWARD_TYPES as readonly string[]).includes(rewardType)) {
      throw new BadRequestException(`rewardType must be one of ${RULE_REWARD_TYPES.join(', ')}`);
    }
    let rewardValuePaise: number | undefined;
    if (rewardType === 'bonus_paise' || rewardType === 'cashback_paise') {
      const raw = pick('rewardValuePaise');
      if (raw === undefined || raw === null || raw === '') {
        throw new BadRequestException(`rewardValuePaise is required for ${rewardType}`);
      }
      rewardValuePaise = finiteInt(raw, 'rewardValuePaise', 1, 10_000_000);
    } else if (pick('rewardValuePaise') !== undefined) {
      rewardValuePaise = finiteInt(pick('rewardValuePaise'), 'rewardValuePaise', 0, 10_000_000);
    }
    let rewardDays: number | undefined;
    if (rewardType === 'commission_free_day') {
      rewardDays = finiteInt(pick('rewardDays', 1), 'rewardDays', 1, 365);
    } else if (pick('rewardDays') !== undefined) {
      rewardDays = finiteInt(pick('rewardDays'), 'rewardDays', 0, 365);
    }
    let minSample: number | undefined;
    if (pick('minSample') !== undefined) {
      minSample = finiteInt(pick('minSample'), 'minSample', 0, 1_000_000);
    }
    if (metric === 'rating_avg' && minSample === undefined) minSample = 10;
    if (metric === 'rating_avg' && (!minSample || minSample < 1)) {
      throw new BadRequestException('minSample must be >= 1 for rating_avg rules');
    }
    let minRideFarePaise: number | undefined;
    if (pick('minRideFarePaise') !== undefined) {
      minRideFarePaise = finiteInt(pick('minRideFarePaise'), 'minRideFarePaise', 0, 1_000_000);
    }
    let vehicleCategory: 'bike' | 'auto' | 'cab' | undefined;
    if (pick('vehicleCategory') !== undefined && pick('vehicleCategory') !== null && String(pick('vehicleCategory')).trim() !== '') {
      const rawCategory = String(pick('vehicleCategory')).trim().toLowerCase();
      if (rawCategory !== 'bike' && rawCategory !== 'auto' && rawCategory !== 'cab') {
        throw new BadRequestException('vehicleCategory must be one of bike, auto, cab');
      }
      vehicleCategory = rawCategory;
    }
    let minTripsPerDay: number | undefined;
    if (pick('minTripsPerDay') !== undefined && pick('minTripsPerDay') !== null && String(pick('minTripsPerDay')).trim() !== '') {
      minTripsPerDay = finiteInt(pick('minTripsPerDay'), 'minTripsPerDay', 1, 200);
    }
    let maxRides: number | undefined;
    if (pick('maxRides') !== undefined) {
      maxRides = finiteInt(pick('maxRides'), 'maxRides', 0, 100);
    }
    if (rewardType === 'cashback_paise' && maxRides === undefined) maxRides = 5;
    const requiresPass =
      pick('requiresPass') !== undefined ? Boolean(pick('requiresPass')) : rewardType === 'cashback_paise' ? false : undefined;
    let minAcceptanceRateBps: number | undefined;
    if (pick('minAcceptanceRateBps') !== undefined) {
      minAcceptanceRateBps = finiteInt(pick('minAcceptanceRateBps'), 'minAcceptanceRateBps', 0, 10_000);
    }
    let maxCancelRateBps: number | undefined;
    if (pick('maxCancelRateBps') !== undefined) {
      maxCancelRateBps = finiteInt(pick('maxCancelRateBps'), 'maxCancelRateBps', 0, 10_000);
    }
    let creditExpiryDays: number | undefined;
    if (pick('creditExpiryDays') !== undefined) {
      creditExpiryDays = finiteInt(pick('creditExpiryDays'), 'creditExpiryDays', 0, 3650);
    }
    const maxPerPeriod =
      pick('maxPerPeriod') !== undefined ? finiteInt(pick('maxPerPeriod'), 'maxPerPeriod', 1, 100) : 1;
    const stackable = pick('stackable') !== undefined ? Boolean(pick('stackable')) : true;
    const active = pick('active') !== undefined ? Boolean(pick('active')) : true;
    const effectiveFrom =
      dto?.effectiveFrom !== undefined
        ? parseDate(dto.effectiveFrom, 'effectiveFrom')
        : source.effectiveFrom
          ? new Date(source.effectiveFrom)
          : undefined;
    const effectiveTo =
      dto?.effectiveTo !== undefined
        ? parseDate(dto.effectiveTo, 'effectiveTo')
        : source.effectiveTo
          ? new Date(source.effectiveTo)
          : undefined;
    if (effectiveFrom && effectiveTo && effectiveFrom.getTime() >= effectiveTo.getTime()) {
      throw new BadRequestException('effectiveFrom must be before effectiveTo');
    }
    const displayOrder =
      pick('displayOrder') !== undefined ? finiteInt(pick('displayOrder'), 'displayOrder', 0, 9999) : 100;
    return {
      companyId: program.companyId,
      programId: program.programId,
      code,
      title,
      ...(description ? { description } : {}),
      audience,
      metric,
      serviceScope,
      periodType,
      threshold,
      ...(minSample !== undefined ? { minSample } : {}),
      ...(minRideFarePaise !== undefined ? { minRideFarePaise } : {}),
      ...(vehicleCategory !== undefined ? { vehicleCategory } : {}),
      ...(minTripsPerDay !== undefined ? { minTripsPerDay } : {}),
      rewardType,
      ...(rewardValuePaise !== undefined ? { rewardValuePaise } : {}),
      ...(rewardDays !== undefined ? { rewardDays } : {}),
      ...(maxRides !== undefined ? { maxRides } : {}),
      ...(requiresPass !== undefined ? { requiresPass } : {}),
      ...(minAcceptanceRateBps !== undefined ? { minAcceptanceRateBps } : {}),
      ...(maxCancelRateBps !== undefined ? { maxCancelRateBps } : {}),
      ...(creditExpiryDays !== undefined ? { creditExpiryDays } : {}),
      maxPerPeriod,
      stackable,
      active,
      ...(effectiveFrom ? { effectiveFrom } : {}),
      ...(effectiveTo ? { effectiveTo } : {}),
      displayOrder,
    };
  }

  // -------------------------------------------------------------------------
  // Programs
  // -------------------------------------------------------------------------

  async listPrograms(
    user: AuthUser,
    options: { all?: boolean; companyId?: string } = {},
  ): Promise<RewardProgramDto[]> {
    const filter: Record<string, any> = {};
    if (options.all) {
      if (options.companyId) filter.companyId = String(options.companyId).trim();
    } else {
      filter.companyId = this.resolveCompanyId(user, options.companyId);
    }
    const rows: any[] = await this.programs.find(filter).sort({ createdAt: -1 }).lean();
    const out: RewardProgramDto[] = [];
    for (const row of rows ?? []) {
      const count = await this.rules
        .countDocuments({ companyId: row.companyId, programId: row.programId })
        .catch(() => 0);
      out.push(toProgramDto(row, Number(count) || 0));
    }
    return out;
  }

  async createProgram(
    user: AuthUser,
    dto: RewardProgramUpsertDto | SuperadminRewardProgramUpsertDto,
    options: { all?: boolean; companyId?: string } = {},
  ): Promise<RewardProgramDto> {
    if (!dto || typeof dto !== 'object') throw new BadRequestException('Reward program payload is required');
    const companyId = options.all
      ? String((dto as SuperadminRewardProgramUpsertDto).companyId ?? '').trim()
      : this.resolveCompanyId(user, options.companyId);
    if (companyId.length < 2 || companyId.length > 80) {
      throw new BadRequestException('companyId must be 2-80 characters');
    }
    const normalized = this.normalizeProgramInput(companyId, dto);
    const duplicate: any = await this.programs
      .findOne({ companyId, code: normalized.code })
      .lean();
    if (duplicate) {
      throw new ConflictException({
        code: 'REWARD_PROGRAM_CODE_EXISTS',
        message: `Reward program code '${normalized.code}' already exists for this company`,
      });
    }
    let doc: any;
    try {
      doc = await this.programs.create({
        programId: newId('rprog'),
        ...normalized,
        version: 1,
        createdBy: this.actorId(user),
      } as any);
    } catch (error: any) {
      if (error?.code === 11000) {
        throw new ConflictException({
          code: 'REWARD_PROGRAM_CODE_EXISTS',
          message: `Reward program code '${normalized.code}' already exists for this company`,
        });
      }
      throw error;
    }
    const out = toProgramDto(doc, 0);
    await this.writeAudit({
      companyId,
      actorId: this.actorId(user),
      action: 'delivery.rewardProgram.create',
      entity: 'delivery.rewardProgram',
      entityId: out.programId,
      after: this.programAuditSummary(out),
    });
    return out;
  }

  async updateProgram(
    user: AuthUser,
    id: string,
    dto: RewardProgramUpsertDto,
    options: { all?: boolean; companyId?: string } = {},
  ): Promise<RewardProgramDto> {
    if (!dto || typeof dto !== 'object') throw new BadRequestException('Reward program payload is required');
    const scopeCompanyId = options.all ? options.companyId : this.resolveCompanyId(user, options.companyId);
    const existing = await this.findProgram(id, scopeCompanyId);
    const before = toProgramDto(existing);
    const normalized = this.normalizeProgramInput(existing.companyId, dto, existing);
    const duplicate: any = await this.programs
      .findOne({ companyId: existing.companyId, code: normalized.code })
      .lean();
    if (duplicate && String(duplicate.programId) !== String(existing.programId)) {
      throw new ConflictException({
        code: 'REWARD_PROGRAM_CODE_EXISTS',
        message: `Reward program code '${normalized.code}' already exists for this company`,
      });
    }
    const update: Record<string, any> = {
      ...normalized,
      updatedBy: this.actorId(user),
    };
    if (!normalized.description) update.$unset = { description: 1 };
    delete update.description;
    const doc: any = await this.programs.findOneAndUpdate(
      { companyId: existing.companyId, programId: existing.programId },
      { $set: update, $inc: { version: 1 } },
      { new: true },
    );
    if (!doc) throw new NotFoundException('Reward program not found');
    const out = toProgramDto(doc);
    await this.writeAudit({
      companyId: existing.companyId,
      actorId: this.actorId(user),
      action: 'delivery.rewardProgram.update',
      entity: 'delivery.rewardProgram',
      entityId: out.programId,
      before: this.programAuditSummary(before),
      after: this.programAuditSummary(out),
    });
    return out;
  }

  // -------------------------------------------------------------------------
  // Rules
  // -------------------------------------------------------------------------

  async listRules(
    user: AuthUser,
    programId: string,
    options: { all?: boolean; companyId?: string } = {},
  ): Promise<RewardRuleDto[]> {
    const scopeCompanyId = options.all ? options.companyId : this.resolveCompanyId(user, options.companyId);
    const program = await this.findProgram(programId, scopeCompanyId);
    const rows: any[] = await this.rules
      .find({ companyId: program.companyId, programId: program.programId })
      .sort({ displayOrder: 1, code: 1 })
      .lean();
    return (rows ?? []).map((row) => toRuleDto(row));
  }

  async createRule(
    user: AuthUser,
    programId: string,
    dto: RewardRuleUpsertDto,
    options: { all?: boolean; companyId?: string } = {},
  ): Promise<RewardRuleDto> {
    if (!dto || typeof dto !== 'object') throw new BadRequestException('Reward rule payload is required');
    const scopeCompanyId = options.all ? options.companyId : this.resolveCompanyId(user, options.companyId);
    const program = await this.findProgram(programId, scopeCompanyId);
    const normalized = this.normalizeRuleInput(program, dto);
    const duplicate: any = await this.rules
      .findOne({
        companyId: program.companyId,
        programId: program.programId,
        code: normalized.code,
      })
      .lean();
    if (duplicate) {
      throw new ConflictException({
        code: 'REWARD_RULE_CODE_EXISTS',
        message: `Reward rule code '${normalized.code}' already exists in this program`,
      });
    }
    let doc: any;
    try {
      doc = await this.rules.create({
        ruleId: newId('rrule'),
        ...normalized,
        version: 1,
        createdBy: this.actorId(user),
      } as any);
    } catch (error: any) {
      if (error?.code === 11000) {
        throw new ConflictException({
          code: 'REWARD_RULE_CODE_EXISTS',
          message: `Reward rule code '${normalized.code}' already exists in this program`,
        });
      }
      throw error;
    }
    const out = toRuleDto(doc);
    await this.writeAudit({
      companyId: program.companyId,
      actorId: this.actorId(user),
      action: 'delivery.rewardRule.create',
      entity: 'delivery.rewardRule',
      entityId: out.ruleId,
      after: { ...out },
    });
    return out;
  }

  async updateRule(
    user: AuthUser,
    programId: string,
    ruleId: string,
    dto: RewardRuleUpsertDto,
    options: { all?: boolean; companyId?: string } = {},
  ): Promise<RewardRuleDto> {
    if (!dto || typeof dto !== 'object') throw new BadRequestException('Reward rule payload is required');
    const scopeCompanyId = options.all ? options.companyId : this.resolveCompanyId(user, options.companyId);
    const program = await this.findProgram(programId, scopeCompanyId);
    const existing = await this.findRuleDoc(program, ruleId);
    const before = toRuleDto(existing);
    const normalized = this.normalizeRuleInput(program, dto, existing);
    const duplicate: any = await this.rules
      .findOne({
        companyId: program.companyId,
        programId: program.programId,
        code: normalized.code,
      })
      .lean();
    if (duplicate && String(duplicate.ruleId) !== String(existing.ruleId)) {
      throw new ConflictException({
        code: 'REWARD_RULE_CODE_EXISTS',
        message: `Reward rule code '${normalized.code}' already exists in this program`,
      });
    }
    const $unset: Record<string, 1> = {};
    for (const key of ['description', 'minSample', 'minRideFarePaise', 'maxRides', 'rewardDays', 'rewardValuePaise', 'requiresPass']) {
      if (normalized[key] === undefined && existing[key] !== undefined) $unset[key] = 1;
    }
    const update: Record<string, any> = {
      $set: { ...normalized, updatedBy: this.actorId(user) },
      $inc: { version: 1 },
      ...(Object.keys($unset).length ? { $unset } : {}),
    };
    const doc: any = await this.rules.findOneAndUpdate(
      { companyId: program.companyId, programId: program.programId, ruleId: existing.ruleId },
      update,
      { new: true },
    );
    if (!doc) throw new NotFoundException('Reward rule not found');
    const out = toRuleDto(doc);
    await this.writeAudit({
      companyId: program.companyId,
      actorId: this.actorId(user),
      action: 'delivery.rewardRule.update',
      entity: 'delivery.rewardRule',
      entityId: out.ruleId,
      before: { ...before },
      after: { ...out },
    });
    return out;
  }

  // -------------------------------------------------------------------------
  // Commission slabs
  // -------------------------------------------------------------------------

  async listSlabConfigs(
    user: AuthUser,
    options: { all?: boolean; companyId?: string } = {},
  ): Promise<CommissionSlabConfigDto[]> {
    const filter: Record<string, any> = {};
    if (options.all) {
      if (options.companyId) filter.companyId = String(options.companyId).trim();
    } else {
      filter.companyId = this.resolveCompanyId(user, options.companyId);
    }
    const rows: any[] = await this.slabConfigs.find(filter).sort({ version: -1 }).lean();
    return (rows ?? []).map((row) => toSlabConfigDto(row));
  }

  async createSlabConfig(
    user: AuthUser,
    dto: CommissionSlabConfigCreateDto & { companyId?: string },
    options: { all?: boolean; companyId?: string } = {},
  ): Promise<CommissionSlabConfigDto> {
    if (!dto || typeof dto !== 'object') throw new BadRequestException('Commission slab payload is required');
    const companyId = options.all
      ? String(dto.companyId ?? options.companyId ?? '').trim()
      : this.resolveCompanyId(user, options.companyId);
    if (companyId.length < 2 || companyId.length > 80) {
      throw new BadRequestException('companyId must be 2-80 characters');
    }
    let mode: ReturnType<typeof validateCommissionSlabMode>;
    let slabs;
    try {
      mode = validateCommissionSlabMode(dto.mode ?? DEFAULT_COMMISSION_SLAB_MODE);
      slabs = normalizeCommissionSlabs(dto.slabs);
    } catch (error: any) {
      throw new BadRequestException(error?.message || 'Invalid commission slab config');
    }
    const effectiveFrom = parseDate(dto.effectiveFrom, 'effectiveFrom') ?? new Date();
    const effectiveTo = parseDate(dto.effectiveTo, 'effectiveTo');
    if (effectiveTo && effectiveFrom.getTime() >= effectiveTo.getTime()) {
      throw new BadRequestException('effectiveFrom must be before effectiveTo');
    }
    const latest: any = await this.slabConfigs
      .findOne({ companyId })
      .sort({ version: -1 })
      .lean();
    const version = Math.max(0, Number(latest?.version) || 0) + 1;
    const active = dto.active !== false;
    if (active) {
      await this.slabConfigs.updateMany(
        { companyId, active: true },
        {
          $set: {
            active: false,
            effectiveTo: effectiveFrom,
            updatedBy: this.actorId(user),
          },
        },
      );
    }
    const doc: any = await this.slabConfigs.create({
      configId: newId('cslab'),
      companyId,
      version,
      mode,
      slabs,
      effectiveFrom,
      ...(effectiveTo ? { effectiveTo } : {}),
      active,
      ...(dto.notes ? { notes: String(dto.notes).slice(0, 300) } : {}),
      createdBy: this.actorId(user),
    } as any);
    const out = toSlabConfigDto(doc);
    await this.writeAudit({
      companyId,
      actorId: this.actorId(user),
      action: 'delivery.commissionSlabs.publish',
      entity: 'delivery.commissionSlabConfig',
      entityId: out.configId,
      after: { ...out },
    });
    return out;
  }

  async patchSlabConfig(
    user: AuthUser,
    id: string,
    dto: CommissionSlabConfigPatchDto,
    options: { all?: boolean; companyId?: string } = {},
  ): Promise<CommissionSlabConfigDto> {
    if (!dto || typeof dto !== 'object') throw new BadRequestException('Commission slab payload is required');
    const scopeCompanyId = options.all ? options.companyId : this.resolveCompanyId(user, options.companyId);
    const ref = String(id ?? '').trim();
    if (!ref) throw new BadRequestException('Commission slab config id is required');
    const base = scopeCompanyId ? { companyId: scopeCompanyId } : {};
    let existing: any = await this.slabConfigs.findOne({ ...base, configId: ref }).lean();
    if (!existing && OBJECT_ID_RE.test(ref)) {
      existing = await this.slabConfigs.findOne({ ...base, _id: ref }).lean();
    }
    if (!existing) throw new NotFoundException('Commission slab config not found');
    const before = toSlabConfigDto(existing);
    const effectiveTo =
      dto.effectiveTo !== undefined ? parseDate(dto.effectiveTo, 'effectiveTo') : existing.effectiveTo ? new Date(existing.effectiveTo) : undefined;
    const effectiveFrom = new Date(existing.effectiveFrom);
    if (effectiveTo && effectiveFrom.getTime() >= effectiveTo.getTime()) {
      throw new BadRequestException('effectiveFrom must be before effectiveTo');
    }
    const $set: Record<string, any> = { updatedBy: this.actorId(user) };
    if (dto.active !== undefined) $set.active = Boolean(dto.active);
    if (dto.effectiveTo !== undefined) $set.effectiveTo = effectiveTo;
    if (dto.notes !== undefined) $set.notes = String(dto.notes ?? '').trim().slice(0, 300);
    const $unset: Record<string, 1> = {};
    if (dto.effectiveTo === undefined && !existing.effectiveTo) $unset.effectiveTo = 1;
    if (dto.notes !== undefined && !$set.notes) {
      delete $set.notes;
      $unset.notes = 1;
    }
    const doc: any = await this.slabConfigs.findOneAndUpdate(
      { companyId: existing.companyId, configId: existing.configId },
      { $set, ...(Object.keys($unset).length ? { $unset } : {}) },
      { new: true },
    );
    if (!doc) throw new NotFoundException('Commission slab config not found');
    const out = toSlabConfigDto(doc);
    await this.writeAudit({
      companyId: existing.companyId,
      actorId: this.actorId(user),
      action: 'delivery.commissionSlabs.update',
      entity: 'delivery.commissionSlabConfig',
      entityId: out.configId,
      before: { ...before },
      after: { ...out },
    });
    return out;
  }

  private async activeSlabConfig(companyId: string, now: Date): Promise<any | null> {
    const rows: any[] = await this.slabConfigs
      .find({ companyId, active: true })
      .sort({ version: -1 })
      .lean();
    const effective = (rows ?? []).find((row) => {
      const from = row?.effectiveFrom ? new Date(row.effectiveFrom).getTime() : 0;
      const to = row?.effectiveTo ? new Date(row.effectiveTo).getTime() : Infinity;
      return from <= now.getTime() && to > now.getTime();
    });
    return effective ?? rows?.[0] ?? null;
  }

  // -------------------------------------------------------------------------
  // Simulator
  // -------------------------------------------------------------------------

  private defaultRulesForAudience(audience: RewardAudience): RewardRuleDefinition[] {
    const programId = 'default_program';
    return audience === 'captain'
      ? buildKwiqdoCaptainRules(programId)
      : buildDefaultCustomerRules(programId).filter((rule) => rule.active !== false);
  }

  private cashbackTiersFromRules(rules: RewardRuleDto[]): CustomerCashbackTier[] {
    const cashbackRules = rules
      .filter((rule) => rule.audience === 'customer' && rule.rewardType === 'cashback_paise')
      .sort((a, b) => a.displayOrder - b.displayOrder)
      .map((rule) => ({
        code: rule.code,
        title: rule.title,
        ...(rule.description ? { description: rule.description } : {}),
        requiresPass: rule.requiresPass === true,
        minRideFarePaise: rule.minRideFarePaise ?? 0,
        minRides: Math.max(1, Math.floor(rule.threshold) || 1),
        rewardValuePaise: rule.rewardValuePaise ?? 0,
        maxRides: rule.maxRides ?? 5,
        active: rule.active,
        displayOrder: rule.displayOrder,
      }));
    if (cashbackRules.length === 0) return [];
    try {
      return normalizeCustomerCashbackTiers(cashbackRules);
    } catch {
      return [];
    }
  }

  async simulate(
    user: AuthUser,
    dto: RewardSimulateDto,
    options: { all?: boolean; companyId?: string } = {},
  ): Promise<RewardSimulationDto> {
    if (!dto || typeof dto !== 'object') throw new BadRequestException('Simulation payload is required');
    if (dto.audience !== 'captain' && dto.audience !== 'customer') {
      throw new BadRequestException('audience must be pilot or customer');
    }
    const now = parseDate(dto.now, 'now') ?? new Date();
    const scopeCompanyId = options.all ? options.companyId : this.resolveCompanyId(user, options.companyId);

    let program: any = null;
    if (dto.programId) {
      program = await this.findProgram(dto.programId, scopeCompanyId);
    } else {
      const filter: Record<string, any> = { active: true };
      if (scopeCompanyId) filter.companyId = scopeCompanyId;
      program = await this.programs.findOne(filter).sort({ createdAt: -1 }).lean();
    }

    let ruleDocs: RewardRuleDto[] = [];
    if (program) {
      const rows: any[] = await this.rules
        .find({
          companyId: program.companyId,
          programId: program.programId,
          audience: dto.audience,
          active: true,
        })
        .sort({ displayOrder: 1, code: 1 })
        .lean();
      ruleDocs = (rows ?? []).map((row) => toRuleDto(row));
    }
    const definitions: RewardRuleDefinition[] =
      ruleDocs.length > 0
        ? ruleDocs.map((rule) => toRuleDefinition(rule))
        : this.defaultRulesForAudience(dto.audience);

    const effectiveCompanyId = String(program?.companyId ?? scopeCompanyId ?? '').trim();
    const slabConfig = effectiveCompanyId ? await this.activeSlabConfig(effectiveCompanyId, now) : null;
    const slabMode = validateCommissionSlabMode(slabConfig?.mode ?? DEFAULT_COMMISSION_SLAB_MODE);
    const slabTiers = slabConfig?.slabs?.length
      ? normalizeCommissionSlabs(slabConfig.slabs)
      : [...DEFAULT_COMMISSION_SLABS];
    const tripNumber = dto.tripNumber ?? 1;
    const slabResolution = buildCommissionSnapshot({
      slabs: slabTiers,
      mode: slabMode,
      tripNumber,
      freeDayActive: dto.freeDayActive === true,
      ...(slabConfig?.configId ? { configId: String(slabConfig.configId) } : {}),
      ...(slabConfig?.version !== undefined ? { configVersion: Number(slabConfig.version) } : {}),
      ...(slabConfig?.effectiveFrom ? { effectiveFrom: slabConfig.effectiveFrom } : {}),
    });
    const estimatedCommissionPaise =
      dto.commissionBasePaise !== undefined
        ? previewCommissionPaise(dto.commissionBasePaise, slabResolution.rateBps)
        : undefined;

    const metricsInput = {
      completedRides: dto.completedRides ?? 0,
      completedJobs: dto.completedJobs ?? 0,
      ...(dto.parcelValuesPaise ? { parcelValuesPaise: dto.parcelValuesPaise } : {}),
      parcelMinValuePaise: Number(program?.parcelMinValuePaise ?? DEFAULT_PARCEL_MIN_VALUE_PAISE),
      serviceScope: 'all' as RewardServiceScope,
      ratedTrips: dto.ratedTrips ?? 0,
      ratingAvg: dto.ratingAvg ?? 0,
      activeDays: dto.activeDays ?? 0,
      streakDays: dto.streakDays ?? 0,
      valueRides: dto.valueRides ?? 0,
      acceptanceRateBps: dto.acceptanceRateBps ?? 10_000,
      cancelRateBps: dto.cancelRateBps ?? 0,
    };
    const evaluation = evaluateRewardRules(definitions, metricsInput, { now });

    const monthKey = rewardPeriodKey('month', now);
    const capPaise = Number(program?.monthlyBudgetCapPaise ?? DEFAULT_MONTHLY_BUDGET_CAP_PAISE);
    let grants: any[] = [];
    if (effectiveCompanyId) {
      grants = await this.grants.find({ companyId: effectiveCompanyId, monthKey }).lean();
    }
    const budgetSummary = summarizeRewardBudget({
      monthKey,
      capPaise,
      grants: (grants ?? []).map((grant) => ({
        status: grant.status,
        rewardType: grant.rewardType,
        rewardValuePaise: grant.rewardValuePaise,
        periodKey: grant.periodKey,
      })),
    });

    const cashbackBudgetResolved = resolveMonthlyCashbackBudgetCap({
      overrideCapPaise: Number(program?.monthlyCashbackBudgetCapPaise ?? 0),
      grossCommissionPaise: dto.grossMonthlyCommissionPaise ?? 0,
    });
    const cashbackTiers =
      dto.audience === 'customer' ? this.cashbackTiersFromRules(ruleDocs) : [];
    const cashback =
      dto.audience === 'customer' && cashbackTiers.length > 0
        ? (() => {
            const resolution = resolveCustomerCashback({
              tiers: cashbackTiers,
              passActive: dto.passActive === true,
              rideCount: dto.completedRides ?? 0,
              valueRideCount: dto.valueRides ?? 0,
            });
            const windowTier = resolution.eligibleTier ?? resolution.nextTier ?? cashbackTiers[0];
            const window = cashbackRedemptionWindow(windowTier);
            return {
              passActive: resolution.passActive,
              rideCount: resolution.rideCount,
              valueRideCount: resolution.valueRideCount,
              ...(resolution.eligibleTier ? { eligibleTierCode: resolution.eligibleTier.code } : {}),
              totalCashbackPaise: resolution.totalCashbackPaise,
              installmentsPaise: resolution.installmentsPaise,
              unlockAfterRides: window.unlockAfterRides,
              redemptionWindowStartRide: window.firstRedeemRide,
              redemptionWindowEndRide: window.lastRedeemRide,
              monthlyCashbackBudgetCapPaise: cashbackBudgetResolved.capPaise,
            };
          })()
        : undefined;
    const discountConfig = customerDiscountConfigFromProgram(program);
    const discount =
      dto.audience === 'customer'
        ? resolveCustomerDiscount({
            config: discountConfig,
            passActive: dto.passActive === true,
            rideOrdinal: dto.rideOrdinal ?? 1,
            farePaise: dto.rideFarePaise ?? 0,
            monthlyUsedPaise: dto.monthlyDiscountUsedPaise ?? 0,
          })
        : undefined;

    const simulatedAt = now.toISOString();
    return {
      generatedAt: simulatedAt,
      audience: dto.audience,
      ...(program?.programId ? { programId: String(program.programId) } : {}),
      ...(program?.code ? { programCode: String(program.code) } : {}),
      timezone: 'Asia/Kolkata',
      rules: evaluation.rules.map((rule) => ({
        ...(rule.ruleId ? { ruleId: rule.ruleId } : {}),
        code: rule.code,
        title: rule.title,
        audience: rule.audience,
        metric: rule.metric,
        periodType: rule.periodType,
        periodKey: rule.periodKey,
        current: rule.current,
        target: rule.target,
        ...(rule.minSample !== undefined ? { minSample: rule.minSample } : {}),
        sampleMet: rule.sampleMet,
        progressPct: rule.progressPct,
        achieved: rule.achieved,
        rewardType: rule.rewardType,
        ...(rule.rewardValuePaise !== undefined ? { rewardValuePaise: rule.rewardValuePaise } : {}),
        ...(rule.rewardDays !== undefined ? { rewardDays: rule.rewardDays } : {}),
        ...(rule.maxRides !== undefined ? { maxRides: rule.maxRides } : {}),
        ...(rule.requiresPass !== undefined ? { requiresPass: rule.requiresPass } : {}),
        ...(rule.minAcceptanceRateBps !== undefined
          ? { minAcceptanceRateBps: rule.minAcceptanceRateBps }
          : {}),
        ...(rule.maxCancelRateBps !== undefined
          ? { maxCancelRateBps: rule.maxCancelRateBps }
          : {}),
        ...(rule.acceptanceRateBps !== undefined
          ? { acceptanceRateBps: rule.acceptanceRateBps }
          : {}),
        ...(rule.cancelRateBps !== undefined ? { cancelRateBps: rule.cancelRateBps } : {}),
        ...(rule.gateMet !== undefined ? { gateMet: rule.gateMet } : {}),
        ...(rule.gateFailureReason ? { gateFailureReason: rule.gateFailureReason } : {}),
        estimatedPayoutPaise: rule.estimatedPayoutPaise,
        estimatedFreeDayCredits: rule.estimatedFreeDayCredits,
      })),
      metrics: evaluation.metrics as unknown as Record<string, any>,
      summary: {
        ...evaluation.summary,
        periodLabel: formatRewardPeriodLabel('month', now),
      },
      slab: {
        tripNumber: slabResolution.tripNumber,
        rateBps: slabResolution.rateBps,
        ...(slabResolution.slab ? { slab: { ...slabResolution.slab } } : {}),
        mode: slabResolution.mode,
        ...(slabResolution.configVersion !== undefined
          ? { configVersion: slabResolution.configVersion }
          : {}),
        freeDayActive: slabResolution.freeDayActive,
        ...(slabResolution.overrideReason ? { overrideReason: slabResolution.overrideReason } : {}),
        ...(estimatedCommissionPaise !== undefined ? { estimatedCommissionPaise } : {}),
      },
      ...(cashback ? { cashback } : {}),
      ...(discount ? { discount } : {}),
      budget: {
        monthKey,
        capPaise: budgetSummary.capPaise,
        grantedPaise: budgetSummary.grantedPaise,
        remainingPaise: budgetSummary.remainingPaise,
        withinCap: budgetSummary.withinCap,
      },
    };
  }

  // -------------------------------------------------------------------------
  // Budget + grants
  // -------------------------------------------------------------------------

  private async computeCaptainRewardsAlert(input: {
    companyId: string;
    monthKey: string;
    grants: any[];
  }): Promise<{
    grossCommissionPaise: number;
    captainRewardsPaise: number;
    captainRewardsPct: number;
    captainRewardsAlert: 'ok' | 'yellow' | 'red';
  }> {
    const { companyId, monthKey } = input;
    const match = /^(\d{4})-(\d{2})$/.exec(monthKey);
    const year = match ? Number(match[1]) : new Date().getUTCFullYear();
    const month = match ? Number(match[2]) : new Date().getUTCMonth() + 1;
    const start = new Date(Date.UTC(year, month - 1, 1) - 330 * 60_000);
    const end = new Date(Date.UTC(year, month, 1) - 330 * 60_000);
    const consuming = new Set(['pending', 'pending_review', 'credited', 'issued', 'used']);
    let captainRewardsPaise = 0;
    for (const grant of Array.isArray(input.grants) ? input.grants : []) {
      if (String(grant?.audience ?? '') !== 'captain') continue;
      if (String(grant?.rewardType ?? '') !== 'bonus_paise') continue;
      if (!consuming.has(String(grant?.status ?? '').trim().toLowerCase())) continue;
      captainRewardsPaise += Math.max(0, Math.floor(Number(grant?.rewardValuePaise) || 0));
    }
    if (this.freeDayActivations) {
      try {
        const rows: any[] = await this.freeDayActivations
          .find({ companyId, activatedAt: { $gte: start, $lt: end } })
          .lean();
        for (const row of Array.isArray(rows) ? rows : []) {
          captainRewardsPaise += Math.max(0, Math.round(Number(row?.commissionSavedPaise) || 0));
        }
      } catch {
        /* best-effort alert metric */
      }
    }
    let grossCommissionPaise = 0;
    if (this.rideFinancials) {
      try {
        const rows: any[] = await this.rideFinancials
          .find({ companyId, completedAt: { $gte: start, $lt: end } })
          .lean();
        for (const row of Array.isArray(rows) ? rows : []) {
          grossCommissionPaise += Math.max(0, Math.round(Number(row?.commissionPaise) || 0));
        }
      } catch {
        /* best-effort alert metric */
      }
    }
    if (this.riderLedgerEntries) {
      try {
        const rows: any[] = await this.riderLedgerEntries
          .find({ companyId, type: 'job_earning', occurredAt: { $gte: start, $lt: end } })
          .lean();
        for (const row of Array.isArray(rows) ? rows : []) {
          const rupees = Number(row?.snapshot?.commissionAmount);
          if (Number.isFinite(rupees) && rupees > 0) {
            grossCommissionPaise += Math.round(rupees * 100);
          }
        }
      } catch {
        /* best-effort alert metric */
      }
    }
    return resolveCaptainRewardsAlert({ grossCommissionPaise, captainRewardsPaise });
  }

  async getBudget(
    user: AuthUser,
    query: RewardBudgetQueryDto = {},
    options: { all?: boolean; companyId?: string } = {},
  ): Promise<RewardBudgetDto> {
    const now = new Date();
    const monthKey = normalizeMonthKey(query?.monthKey, now);
    const companyId = this.resolveCompanyId(user, options.companyId);
    const program: any = await this.programs
      .findOne({ companyId, active: true })
      .sort({ createdAt: -1 })
      .lean();
    const capPaise = Number(program?.monthlyBudgetCapPaise ?? 0);
    const grants: any[] = await this.grants.find({ companyId, monthKey }).lean();
    const summary = summarizeRewardBudget({
      monthKey,
      capPaise,
      grants: (grants ?? []).map((grant) => ({
        status: grant.status,
        rewardType: grant.rewardType,
        rewardValuePaise: grant.rewardValuePaise,
        periodKey: grant.periodKey,
      })),
    });
    const alert = await this.computeCaptainRewardsAlert({
      companyId,
      monthKey,
      grants: grants ?? [],
    });
    return {
      companyId,
      monthKey,
      capPaise: summary.capPaise,
      grantedPaise: summary.grantedPaise,
      pendingPaise: summary.pendingPaise,
      remainingPaise: summary.remainingPaise,
      usedPct: summary.usedPct,
      withinCap: summary.withinCap,
      grantsCount: summary.grantsCount,
      ...alert,
      generatedAt: now.toISOString(),
    };
  }

  async getBudgetOverview(
    _user: AuthUser,
    query: RewardBudgetQueryDto = {},
  ): Promise<SuperadminRewardBudgetOverviewDto> {
    const now = new Date();
    const monthKey = normalizeMonthKey(query?.monthKey, now);
    const programs: any[] = await this.programs.find({}).lean();
    const activeByCompany = new Map<string, any>();
    for (const program of programs ?? []) {
      const companyId = String(program.companyId ?? '');
      if (!companyId) continue;
      const existing = activeByCompany.get(companyId);
      if (!existing || (program.active === true && existing.active !== true)) {
        activeByCompany.set(companyId, program);
      }
    }
    const companies = [];
    for (const [companyId, program] of activeByCompany.entries()) {
      const capPaise = Number(program?.monthlyBudgetCapPaise ?? 0);
      const grants: any[] = await this.grants.find({ companyId, monthKey }).lean();
      const summary = summarizeRewardBudget({
        monthKey,
        capPaise,
        grants: (grants ?? []).map((grant) => ({
          status: grant.status,
          rewardType: grant.rewardType,
          rewardValuePaise: grant.rewardValuePaise,
          periodKey: grant.periodKey,
        })),
      });
      const alert = await this.computeCaptainRewardsAlert({
        companyId,
        monthKey,
        grants: grants ?? [],
      });
      companies.push({
        companyId,
        ...(program?.code ? { programCode: String(program.code) } : {}),
        capPaise: summary.capPaise,
        grantedPaise: summary.grantedPaise,
        remainingPaise: summary.remainingPaise,
        usedPct: summary.usedPct,
        grantsCount: summary.grantsCount,
        ...alert,
      });
    }
    companies.sort((a, b) => a.companyId.localeCompare(b.companyId));
    return { monthKey, generatedAt: now.toISOString(), companies };
  }

  async listGrants(
    user: AuthUser,
    query: RewardGrantsQueryDto = {},
    options: { all?: boolean; companyId?: string } = {},
  ): Promise<RewardGrantListDto> {
    const companyId = this.resolveCompanyId(user, options.companyId);
    const page = Math.max(1, Math.floor(Number(query?.page) || 1));
    const limit = Math.min(100, Math.max(1, Math.floor(Number(query?.limit) || 20)));
    const filter: Record<string, any> = { companyId };
    if (query?.audience) filter.audience = String(query.audience);
    if (query?.status) filter.status = String(query.status);
    if (query?.monthKey) filter.monthKey = normalizeMonthKey(query.monthKey);
    if (query?.programId) filter.programId = String(query.programId);
    const rows: any[] = await this.grants.find(filter).sort({ createdAt: -1 }).lean();
    const all = rows ?? [];
    const items = all.slice((page - 1) * limit, page * limit).map((row) => toGrantDto(row));
    return { items, total: all.length, page, limit };
  }

  async revokeGrant(
    user: AuthUser,
    grantIdInput: string,
    reasonInput: string,
    options: { all?: boolean; companyId?: string } = {},
  ): Promise<RewardGrantDto> {
    const grantId = String(grantIdInput ?? '').trim();
    if (!grantId) throw new BadRequestException('grant id is required');
    const reason = requireString(reasonInput, 'reason', 3, 500);
    const companyId = this.resolveCompanyId(user, options.companyId);
    const base: Record<string, any> = { companyId };
    let existing: any = await this.grants.findOne({ ...base, grantId }).lean();
    if (!existing && OBJECT_ID_RE.test(grantId)) {
      existing = await this.grants.findOne({ ...base, _id: grantId }).lean();
    }
    if (!existing) throw new NotFoundException('Reward grant not found');
    const before = toGrantDto(existing);
    const status = String(existing.status ?? '').toLowerCase();
    if (status === 'revoked') {
      throw new ConflictException({
        code: 'REWARD_GRANT_ALREADY_REVOKED',
        message: 'Reward grant is already revoked',
      });
    }
    if (status === 'used' || status === 'expired') {
      throw new ConflictException({
        code: 'REWARD_GRANT_NOT_REVOCABLE',
        message: `Reward grant in status '${status}' cannot be revoked`,
      });
    }
    const now = new Date();
    const doc: any = await this.grants.findOneAndUpdate(
      { companyId: existing.companyId, grantId: existing.grantId, status: existing.status },
      {
        $set: {
          status: 'revoked',
          revokedAt: now,
          revokedBy: this.actorId(user),
          revokeReason: reason,
        },
        $inc: { version: 1 },
      },
      { new: true },
    );
    if (!doc) {
      throw new ConflictException({
        code: 'REWARD_GRANT_REVOKE_CONFLICT',
        message: 'Reward grant changed concurrently; retry',
      });
    }
    const out = toGrantDto(doc);
    await this.writeAudit({
      companyId: existing.companyId,
      actorId: this.actorId(user),
      action: 'delivery.rewardGrant.revoke',
      entity: 'delivery.rewardGrant',
      entityId: out.grantId,
      before: { ...before },
      after: { ...out },
    });
    return out;
  }

  /**
   * Idempotently seed the locked v1 defaults for a company (program + captain
   * and customer rules + commission slab config). Returns the existing program
   * when already present.
   */
  async seedDefaultProgram(
    companyIdInput: string,
    actorId = 'seed',
  ): Promise<{ program: RewardProgramDto; rulesCreated: number; slabConfigCreated: boolean }> {
    const companyId = String(companyIdInput ?? '').trim();
    if (companyId.length < 2 || companyId.length > 80) {
      throw new BadRequestException('companyId must be 2-80 characters');
    }
    const existing: any = await this.programs
      .findOne({ companyId, code: DEFAULT_REWARD_PROGRAM_CODE })
      .lean();
    if (existing) {
      return { program: toProgramDto(existing), rulesCreated: 0, slabConfigCreated: false };
    }
    const now = new Date();
    const program = buildDefaultRewardProgram(companyId, now);
    const createdProgram: any = await this.programs.create({
      ...program,
      createdBy: actorId,
      updatedBy: actorId,
    } as any);
    const ruleDefinitions = [
      ...buildKwiqdoCaptainRules(program.programId),
      ...buildDefaultCustomerRules(program.programId),
    ];
    let rulesCreated = 0;
    for (const rule of ruleDefinitions) {
      try {
        await this.rules.create({
          ruleId: rule.ruleId ?? newId('rrule'),
          companyId,
          programId: program.programId,
          code: rule.code,
          title: rule.title,
          ...(rule.description ? { description: rule.description } : {}),
          audience: rule.audience,
          metric: rule.metric,
          serviceScope: rule.serviceScope ?? 'all',
          periodType: rule.periodType,
          threshold: rule.threshold,
          ...(rule.minSample !== undefined ? { minSample: rule.minSample } : {}),
          ...(rule.minRideFarePaise !== undefined ? { minRideFarePaise: rule.minRideFarePaise } : {}),
          ...(rule.vehicleCategory !== undefined ? { vehicleCategory: rule.vehicleCategory } : {}),
          ...(rule.minTripsPerDay !== undefined ? { minTripsPerDay: rule.minTripsPerDay } : {}),
          rewardType: rule.rewardType,
          ...(rule.rewardValuePaise !== undefined ? { rewardValuePaise: rule.rewardValuePaise } : {}),
          ...(rule.rewardDays !== undefined ? { rewardDays: rule.rewardDays } : {}),
          ...(rule.maxRides !== undefined ? { maxRides: rule.maxRides } : {}),
          ...(rule.requiresPass !== undefined ? { requiresPass: rule.requiresPass } : {}),
          ...(rule.minAcceptanceRateBps !== undefined
            ? { minAcceptanceRateBps: rule.minAcceptanceRateBps }
            : {}),
          ...(rule.maxCancelRateBps !== undefined
            ? { maxCancelRateBps: rule.maxCancelRateBps }
            : {}),
          ...(rule.creditExpiryDays !== undefined
            ? { creditExpiryDays: rule.creditExpiryDays }
            : {}),
          maxPerPeriod: 1,
          stackable: true,
          active: rule.active !== false,
          displayOrder: rule.displayOrder ?? 100,
          version: 1,
          createdBy: actorId,
        } as any);
        rulesCreated += 1;
      } catch (error: any) {
        if (error?.code !== 11000) throw error;
      }
    }
    const existingSlab: any = await this.slabConfigs
      .findOne({ companyId })
      .sort({ version: -1 })
      .lean();
    let slabConfigCreated = false;
    if (!existingSlab) {
      const slab = buildDefaultSlabConfig(companyId, now);
      await this.slabConfigs.create({ ...slab, createdBy: actorId, updatedBy: actorId } as any);
      slabConfigCreated = true;
    }
    return { program: toProgramDto(createdProgram, rulesCreated), rulesCreated, slabConfigCreated };
  }
}

export { isoDate };
