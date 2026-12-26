import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  Optional,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { AuditLogService } from '../../common/audit/audit-log.service';
import { DeliveryMetricsService } from '../observability/delivery-metrics.service';
import { CustomerPass, type CustomerPassDocument } from '../../rides/pass/schemas/customer-pass.schema';
import { Ride, type RideDocument } from '../../rides/rides/schemas/ride.schema';
import {
  RideFinancial,
  type RideFinancialDocument,
} from '../../rides/finance/schemas/ride-financial.schema';
import {
  RiderLedgerEntry,
  type RiderLedgerEntryDocument,
} from '../finance/schemas/rider-ledger-entry.schema';
import type {
  RideCustomerCashbackHistoryDto,
  RideCustomerCashbackTierDto,
  RideCustomerCashbackWalletDto,
  RideCustomerRewardsDto,
  RideSavingsLineDto,
} from '../../rides/contracts/ride.dto';
import type { RideCustomerPrincipal } from '../../rides/security/ride-customer-auth';
import { RewardGrant, type RewardGrantDocument } from './schemas/reward-grant.schema';
import { RewardProgram, type RewardProgramDocument } from './schemas/reward-program.schema';
import { RewardRule, type RewardRuleDocument } from './schemas/reward-rule.schema';
import {
  CustomerCashbackWallet,
  type CustomerCashbackWalletDocument,
} from './schemas/customer-cashback-wallet.schema';
import {
  DEFAULT_CUSTOMER_CASHBACK_TIERS,
  activeCashbackRedemptions,
  buildCashbackInstallments,
  buildCashbackInstallmentsForTier,
  buildCustomerCashbackWalletId,
  nextCashbackInstallmentPaise,
  normalizeCashbackRedemptions,
  recomputeCashbackWalletState,
  resolveCustomerCashbackForRides,
  settleCashbackWalletState,
  type CustomerCashbackForRidesResolution,
  type CustomerCashbackRedemption,
  type CustomerCashbackRideFact,
  type CustomerCashbackTier,
} from './customer-cashback.rules';
import { deterministicGrantId, milestoneIstDayKey } from './milestone-engine.rules';
import { resolveRewardPeriodBounds } from './reward-periods.rules';
import {
  canGrantWithinBudget,
  resolveMonthlyCashbackBudgetCap,
  summarizeRewardBudget,
} from './reward-budget.rules';
import { plain, toRuleDto } from './reward-mappers';
import { RewardsRealtimePublisherService } from './rewards-realtime-publisher.service';
import { RewardsPushService } from './rewards-push.service';
import {
  isCustomerDiscountEnabled,
  isLegacyCashbackReadOnly,
} from './rewards-feature-flags';

function clean(value: unknown): string {
  return String(value ?? '').trim();
}

function asDate(value: unknown): Date | undefined {
  if (!value) return undefined;
  const date = value instanceof Date ? value : new Date(String(value));
  return Number.isFinite(date.getTime()) ? date : undefined;
}

function iso(value: unknown): string | undefined {
  const date = asDate(value);
  return date ? date.toISOString() : undefined;
}

function isDuplicateKey(error: any): boolean {
  return error?.code === 11000 || Boolean(error?.keyPattern);
}

function nonNegInt(value: unknown): number {
  const num = Number(value);
  if (!Number.isFinite(num) || num <= 0) return 0;
  return Math.floor(num);
}

function monthBoundsFor(now: Date) {
  return resolveRewardPeriodBounds('month', now);
}

function monthBoundsForKey(monthKey: string): { periodKey: string; start: Date; end: Date } {
  const match = /^(\d{4})-(\d{2})$/.exec(clean(monthKey));
  if (!match) throw new BadRequestException('monthKey must be YYYY-MM');
  const year = Number(match[1]);
  const monthIndex = Number(match[2]) - 1;
  const start = new Date(Date.UTC(year, monthIndex, 1) - 330 * 60_000);
  const end = new Date(Date.UTC(year, monthIndex + 1, 1) - 330 * 60_000);
  return { periodKey: `${year}-${String(monthIndex + 1).padStart(2, '0')}`, start, end };
}

export interface CashbackApplicationResult {
  cashbackAppliedPaise: number;
  savingsLines: RideSavingsLineDto[];
  walletId?: string;
  monthKey?: string;
  installmentIndex?: number;
  replayed?: boolean;
}

export interface CashbackReversalResult {
  reversed: boolean;
  walletId?: string;
  amountPaise?: number;
  replayed?: boolean;
}

export interface CustomerCashbackReconciliationResult {
  settledWallets: number;
  expiredWallets: number;
  evaluatedCustomers: number;
  asOf: string;
}

/**
 * Customer monthly cashback engine (Phase 4).
 *
 * - Counts completed rides per customer per IST calendar month using per-ride
 *   fare + pass-active snapshots (stored on the ride at booking; older rides
 *   fall back to the pass row active on the ride date).
 * - Resolves the locked tier matrix (Pass/No-pass x value/any fare), unlocks an
 *   idempotent `customer_cashback_wallets` row + customer `reward_grants` row,
 *   and distributes the reward across up to 5 ride installments.
 * - Quote preview -> booking reservation -> completion redemption ->
 *   cancellation/refund reversal; month-end settlement of unused remainder.
 */
@Injectable()
export class CustomerCashbackService {
  private readonly logger = new Logger(CustomerCashbackService.name);

  constructor(
    @InjectModel(CustomerCashbackWallet.name)
    private readonly wallets: Model<CustomerCashbackWalletDocument>,
    @InjectModel(RewardProgram.name)
    private readonly programs: Model<RewardProgramDocument>,
    @InjectModel(RewardRule.name)
    private readonly rules: Model<RewardRuleDocument>,
    @InjectModel(RewardGrant.name)
    private readonly grants: Model<RewardGrantDocument>,
    @InjectModel(Ride.name)
    private readonly rides: Model<RideDocument>,
    @InjectModel(CustomerPass.name)
    private readonly passes: Model<CustomerPassDocument>,
    @Optional() private readonly audit?: AuditLogService,
    @Optional() private readonly deliveryMetrics?: DeliveryMetricsService,
    @Optional() private readonly rewardsRealtime?: RewardsRealtimePublisherService,
    @Optional() private readonly rewardsPush?: RewardsPushService,
    @Optional() @InjectModel(RideFinancial.name)
    private readonly rideFinancials?: Model<RideFinancialDocument>,
    @Optional() @InjectModel(RiderLedgerEntry.name)
    private readonly riderLedgerEntries?: Model<RiderLedgerEntryDocument>,
  ) {}

  private async writeAudit(entry: {
    companyId: string;
    actorId?: string;
    action: string;
    entity: string;
    entityId: string;
    before?: Record<string, any>;
    after?: Record<string, any>;
  }): Promise<void> {
    if (!this.audit) return;
    try {
      await this.audit.write(entry);
    } catch {
      /* audit best-effort */
    }
  }

  private identity(customer: RideCustomerPrincipal): { companyId: string; customerId: string } {
    const companyId = clean(customer?.companyId);
    const customerId = clean(customer?.customerId);
    if (!companyId || !customerId) {
      throw new ForbiddenException({ code: 'RIDE_FORBIDDEN', message: 'Customer identity is incomplete' });
    }
    return { companyId, customerId };
  }

  private mapRulesToTiers(ruleDocs: any[]): CustomerCashbackTier[] {
    return (Array.isArray(ruleDocs) ? ruleDocs : [])
      .map((row) => {
        const dto = toRuleDto(row);
        if (String(dto.rewardType) !== 'cashback_paise') return null;
        return {
          ruleId: dto.ruleId,
          code: dto.code,
          title: dto.title,
          ...(dto.description ? { description: dto.description } : {}),
          requiresPass: dto.requiresPass === true,
          minRideFarePaise: Math.max(0, Math.floor(Number(dto.minRideFarePaise) || 0)),
          minRides: Math.max(1, Math.floor(Number(dto.threshold) || 1)),
          rewardValuePaise: Math.max(0, Math.floor(Number(dto.rewardValuePaise) || 0)),
          maxRides: Math.max(1, Math.floor(Number(dto.maxRides) || 5)),
          active: dto.active !== false,
          displayOrder: dto.displayOrder,
        } as CustomerCashbackTier;
      })
      .filter((tier): tier is CustomerCashbackTier => Boolean(tier));
  }

  private async loadProgramConfig(
    companyId: string,
    now: Date,
  ): Promise<{
    program: any | null;
    tiers: CustomerCashbackTier[];
    programActive: boolean;
    settleRemainderAtMonthEnd: boolean;
  }> {
    const program: any = plain(
      await this.programs.findOne({ companyId, active: true }).sort({ createdAt: -1 }).lean(),
    );
    if (!program) {
      return {
        program: null,
        tiers: DEFAULT_CUSTOMER_CASHBACK_TIERS.map((tier) => ({ ...tier })),
        programActive: false,
        settleRemainderAtMonthEnd: false,
      };
    }
    const effectiveFrom = asDate(program.effectiveFrom);
    const effectiveTo = asDate(program.effectiveTo);
    const active =
      String(program.status ?? '') === 'active' &&
      (!effectiveFrom || now.getTime() >= effectiveFrom.getTime()) &&
      (!effectiveTo || now.getTime() < effectiveTo.getTime());
    const ruleDocs: any[] = await this.rules
      .find({
        companyId,
        programId: program.programId,
        audience: 'customer',
        active: true,
      })
      .sort({ displayOrder: 1, code: 1 })
      .lean();
    const tiers = this.mapRulesToTiers(ruleDocs);
    return {
      program,
      tiers,
      programActive: active,
      settleRemainderAtMonthEnd: program.settleRemainderAtMonthEnd === true,
    };
  }

  /** Whether the customer had an active Kwiqdo Pass on the given instant. */
  async isPassActiveAt(companyIdInput: string, customerIdInput: string, at: Date): Promise<boolean> {
    const companyId = clean(companyIdInput);
    const customerId = clean(customerIdInput);
    if (!companyId || !customerId) return false;
    const pass: any = plain(
      await this.passes
        .findOne({ companyId, customerId, isActive: true })
        .sort({ createdAt: -1 })
        .lean(),
    );
    if (!pass) return false;
    const status = clean(pass.status).toLowerCase();
    if (status !== 'active' && status !== 'cancelled_at_period_end') return false;
    const start = asDate(pass.periodStart);
    const end = asDate(pass.periodEnd);
    if (!start || !end) return false;
    const t = at.getTime();
    return t >= start.getTime() && t < end.getTime();
  }

  private async getMonthlyRideFacts(input: {
    companyId: string;
    customerId: string;
    bounds: { start: Date; end: Date };
  }): Promise<CustomerCashbackRideFact[]> {
    const { companyId, customerId, bounds } = input;
    const rows: any[] = await this.rides
      .find({
        companyId,
        customerId,
        status: 'completed',
        completedAt: { $gte: bounds.start, $lt: bounds.end },
      })
      .lean();
    const passCache = new Map<string, boolean>();
    const facts: CustomerCashbackRideFact[] = [];
    for (const ride of Array.isArray(rows) ? rows : []) {
      const completedAt = asDate(ride?.completedAt);
      if (!completedAt) continue;
      // Only completed, payment-settled, non-test rides qualify.
      if (String(ride?.paymentStatus ?? '').toLowerCase() !== 'paid') continue;
      if (ride?.isTest === true || ride?.testMode === true) continue;
      const fare = Math.max(
        0,
        Math.round(
          Number(
            ride?.fareSnapshot?.totalChargePaise ??
              ride?.amountPaidPaise ??
              ride?.fareSnapshot?.fareSubtotalPaise ??
              0,
          ) || 0,
        ),
      );
      if (fare <= 0) continue;
      let passActive: boolean;
      if (typeof ride?.passActive === 'boolean') {
        passActive = ride.passActive;
      } else {
        const dayKey = milestoneIstDayKey(completedAt);
        if (!passCache.has(dayKey)) {
          passCache.set(dayKey, await this.isPassActiveAt(companyId, customerId, completedAt));
        }
        passActive = passCache.get(dayKey) === true;
      }
      facts.push({
        rideId: String(ride?.rideId ?? ''),
        farePaise: fare,
        passActive,
      });
    }
    return facts;
  }

  private async ensureCustomerGrant(input: {
    companyId: string;
    customerId: string;
    monthKey: string;
    tier: CustomerCashbackTier;
    program: any | null;
    walletId: string;
    now: Date;
  }): Promise<any> {
    const { companyId, customerId, monthKey, tier, program, walletId, now } = input;
    const ruleId = tier.ruleId ?? `cashback_${tier.code.toLowerCase()}`;
    const filter = {
      companyId,
      audience: 'customer',
      subjectId: customerId,
      ruleId,
      periodKey: monthKey,
    };
    const existing: any = plain(await this.grants.findOne(filter).lean());
    if (existing) {
      if (
        String(existing.status) !== 'revoked' &&
        Number(existing.rewardValuePaise) !== Number(tier.rewardValuePaise)
      ) {
        await this.grants.updateOne(
          { companyId, grantId: existing.grantId },
          {
            $set: {
              rewardValuePaise: tier.rewardValuePaise,
              maxRides: tier.maxRides,
              updatedAt: now,
            },
            $inc: { version: 1 },
          },
        );
      }
      return existing;
    }
    const grantId = deterministicGrantId({
      companyId,
      audience: 'customer',
      subjectId: customerId,
      ruleId,
      periodKey: monthKey,
    });
    const doc: Record<string, any> = {
      grantId,
      companyId,
      audience: 'customer',
      subjectId: customerId,
      ruleId,
      ruleCode: tier.code,
      ...(program?.programId ? { programId: String(program.programId) } : {}),
      periodType: 'month',
      periodKey: monthKey,
      monthKey,
      rewardType: 'cashback_paise',
      rewardValuePaise: tier.rewardValuePaise,
      maxRides: tier.maxRides,
      status: 'issued',
      note: `${tier.title} (wallet ${walletId})`,
      grantedAt: now,
      version: 1,
      createdBy: 'customer_cashback_engine',
    };
    try {
      const created = plain(await this.grants.create(doc as any));
      await this.writeAudit({
        companyId,
        actorId: 'customer_cashback_engine',
        action: 'delivery.customerCashback.granted',
        entity: 'delivery.rewardGrant',
        entityId: grantId,
        after: {
          grantId,
          customerId,
          monthKey,
          tierCode: tier.code,
          rewardValuePaise: tier.rewardValuePaise,
          maxRides: tier.maxRides,
          walletId,
          status: 'issued',
        },
      });
      return created;
    } catch (error) {
      if (isDuplicateKey(error)) {
        const raced: any = plain(await this.grants.findOne(filter).lean());
        if (raced) return raced;
      }
      throw error;
    }
  }

  private async syncGrantStatus(wallet: any, now: Date): Promise<void> {
    if (!wallet?.grantId) return;
    const status = String(wallet.status ?? '');
    const grantStatus =
      status === 'exhausted' || status === 'settled'
        ? 'used'
        : status === 'expired'
          ? 'expired'
          : 'issued';
    const existing: any = plain(
      await this.grants
        .findOne({ companyId: wallet.companyId, grantId: wallet.grantId })
        .lean(),
    );
    if (!existing || String(existing.status) === 'revoked') return;
    if (String(existing.status) === grantStatus) return;
    await this.grants.updateOne(
      { companyId: wallet.companyId, grantId: wallet.grantId },
      {
        $set: {
          status: grantStatus,
          ...(status === 'settled' ? { note: `Settled unused cashback at month end (${wallet.monthKey})` } : {}),
          updatedAt: now,
        },
        $inc: { version: 1 },
      },
    );
  }

  private async computeGrossMonthlyCommissionPaise(
    companyId: string,
    bounds: { start: Date; end: Date },
  ): Promise<number> {
    let total = 0;
    if (this.rideFinancials) {
      try {
        const rows: any[] = await this.rideFinancials
          .find({
            companyId,
            completedAt: { $gte: bounds.start, $lt: bounds.end },
          })
          .lean();
        for (const row of Array.isArray(rows) ? rows : []) {
          total += Math.max(0, Math.round(Number(row?.commissionPaise) || 0));
        }
      } catch {
        /* best-effort commission aggregation */
      }
    }
    if (this.riderLedgerEntries) {
      try {
        const rows: any[] = await this.riderLedgerEntries
          .find({
            companyId,
            type: 'job_earning',
            occurredAt: { $gte: bounds.start, $lt: bounds.end },
          })
          .lean();
        for (const row of Array.isArray(rows) ? rows : []) {
          const rupees = Number(row?.snapshot?.commissionAmount);
          if (Number.isFinite(rupees) && rupees > 0) {
            total += Math.round(rupees * 100);
          }
        }
      } catch {
        /* best-effort commission aggregation */
      }
    }
    return total;
  }

  private async checkCashbackBudget(input: {
    companyId: string;
    monthKey: string;
    bounds: { start: Date; end: Date };
    program: any | null;
    amountPaise: number;
    tierCode: string;
  }): Promise<{
    allowed: boolean;
    capPaise: number;
    grantedPaise: number;
    remainingPaise: number;
    mode: 'override' | 'auto_commission_pct';
    grossCommissionPaise: number;
  }> {
    const overrideRaw = Number(input.program?.monthlyCashbackBudgetCapPaise);
    const hasOverride = Number.isFinite(overrideRaw) && overrideRaw > 0;
    const grossCommissionPaise = hasOverride
      ? 0
      : await this.computeGrossMonthlyCommissionPaise(input.companyId, input.bounds);
    const resolved = resolveMonthlyCashbackBudgetCap({
      overrideCapPaise: hasOverride ? overrideRaw : 0,
      grossCommissionPaise,
    });
    const monthGrants: any[] = await this.grants
      .find({ companyId: input.companyId, monthKey: input.monthKey })
      .lean();
    const summary = summarizeRewardBudget({
      monthKey: input.monthKey,
      capPaise: resolved.capPaise,
      rewardType: 'cashback_paise',
      grants: (Array.isArray(monthGrants) ? monthGrants : []).map((row) => ({
        status: row?.status,
        rewardType: row?.rewardType,
        rewardValuePaise: row?.rewardValuePaise,
        periodKey: row?.periodKey,
        monthKey: row?.monthKey,
      })),
    });
    const check = canGrantWithinBudget({
      capPaise: resolved.capPaise,
      grantedPaise: summary.grantedPaise,
      amountPaise: input.amountPaise,
    });
    if (!check.allowed) {
      this.deliveryMetrics?.inc('rewards_grants_capped_total', {
        type: 'cashback_paise',
        rule: input.tierCode,
      });
      await this.writeAudit({
        companyId: input.companyId,
        actorId: 'customer_cashback_engine',
        action: 'delivery.customerCashback.capped',
        entity: 'delivery.customerCashbackWallet',
        entityId: `${input.monthKey}:${input.tierCode}`,
        after: {
          monthKey: input.monthKey,
          tierCode: input.tierCode,
          requestedPaise: input.amountPaise,
          grantedPaise: check.grantedPaise,
          capPaise: check.capPaise,
          mode: resolved.mode,
          grossCommissionPaise,
        },
      });
    }
    return {
      allowed: check.allowed,
      capPaise: check.capPaise,
      grantedPaise: check.grantedPaise,
      remainingPaise: check.remainingPaise,
      mode: resolved.mode,
      grossCommissionPaise,
    };
  }

  private async ensureWalletForResolution(input: {
    companyId: string;
    customerId: string;
    monthKey: string;
    bounds: { start: Date; end: Date };
    resolution: CustomerCashbackForRidesResolution;
    tier: CustomerCashbackTier;
    program: any | null;
    now: Date;
  }): Promise<any> {
    const { companyId, customerId, monthKey, bounds, tier, program, now } = input;
    const existing: any = plain(
      await this.wallets
        .findOne({ companyId, customerId, monthKey })
        .lean(),
    );
    if (existing) {
      const status = String(existing.status ?? '');
      if (status === 'settled' || status === 'expired') return existing;
      if (Number(existing.totalCashbackPaise) === Number(tier.rewardValuePaise)) {
        if (!existing.grantId) {
          const budget = await this.checkCashbackBudget({
            companyId,
            monthKey,
            bounds,
            program,
            amountPaise: Math.max(0, Math.floor(Number(tier.rewardValuePaise) || 0)),
            tierCode: tier.code,
          });
          if (!budget.allowed) return existing;
          const grant = await this.ensureCustomerGrant({
            companyId,
            customerId,
            monthKey,
            tier,
            program,
            walletId: String(existing.walletId),
            now,
          });
          await this.wallets.updateOne(
            { companyId, walletId: existing.walletId },
            { $set: { grantId: String(grant.grantId), updatedAt: now } },
          );
          return { ...existing, grantId: String(grant.grantId) };
        }
        return existing;
      }
      const redemptions = normalizeCashbackRedemptions(existing.redemptions);
      const activeEntries = redemptions.filter(
        (entry) => entry.status === 'reserved' || entry.status === 'redeemed',
      );
      const maxRides = Math.max(1, Math.floor(Number(tier.maxRides) || 5));
      const newTotal = Math.max(0, Math.floor(Number(tier.rewardValuePaise) || 0));
      const budgetDelta = Math.max(
        0,
        newTotal - Math.max(0, Math.floor(Number(existing.totalCashbackPaise) || 0)),
      );
      if (budgetDelta > 0) {
        const budget = await this.checkCashbackBudget({
          companyId,
          monthKey,
          bounds,
          program,
          amountPaise: budgetDelta,
          tierCode: tier.code,
        });
        if (!budget.allowed) return existing;
      }
      const reservedAndUsed = activeEntries.reduce((sum, entry) => sum + entry.amountPaise, 0);
      const remainingSlots = Math.max(0, maxRides - activeEntries.length);
      const remainingAmount = Math.max(0, newTotal - reservedAndUsed);
      const futureInstallments = buildCashbackInstallments(remainingAmount, remainingSlots);
      const installments = [...activeEntries.map((entry) => entry.amountPaise), ...futureInstallments];
      const recomputed = recomputeCashbackWalletState({
        status: existing.status,
        totalCashbackPaise: newTotal,
        installmentsPaise: installments,
        redemptions,
        settledPaise: existing.settledPaise,
      });
      const updated: any = await this.wallets.findOneAndUpdate(
        { companyId, walletId: existing.walletId, version: Number(existing.version ?? 0) },
        {
          $set: {
            tierCode: tier.code,
            ...(tier.ruleId ? { sourceRuleId: tier.ruleId } : {}),
            passActive: input.resolution.passActive === true,
            maxRides,
            totalCashbackPaise: newTotal,
            installmentsPaise: installments,
            usedPaise: recomputed.usedPaise,
            ridesRemaining: recomputed.ridesRemaining,
            status: recomputed.status,
            updatedAt: now,
          },
          $inc: { version: 1 },
        },
        { new: true },
      );
      const fresh = plain(updated) ?? existing;
      const grant = await this.ensureCustomerGrant({
        companyId,
        customerId,
        monthKey,
        tier,
        program,
        walletId: String(fresh.walletId),
        now,
      });
      if (!fresh.grantId) {
        await this.wallets.updateOne(
          { companyId, walletId: fresh.walletId },
          { $set: { grantId: String(grant.grantId) } },
        );
        fresh.grantId = String(grant.grantId);
      }
      return fresh;
    }

    const maxRides = Math.max(1, Math.floor(Number(tier.maxRides) || 5));
    const total = Math.max(0, Math.floor(Number(tier.rewardValuePaise) || 0));
    const budget = await this.checkCashbackBudget({
      companyId,
      monthKey,
      bounds,
      program,
      amountPaise: total,
      tierCode: tier.code,
    });
    if (!budget.allowed) return null;
    const installments = buildCashbackInstallmentsForTier(tier);
    const walletId = buildCustomerCashbackWalletId(companyId, customerId, monthKey);
    const grant = await this.ensureCustomerGrant({
      companyId,
      customerId,
      monthKey,
      tier,
      program,
      walletId,
      now,
    });
    const doc: Record<string, any> = {
      walletId,
      companyId,
      customerId,
      monthKey,
      sourceRuleId: tier.ruleId ?? `cashback_${tier.code.toLowerCase()}`,
      tierCode: tier.code,
      grantId: String(grant.grantId),
      passActive: input.resolution.passActive === true,
      maxRides,
      totalCashbackPaise: total,
      installmentsPaise: installments,
      ridesRemaining: maxRides,
      usedPaise: 0,
      settledPaise: 0,
      redemptions: [],
      status: 'active',
      unlockedAt: now,
      expiresAt: bounds.end,
      version: 0,
      createdAt: now,
      updatedAt: now,
    };
    try {
      const created = plain(await this.wallets.create(doc as any));
      await this.writeAudit({
        companyId,
        actorId: 'customer_cashback_engine',
        action: 'delivery.customerCashback.unlocked',
        entity: 'delivery.customerCashbackWallet',
        entityId: walletId,
        after: {
          walletId,
          customerId,
          monthKey,
          tierCode: tier.code,
          passActive: input.resolution.passActive === true,
          totalCashbackPaise: total,
          installmentsPaise: installments,
          maxRides,
          grantId: String(grant.grantId),
          status: 'active',
        },
      });
      this.deliveryMetrics?.inc('rewards_cashback_wallets_unlocked_total', { tier: tier.code });
      const unlockPayload = {
        walletId,
        monthKey,
        tierCode: tier.code,
        title: tier.title,
        passActive: input.resolution.passActive === true,
        totalCashbackPaise: total,
        installmentsPaise: installments,
        maxRides,
        deepLink: 'wheelhouse://rewards',
        asOf: now.toISOString(),
      };
      try {
        await this.rewardsRealtime?.publishCustomer(
          companyId,
          customerId,
          'savings.unlocked',
          unlockPayload,
          now,
        );
        await this.rewardsRealtime?.publishCustomer(
          companyId,
          customerId,
          'savings.progress',
          unlockPayload,
          now,
        );
      } catch {
        /* realtime hints are best-effort */
      }
      if (this.rewardsPush) {
        try {
          await this.rewardsPush.sendToCustomer({
            companyId,
            customerId,
            event: 'savings.unlocked',
            notificationId: `savings_unlocked:${walletId}`,
            title: `Cashback unlocked: Rs ${Math.round(total / 100)}`,
            body: `${tier.title} for ${monthKey}. Applied automatically on rides 11–15.`,
            deepLink: 'wheelhouse://rewards',
            data: {
              walletId,
              monthKey,
              tierCode: tier.code,
              totalCashbackPaise: total,
              deepLink: 'wheelhouse://rewards',
            },
          });
        } catch (error: any) {
          this.logger.warn(`cashback unlock push failed: ${error?.message || error}`);
        }
      }
      return created;
    } catch (error) {
      if (isDuplicateKey(error)) {
        const raced: any = plain(
          await this.wallets.findOne({ companyId, customerId, monthKey }).lean(),
        );
        if (raced) return raced;
      }
      throw error;
    }
  }

  private async evaluateMonthState(input: {
    companyId: string;
    customerId: string;
    now: Date;
    persist?: boolean;
  }): Promise<{
    program: any | null;
    programActive: boolean;
    tiers: CustomerCashbackTier[];
    resolution: CustomerCashbackForRidesResolution;
    facts: CustomerCashbackRideFact[];
    bounds: { periodKey: string; start: Date; end: Date };
    wallet: any | null;
    passActiveNow: boolean;
    settleRemainderAtMonthEnd: boolean;
  }> {
    const { companyId, customerId, now } = input;
    const bounds = monthBoundsFor(now);
    const config = await this.loadProgramConfig(companyId, now);
    const facts = await this.getMonthlyRideFacts({ companyId, customerId, bounds });
    const resolution = resolveCustomerCashbackForRides({ tiers: config.tiers, rides: facts });
    const eligibleTierMinRides = Math.max(
      1,
      Math.floor(Number(resolution.eligibleTier?.minRides ?? 10) || 10),
    );
    let wallet: any = plain(
      await this.wallets.findOne({ companyId, customerId, monthKey: bounds.periodKey }).lean(),
    );
    if (
      input.persist !== false &&
      config.programActive &&
      resolution.eligibleTier &&
      facts.length >= eligibleTierMinRides &&
      !(isCustomerDiscountEnabled() && isLegacyCashbackReadOnly())
    ) {
      wallet = await this.ensureWalletForResolution({
        companyId,
        customerId,
        monthKey: bounds.periodKey,
        bounds,
        resolution,
        tier: resolution.eligibleTier,
        program: config.program,
        now,
      });
    }
    const passActiveNow = await this.isPassActiveAt(companyId, customerId, now);
    return {
      program: config.program,
      programActive: config.programActive,
      tiers: config.tiers,
      resolution,
      facts,
      bounds,
      wallet,
      passActiveNow,
      settleRemainderAtMonthEnd: config.settleRemainderAtMonthEnd,
    };
  }

  private buildSavingsLine(input: {
    wallet: any;
    amountPaise: number;
    installmentIndex?: number;
  }): RideSavingsLineDto {
    const active = activeCashbackRedemptions(normalizeCashbackRedemptions(input.wallet?.redemptions));
    return {
      code: 'MONTHLY_CASHBACK',
      label: `Monthly cashback installment (${String(input.wallet?.monthKey ?? '')})`,
      amountPaise: input.amountPaise,
      source: 'customer_cashback_wallet',
      walletId: String(input.wallet?.walletId ?? ''),
      monthKey: String(input.wallet?.monthKey ?? ''),
      ...(input.installmentIndex !== undefined
        ? { installmentIndex: input.installmentIndex }
        : active.length
          ? { installmentIndex: active.length }
          : {}),
    };
  }

  private buildApplicationFromWallet(
    wallet: any,
    farePaise: number,
    overrides: { replayed?: boolean } = {},
  ): CashbackApplicationResult {
    const installment = nextCashbackInstallmentPaise(wallet);
    const amount = Math.min(installment, Math.max(0, Math.floor(Number(farePaise) || 0)));
    if (!wallet || amount <= 0) {
      return { cashbackAppliedPaise: 0, savingsLines: [] };
    }
    const active = activeCashbackRedemptions(normalizeCashbackRedemptions(wallet.redemptions));
    const line = this.buildSavingsLine({
      wallet,
      amountPaise: amount,
      installmentIndex: active.length,
    });
    return {
      cashbackAppliedPaise: amount,
      savingsLines: [line],
      walletId: String(wallet.walletId),
      monthKey: String(wallet.monthKey),
      installmentIndex: active.length,
      ...(overrides.replayed ? { replayed: true } : {}),
    };
  }

  /** Read-only (but idempotently unlocking) quote preview of the next installment. */
  async previewForRide(input: {
    companyId: string;
    customerId: string;
    farePaise: number;
    now?: Date;
  }): Promise<CashbackApplicationResult> {
    const companyId = clean(input.companyId);
    const customerId = clean(input.customerId);
    if (!companyId || !customerId) return { cashbackAppliedPaise: 0, savingsLines: [] };
    if (isCustomerDiscountEnabled() && isLegacyCashbackReadOnly()) {
      return { cashbackAppliedPaise: 0, savingsLines: [] };
    }
    const now = asDate(input.now) ?? new Date();
    const state = await this.evaluateMonthState({ companyId, customerId, now, persist: true });
    const minRides = Math.max(
      1,
      Math.floor(Number(state.resolution.eligibleTier?.minRides ?? 10) || 10),
    );
    if (!state.wallet || state.facts.length < minRides) {
      return { cashbackAppliedPaise: 0, savingsLines: [] };
    }
    return this.buildApplicationFromWallet(state.wallet, input.farePaise);
  }

  /** Reserve the next installment for a newly booked ride (idempotent by rideId). */
  async reserveForRide(input: {
    companyId: string;
    customerId: string;
    rideId: string;
    farePaise: number;
    now?: Date;
  }): Promise<CashbackApplicationResult> {
    const companyId = clean(input.companyId);
    const customerId = clean(input.customerId);
    const rideId = clean(input.rideId);
    if (!companyId || !customerId || !rideId) {
      return { cashbackAppliedPaise: 0, savingsLines: [] };
    }
    if (isCustomerDiscountEnabled() && isLegacyCashbackReadOnly()) {
      return { cashbackAppliedPaise: 0, savingsLines: [] };
    }
    const now = asDate(input.now) ?? new Date();
    const state = await this.evaluateMonthState({ companyId, customerId, now, persist: true });
    const minRides = Math.max(
      1,
      Math.floor(Number(state.resolution.eligibleTier?.minRides ?? 10) || 10),
    );
    if (!state.wallet || state.facts.length < minRides) {
      return { cashbackAppliedPaise: 0, savingsLines: [] };
    }
    let wallet = state.wallet;
    if (!wallet) return { cashbackAppliedPaise: 0, savingsLines: [] };
    const existingEntry = normalizeCashbackRedemptions(wallet.redemptions).find(
      (entry) => entry.rideId === rideId,
    );
    if (existingEntry) {
      if (existingEntry.status === 'reversed') {
        return { cashbackAppliedPaise: 0, savingsLines: [] };
      }
      return this.buildApplicationFromWallet(wallet, input.farePaise, { replayed: true });
    }
    const amount = Math.min(
      nextCashbackInstallmentPaise(wallet),
      Math.max(0, Math.floor(Number(input.farePaise) || 0)),
    );
    if (amount <= 0) return { cashbackAppliedPaise: 0, savingsLines: [] };

    for (let attempt = 0; attempt < 5; attempt += 1) {
      const fresh: any = plain(
        await this.wallets
          .findOne({ companyId, customerId, walletId: String(wallet.walletId) })
          .lean(),
      );
      if (!fresh || String(fresh.status) !== 'active') {
        return { cashbackAppliedPaise: 0, savingsLines: [] };
      }
      const currentRedemptions = normalizeCashbackRedemptions(fresh.redemptions);
      const existing = currentRedemptions.find((entry) => entry.rideId === rideId);
      if (existing) {
        if (existing.status === 'reversed') {
          return { cashbackAppliedPaise: 0, savingsLines: [] };
        }
        return this.buildApplicationFromWallet(fresh, input.farePaise, { replayed: true });
      }
      const nextAmount = Math.min(
        nextCashbackInstallmentPaise(fresh),
        Math.max(0, Math.floor(Number(input.farePaise) || 0)),
      );
      if (nextAmount <= 0) return { cashbackAppliedPaise: 0, savingsLines: [] };
      const redemptions: CustomerCashbackRedemption[] = [
        ...currentRedemptions,
        { rideId, amountPaise: nextAmount, status: 'reserved', reservedAt: now },
      ];
      const recomputed = recomputeCashbackWalletState({
        status: fresh.status,
        totalCashbackPaise: fresh.totalCashbackPaise,
        installmentsPaise: fresh.installmentsPaise,
        redemptions,
        settledPaise: fresh.settledPaise,
      });
      const updated: any = await this.wallets.findOneAndUpdate(
        {
          companyId,
          customerId,
          walletId: String(fresh.walletId),
          version: Number(fresh.version ?? 0),
        },
        {
          $set: {
            redemptions,
            usedPaise: recomputed.usedPaise,
            ridesRemaining: recomputed.ridesRemaining,
            status: recomputed.status,
            updatedAt: now,
          },
          $inc: { version: 1 },
        },
        { new: true },
      );
      if (!updated) continue;
      const out = plain(updated);
      const activeCount = activeCashbackRedemptions(redemptions).length;
      const line = this.buildSavingsLine({
        wallet: out,
        amountPaise: nextAmount,
        installmentIndex: activeCount - 1,
      });
      await this.writeAudit({
        companyId,
        actorId: customerId,
        action: 'delivery.customerCashback.reserved',
        entity: 'delivery.customerCashbackWallet',
        entityId: String(out.walletId),
        after: {
          walletId: String(out.walletId),
          customerId,
          rideId,
          amountPaise: nextAmount,
          installmentIndex: activeCount - 1,
          monthKey: String(out.monthKey),
          ridesRemaining: out.ridesRemaining,
          status: out.status,
        },
      });
      try {
        await this.rewardsRealtime?.publishCustomer(
          companyId,
          customerId,
          'savings.cashback_applied',
          {
            walletId: String(out.walletId),
            monthKey: String(out.monthKey),
            rideId,
            amountPaise: nextAmount,
            installmentIndex: activeCount - 1,
            ridesRemaining: out.ridesRemaining,
            nextInstallmentPaise: nextCashbackInstallmentPaise(out),
            savingsLines: [line],
            asOf: now.toISOString(),
          },
          now,
        );
      } catch {
        /* realtime hints are best-effort */
      }
      return {
        cashbackAppliedPaise: nextAmount,
        savingsLines: [line],
        walletId: String(out.walletId),
        monthKey: String(out.monthKey),
        installmentIndex: activeCount - 1,
      };
    }
    return { cashbackAppliedPaise: 0, savingsLines: [] };
  }

  private async findWalletForRide(
    companyId: string,
    customerId: string,
    rideId: string,
  ): Promise<any | null> {
    const rows: any[] = await this.wallets.find({ companyId, customerId }).lean();
    for (const row of Array.isArray(rows) ? rows : []) {
      const entries = normalizeCashbackRedemptions(row.redemptions);
      if (entries.some((entry) => entry.rideId === rideId)) return row;
    }
    return null;
  }

  /** Redeem a reserved installment on ride completion. Idempotent by rideId. */
  async redeemForRide(input: {
    companyId: string;
    customerId: string;
    rideId: string;
    now?: Date;
  }): Promise<CashbackReversalResult> {
    const companyId = clean(input.companyId);
    const customerId = clean(input.customerId);
    const rideId = clean(input.rideId);
    if (!companyId || !customerId || !rideId) return { reversed: false };
    const now = asDate(input.now) ?? new Date();
    const found = await this.findWalletForRide(companyId, customerId, rideId);
    if (!found) return { reversed: false };
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const fresh: any = plain(
        await this.wallets
          .findOne({ companyId, customerId, walletId: String(found.walletId) })
          .lean(),
      );
      if (!fresh) return { reversed: false };
      const entries = normalizeCashbackRedemptions(fresh.redemptions);
      const target = entries.find((entry) => entry.rideId === rideId);
      if (!target) return { reversed: false };
      if (target.status === 'redeemed') {
        return {
          reversed: false,
          walletId: String(fresh.walletId),
          amountPaise: target.amountPaise,
          replayed: true,
        };
      }
      if (target.status === 'reversed') {
        return { reversed: false, walletId: String(fresh.walletId) };
      }
      const redemptions = entries.map((entry) =>
        entry.rideId === rideId
          ? { ...entry, status: 'redeemed' as const, redeemedAt: now }
          : entry,
      );
      const recomputed = recomputeCashbackWalletState({
        status: fresh.status,
        totalCashbackPaise: fresh.totalCashbackPaise,
        installmentsPaise: fresh.installmentsPaise,
        redemptions,
        settledPaise: fresh.settledPaise,
      });
      const updated: any = await this.wallets.findOneAndUpdate(
        {
          companyId,
          customerId,
          walletId: String(fresh.walletId),
          version: Number(fresh.version ?? 0),
        },
        {
          $set: {
            redemptions,
            usedPaise: recomputed.usedPaise,
            ridesRemaining: recomputed.ridesRemaining,
            status: recomputed.status,
            updatedAt: now,
          },
          $inc: { version: 1 },
        },
        { new: true },
      );
      if (!updated) continue;
      const out = plain(updated);
      await this.syncGrantStatus(out, now);
      await this.writeAudit({
        companyId,
        actorId: customerId,
        action: 'delivery.customerCashback.redeemed',
        entity: 'delivery.customerCashbackWallet',
        entityId: String(out.walletId),
        after: {
          walletId: String(out.walletId),
          customerId,
          rideId,
          amountPaise: target.amountPaise,
          usedPaise: out.usedPaise,
          ridesRemaining: out.ridesRemaining,
          status: out.status,
        },
      });
      this.deliveryMetrics?.inc('rewards_cashback_redeemed_total');
      try {
        await this.rewardsRealtime?.publishCustomer(
          companyId,
          customerId,
          'savings.progress',
          {
            walletId: String(out.walletId),
            monthKey: String(out.monthKey),
            rideId,
            amountPaise: target.amountPaise,
            usedPaise: out.usedPaise,
            settledPaise: out.settledPaise,
            ridesRemaining: out.ridesRemaining,
            status: out.status,
            nextInstallmentPaise: nextCashbackInstallmentPaise(out),
            asOf: now.toISOString(),
          },
          now,
        );
      } catch {
        /* realtime hints are best-effort */
      }
      return {
        reversed: false,
        walletId: String(out.walletId),
        amountPaise: target.amountPaise,
      };
    }
    return { reversed: false };
  }

  /** Completion hook: redeem any reservation, then unlock/update the month wallet. */
  async handleRideCompleted(input: {
    companyId: string;
    customerId?: string;
    rideId: string;
    completedAt?: Date;
    now?: Date;
  }): Promise<void> {
    const companyId = clean(input.companyId);
    const customerId = clean(input.customerId);
    if (!companyId || !customerId || !clean(input.rideId)) return;
    const now = asDate(input.now) ?? new Date();
    const completedAt = asDate(input.completedAt) ?? now;
    await this.redeemForRide({
      companyId,
      customerId,
      rideId: clean(input.rideId),
      now,
    });
    const state = await this.evaluateMonthState({
      companyId,
      customerId,
      now: completedAt,
      persist: true,
    });
    if (state.wallet) {
      try {
        await this.rewardsRealtime?.publishCustomer(
          companyId,
          customerId,
          'savings.progress',
          {
            walletId: String(state.wallet.walletId),
            monthKey: String(state.wallet.monthKey),
            ridesCount: state.resolution.totalRideCount,
            valueRideCount: state.resolution.totalValueRideCount,
            currentTierCode: state.resolution.eligibleTier?.code,
            usedPaise: state.wallet.usedPaise,
            settledPaise: state.wallet.settledPaise,
            ridesRemaining: state.wallet.ridesRemaining,
            status: state.wallet.status,
            nextInstallmentPaise: nextCashbackInstallmentPaise(state.wallet),
            asOf: now.toISOString(),
          },
          now,
        );
      } catch {
        /* realtime hints are best-effort */
      }
    }
  }

  /** Release a booking reservation or reverse a redeemed installment on cancel/refund. */
  async reverseRideCashback(input: {
    companyId: string;
    customerId?: string;
    rideId: string;
    reason?: string;
    now?: Date;
  }): Promise<CashbackReversalResult> {
    const companyId = clean(input.companyId);
    const customerId = clean(input.customerId);
    const rideId = clean(input.rideId);
    if (!companyId || !customerId || !rideId) return { reversed: false };
    const now = asDate(input.now) ?? new Date();
    const found = await this.findWalletForRide(companyId, customerId, rideId);
    if (!found) return { reversed: false };
    let result: CashbackReversalResult = { reversed: false };
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const fresh: any = plain(
        await this.wallets
          .findOne({ companyId, customerId, walletId: String(found.walletId) })
          .lean(),
      );
      if (!fresh) return result;
      const entries = normalizeCashbackRedemptions(fresh.redemptions);
      const target = entries.find((entry) => entry.rideId === rideId);
      if (!target) return result;
      if (target.status === 'reversed') {
        return {
          reversed: false,
          walletId: String(fresh.walletId),
          amountPaise: target.amountPaise,
          replayed: true,
        };
      }
      const redemptions = entries.map((entry) =>
        entry.rideId === rideId
          ? {
              ...entry,
              status: 'reversed' as const,
              reversedAt: now,
              reversedReason: clean(input.reason) || 'ride_cancelled_or_refunded',
            }
          : entry,
      );
      const total = Math.max(0, Math.floor(Number(fresh.totalCashbackPaise) || 0));
      const usedPaise = redemptions
        .filter((entry) => entry.status === 'redeemed')
        .reduce((sum, entry) => sum + entry.amountPaise, 0);
      const installments = Array.isArray(fresh.installmentsPaise)
        ? fresh.installmentsPaise.map((value: unknown) => nonNegInt(value))
        : [];
      const activeCount = activeCashbackRedemptions(redemptions).length;
      let status = String(fresh.status ?? 'active');
      let settledPaise = Math.max(0, Number(fresh.settledPaise) || 0);
      if (status === 'settled') {
        settledPaise = Math.max(0, total - usedPaise);
      }
      const terminal = status === 'settled' || status === 'expired';
      const ridesRemaining = terminal ? 0 : Math.max(0, installments.length - activeCount);
      if (!terminal) {
        status = installments.length > 0 && activeCount >= installments.length ? 'exhausted' : 'active';
      }
      const updated: any = await this.wallets.findOneAndUpdate(
        {
          companyId,
          customerId,
          walletId: String(fresh.walletId),
          version: Number(fresh.version ?? 0),
        },
        {
          $set: {
            redemptions,
            usedPaise,
            settledPaise,
            ridesRemaining,
            status,
            updatedAt: now,
          },
          $inc: { version: 1 },
        },
        { new: true },
      );
      if (!updated) continue;
      const out = plain(updated);
      result = {
        reversed: true,
        walletId: String(out.walletId),
        amountPaise: target.amountPaise,
      };
      // Re-evaluate the wallet's month: a refunded ride may reduce the tier or
      // remove eligibility; a cancellation just frees the installment again.
      const bounds = monthBoundsForKey(String(out.monthKey));
      const config = await this.loadProgramConfig(companyId, now);
      const facts = await this.getMonthlyRideFacts({ companyId, customerId, bounds });
      const resolution = resolveCustomerCashbackForRides({ tiers: config.tiers, rides: facts });
      if (config.programActive && resolution.eligibleTier && !terminal) {
        const synced = await this.ensureWalletForResolution({
          companyId,
          customerId,
          monthKey: String(out.monthKey),
          bounds,
          resolution,
          tier: resolution.eligibleTier,
          program: config.program,
          now,
        });
        await this.syncGrantStatus(synced ?? out, now);
      } else if (config.programActive && !resolution.eligibleTier && !terminal) {
        await this.wallets.updateOne(
          { companyId, walletId: out.walletId },
          {
            $set: {
              status: 'expired',
              ridesRemaining: 0,
              note: 'Eligibility lost after ride cancellation/refund',
              updatedAt: now,
            },
            $inc: { version: 1 },
          },
        );
        await this.syncGrantStatus({ ...out, status: 'expired' }, now);
      } else {
        await this.syncGrantStatus(out, now);
      }
      await this.writeAudit({
        companyId,
        actorId: customerId,
        action: 'delivery.customerCashback.reversed',
        entity: 'delivery.customerCashbackWallet',
        entityId: String(out.walletId),
        after: {
          walletId: String(out.walletId),
          customerId,
          rideId,
          amountPaise: target.amountPaise,
          previousStatus: target.status,
          reason: clean(input.reason) || 'ride_cancelled_or_refunded',
        },
      });
      try {
        await this.rewardsRealtime?.publishCustomer(
          companyId,
          customerId,
          'savings.progress',
          {
            walletId: String(out.walletId),
            monthKey: String(out.monthKey),
            rideId,
            amountPaise: target.amountPaise,
            usedPaise: out.usedPaise,
            settledPaise: out.settledPaise,
            ridesRemaining: out.ridesRemaining,
            status: out.status,
            nextInstallmentPaise: nextCashbackInstallmentPaise(out),
            asOf: now.toISOString(),
          },
          now,
        );
      } catch {
        /* realtime hints are best-effort */
      }
      return result;
    }
    return result;
  }

  private buildWalletDto(wallet: any): RideCustomerCashbackWalletDto {
    const redemptions = normalizeCashbackRedemptions(wallet.redemptions);
    const installments = Array.isArray(wallet.installmentsPaise)
      ? wallet.installmentsPaise.map((value: unknown) => nonNegInt(value))
      : [];
    const active = activeCashbackRedemptions(redemptions);
    return {
      walletId: String(wallet.walletId ?? ''),
      companyId: String(wallet.companyId ?? ''),
      customerId: String(wallet.customerId ?? ''),
      monthKey: String(wallet.monthKey ?? ''),
      ...(wallet.sourceRuleId ? { sourceRuleId: String(wallet.sourceRuleId) } : {}),
      ...(wallet.tierCode ? { tierCode: String(wallet.tierCode) } : {}),
      ...(wallet.grantId ? { grantId: String(wallet.grantId) } : {}),
      passActive: wallet.passActive === true,
      maxRides: Math.max(1, Math.floor(Number(wallet.maxRides) || installments.length || 5)),
      totalCashbackPaise: Math.max(0, Math.floor(Number(wallet.totalCashbackPaise) || 0)),
      installmentsPaise: installments,
      ridesRemaining: Math.max(0, Math.floor(Number(wallet.ridesRemaining) || 0)),
      usedPaise: Math.max(0, Math.floor(Number(wallet.usedPaise) || 0)),
      settledPaise: Math.max(0, Math.floor(Number(wallet.settledPaise) || 0)),
      status: String(wallet.status ?? 'active'),
      ...(iso(wallet.unlockedAt ?? wallet.createdAt)
        ? { unlockedAt: iso(wallet.unlockedAt ?? wallet.createdAt) }
        : {}),
      ...(iso(wallet.expiresAt) ? { expiresAt: iso(wallet.expiresAt) } : {}),
      ...(iso(wallet.settledAt) ? { settledAt: iso(wallet.settledAt) } : {}),
      ...(wallet.note ? { note: String(wallet.note) } : {}),
      installmentsUsed: active.length,
      nextInstallmentPaise: nextCashbackInstallmentPaise(wallet),
      redemptions: redemptions.map((entry) => ({
        rideId: entry.rideId,
        amountPaise: entry.amountPaise,
        status: entry.status,
        ...(iso(entry.reservedAt) ? { reservedAt: iso(entry.reservedAt) } : {}),
        ...(iso(entry.redeemedAt) ? { redeemedAt: iso(entry.redeemedAt) } : {}),
        ...(iso(entry.reversedAt) ? { reversedAt: iso(entry.reversedAt) } : {}),
        ...(entry.reversedReason ? { reversedReason: entry.reversedReason } : {}),
      })),
      version: Math.max(0, Math.floor(Number(wallet.version) || 0)),
    };
  }

  private buildTierDto(
    tier: CustomerCashbackTier,
    resolution: CustomerCashbackForRidesResolution,
    eligibleTier: CustomerCashbackTier | null,
  ): RideCustomerCashbackTierDto {
    const progress = resolution.tierProgress?.[tier.code];
    return {
      code: tier.code,
      title: tier.title,
      ...(tier.description ? { description: tier.description } : {}),
      requiresPass: tier.requiresPass === true,
      minRideFarePaise: Math.max(0, Math.floor(Number(tier.minRideFarePaise) || 0)),
      minRides: Math.max(1, Math.floor(Number(tier.minRides) || 1)),
      rewardValuePaise: Math.max(0, Math.floor(Number(tier.rewardValuePaise) || 0)),
      maxRides: Math.max(1, Math.floor(Number(tier.maxRides) || 5)),
      eligible: progress?.eligible === true,
      current: Boolean(eligibleTier && eligibleTier.code === tier.code),
      qualifyingRides: progress?.qualifyingRides ?? 0,
      ridesNeeded: progress?.ridesNeeded ?? Math.max(0, Math.floor(Number(tier.minRides) || 1)),
    };
  }

  /** Settle/expire elapsed wallets (month-end guarantee) and sync grant statuses. */
  async settleElapsedWallets(input: {
    now?: Date;
    companyId?: string;
    customerId?: string;
  } = {}): Promise<{ settledWallets: number; expiredWallets: number }> {
    const now = asDate(input.now) ?? new Date();
    const currentMonthKey = monthBoundsFor(now).periodKey;
    const filter: Record<string, any> = { status: { $in: ['active', 'exhausted'] } };
    if (input.companyId) filter.companyId = clean(input.companyId);
    if (input.customerId) filter.customerId = clean(input.customerId);
    const rows: any[] = await this.wallets.find(filter).lean();
    let settledWallets = 0;
    let expiredWallets = 0;
    const configCache = new Map<string, boolean>();
    for (const wallet of Array.isArray(rows) ? rows : []) {
      const monthKey = String(wallet.monthKey ?? '');
      const expiresAt = asDate(wallet.expiresAt);
      const elapsed =
        monthKey < currentMonthKey ||
        (expiresAt !== undefined && expiresAt.getTime() <= now.getTime());
      if (!elapsed) continue;
      const companyId = String(wallet.companyId);
      let settleRemainder = configCache.get(companyId);
      if (settleRemainder === undefined) {
        const config = await this.loadProgramConfig(companyId, now);
        settleRemainder = config.settleRemainderAtMonthEnd;
        configCache.set(companyId, settleRemainder);
      }
      const settled = settleCashbackWalletState({
        totalCashbackPaise: wallet.totalCashbackPaise,
        installmentsPaise: wallet.installmentsPaise,
        redemptions: wallet.redemptions,
        usedPaise: wallet.usedPaise,
        settleRemainderAtMonthEnd: settleRemainder,
      });
      const updated: any = await this.wallets.findOneAndUpdate(
        {
          companyId,
          walletId: String(wallet.walletId),
          version: Number(wallet.version ?? 0),
        },
        {
          $set: {
            status: settled.status,
            settledPaise: settled.settledPaise,
            usedPaise: settled.usedPaise,
            ridesRemaining: 0,
            redemptions: settled.redemptions,
            settledAt: now,
            updatedAt: now,
          },
          $inc: { version: 1 },
        },
        { new: true },
      );
      if (!updated) continue;
      const out = plain(updated);
      await this.syncGrantStatus(out, now);
      if (settled.status === 'settled') settledWallets += 1;
      else if (settled.status === 'expired') expiredWallets += 1;
      await this.writeAudit({
        companyId,
        actorId: 'customer_cashback_engine',
        action:
          settled.status === 'settled'
            ? 'delivery.customerCashback.settled'
            : 'delivery.customerCashback.expired',
        entity: 'delivery.customerCashbackWallet',
        entityId: String(out.walletId),
        after: {
          walletId: String(out.walletId),
          customerId: String(out.customerId),
          monthKey: String(out.monthKey),
          status: settled.status,
          usedPaise: settled.usedPaise,
          settledPaise: settled.settledPaise,
          settleRemainderAtMonthEnd: settleRemainder,
        },
      });
      try {
        await this.rewardsRealtime?.publishCustomer(
          companyId,
          String(out.customerId),
          'savings.progress',
          {
            walletId: String(out.walletId),
            monthKey: String(out.monthKey),
            status: settled.status,
            usedPaise: settled.usedPaise,
            settledPaise: settled.settledPaise,
            ridesRemaining: 0,
            asOf: now.toISOString(),
          },
          now,
        );
      } catch {
        /* realtime hints are best-effort */
      }
    }
    return { settledWallets, expiredWallets };
  }

  /** Reconciler hook: month-end settlement + missed unlocks for active customers. */
  async runReconciliation(nowInput: Date = new Date()): Promise<CustomerCashbackReconciliationResult> {
    const now = asDate(nowInput) ?? new Date();
    const settled = await this.settleElapsedWallets({ now });
    const bounds = monthBoundsFor(now);
    const programs: any[] = await this.programs
      .find({ active: true, status: 'active' })
      .lean();
    let evaluatedCustomers = 0;
    for (const program of Array.isArray(programs) ? programs : []) {
      const companyId = clean(program?.companyId);
      if (!companyId) continue;
      const config = await this.loadProgramConfig(companyId, now);
      if (!config.programActive || config.tiers.length === 0) continue;
      const minRides = Math.min(
        ...config.tiers.map((tier) => Math.max(1, Math.floor(Number(tier.minRides) || 1))),
      );
      const rideRows: any[] = await this.rides
        .find({
          companyId,
          status: 'completed',
          completedAt: { $gte: bounds.start, $lt: bounds.end },
        })
        .lean();
      const counts = new Map<string, number>();
      for (const ride of Array.isArray(rideRows) ? rideRows : []) {
        const customerId = clean(ride?.customerId);
        if (!customerId) continue;
        counts.set(customerId, (counts.get(customerId) ?? 0) + 1);
      }
      for (const [customerId, count] of counts.entries()) {
        if (count < minRides) continue;
        await this.evaluateMonthState({ companyId, customerId, now, persist: true });
        evaluatedCustomers += 1;
      }
    }
    return {
      settledWallets: settled.settledWallets,
      expiredWallets: settled.expiredWallets,
      evaluatedCustomers,
      asOf: now.toISOString(),
    };
  }

  async getSnapshot(
    customer: RideCustomerPrincipal,
    nowInput: Date = new Date(),
  ): Promise<RideCustomerRewardsDto> {
    const { companyId, customerId } = this.identity(customer);
    const now = asDate(nowInput) ?? new Date();
    await this.settleElapsedWallets({ companyId, customerId, now });
    const state = await this.evaluateMonthState({ companyId, customerId, now, persist: true });
    const eligibleTier = state.resolution.eligibleTier;
    const nextTier = state.resolution.nextTier;
    const tiers = state.tiers.map((tier) =>
      this.buildTierDto(tier, state.resolution, eligibleTier),
    );
    const wallets: any[] = await this.wallets.find({ companyId, customerId }).lean();
    const walletDtos = (Array.isArray(wallets) ? wallets : [])
      .slice()
      .sort((a, b) => String(b.monthKey ?? '').localeCompare(String(a.monthKey ?? '')))
      .map((wallet) => this.buildWalletDto(wallet));
    const usedTotalPaise = walletDtos.reduce((sum, wallet) => sum + wallet.usedPaise, 0);
    const settledTotalPaise = walletDtos.reduce((sum, wallet) => sum + wallet.settledPaise, 0);
    const earnedTotalPaise = walletDtos.reduce((sum, wallet) => sum + wallet.totalCashbackPaise, 0);
    const wallet = state.wallet ? this.buildWalletDto(state.wallet) : undefined;
    const nextRideCashbackPaise = state.wallet ? nextCashbackInstallmentPaise(state.wallet) : 0;
    return {
      companyId,
      customerId,
      asOf: now.toISOString(),
      timezone: 'Asia/Kolkata',
      monthKey: state.bounds.periodKey,
      monthStart: state.bounds.start.toISOString(),
      monthEnd: state.bounds.end.toISOString(),
      passActive: state.passActiveNow,
      ridesCount: state.resolution.totalRideCount,
      valueRideCount: state.resolution.totalValueRideCount,
      passRideCount: state.resolution.passRideCount,
      passValueRideCount: state.resolution.passValueRideCount,
      ...(eligibleTier
        ? { currentTier: this.buildTierDto(eligibleTier, state.resolution, eligibleTier) }
        : {}),
      ...(nextTier ? { nextTier: this.buildTierDto(nextTier, state.resolution, eligibleTier) } : {}),
      tiers,
      totalPotentialCashbackPaise: state.resolution.totalCashbackPaise,
      nextRideCashbackPaise,
      ...(wallet ? { wallet } : {}),
      earnedTotalPaise,
      usedTotalPaise,
      settledTotalPaise,
      savedTotalPaise: usedTotalPaise + settledTotalPaise,
      generatedAt: now.toISOString(),
    };
  }

  async getCashbackHistory(
    customer: RideCustomerPrincipal,
    query: { page?: number | string; limit?: number | string } = {},
    nowInput: Date = new Date(),
  ): Promise<RideCustomerCashbackHistoryDto> {
    const { companyId, customerId } = this.identity(customer);
    const now = asDate(nowInput) ?? new Date();
    await this.settleElapsedWallets({ companyId, customerId, now });
    const page = Math.max(1, Math.floor(Number(query?.page) || 1));
    const limit = Math.min(100, Math.max(1, Math.floor(Number(query?.limit) || 20)));
    const filter = { companyId, customerId };
    const total = await this.wallets.countDocuments(filter);
    const rows: any[] = await this.wallets
      .find(filter)
      .sort({ monthKey: -1 })
      .skip((page - 1) * limit)
      .limit(limit)
      .lean();
    const allRows: any[] = await this.wallets.find(filter).lean();
    const all = (Array.isArray(allRows) ? allRows : []).map((wallet) => this.buildWalletDto(wallet));
    const usedTotalPaise = all.reduce((sum, wallet) => sum + wallet.usedPaise, 0);
    const settledTotalPaise = all.reduce((sum, wallet) => sum + wallet.settledPaise, 0);
    return {
      items: (Array.isArray(rows) ? rows : []).map((wallet) => this.buildWalletDto(wallet)),
      total: Math.max(0, Math.floor(Number(total) || 0)),
      page,
      limit,
      usedTotalPaise,
      settledTotalPaise,
      savedTotalPaise: usedTotalPaise + settledTotalPaise,
      asOf: now.toISOString(),
    };
  }
}
