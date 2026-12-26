import { ForbiddenException, Injectable, Logger, Optional } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { AuditLogService } from '../../common/audit/audit-log.service';
import { CustomerPass, type CustomerPassDocument } from '../../rides/pass/schemas/customer-pass.schema';
import { Ride, type RideDocument } from '../../rides/rides/schemas/ride.schema';
import type {
  RideCustomerDiscountEntryDto,
  RideCustomerDiscountHistoryDto,
  RideCustomerDiscountSnapshotDto,
  RideSavingsLineDto,
} from '../../rides/contracts/ride.dto';
import type { RideCustomerPrincipal } from '../../rides/security/ride-customer-auth';
import { RewardProgram, type RewardProgramDocument } from './schemas/reward-program.schema';
import {
  CustomerDiscountUsage,
  type CustomerDiscountUsageDocument,
} from './schemas/customer-discount-usage.schema';
import {
  DEFAULT_CUSTOMER_DISCOUNT_CONFIG,
  DEFAULT_CUSTOMER_DISCOUNT_MIN_TRIP_FARE_PAISE,
  customerDiscountConfigFromProgram,
  customerDiscountRuleLabel,
  normalizeCustomerDiscountConfig,
  resolveCustomerDiscount,
  type CustomerDiscountConfig,
} from './customer-discount.rules';
import {
  kwiqdoQualifyingFareFloorPaise,
  resolveKwiqdoVehicleCategory,
} from '../../rides/pricing/ride-kwiqdo.rules';
import { resolveRewardPeriodBounds } from './reward-periods.rules';
import { plain } from './reward-mappers';
import { isRewardsV3QualifyingFare } from './reward-v3.rules';
import { RewardsRealtimePublisherService } from './rewards-realtime-publisher.service';
import type { CustomerDiscountEntry } from './schemas/customer-discount-usage.schema';
import { NotificationDispatchService } from '../../push/notification-dispatch.service';
import { dispatchNotificationBestEffort } from '../../push/notification-dispatch.helper';
import {
  ReferralEvent,
  type ReferralEventDocument,
} from '../../rides/referrals/schemas/referral-event.schema';
import { computeCustomerReferralCreditBalance } from '../../rides/referrals/referral.rules';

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

function nonNegInt(value: unknown): number {
  const num = Number(value);
  if (!Number.isFinite(num) || num <= 0) return 0;
  return Math.floor(num);
}

function isDuplicateKey(error: any): boolean {
  return error?.code === 11000 || Boolean(error?.keyPattern);
}

export interface DiscountApplicationResult {
  discountAppliedPaise: number;
  savingsLines: RideSavingsLineDto[];
  passActive?: boolean;
  rideOrdinal?: number;
  rateBps?: number;
  perRideCapPaise?: number;
  ruleLabel?: string;
  monthlyCapPaise?: number;
  monthlyUsedPaise?: number;
  monthlyReservedPaise?: number;
  monthlyRemainingPaise?: number;
  eligible?: boolean;
  discountId?: string;
  monthKey?: string;
  replayed?: boolean;
  /** P1.2: available referral credit balance before this ride (paise). */
  referralCreditPaise?: number;
  /** P1.2: referral credit drawn on this ride (paise, outside monthly caps). */
  referralDrawPaise?: number;
}

export interface DiscountReversalResult {
  reversed: boolean;
  discountId?: string;
  amountPaise?: number;
  replayed?: boolean;
}

function emptyApplicationResult(): DiscountApplicationResult {
  return { discountAppliedPaise: 0, savingsLines: [], eligible: false };
}

function normalizeEntry(raw: any): CustomerDiscountEntry | null {
  if (!raw || typeof raw !== 'object') return null;
  const rideId = clean(raw.rideId);
  if (!rideId) return null;
  const statusRaw = clean(raw.status).toLowerCase();
  const status: CustomerDiscountEntry['status'] =
    statusRaw === 'applied' ? 'applied' : statusRaw === 'reversed' ? 'reversed' : 'reserved';
  const reservedAt = asDate(raw.reservedAt) ?? new Date(0);
  return {
    discountId: clean(raw.discountId) || `cd_${rideId}`,
    rideId,
    status,
    passActive: raw.passActive === true,
    rideOrdinal: Math.max(1, Math.floor(Number(raw.rideOrdinal) || 1)),
    farePaise: nonNegInt(raw.farePaise),
    rateBps: nonNegInt(raw.rateBps),
    appliedPaise: nonNegInt(raw.appliedPaise),
    referralCreditPaise: nonNegInt(raw.referralCreditPaise),
    ruleLabel: clean(raw.ruleLabel),
    reservedAt,
    ...(asDate(raw.appliedAt) ? { appliedAt: asDate(raw.appliedAt) as Date } : {}),
    ...(asDate(raw.reversedAt) ? { reversedAt: asDate(raw.reversedAt) as Date } : {}),
    ...(raw.reversedReason ? { reversedReason: clean(raw.reversedReason) } : {}),
  };
}

function entriesFromDoc(doc: any): CustomerDiscountEntry[] {
  const raw = Array.isArray(doc?.entries) ? doc.entries : [];
  return raw.map(normalizeEntry).filter((entry: CustomerDiscountEntry | null): entry is CustomerDiscountEntry => Boolean(entry));
}

function computeTotals(entries: CustomerDiscountEntry[]): {
  usedPaise: number;
  reservedPaise: number;
} {
  let usedPaise = 0;
  let reservedPaise = 0;
  for (const entry of entries) {
    if (entry.status === 'applied') usedPaise += entry.appliedPaise;
    else if (entry.status === 'reserved') reservedPaise += entry.appliedPaise;
  }
  return { usedPaise, reservedPaise };
}

function activeReservedCount(entries: CustomerDiscountEntry[], completedRideIds: Set<string>): number {
  return entries.filter((entry) => entry.status === 'reserved' && !completedRideIds.has(entry.rideId)).length;
}

function entryToDto(entry: CustomerDiscountEntry, monthKey: string): RideCustomerDiscountEntryDto {
  return {
    discountId: entry.discountId,
    rideId: entry.rideId,
    status: entry.status,
    passActive: entry.passActive,
    rideOrdinal: entry.rideOrdinal,
    farePaise: entry.farePaise,
    rateBps: entry.rateBps,
    appliedPaise: entry.appliedPaise,
    ...(entry.referralCreditPaise && entry.referralCreditPaise > 0
      ? { referralCreditPaise: entry.referralCreditPaise }
      : {}),
    ruleLabel: entry.ruleLabel,
    monthKey,
    ...(iso(entry.reservedAt) ? { reservedAt: iso(entry.reservedAt) as string } : {}),
    ...(entry.appliedAt ? { appliedAt: iso(entry.appliedAt) as string } : {}),
    ...(entry.reversedAt ? { reversedAt: iso(entry.reversedAt) as string } : {}),
    ...(entry.reversedReason ? { reversedReason: entry.reversedReason } : {}),
  };
}

/**
 * Customer instant ride-discount engine (v3).
 *
 * - No Pass: 5% off completed rides 1, 3, 5 per IST month (₹30/ride, ₹199/month).
 * - Pass: 10% off every ride (₹50/ride, ₹399/month).
 * - Platform-funded; fare before tax/fees; commission remains on gross fare.
 * - Reservation at booking -> applied on payment completion -> reversed on
 *   cancel/refund. Monthly caps include reserved amounts atomically.
 */
@Injectable()
export class CustomerDiscountService {
  private readonly logger = new Logger(CustomerDiscountService.name);

  constructor(
    @InjectModel(CustomerDiscountUsage.name)
    private readonly usages: Model<CustomerDiscountUsageDocument>,
    @InjectModel(RewardProgram.name)
    private readonly programs: Model<RewardProgramDocument>,
    @InjectModel(Ride.name)
    private readonly rides: Model<RideDocument>,
    @InjectModel(CustomerPass.name)
    private readonly passes: Model<CustomerPassDocument>,
    @Optional() private readonly audit?: AuditLogService,
    @Optional() private readonly rewardsRealtime?: RewardsRealtimePublisherService,
    @Optional()
    @InjectModel(ReferralEvent.name)
    private readonly referrals?: Model<ReferralEventDocument>,
    @Optional() private readonly notifications?: NotificationDispatchService,
  ) {}

  private identity(customer: RideCustomerPrincipal): { companyId: string; customerId: string } {
    const companyId = clean(customer?.companyId);
    const customerId = clean(customer?.customerId);
    if (!companyId || !customerId) {
      throw new ForbiddenException({ code: 'RIDE_FORBIDDEN', message: 'Customer identity is incomplete' });
    }
    return { companyId, customerId };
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
    if (!this.audit) return;
    try {
      await this.audit.write(entry);
    } catch {
      /* audit best-effort */
    }
  }

  async isPassActiveAt(companyIdInput: string, customerIdInput: string, at: Date): Promise<boolean> {
    const companyId = clean(companyIdInput);
    const customerId = clean(customerIdInput);
    if (!companyId || !customerId) return false;
    const pass: any = plain(
      await this.passes.findOne({ companyId, customerId, isActive: true }).sort({ createdAt: -1 }).lean(),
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

  private async loadProgramConfig(
    companyId: string,
    now: Date,
  ): Promise<{ program: any | null; config: CustomerDiscountConfig; programActive: boolean }> {
    const program: any = plain(
      await this.programs.findOne({ companyId, active: true }).sort({ createdAt: -1 }).lean(),
    );
    if (!program) {
      return {
        program: null,
        config: normalizeCustomerDiscountConfig(DEFAULT_CUSTOMER_DISCOUNT_CONFIG),
        programActive: false,
      };
    }
    const effectiveFrom = asDate(program.effectiveFrom);
    const effectiveTo = asDate(program.effectiveTo);
    const active =
      String(program.status ?? '') === 'active' &&
      (!effectiveFrom || now.getTime() >= effectiveFrom.getTime()) &&
      (!effectiveTo || now.getTime() < effectiveTo.getTime());
    return {
      program,
      config: customerDiscountConfigFromProgram(program),
      programActive: active,
    };
  }

  private async getQualifyingCompletedRides(input: {
    companyId: string;
    customerId: string;
    bounds: { start: Date; end: Date };
    minTripFarePaise?: number;
  }): Promise<Array<{ rideId: string; farePaise: number; completedAt: Date }>> {
    const { companyId, customerId, bounds } = input;
    const minTripFarePaise = Math.max(
      0,
      Number(input?.minTripFarePaise ?? DEFAULT_CUSTOMER_DISCOUNT_MIN_TRIP_FARE_PAISE) || 0,
    );
    const rows: any[] = await this.rides
      .find({
        companyId,
        customerId,
        status: 'completed',
        completedAt: { $gte: bounds.start, $lt: bounds.end },
      })
      .lean();
    const out: Array<{ rideId: string; farePaise: number; completedAt: Date }> = [];
    for (const ride of Array.isArray(rows) ? rows : []) {
      const completedAt = asDate(ride?.completedAt);
      if (!completedAt) continue;
      if (String(ride?.paymentStatus ?? '').toLowerCase() !== 'paid') continue;
      if (ride?.isTest === true || ride?.testMode === true) continue;
      const farePaise = Math.max(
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
      if (farePaise <= 0) continue;
      const rideFloor = resolveKwiqdoVehicleCategory(ride?.vehicleClass)
        ? kwiqdoQualifyingFareFloorPaise(ride.vehicleClass)
        : minTripFarePaise;
      if (!isRewardsV3QualifyingFare(farePaise, rideFloor)) continue;
      out.push({ rideId: clean(ride?.rideId), farePaise, completedAt });
    }
    out.sort(
      (a, b) =>
        a.completedAt.getTime() - b.completedAt.getTime() || a.rideId.localeCompare(b.rideId),
    );
    return out;
  }

  private async findUsageDoc(companyId: string, customerId: string, monthKey: string): Promise<any | null> {
    return plain(await this.usages.findOne({ companyId, customerId, monthKey }).lean());
  }

  private buildSavingsLine(input: {
    entry?: CustomerDiscountEntry;
    resolution?: ReturnType<typeof resolveCustomerDiscount>;
    amountPaise: number;
    monthKey: string;
    discountId?: string;
    rideOrdinal?: number;
    ruleLabel: string;
  }): RideSavingsLineDto {
    return {
      code: 'RIDE_DISCOUNT',
      label: `Ride discount · ${input.ruleLabel}`,
      amountPaise: input.amountPaise,
      source: 'customer_ride_discount',
      ...(input.discountId ? { discountId: input.discountId } : {}),
      monthKey: input.monthKey,
      ...(input.rideOrdinal !== undefined ? { rideOrdinal: input.rideOrdinal } : {}),
      ruleLabel: input.ruleLabel,
    };
  }

  private buildReferralSavingsLine(input: {
    amountPaise: number;
    monthKey: string;
    discountId?: string;
    rideOrdinal?: number;
  }): RideSavingsLineDto {
    return {
      code: 'REFERRAL_BONUS',
      label: 'Referral bonus',
      amountPaise: input.amountPaise,
      source: 'referral_bonus',
      ...(input.discountId ? { discountId: input.discountId } : {}),
      monthKey: input.monthKey,
      ...(input.rideOrdinal !== undefined ? { rideOrdinal: input.rideOrdinal } : {}),
      ruleLabel: 'Referral bonus',
    };
  }

  /**
   * P1.2 customer referral credit balance: rewarded referral credits minus
   * amounts already drawn by non-reversed discount entries (all months).
   * Returns 0 when the referrals model is not wired (legacy harnesses).
   */
  private async referralCreditBalancePaise(
    companyId: string,
    customerId: string,
  ): Promise<number> {
    if (!this.referrals || !companyId || !customerId) return 0;
    try {
      const events: any[] = await this.referrals
        .find({
          companyId,
          $or: [
            { referrerType: 'customer', referrerId: customerId },
            { refereeType: 'customer', refereeId: customerId },
          ],
        })
        .limit(1000)
        .lean()
        .catch(() => []);
      const docs: any[] = await this.usages
        .find({ companyId, customerId })
        .lean()
        .catch(() => []);
      let drawnPaise = 0;
      for (const doc of Array.isArray(docs) ? docs : []) {
        for (const entry of entriesFromDoc(doc)) {
          if (entry.status !== 'reversed') {
            drawnPaise += Math.max(0, Math.trunc(Number(entry.referralCreditPaise) || 0));
          }
        }
      }
      return computeCustomerReferralCreditBalance({
        customerId,
        events: (Array.isArray(events) ? events : []).map((event: any) => plain(event) ?? event),
        drawnPaise,
      });
    } catch {
      return 0;
    }
  }

  private buildResultFromEntry(
    entry: CustomerDiscountEntry,
    monthKey: string,
    entries: CustomerDiscountEntry[],
    config: CustomerDiscountConfig,
    replayed = false,
  ): DiscountApplicationResult {
    const totals = computeTotals(entries);
    const monthlyCapPaise = entry.passActive
      ? config.passMonthlyCapPaise
      : config.noPassMonthlyCapPaise;
    const perRideCapPaise = entry.passActive
      ? config.passPerRideCapPaise
      : config.noPassPerRideCapPaise;
    const monthlyRemainingPaise = Math.max(0, monthlyCapPaise - totals.usedPaise - totals.reservedPaise);
    const line =
      entry.appliedPaise > 0 && entry.status !== 'reversed'
        ? this.buildSavingsLine({
            entry,
            amountPaise: entry.appliedPaise,
            monthKey,
            discountId: entry.discountId,
            rideOrdinal: entry.rideOrdinal,
            ruleLabel: entry.ruleLabel,
          })
        : undefined;
    const referralDrawPaise =
      entry.status === 'reversed' ? 0 : Math.max(0, Math.trunc(Number(entry.referralCreditPaise) || 0));
    const referralLine =
      referralDrawPaise > 0
        ? this.buildReferralSavingsLine({
            amountPaise: referralDrawPaise,
            monthKey,
            discountId: entry.discountId,
            rideOrdinal: entry.rideOrdinal,
          })
        : undefined;
    const savingsLines = [line, referralLine].filter(Boolean) as RideSavingsLineDto[];
    return {
      discountAppliedPaise:
        entry.status === 'reversed' ? 0 : entry.appliedPaise + referralDrawPaise,
      savingsLines,
      passActive: entry.passActive,
      rideOrdinal: entry.rideOrdinal,
      rateBps: entry.rateBps,
      perRideCapPaise,
      ruleLabel: entry.ruleLabel,
      monthlyCapPaise,
      monthlyUsedPaise: totals.usedPaise,
      monthlyReservedPaise: totals.reservedPaise,
      monthlyRemainingPaise,
      eligible: entry.status !== 'reversed' && entry.appliedPaise + referralDrawPaise > 0,
      referralDrawPaise,
      discountId: entry.discountId,
      monthKey,
      ...(replayed ? { replayed: true } : {}),
    };
  }

  async previewForRide(input: {
    companyId: string;
    customerId: string;
    farePaise: number;
    now?: Date;
    vehicleClass?: unknown;
  }): Promise<DiscountApplicationResult> {
    const companyId = clean(input.companyId);
    const customerId = clean(input.customerId);
    if (!companyId || !customerId) return emptyApplicationResult();
    const now = asDate(input.now) ?? new Date();
    const bounds = resolveRewardPeriodBounds('month', now);
    const { config, programActive } = await this.loadProgramConfig(companyId, now);
    if (!programActive) return emptyApplicationResult();
    const facts = await this.getQualifyingCompletedRides({
      companyId,
      customerId,
      bounds,
      minTripFarePaise: config.minTripFarePaise,
    });
    const completedRideIds = new Set(facts.map((fact) => fact.rideId));
    const doc = await this.findUsageDoc(companyId, customerId, bounds.periodKey);
    const entries = entriesFromDoc(doc);
    const totals = computeTotals(entries);
    const reservedCount = activeReservedCount(entries, completedRideIds);
    const passActive = await this.isPassActiveAt(companyId, customerId, now);
    const rideOrdinal = facts.length + reservedCount + 1;
    const farePaise = Math.max(0, Math.floor(Number(input.farePaise) || 0));
    const resolution = resolveCustomerDiscount({
      config,
      passActive,
      rideOrdinal,
      farePaise,
      monthlyUsedPaise: totals.usedPaise,
      monthlyReservedPaise: totals.reservedPaise,
      ...(input?.vehicleClass !== undefined ? { vehicleClass: input.vehicleClass } : {}),
    });
    const line =
      resolution.appliedPaise > 0
        ? this.buildSavingsLine({
            amountPaise: resolution.appliedPaise,
            monthKey: bounds.periodKey,
            rideOrdinal,
            ruleLabel: resolution.ruleLabel,
          })
        : undefined;
    const referralCreditPaise = await this.referralCreditBalancePaise(companyId, customerId);
    const referralDrawPaise = Math.min(
      referralCreditPaise,
      Math.max(0, farePaise - resolution.appliedPaise),
    );
    const referralLine =
      referralDrawPaise > 0
        ? this.buildReferralSavingsLine({
            amountPaise: referralDrawPaise,
            monthKey: bounds.periodKey,
            rideOrdinal,
          })
        : undefined;
    return {
      discountAppliedPaise: resolution.appliedPaise + referralDrawPaise,
      savingsLines: [line, referralLine].filter(Boolean) as RideSavingsLineDto[],
      passActive,
      rideOrdinal,
      rateBps: resolution.rateBps,
      perRideCapPaise: resolution.perRideCapPaise,
      ruleLabel: resolution.ruleLabel,
      monthlyCapPaise: resolution.monthlyCapPaise,
      monthlyUsedPaise: totals.usedPaise,
      monthlyReservedPaise: totals.reservedPaise,
      monthlyRemainingPaise: resolution.monthlyRemainingAfterPaise,
      eligible: resolution.eligible || referralDrawPaise > 0,
      referralCreditPaise,
      referralDrawPaise,
    };
  }

  async reserveForRide(input: {
    companyId: string;
    customerId: string;
    rideId: string;
    farePaise: number;
    now?: Date;
    vehicleClass?: unknown;
  }): Promise<DiscountApplicationResult> {
    const companyId = clean(input.companyId);
    const customerId = clean(input.customerId);
    const rideId = clean(input.rideId);
    if (!companyId || !customerId || !rideId) return emptyApplicationResult();
    const now = asDate(input.now) ?? new Date();
    const bounds = resolveRewardPeriodBounds('month', now);
    const { config, programActive } = await this.loadProgramConfig(companyId, now);
    if (!programActive) return emptyApplicationResult();
    const farePaise = Math.max(0, Math.floor(Number(input.farePaise) || 0));

    for (let attempt = 0; attempt < 5; attempt += 1) {
      const facts = await this.getQualifyingCompletedRides({
        companyId,
        customerId,
        bounds,
        minTripFarePaise: config.minTripFarePaise,
      });
      const completedRideIds = new Set(facts.map((fact) => fact.rideId));
      const doc = await this.findUsageDoc(companyId, customerId, bounds.periodKey);
      const entries = entriesFromDoc(doc);
      const existing = entries.find((entry) => entry.rideId === rideId);
      if (existing) {
        if (existing.status === 'reversed') return emptyApplicationResult();
        return this.buildResultFromEntry(existing, bounds.periodKey, entries, config, true);
      }
      const totals = computeTotals(entries);
      const reservedCount = activeReservedCount(entries, completedRideIds);
      const passActive = await this.isPassActiveAt(companyId, customerId, now);
      const rideOrdinal = facts.length + reservedCount + 1;
      const resolution = resolveCustomerDiscount({
        config,
        passActive,
        rideOrdinal,
        farePaise,
        monthlyUsedPaise: totals.usedPaise,
        monthlyReservedPaise: totals.reservedPaise,
        ...(input?.vehicleClass !== undefined ? { vehicleClass: input.vehicleClass } : {}),
      });
      const referralBalancePaise = await this.referralCreditBalancePaise(companyId, customerId);
      const referralDrawPaise = Math.min(
        referralBalancePaise,
        Math.max(0, farePaise - resolution.appliedPaise),
      );
      const entry: CustomerDiscountEntry = {
        discountId: `cd_${rideId}`,
        rideId,
        status: 'reserved',
        passActive,
        rideOrdinal,
        farePaise,
        rateBps: resolution.rateBps,
        appliedPaise: resolution.appliedPaise,
        referralCreditPaise: referralDrawPaise,
        ruleLabel: resolution.ruleLabel,
        reservedAt: now,
      };
      const newEntries = [...entries, entry];
      const nextTotals = computeTotals(newEntries);
      const version = Number(doc?.version ?? 0);
      let saved: any = null;
      if (doc) {
        saved = await this.usages.findOneAndUpdate(
          { companyId, customerId, monthKey: bounds.periodKey, version },
          {
            $set: {
              entries: newEntries,
              usedPaise: nextTotals.usedPaise,
              reservedPaise: nextTotals.reservedPaise,
              passActive,
              updatedAt: now,
            },
            $inc: { version: 1 },
          },
          { new: true },
        );
        if (!saved) continue;
      } else {
        try {
          saved = await this.usages.create({
            companyId,
            customerId,
            monthKey: bounds.periodKey,
            entries: newEntries,
            usedPaise: nextTotals.usedPaise,
            reservedPaise: nextTotals.reservedPaise,
            passActive,
            version: 1,
            createdAt: now,
            updatedAt: now,
          } as any);
        } catch (error) {
          if (isDuplicateKey(error)) continue;
          throw error;
        }
      }
      if (entry.appliedPaise > 0 || referralDrawPaise > 0) {
        const payload = {
          discountId: entry.discountId,
          rideId,
          monthKey: bounds.periodKey,
          rideOrdinal: entry.rideOrdinal,
          passActive: entry.passActive,
          amountPaise: entry.appliedPaise + referralDrawPaise,
          referralCreditPaise: referralDrawPaise,
          ruleLabel: entry.ruleLabel,
          monthlyCapPaise: resolution.monthlyCapPaise,
          monthlyUsedPaise: nextTotals.usedPaise,
          monthlyReservedPaise: nextTotals.reservedPaise,
          monthlyRemainingPaise: Math.max(
            0,
            resolution.monthlyCapPaise - nextTotals.usedPaise - nextTotals.reservedPaise,
          ),
          deepLink: 'wheelhouse://rewards',
          asOf: now.toISOString(),
        };
        await dispatchNotificationBestEffort(this.notifications, {
          companyId,
          audience: 'customer',
          principalId: customerId,
          event: 'discount.unlocked',
          data: {
            couponId: entry.discountId,
            discountId: entry.discountId,
            rideId,
            amountPaise: payload.amountPaise,
          },
          dedupeKey: `discount:${entry.discountId}:unlocked`,
          now,
          env: process.env,
        });
        try {
          await this.rewardsRealtime?.publishCustomer(
            companyId,
            customerId,
            'savings.discount_applied',
            payload,
            now,
          );
          await this.rewardsRealtime?.publishCustomer(
            companyId,
            customerId,
            'savings.progress',
            payload,
            now,
          );
        } catch {
          /* realtime hints are best-effort */
        }
        await this.writeAudit({
          companyId,
          actorId: 'customer_discount_engine',
          action: 'delivery.customerDiscount.reserved',
          entity: 'delivery.customerDiscountUsage',
          entityId: entry.discountId,
          after: {
            rideId,
            monthKey: bounds.periodKey,
            passActive: entry.passActive,
            rideOrdinal: entry.rideOrdinal,
            appliedPaise: entry.appliedPaise,
            referralCreditPaise: referralDrawPaise,
            ruleLabel: entry.ruleLabel,
          },
        });
      }
      return this.buildResultFromEntry(entry, bounds.periodKey, newEntries, config, false);
    }
    return emptyApplicationResult();
  }

  async redeemForRide(input: {
    companyId: string;
    customerId: string;
    rideId: string;
    now?: Date;
  }): Promise<DiscountApplicationResult> {
    const companyId = clean(input.companyId);
    const customerId = clean(input.customerId);
    const rideId = clean(input.rideId);
    if (!companyId || !customerId || !rideId) return emptyApplicationResult();
    const now = asDate(input.now) ?? new Date();
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const docs: any[] = await this.usages
        .find({ companyId, customerId })
        .sort({ monthKey: -1 })
        .lean();
      const doc = (Array.isArray(docs) ? docs : []).find((row) =>
        entriesFromDoc(row).some((entry) => entry.rideId === rideId),
      );
      if (!doc) return emptyApplicationResult();
      const monthKey = String(doc.monthKey);
      const { config } = await this.loadProgramConfig(companyId, now);
      const entries = entriesFromDoc(doc);
      const target = entries.find((entry) => entry.rideId === rideId);
      if (!target) return emptyApplicationResult();
      if (target.status === 'reversed') {
        return { ...this.buildResultFromEntry(target, monthKey, entries, config, true), discountAppliedPaise: 0 };
      }
      if (target.status === 'applied') {
        return this.buildResultFromEntry(target, monthKey, entries, config, true);
      }
      const appliedEntry: CustomerDiscountEntry = {
        ...target,
        status: 'applied',
        appliedAt: now,
      };
      const newEntries = entries.map((entry) => (entry.rideId === rideId ? appliedEntry : entry));
      const totals = computeTotals(newEntries);
      const saved = await this.usages.findOneAndUpdate(
        { companyId, customerId, monthKey, version: Number(doc.version ?? 0) },
        {
          $set: {
            entries: newEntries,
            usedPaise: totals.usedPaise,
            reservedPaise: totals.reservedPaise,
            updatedAt: now,
          },
          $inc: { version: 1 },
        },
        { new: true },
      );
      if (!saved) continue;
      if (appliedEntry.appliedPaise > 0) {
        const payload = {
          discountId: appliedEntry.discountId,
          rideId,
          monthKey,
          rideOrdinal: appliedEntry.rideOrdinal,
          passActive: appliedEntry.passActive,
          amountPaise: appliedEntry.appliedPaise,
          ruleLabel: appliedEntry.ruleLabel,
          monthlyCapPaise: appliedEntry.passActive
            ? config.passMonthlyCapPaise
            : config.noPassMonthlyCapPaise,
          monthlyUsedPaise: totals.usedPaise,
          monthlyReservedPaise: totals.reservedPaise,
          monthlyRemainingPaise: Math.max(
            0,
            (appliedEntry.passActive ? config.passMonthlyCapPaise : config.noPassMonthlyCapPaise) -
              totals.usedPaise -
              totals.reservedPaise,
          ),
          deepLink: 'wheelhouse://rewards',
          asOf: now.toISOString(),
        };
        try {
          await this.rewardsRealtime?.publishCustomer(
            companyId,
            customerId,
            'savings.progress',
            payload,
            now,
          );
        } catch {
          /* realtime hints are best-effort */
        }
        await this.writeAudit({
          companyId,
          actorId: 'customer_discount_engine',
          action: 'delivery.customerDiscount.applied',
          entity: 'delivery.customerDiscountUsage',
          entityId: appliedEntry.discountId,
          after: {
            rideId,
            monthKey,
            appliedPaise: appliedEntry.appliedPaise,
            rideOrdinal: appliedEntry.rideOrdinal,
          },
        });
      }
      return this.buildResultFromEntry(appliedEntry, monthKey, newEntries, config, false);
    }
    return emptyApplicationResult();
  }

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
    try {
      await this.redeemForRide({
        companyId,
        customerId,
        rideId: clean(input.rideId),
        now: asDate(input.now) ?? asDate(input.completedAt) ?? new Date(),
      });
    } catch (error: any) {
      this.logger.warn(`customer discount redeem failed: ${error?.message || error}`);
    }
  }

  async reverseRideDiscount(input: {
    companyId: string;
    customerId?: string;
    rideId: string;
    reason?: string;
    now?: Date;
  }): Promise<DiscountReversalResult> {
    const companyId = clean(input.companyId);
    const customerId = clean(input.customerId);
    const rideId = clean(input.rideId);
    if (!companyId || !customerId || !rideId) return { reversed: false };
    const now = asDate(input.now) ?? new Date();
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const docs: any[] = await this.usages
        .find({ companyId, customerId })
        .sort({ monthKey: -1 })
        .lean();
      const doc = (Array.isArray(docs) ? docs : []).find((row) =>
        entriesFromDoc(row).some((entry) => entry.rideId === rideId),
      );
      if (!doc) return { reversed: false };
      const monthKey = String(doc.monthKey);
      const entries = entriesFromDoc(doc);
      const target = entries.find((entry) => entry.rideId === rideId);
      if (!target) return { reversed: false };
      if (target.status === 'reversed') {
        return {
          reversed: false,
          discountId: target.discountId,
          amountPaise: target.appliedPaise,
          replayed: true,
        };
      }
      const reversedEntry: CustomerDiscountEntry = {
        ...target,
        status: 'reversed',
        reversedAt: now,
        ...(input.reason ? { reversedReason: clean(input.reason) } : {}),
      };
      const newEntries = entries.map((entry) => (entry.rideId === rideId ? reversedEntry : entry));
      const totals = computeTotals(newEntries);
      const saved = await this.usages.findOneAndUpdate(
        { companyId, customerId, monthKey, version: Number(doc.version ?? 0) },
        {
          $set: {
            entries: newEntries,
            usedPaise: totals.usedPaise,
            reservedPaise: totals.reservedPaise,
            updatedAt: now,
          },
          $inc: { version: 1 },
        },
        { new: true },
      );
      if (!saved) continue;
      const { config } = await this.loadProgramConfig(companyId, now);
      const monthlyCapPaise = reversedEntry.passActive
        ? config.passMonthlyCapPaise
        : config.noPassMonthlyCapPaise;
      const payload = {
        discountId: reversedEntry.discountId,
        rideId,
        monthKey,
        status: 'reversed',
        reason: input.reason,
        amountPaise: reversedEntry.appliedPaise,
        monthlyCapPaise,
        monthlyUsedPaise: totals.usedPaise,
        monthlyReservedPaise: totals.reservedPaise,
        monthlyRemainingPaise: Math.max(0, monthlyCapPaise - totals.usedPaise - totals.reservedPaise),
        deepLink: 'wheelhouse://rewards',
        asOf: now.toISOString(),
      };
      try {
        await this.rewardsRealtime?.publishCustomer(
          companyId,
          customerId,
          'savings.progress',
          payload,
          now,
        );
      } catch {
        /* realtime hints are best-effort */
      }
      await this.writeAudit({
        companyId,
        actorId: 'customer_discount_engine',
        action: 'delivery.customerDiscount.reversed',
        entity: 'delivery.customerDiscountUsage',
        entityId: reversedEntry.discountId,
        after: {
          rideId,
          monthKey,
          amountPaise: reversedEntry.appliedPaise,
          reason: input.reason,
        },
      });
      return {
        reversed: true,
        discountId: reversedEntry.discountId,
        amountPaise: reversedEntry.appliedPaise,
      };
    }
    return { reversed: false };
  }

  async getSnapshot(
    customer: RideCustomerPrincipal,
    nowInput: Date = new Date(),
  ): Promise<RideCustomerDiscountSnapshotDto> {
    const { companyId, customerId } = this.identity(customer);
    const now = asDate(nowInput) ?? new Date();
    const bounds = resolveRewardPeriodBounds('month', now);
    const { config, programActive } = await this.loadProgramConfig(companyId, now);
    const facts = await this.getQualifyingCompletedRides({
      companyId,
      customerId,
      bounds,
      minTripFarePaise: config.minTripFarePaise,
    });
    const completedRideIds = new Set(facts.map((fact) => fact.rideId));
    const doc = await this.findUsageDoc(companyId, customerId, bounds.periodKey);
    const entries = entriesFromDoc(doc);
    const totals = computeTotals(entries);
    const reservedCount = activeReservedCount(entries, completedRideIds);
    const passActive = await this.isPassActiveAt(companyId, customerId, now);
    const nextRideOrdinal = facts.length + reservedCount + 1;
    const rateBps = passActive ? config.passBps : config.noPassBps;
    const perRideCapPaise = passActive
      ? config.passPerRideCapPaise
      : config.noPassPerRideCapPaise;
    const monthlyCapPaise = passActive
      ? config.passMonthlyCapPaise
      : config.noPassMonthlyCapPaise;
    const monthlyRemainingPaise = Math.max(
      0,
      monthlyCapPaise - totals.usedPaise - totals.reservedPaise,
    );
    const ordinalEligible = passActive
      ? config.passAllRides || config.noPassRideOrdinals.includes(nextRideOrdinal)
      : config.noPassRideOrdinals.includes(nextRideOrdinal);
    const discountPossible =
      programActive &&
      rateBps > 0 &&
      perRideCapPaise > 0 &&
      monthlyCapPaise > 0 &&
      monthlyRemainingPaise > 0;
    const nextRideEligible = discountPossible && ordinalEligible;
    const nextEligibleRideOrdinal = discountPossible
      ? ordinalEligible
        ? nextRideOrdinal
        : passActive && config.passAllRides
          ? nextRideOrdinal
          : config.noPassRideOrdinals.find((ordinal) => ordinal >= nextRideOrdinal)
      : undefined;
    const ruleLabel = customerDiscountRuleLabel({ config, passActive });
    const recentEntries = entries
      .slice()
      .sort((a, b) => b.reservedAt.getTime() - a.reservedAt.getTime())
      .slice(0, 20)
      .map((entry) => entryToDto(entry, bounds.periodKey));
    const referralCreditPaise = await this.referralCreditBalancePaise(companyId, customerId);
    return {
      companyId,
      customerId,
      asOf: now.toISOString(),
      timezone: 'Asia/Kolkata',
      monthKey: bounds.periodKey,
      monthStart: bounds.start.toISOString(),
      monthEnd: bounds.end.toISOString(),
      passActive,
      programActive,
      completedRides: facts.length,
      nextRideOrdinal,
      nextRideEligible,
      ...(nextEligibleRideOrdinal !== undefined ? { nextEligibleRideOrdinal } : {}),
      nextRideRuleLabel: ruleLabel,
      rateBps,
      perRideCapPaise,
      monthlyCapPaise,
      monthlyUsedPaise: totals.usedPaise,
      monthlyReservedPaise: totals.reservedPaise,
      monthlyRemainingPaise,
      ...(referralCreditPaise > 0 ? { referralCreditPaise } : {}),
      funding: config.funding,
      base: config.base,
      recentEntries,
      generatedAt: now.toISOString(),
    };
  }

  async getDiscountHistory(
    customer: RideCustomerPrincipal,
    query: { page?: number | string; limit?: number | string } = {},
    nowInput: Date = new Date(),
  ): Promise<RideCustomerDiscountHistoryDto> {
    const { companyId, customerId } = this.identity(customer);
    const now = asDate(nowInput) ?? new Date();
    const page = Math.max(1, Math.floor(Number(query?.page) || 1));
    const limit = Math.min(100, Math.max(1, Math.floor(Number(query?.limit) || 20)));
    const docs: any[] = await this.usages
      .find({ companyId, customerId })
      .sort({ monthKey: -1 })
      .lean();
    const all: Array<{ entry: CustomerDiscountEntry; monthKey: string }> = [];
    for (const doc of Array.isArray(docs) ? docs : []) {
      const monthKey = String(doc.monthKey ?? '');
      for (const entry of entriesFromDoc(doc)) all.push({ entry, monthKey });
    }
    all.sort((a, b) => b.entry.reservedAt.getTime() - a.entry.reservedAt.getTime());
    const appliedTotalPaise = all
      .filter((row) => row.entry.status === 'applied')
      .reduce((sum, row) => sum + row.entry.appliedPaise, 0);
    const reversedTotalPaise = all
      .filter((row) => row.entry.status === 'reversed')
      .reduce((sum, row) => sum + row.entry.appliedPaise, 0);
    const start = (page - 1) * limit;
    const items = all.slice(start, start + limit).map((row) => entryToDto(row.entry, row.monthKey));
    return {
      items,
      total: all.length,
      page,
      limit,
      appliedTotalPaise,
      reversedTotalPaise,
      asOf: now.toISOString(),
    };
  }
}
