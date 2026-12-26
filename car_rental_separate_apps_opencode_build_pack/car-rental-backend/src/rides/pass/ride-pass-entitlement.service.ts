import { BadRequestException, Injectable, Optional } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { AuditLogService } from '../../common/audit/audit-log.service';
import {
  createDoc,
  findManyLean,
  findOneAndUpdateLean,
  findOneLean,
  normalizeNow,
} from '../rides/ride-store.utils';
import {
  RIDE_PASS_BENEFIT_METRICS,
  buildRidePassEntitlementsView,
  buildRidePassUsageId,
  evaluateRidePassBenefit,
  evaluateRidePassDeliveryInsuranceClaim,
  evaluateRidePassRentalCoupon,
  evaluateRidePassSurgeCap,
  normalizeRidePassPlanSnapshot,
  normalizeRidePassUsageCounters,
  resolveRideIstMonthBounds,
  resolveRidePassPlanConfig,
  type RidePassBenefitEvaluation,
  type RidePassBenefitHookReasonCode,
  type RidePassBenefitMetric,
  type RidePassDeliveryInsuranceEvaluation,
  type RidePassEntitlementsView,
  type RidePassPlanConfig,
  type RidePassRentalCouponEvaluation,
  type RidePassSurgeCapEvaluation,
  type RidePassUsageCounters,
} from './ride-pass.rules';
import { CustomerPass, type CustomerPassDocument } from './schemas/customer-pass.schema';
import { CustomerPassUsage, type CustomerPassUsageDocument } from './schemas/customer-pass-usage.schema';

/**
 * Kwiqdo Pass entitlement + usage-counter service (Phase 6.1).
 *
 * - Usage counters are stored per `(companyId, customerId, istMonthKey)` in
 *   `customer_pass_usages`; counters reset at each IST calendar month boundary.
 * - `recordUsage` is idempotent per reference/idempotency key.
 * - `consumeBenefit` verifies the active pass and monthly limit before
 *   incrementing (returns `{ allowed:false, reasonCode }` when blocked; P6.2
 *   wires this into quote/ride/cancel flows).
 * - `getEntitlementSnapshot` exposes the active pass, plan config, IST month
 *   usage and benefit remaining/eligible flags for the customer API.
 */

const COUNTER_FIELD_BY_METRIC: Record<RidePassBenefitMetric, keyof RidePassUsageCounters> = {
  fee_waived_ride: 'feeWaivedRidesUsed',
  free_cancellation: 'freeCancellationsUsed',
  rental_coupon: 'rentalCouponsUsed',
  delivery_insurance_claim: 'deliveryInsuranceClaimsUsed',
};

function clean(value: unknown): string {
  return String(value ?? '').trim();
}

function asValidDate(value: unknown): Date | null {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(String(value));
  return Number.isFinite(date.getTime()) ? date : null;
}

export interface RidePassUsageRow extends RidePassUsageCounters {
  usageId: string;
  companyId: string;
  customerId: string;
  istMonthKey: string;
  periodStart: Date;
  periodEnd: Date;
  appliedReferences: string[];
  version: number;
  persisted?: boolean;
}

export interface RidePassEntitlementSnapshot extends RidePassEntitlementsView {
  pass: Record<string, any> | null;
  activePass: Record<string, any> | null;
  plan: RidePassPlanConfig;
  usageRow: RidePassUsageRow;
}

export interface RidePassBenefitConsumeResult {
  allowed: boolean;
  applied: boolean;
  replayed: boolean;
  reasonCode?: 'RIDE_PASS_NOT_ACTIVE' | 'PASS_LIMIT_REACHED';
  evaluation: RidePassBenefitEvaluation;
  usage: RidePassUsageRow;
}

export interface RidePassRentalCouponConsumeResult {
  allowed: boolean;
  applied: boolean;
  replayed: boolean;
  reasonCode?: RidePassBenefitHookReasonCode;
  evaluation: RidePassRentalCouponEvaluation;
  usage: RidePassUsageRow;
}

export interface RidePassDeliveryInsuranceConsumeResult {
  allowed: boolean;
  applied: boolean;
  replayed: boolean;
  reasonCode?: RidePassBenefitHookReasonCode;
  evaluation: RidePassDeliveryInsuranceEvaluation;
  usage: RidePassUsageRow;
}

function referenceKeyFor(
  metric: RidePassBenefitMetric,
  referenceId?: string,
  idempotencyKey?: string,
): string | undefined {
  const idem = clean(idempotencyKey);
  if (idem) return `idem:${idem}`;
  const ref = clean(referenceId);
  if (ref) return `${metric}:${ref}`;
  return undefined;
}

@Injectable()
export class RidePassEntitlementService {
  constructor(
    @InjectModel(CustomerPass.name)
    private readonly passes: Model<CustomerPassDocument>,
    @InjectModel(CustomerPassUsage.name)
    private readonly usages: Model<CustomerPassUsageDocument>,
    @Optional() private readonly audit?: AuditLogService,
  ) {}

  private async writeAudit(entry: any): Promise<void> {
    if (!this.audit) return;
    try {
      await this.audit.write(entry);
    } catch {
      /* audit best-effort in unit harness */
    }
  }

  private assertIdentity(companyIdInput: string, customerIdInput: string): {
    companyId: string;
    customerId: string;
  } {
    const companyId = clean(companyIdInput);
    const customerId = clean(customerIdInput);
    if (!companyId || !customerId) {
      throw new BadRequestException({
        code: 'RIDE_PASS_NOT_ACTIVE',
        message: 'companyId and customerId are required for pass entitlements',
      });
    }
    return { companyId, customerId };
  }

  /** Persist expiry for an active pass whose periodEnd has elapsed. */
  async expireDuePass(companyIdInput: string, customerIdInput: string, nowInput?: Date): Promise<void> {
    const { companyId, customerId } = this.assertIdentity(companyIdInput, customerIdInput);
    const now = normalizeNow(nowInput);
    const active = await findOneLean(this.passes, { companyId, customerId, isActive: true });
    if (!active) return;
    const end = asValidDate(active.periodEnd);
    const graceMatches =
      String(active.status ?? '').trim().toLowerCase() === 'active'
        ? asValidDate(active.graceUntil)
        : null;
    const effectiveEnd =
      graceMatches && (!end || graceMatches.getTime() > end.getTime()) ? graceMatches : end;
    if (effectiveEnd && effectiveEnd.getTime() <= now.getTime()) {
      await findOneAndUpdateLean(
        this.passes,
        { passId: String(active.passId), isActive: true },
        {
          $set: { status: 'expired', isActive: false, updatedAt: now },
          $inc: { version: 1 },
        },
        { new: true },
      );
      await this.writeAudit({
        companyId,
        actorId: 'pass_expiry',
        action: 'rides.pass.expired',
        entity: 'rides.customerPass',
        entityId: String(active.passId),
        before: { status: String(active.status ?? ''), isActive: true },
        after: { status: 'expired', isActive: false, periodEnd: effectiveEnd.toISOString() },
      });
    }
  }

  async findActivePass(companyIdInput: string, customerIdInput: string, nowInput?: Date): Promise<any | null> {
    const { companyId, customerId } = this.assertIdentity(companyIdInput, customerIdInput);
    const now = normalizeNow(nowInput);
    await this.expireDuePass(companyId, customerId, now);
    const active = await findOneLean(this.passes, { companyId, customerId, isActive: true });
    if (!active) return null;
    const state = String(active.status ?? '').trim().toLowerCase();
    if (state !== 'active' && state !== 'cancelled_at_period_end') return null;
    return active;
  }

  private zeroUsageRow(
    companyId: string,
    customerId: string,
    now: Date,
  ): RidePassUsageRow {
    const month = resolveRideIstMonthBounds(now);
    return {
      usageId: buildRidePassUsageId(companyId, customerId, month.monthKey),
      companyId,
      customerId,
      istMonthKey: month.monthKey,
      periodStart: month.start,
      periodEnd: month.end,
      ...normalizeRidePassUsageCounters({}),
      appliedReferences: [],
      version: 0,
      persisted: false,
    };
  }

  toStringRow(row: any, fallback: RidePassUsageRow): RidePassUsageRow {
    if (!row) return fallback;
    const counters = normalizeRidePassUsageCounters(row);
    return {
      usageId: String(row.usageId ?? fallback.usageId),
      companyId: String(row.companyId ?? fallback.companyId),
      customerId: String(row.customerId ?? fallback.customerId),
      istMonthKey: String(row.istMonthKey ?? fallback.istMonthKey),
      periodStart: asValidDate(row.periodStart) ?? fallback.periodStart,
      periodEnd: asValidDate(row.periodEnd) ?? fallback.periodEnd,
      ...counters,
      appliedReferences: Array.isArray(row.appliedReferences)
        ? row.appliedReferences.map((entry: any) => String(entry))
        : [],
      version: Number.isFinite(Number(row.version)) ? Number(row.version) : 0,
      persisted: true,
    };
  }

  /** Read current IST-month counters (zero row when not yet created). */
  async getUsage(
    companyIdInput: string,
    customerIdInput: string,
    options: { now?: Date } = {},
  ): Promise<RidePassUsageRow> {
    const { companyId, customerId } = this.assertIdentity(companyIdInput, customerIdInput);
    const now = normalizeNow(options.now);
    const fallback = this.zeroUsageRow(companyId, customerId, now);
    const row = await findOneLean(this.usages, { usageId: fallback.usageId });
    return this.toStringRow(row, fallback);
  }

  /** Create or return the deterministic usage row for the IST month. */
  private async ensureUsageRow(
    companyId: string,
    customerId: string,
    now: Date,
  ): Promise<RidePassUsageRow> {
    const fallback = this.zeroUsageRow(companyId, customerId, now);
    const existing = await findOneLean(this.usages, { usageId: fallback.usageId });
    if (existing) return this.toStringRow(existing, fallback);
    try {
      const created = await createDoc(this.usages, {
        usageId: fallback.usageId,
        companyId,
        customerId,
        istMonthKey: fallback.istMonthKey,
        periodStart: fallback.periodStart,
        periodEnd: fallback.periodEnd,
        ...normalizeRidePassUsageCounters({}),
        appliedReferences: [],
        version: 0,
        createdAt: now,
        updatedAt: now,
      });
      return this.toStringRow(created, fallback);
    } catch (error: any) {
      if (error?.code !== 11000 && !error?.keyPattern) throw error;
      const raced = await findOneLean(this.usages, { usageId: fallback.usageId });
      return this.toStringRow(raced, fallback);
    }
  }

  /** Increment one benefit counter for the current IST month (idempotent per reference). */
  async recordUsage(input: {
    companyId: string;
    customerId: string;
    metric: RidePassBenefitMetric | string;
    delta?: number;
    referenceId?: string;
    idempotencyKey?: string;
    now?: Date;
    actorId?: string;
  }): Promise<{
    applied: boolean;
    replayed: boolean;
    counterKey: keyof RidePassUsageCounters;
    usage: RidePassUsageRow;
  }> {
    if (!input || typeof input !== 'object') {
      throw new BadRequestException({ code: 'RIDE_PASS_NOT_ACTIVE', message: 'Usage input is required' });
    }
    const { companyId, customerId } = this.assertIdentity(input.companyId, input.customerId);
    const metric = clean(input.metric).toLowerCase() as RidePassBenefitMetric;
    if (!(RIDE_PASS_BENEFIT_METRICS as readonly string[]).includes(metric)) {
      throw new BadRequestException({
        code: 'RIDE_PASS_NOT_ACTIVE',
        message: `Unknown pass benefit metric '${metric}'`,
      });
    }
    const delta = input.delta === undefined ? 1 : Number(input.delta);
    if (!Number.isSafeInteger(delta) || delta <= 0 || delta > 100) {
      throw new BadRequestException({
        code: 'RIDE_PASS_NOT_ACTIVE',
        message: 'delta must be an integer between 1 and 100',
      });
    }
    const now = normalizeNow(input.now);
    const counterKey = COUNTER_FIELD_BY_METRIC[metric];
    const refKey = referenceKeyFor(metric, input.referenceId, input.idempotencyKey);
    await this.ensureUsageRow(companyId, customerId, now);

    for (let attempt = 0; attempt < 25; attempt += 1) {
      const fallback = this.zeroUsageRow(companyId, customerId, now);
      const current = await findOneLean(this.usages, { usageId: fallback.usageId });
      if (!current) {
        await this.ensureUsageRow(companyId, customerId, now);
        continue;
      }
      const currentRow = this.toStringRow(current, fallback);
      if (refKey && currentRow.appliedReferences.includes(refKey)) {
        return { applied: false, replayed: true, counterKey, usage: currentRow };
      }
      const nextCounters = normalizeRidePassUsageCounters(currentRow);
      nextCounters[counterKey] = (Number(nextCounters[counterKey]) || 0) + delta;
      const nextRefs = refKey
        ? [...currentRow.appliedReferences, refKey].slice(-2000)
        : currentRow.appliedReferences;
      const updated = await findOneAndUpdateLean(
        this.usages,
        { usageId: fallback.usageId, version: currentRow.version },
        {
          $set: {
            ...nextCounters,
            appliedReferences: nextRefs,
            updatedAt: now,
          },
          $inc: { version: 1 },
        },
        { new: true },
      );
      if (!updated) continue;
      const usage = this.toStringRow(updated, fallback);
      await this.writeAudit({
        companyId,
        actorId: clean(input.actorId) || customerId,
        action: 'rides.pass.usage_recorded',
        entity: 'rides.customerPassUsage',
        entityId: usage.usageId,
        after: {
          customerId,
          metric,
          delta,
          counterKey,
          counterValue: usage[counterKey],
          istMonthKey: usage.istMonthKey,
          ...(refKey ? { reference: refKey } : {}),
        },
      });
      return { applied: true, replayed: false, counterKey, usage };
    }
    throw new BadRequestException({
      code: 'RIDE_PASS_NOT_ACTIVE',
      message: 'Pass usage counter contention; retry',
    });
  }

  /** Read-only entitlement evaluation for one benefit metric. */
  async evaluateBenefit(input: {
    companyId: string;
    customerId: string;
    metric: RidePassBenefitMetric | string;
    now?: Date;
    env?: NodeJS.ProcessEnv;
  }): Promise<{ evaluation: RidePassBenefitEvaluation; usage: RidePassUsageRow; pass: any | null; plan: RidePassPlanConfig }> {
    const { companyId, customerId } = this.assertIdentity(input.companyId, input.customerId);
    const now = normalizeNow(input.now);
    const env = input.env ?? process.env;
    const pass = await this.findActivePass(companyId, customerId, now);
    const plan = pass?.planSnapshot
      ? normalizeRidePassPlanSnapshot(pass.planSnapshot, env)
      : resolveRidePassPlanConfig(env);
    const usage = await this.getUsage(companyId, customerId, { now });
    const evaluation = evaluateRidePassBenefit({
      plan,
      pass,
      usage,
      metric: input.metric,
      now,
    });
    return { evaluation, usage, pass, plan };
  }

  /**
   * Consume one benefit unit when the pass is active and the IST-month limit
   * has remaining quota. Idempotent per `referenceId`/`idempotencyKey` (a
   * replay of the same ride/cancellation does not double-count).
   */
  async consumeBenefit(input: {
    companyId: string;
    customerId: string;
    metric: RidePassBenefitMetric | string;
    referenceId?: string;
    idempotencyKey?: string;
    delta?: number;
    now?: Date;
    env?: NodeJS.ProcessEnv;
    actorId?: string;
  }): Promise<RidePassBenefitConsumeResult> {
    const { companyId, customerId } = this.assertIdentity(input.companyId, input.customerId);
    const now = normalizeNow(input.now);
    const env = input.env ?? process.env;
    const metric = clean(input.metric).toLowerCase() as RidePassBenefitMetric;
    if (!(RIDE_PASS_BENEFIT_METRICS as readonly string[]).includes(metric)) {
      throw new BadRequestException({
        code: 'RIDE_PASS_NOT_ACTIVE',
        message: `Unknown pass benefit metric '${metric}'`,
      });
    }
    const pass = await this.findActivePass(companyId, customerId, now);
    const plan = pass?.planSnapshot
      ? normalizeRidePassPlanSnapshot(pass.planSnapshot, env)
      : resolveRidePassPlanConfig(env);
    const usage = await this.getUsage(companyId, customerId, { now });
    const refKey = referenceKeyFor(metric, input.referenceId, input.idempotencyKey);
    const baseEvaluation = evaluateRidePassBenefit({ plan, pass, usage, metric, now: now });
    if (!baseEvaluation.active) {
      return {
        allowed: false,
        applied: false,
        replayed: false,
        reasonCode: 'RIDE_PASS_NOT_ACTIVE',
        evaluation: baseEvaluation,
        usage,
      };
    }
    if (refKey && usage.appliedReferences.includes(refKey)) {
      return {
        allowed: true,
        applied: false,
        replayed: true,
        evaluation: { ...baseEvaluation, allowed: true, reasonCode: undefined },
        usage,
      };
    }
    if (!baseEvaluation.allowed) {
      return {
        allowed: false,
        applied: false,
        replayed: false,
        reasonCode: baseEvaluation.reasonCode || 'PASS_LIMIT_REACHED',
        evaluation: baseEvaluation,
        usage,
      };
    }
    const result = await this.recordUsage({
      companyId,
      customerId,
      metric,
      delta: input.delta ?? 1,
      referenceId: input.referenceId,
      idempotencyKey: input.idempotencyKey,
      now,
      actorId: input.actorId,
    });
    const newUsed = Number(result.usage[COUNTER_FIELD_BY_METRIC[metric]]) || 0;
    const limit = baseEvaluation.limit;
    return {
      allowed: true,
      applied: result.applied,
      replayed: result.replayed,
      evaluation: {
        ...baseEvaluation,
        allowed: true,
        reasonCode: undefined,
        used: newUsed,
        limit,
        remaining: Math.max(0, limit - newUsed),
      },
      usage: result.usage,
    };
  }

  private async resolvePassBenefitContext(
    companyId: string,
    customerId: string,
    now: Date,
    env: NodeJS.ProcessEnv,
  ): Promise<{
    pass: any | null;
    plan: RidePassPlanConfig;
    usage: RidePassUsageRow;
  }> {
    const pass = await this.findActivePass(companyId, customerId, now);
    const plan = pass?.planSnapshot
      ? normalizeRidePassPlanSnapshot(pass.planSnapshot, env)
      : resolveRidePassPlanConfig(env);
    const usage = await this.getUsage(companyId, customerId, { now });
    return { pass, plan, usage };
  }

  /** Read-only rental-coupon entitlement evaluation (Phase 6.2). */
  async evaluateRentalCoupon(input: {
    companyId: string;
    customerId: string;
    bookingSubtotalPaise: number;
    now?: Date;
    env?: NodeJS.ProcessEnv;
  }): Promise<{
    evaluation: RidePassRentalCouponEvaluation;
    usage: RidePassUsageRow;
    pass: any | null;
    plan: RidePassPlanConfig;
  }> {
    const { companyId, customerId } = this.assertIdentity(input.companyId, input.customerId);
    const now = normalizeNow(input.now);
    const env = input.env ?? process.env;
    const { pass, plan, usage } = await this.resolvePassBenefitContext(
      companyId,
      customerId,
      now,
      env,
    );
    const evaluation = evaluateRidePassRentalCoupon({
      plan,
      pass,
      usage,
      bookingSubtotalPaise: input.bookingSubtotalPaise,
      now,
    });
    return { evaluation, usage, pass, plan };
  }

  /**
   * Consume the monthly pass rental coupon once per booking reference. A
   * replay of an already-applied reference stays allowed even at the limit.
   */
  async consumeRentalCoupon(input: {
    companyId: string;
    customerId: string;
    bookingSubtotalPaise: number;
    referenceId?: string;
    idempotencyKey?: string;
    now?: Date;
    env?: NodeJS.ProcessEnv;
    actorId?: string;
  }): Promise<RidePassRentalCouponConsumeResult> {
    const { companyId, customerId } = this.assertIdentity(input.companyId, input.customerId);
    const now = normalizeNow(input.now);
    const env = input.env ?? process.env;
    const { pass, plan, usage } = await this.resolvePassBenefitContext(
      companyId,
      customerId,
      now,
      env,
    );
    const refKey = referenceKeyFor('rental_coupon', input.referenceId, input.idempotencyKey);
    const baseEvaluation = evaluateRidePassRentalCoupon({
      plan,
      pass,
      usage,
      bookingSubtotalPaise: input.bookingSubtotalPaise,
      now,
    });
    if (!baseEvaluation.active) {
      return {
        allowed: false,
        applied: false,
        replayed: false,
        reasonCode: 'RIDE_PASS_NOT_ACTIVE',
        evaluation: baseEvaluation,
        usage,
      };
    }
    if (refKey && usage.appliedReferences.includes(refKey)) {
      if (
        baseEvaluation.reasonCode === 'PASS_COUPON_MIN_BOOKING_NOT_MET' ||
        baseEvaluation.reasonCode === 'PASS_COUPON_NOT_CONFIGURED'
      ) {
        return {
          allowed: false,
          applied: false,
          replayed: false,
          reasonCode: baseEvaluation.reasonCode,
          evaluation: baseEvaluation,
          usage,
        };
      }
      const discountPaise = Math.min(
        Math.max(0, Math.trunc(Number(plan.rentalCouponPaise) || 0)),
        Math.max(0, Math.trunc(Number(baseEvaluation.bookingSubtotalPaise) || 0)),
      );
      return {
        allowed: true,
        applied: false,
        replayed: true,
        evaluation: { ...baseEvaluation, allowed: true, reasonCode: undefined, discountPaise },
        usage,
      };
    }
    if (!baseEvaluation.allowed) {
      return {
        allowed: false,
        applied: false,
        replayed: false,
        reasonCode: baseEvaluation.reasonCode,
        evaluation: baseEvaluation,
        usage,
      };
    }
    const result = await this.recordUsage({
      companyId,
      customerId,
      metric: 'rental_coupon',
      delta: 1,
      referenceId: input.referenceId,
      idempotencyKey: input.idempotencyKey,
      now,
      actorId: input.actorId,
    });
    const used = Number(result.usage.rentalCouponsUsed) || 0;
    return {
      allowed: true,
      applied: result.applied,
      replayed: result.replayed,
      evaluation: {
        ...baseEvaluation,
        allowed: true,
        reasonCode: undefined,
        used,
        remaining: Math.max(0, baseEvaluation.limit - used),
      },
      usage: result.usage,
    };
  }

  /** Read-only delivery-insurance cover-hook evaluation (Phase 6.2). */
  async evaluateDeliveryInsuranceClaim(input: {
    companyId: string;
    customerId: string;
    claimPaise: number;
    now?: Date;
    env?: NodeJS.ProcessEnv;
  }): Promise<{
    evaluation: RidePassDeliveryInsuranceEvaluation;
    usage: RidePassUsageRow;
    pass: any | null;
    plan: RidePassPlanConfig;
  }> {
    const { companyId, customerId } = this.assertIdentity(input.companyId, input.customerId);
    const now = normalizeNow(input.now);
    const env = input.env ?? process.env;
    const { pass, plan, usage } = await this.resolvePassBenefitContext(
      companyId,
      customerId,
      now,
      env,
    );
    const evaluation = evaluateRidePassDeliveryInsuranceClaim({
      plan,
      pass,
      usage,
      claimPaise: input.claimPaise,
      now,
    });
    return { evaluation, usage, pass, plan };
  }

  /**
   * Record one delivery-insurance cover-hook claim (capped at the plan cover
   * per IST month; idempotent per claim reference). Never activates live
   * insurance; delivery D8 sign-off remains pending.
   */
  async consumeDeliveryInsuranceClaim(input: {
    companyId: string;
    customerId: string;
    claimPaise: number;
    referenceId?: string;
    idempotencyKey?: string;
    now?: Date;
    env?: NodeJS.ProcessEnv;
    actorId?: string;
  }): Promise<RidePassDeliveryInsuranceConsumeResult> {
    const { companyId, customerId } = this.assertIdentity(input.companyId, input.customerId);
    const now = normalizeNow(input.now);
    const env = input.env ?? process.env;
    const { pass, plan, usage } = await this.resolvePassBenefitContext(
      companyId,
      customerId,
      now,
      env,
    );
    const refKey = referenceKeyFor(
      'delivery_insurance_claim',
      input.referenceId,
      input.idempotencyKey,
    );
    const baseEvaluation = evaluateRidePassDeliveryInsuranceClaim({
      plan,
      pass,
      usage,
      claimPaise: input.claimPaise,
      now,
    });
    if (!baseEvaluation.active) {
      return {
        allowed: false,
        applied: false,
        replayed: false,
        reasonCode: 'RIDE_PASS_NOT_ACTIVE',
        evaluation: baseEvaluation,
        usage,
      };
    }
    if (refKey && usage.appliedReferences.includes(refKey)) {
      if (baseEvaluation.reasonCode === 'PASS_INSURANCE_COVER_NOT_CONFIGURED') {
        return {
          allowed: false,
          applied: false,
          replayed: false,
          reasonCode: baseEvaluation.reasonCode,
          evaluation: baseEvaluation,
          usage,
        };
      }
      const coverPaise = Math.max(0, Math.trunc(Number(plan.deliveryInsuranceCoverPaise) || 0));
      const claimPaise = Math.max(0, Math.trunc(Number(baseEvaluation.claimPaise) || 0));
      const approvedPaise = Math.min(claimPaise, coverPaise);
      return {
        allowed: true,
        applied: false,
        replayed: true,
        evaluation: {
          ...baseEvaluation,
          allowed: true,
          reasonCode: undefined,
          approvedPaise,
          uncoveredPaise: claimPaise - approvedPaise,
        },
        usage,
      };
    }
    if (!baseEvaluation.allowed) {
      return {
        allowed: false,
        applied: false,
        replayed: false,
        reasonCode: baseEvaluation.reasonCode,
        evaluation: baseEvaluation,
        usage,
      };
    }
    const result = await this.recordUsage({
      companyId,
      customerId,
      metric: 'delivery_insurance_claim',
      delta: 1,
      referenceId: input.referenceId,
      idempotencyKey: input.idempotencyKey,
      now,
      actorId: input.actorId,
    });
    const used = Number(result.usage.deliveryInsuranceClaimsUsed) || 0;
    return {
      allowed: true,
      applied: result.applied,
      replayed: result.replayed,
      evaluation: {
        ...baseEvaluation,
        allowed: true,
        reasonCode: undefined,
        used,
        remaining: Math.max(0, baseEvaluation.limit - used),
      },
      usage: result.usage,
    };
  }

  /** Read-only surge-cap hook evaluation (inactive until surge pricing exists). */
  async evaluateSurgeCap(input: {
    companyId: string;
    customerId: string;
    requestedSurgeBps: number;
    now?: Date;
    env?: NodeJS.ProcessEnv;
  }): Promise<{
    evaluation: RidePassSurgeCapEvaluation;
    pass: any | null;
    plan: RidePassPlanConfig;
  }> {
    const { companyId, customerId } = this.assertIdentity(input.companyId, input.customerId);
    const now = normalizeNow(input.now);
    const env = input.env ?? process.env;
    const { pass, plan } = await this.resolvePassBenefitContext(
      companyId,
      customerId,
      now,
      env,
    );
    const evaluation = evaluateRidePassSurgeCap({
      plan,
      pass,
      requestedSurgeBps: input.requestedSurgeBps,
      now,
    });
    return { evaluation, pass, plan };
  }

  /** Entitlement snapshot for `GET /portal/pass` / quote/cancel hooks (P6.2). */
  async getEntitlementSnapshot(
    companyIdInput: string,
    customerIdInput: string,
    options: { now?: Date; env?: NodeJS.ProcessEnv } = {},
  ): Promise<RidePassEntitlementSnapshot> {
    const { companyId, customerId } = this.assertIdentity(companyIdInput, customerIdInput);
    const now = normalizeNow(options.now);
    const env = options.env ?? process.env;
    await this.expireDuePass(companyId, customerId, now);
    const activePass = await findOneLean(this.passes, { companyId, customerId, isActive: true });
    const activeValid =
      activePass &&
      ['active', 'cancelled_at_period_end'].includes(String(activePass.status ?? '').trim().toLowerCase())
        ? activePass
        : null;
    const latestRows = activeValid
      ? []
      : await findManyLean(
          this.passes,
          { companyId, customerId },
          undefined,
          { sort: { createdAt: -1 }, limit: 1 },
        );
    const latest = activeValid ?? latestRows[0] ?? null;
    const plan = activeValid?.planSnapshot
      ? normalizeRidePassPlanSnapshot(activeValid.planSnapshot, env)
      : resolveRidePassPlanConfig(env);
    const usageRow = await this.getUsage(companyId, customerId, { now });
    const view = buildRidePassEntitlementsView({
      pass: activeValid ?? latest ?? null,
      usage: usageRow,
      plan,
      now,
    });
    return {
      ...view,
      pass: activeValid ?? latest ?? null,
      activePass: activeValid ?? null,
      plan,
      usageRow,
    };
  }
}
