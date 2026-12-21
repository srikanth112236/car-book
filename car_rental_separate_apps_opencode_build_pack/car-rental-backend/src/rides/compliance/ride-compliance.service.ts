import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { AuditLogService } from '../../common/audit/audit-log.service';
import type { AuthUser } from '../../common/decorators/current-user.decorator';
import { Rider } from '../../delivery/riders/schemas/rider.schema';
import type { RiderComplianceUpdateDto } from '../contracts/rider-ride.dto';
import { RideFinancial, type RideFinancialDocument } from '../finance/schemas/ride-financial.schema';
import {
  findManyLean,
  findOneAndUpdateLean,
  findOneLean,
  updateOneModel,
} from '../rides/ride-store.utils';
import {
  RiderComplianceState,
  type RiderComplianceStateDocument,
} from './schemas/rider-compliance-state.schema';
import {
  RIDE_ABUSE_OVERRIDE_RATE_BPS,
  assertValidSlabOverrideRateBps,
  effectiveRidePaymentPolicyLabel,
  evaluateRideRollingOnlinePolicy,
  isOnlineOnlyPolicy,
  normalizeRidePaymentPolicy,
  normalizeSlabOverrideRateBps,
  resolveRideOnlinePolicyConfig,
  type RideOnlinePolicyConfig,
  type RideRollingOnlinePolicyResult,
} from './rider-compliance.rules';

/**
 * Local Rides rider compliance state service (Phase 3.4).
 *
 * - Maintains the materialized rolling online ratio/policy (window config,
 *   40% threshold, 45% recovery hysteresis) from immutable `ride_financials`
 *   completion history; called after every new financial record.
 * - Exposes audited admin compliance reads/updates (`rides.compliance.manage`):
 *   slab/abuse override (15% + ONLINE_ONLY), explicit ONLINE_ONLY override,
 *   clear overrides, and compliance cooldown window.
 * - Ledger materialized balances (payable/dues) on the same row are never
 *   overwritten by compliance updates.
 */

export const RIDE_COMPLIANCE_AUDIT_ACTIONS = {
  policyRecalculated: 'rides.compliance.online_policy_recalculated',
  updated: 'rides.compliance.updated',
} as const;

export interface RecomputeComplianceInput {
  companyId: string;
  riderId: string;
  now?: Date;
  env?: NodeJS.ProcessEnv;
  session?: any;
}

export interface RecomputeComplianceResult {
  state: any;
  evaluation: RideRollingOnlinePolicyResult;
  rollingPaymentPolicy: 'standard' | 'online_only';
  effectivePaymentPolicy: 'standard' | 'online_only';
  config: RideOnlinePolicyConfig;
  recentPaymentModes: string[];
}

function clean(value: unknown, label: string): string {
  const text = typeof value === 'string' ? value.trim() : '';
  if (!text) throw new BadRequestException(`${label} is required`);
  return text;
}

function asDate(value: unknown): Date | null {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(String(value));
  return Number.isFinite(date.getTime()) ? date : null;
}

function normalizeNowDate(value?: Date): Date {
  return value instanceof Date && Number.isFinite(value.getTime()) ? value : new Date();
}

function actorIdOf(user: AuthUser): string {
  return String((user as any)?.sub ?? (user as any)?.id ?? (user as any)?._id ?? (user as any)?.email ?? 'admin');
}

@Injectable()
export class RideComplianceService {
  constructor(
    @InjectModel(RiderComplianceState.name)
    private readonly states: Model<RiderComplianceStateDocument>,
    @InjectModel(RideFinancial.name)
    private readonly financials: Model<RideFinancialDocument>,
    @Optional() @InjectModel(Rider.name) private readonly riders?: Model<any>,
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

  private companyId(user: AuthUser): string {
    const companyId = String(user?.companyId ?? '').trim();
    if (!companyId) throw new ForbiddenException({ code: 'RIDE_FORBIDDEN', message: 'No company scope' });
    return companyId;
  }

  private async assertRiderExists(companyId: string, riderId: string): Promise<void> {
    if (!this.riders) return;
    const rider = await findOneLean(this.riders, { companyId, riderId });
    if (!rider) {
      throw new NotFoundException({ code: 'RIDER_NOT_FOUND', message: 'Rider not found', riderId });
    }
  }

  /** Ensure a compliance row exists; never overwrites balances/overrides. */
  async ensureState(companyIdInput: string, riderIdInput: string, session?: any): Promise<any> {
    const companyId = clean(companyIdInput, 'companyId');
    const riderId = clean(riderIdInput, 'riderId');
    for (let attempt = 0; attempt < 6; attempt += 1) {
      try {
        const row = await findOneAndUpdateLean(
          this.states,
          { companyId, riderId },
          {
            $setOnInsert: {
              paymentPolicy: 'standard',
              rollingPaymentPolicy: 'standard',
              onlineSharePct: 0,
              rollingWindowRides: 0,
              recentPaymentModes: [],
              duesPaise: 0,
              payablePaise: 0,
              signedBalancePaise: 0,
              duesCaps: {},
              onlineOnlyOverride: false,
              blocked: false,
              version: 0,
            },
          },
          { upsert: true, new: true },
          session,
        );
        if (row) return row;
      } catch (error: any) {
        if (error?.code !== 11000 && !error?.keyPattern) throw error;
      }
    }
    const existing = await findOneLean(this.states, { companyId, riderId }, session);
    if (existing) return existing;
    throw new BadRequestException('Could not initialize rider compliance state');
  }

  /** Tenant-scoped state lookup without creating a row (used by finance). */
  async getState(companyIdInput: string, riderIdInput: string, session?: any): Promise<any | null> {
    const companyId = clean(companyIdInput, 'companyId');
    const riderId = clean(riderIdInput, 'riderId');
    return findOneLean(this.states, { companyId, riderId }, session);
  }

  /** Effective slab override in bps for completion/offer previews, if any. */
  async getSlabOverrideRateBps(
    companyIdInput: string,
    riderIdInput: string,
    session?: any,
  ): Promise<number | undefined> {
    const state = await this.getState(companyIdInput, riderIdInput, session);
    return normalizeSlabOverrideRateBps(state?.slabOverrideRateBps);
  }

  private async recentPaymentModes(
    companyId: string,
    riderId: string,
    windowRides: number,
    session?: any,
  ): Promise<string[]> {
    const rows = await findManyLean(
      this.financials,
      { companyId, riderId },
      session,
      { sort: { completedAt: -1 }, limit: windowRides },
    );
    return rows
      .map((row: any) => String(row?.paymentMode ?? '').trim().toLowerCase())
      .filter(Boolean);
  }

  /**
   * Recompute the rolling online ratio/policy after a ride financial record is
   * created. Idempotent: derived from immutable recent financials + current
   * override flags; balances are untouched. Hysteresis uses the prior rolling
   * policy (not admin overrides) so clearing an override returns to the true
   * rolling rule result.
   */
  async recomputeAfterCompletion(input: RecomputeComplianceInput): Promise<RecomputeComplianceResult> {
    if (!input || typeof input !== 'object') throw new BadRequestException('compliance recompute input is required');
    const companyId = clean(input.companyId, 'companyId');
    const riderId = clean(input.riderId, 'riderId');
    const now = normalizeNowDate(input.now);
    const env = input.env ?? process.env;
    const config = resolveRideOnlinePolicyConfig(env);

    const state = await this.ensureState(companyId, riderId, input.session);
    const modes = await this.recentPaymentModes(companyId, riderId, config.windowRides, input.session);
    const previousRolling = normalizeRidePaymentPolicy(
      state?.rollingPaymentPolicy ?? state?.paymentPolicy ?? 'standard',
    );
    const evaluation = evaluateRideRollingOnlinePolicy({
      recentPaymentModes: modes,
      currentlyOnlineOnly: previousRolling === 'online_only',
      env,
      config,
    });
    const rollingPaymentPolicy = evaluation.paymentPolicy;
    const overrideActive =
      state?.onlineOnlyOverride === true || normalizeSlabOverrideRateBps(state?.slabOverrideRateBps) !== undefined;
    const effectivePaymentPolicy: 'standard' | 'online_only' = overrideActive ? 'online_only' : rollingPaymentPolicy;
    const updateSet = {
      rollingPaymentPolicy,
      paymentPolicy: effectivePaymentPolicy,
      onlineSharePct: evaluation.onlineSharePct,
      rollingWindowRides: evaluation.rollingWindowRides,
      recentPaymentModes: [...evaluation.recentPaymentModes],
      policyReason: overrideActive ? 'override_online_only' : evaluation.reason ?? 'evaluated',
      policyEvaluatedAt: now,
    };
    await updateOneModel(
      this.states,
      { companyId, riderId },
      { $set: updateSet, $inc: { version: 1 } },
      input.session,
    );
    const updated =
      (await findOneLean(this.states, { companyId, riderId }, input.session)) ?? { ...state, ...updateSet };
    await this.writeAudit({
      companyId,
      actorId: 'system',
      action: RIDE_COMPLIANCE_AUDIT_ACTIONS.policyRecalculated,
      entity: 'rides.compliance',
      entityId: riderId,
      after: {
        riderId,
        onlineSharePct: evaluation.onlineSharePct,
        rollingWindowRides: evaluation.rollingWindowRides,
        rollingPaymentPolicy,
        paymentPolicy: effectivePaymentPolicy,
        overrideActive,
        reason: updateSet.policyReason,
        windowRides: config.windowRides,
        minSampleRides: config.minSampleRides,
        minOnlineSharePct: config.minOnlineSharePct,
        recoveryHysteresisPct: config.recoveryHysteresisPct,
      },
    });
    return {
      state: updated,
      evaluation,
      rollingPaymentPolicy,
      effectivePaymentPolicy,
      config,
      recentPaymentModes: [...evaluation.recentPaymentModes],
    };
  }

  /** Map a compliance row to the locked `RiderComplianceDto` shape (effective policy). */
  toComplianceDto(state: Record<string, any>, companyId: string, riderId: string, nowInput?: Date): Record<string, any> {
    const now = normalizeNowDate(nowInput);
    const effectivePolicy = isOnlineOnlyPolicy(state) ? 'online_only' : 'standard';
    const cooldownDate = asDate(state?.cooldownUntil);
    const cooldownActive = Boolean(cooldownDate && cooldownDate.getTime() > now.getTime());
    const slabOverride = normalizeSlabOverrideRateBps(state?.slabOverrideRateBps);
    const reason = state?.overrideReason ?? state?.reason ?? state?.policyReason;
    const updatedAt = asDate(state?.updatedAt);
    const dto: Record<string, any> = {
      riderId,
      paymentPolicy: effectivePolicy,
      paymentPolicyLabel: effectiveRidePaymentPolicyLabel({ paymentPolicy: effectivePolicy }),
      rollingPaymentPolicy: normalizeRidePaymentPolicy(
        state?.rollingPaymentPolicy ?? effectivePolicy,
      ),
      onlineSharePct: Math.max(0, Math.min(100, Math.trunc(Number(state?.onlineSharePct) || 0))),
      rollingWindowRides: Math.max(0, Math.trunc(Number(state?.rollingWindowRides) || 0)),
      payablePaise: Math.max(0, Math.trunc(Number(state?.payablePaise) || 0)),
      duesPaise: Math.max(0, Math.trunc(Number(state?.duesPaise) || 0)),
      onlineOnlyOverride: state?.onlineOnlyOverride === true,
      cooldownActive,
      ...(slabOverride !== undefined ? { slabOverrideRateBps: slabOverride } : {}),
      ...(state?.duesCaps && typeof state.duesCaps === 'object' && Object.keys(state.duesCaps).length
        ? { duesCaps: { ...state.duesCaps } }
        : {}),
      ...(reason ? { reason: String(reason) } : {}),
      ...(updatedAt ? { updatedAt: updatedAt.toISOString() } : {}),
      ...(cooldownDate ? { cooldownUntil: cooldownDate.toISOString() } : {}),
      ...(state?.cooldownReason ? { cooldownReason: String(state.cooldownReason) } : {}),
    };
    return dto;
  }

  /** Admin GET /admin/rides/riders/:riderId/compliance. */
  async getRiderCompliance(
    user: AuthUser,
    riderIdInput: string,
    options: { now?: Date; env?: NodeJS.ProcessEnv } = {},
  ): Promise<Record<string, any>> {
    const companyId = this.companyId(user);
    const riderId = clean(riderIdInput, 'riderId');
    const now = normalizeNowDate(options.now);
    await this.assertRiderExists(companyId, riderId);
    let state = await this.ensureState(companyId, riderId);
    if (!state?.policyEvaluatedAt) {
      const config = resolveRideOnlinePolicyConfig(options.env ?? process.env);
      const modes = await this.recentPaymentModes(companyId, riderId, config.windowRides);
      if (modes.length > 0) {
        const recomputed = await this.recomputeAfterCompletion({
          companyId,
          riderId,
          now,
          env: options.env,
        });
        state = recomputed.state;
      }
    }
    return this.toComplianceDto(state, companyId, riderId, now);
  }

  /**
   * Admin PATCH /admin/rides/riders/:riderId/compliance.
   * Audited overrides: slab/abuse lock (15% + ONLINE_ONLY), explicit
   * ONLINE_ONLY, clear overrides (returns to rolling policy), dues cap
   * override (softPaise/hardPaise) and clear caps, cooldown window.
   */
  async updateRiderCompliance(
    user: AuthUser,
    riderIdInput: string,
    dto: RiderComplianceUpdateDto | Record<string, any>,
    options: { now?: Date; env?: NodeJS.ProcessEnv } = {},
  ): Promise<Record<string, any>> {
    const companyId = this.companyId(user);
    const riderId = clean(riderIdInput, 'riderId');
    if (!dto || typeof dto !== 'object') throw new BadRequestException('compliance update is required');
    const reason = typeof dto.reason === 'string' ? dto.reason.trim() : '';
    if (reason.length < 5 || reason.length > 500) {
      throw new BadRequestException('reason is required (5..500 characters)');
    }
    const now = normalizeNowDate(options.now);
    const actorId = actorIdOf(user);
    const hasCapsAction = dto.duesCaps !== undefined || dto.clearDuesCaps === true;
    const hasOverrideAction =
      dto.clearOverrides === true ||
      dto.slabOverrideRateBps !== undefined ||
      dto.onlineOnlyOverride !== undefined ||
      hasCapsAction;
    const hasCooldownAction = dto.clearCooldown === true || dto.cooldownUntil !== undefined;
    if (!hasOverrideAction && !hasCooldownAction) {
      throw new BadRequestException('At least one compliance change is required');
    }
    if (dto.clearOverrides === true && (dto.slabOverrideRateBps !== undefined || dto.onlineOnlyOverride !== undefined)) {
      throw new BadRequestException('clearOverrides cannot be combined with override values');
    }
    if (dto.clearDuesCaps === true && dto.duesCaps !== undefined) {
      throw new BadRequestException('clearDuesCaps cannot be combined with duesCaps');
    }
    if (dto.clearCooldown === true && dto.cooldownUntil !== undefined) {
      throw new BadRequestException('clearCooldown cannot be combined with cooldownUntil');
    }

    let normalizedDuesCaps: { softPaise?: number; hardPaise?: number } | null = null;
    if (dto.duesCaps !== undefined) {
      const rawCaps: any = dto.duesCaps;
      if (!rawCaps || typeof rawCaps !== 'object' || Array.isArray(rawCaps)) {
        throw new BadRequestException('duesCaps must be an object with softPaise and/or hardPaise');
      }
      const keys = Object.keys(rawCaps);
      if (keys.some((key) => key !== 'softPaise' && key !== 'hardPaise')) {
        throw new BadRequestException('duesCaps accepts only softPaise and hardPaise');
      }
      const rawSoft = rawCaps.softPaise;
      const rawHard = rawCaps.hardPaise;
      const hasSoft = rawSoft !== undefined && rawSoft !== null;
      const hasHard = rawHard !== undefined && rawHard !== null;
      if (!hasSoft && !hasHard) {
        throw new BadRequestException('duesCaps requires softPaise and/or hardPaise');
      }
      const soft = hasSoft ? Number(rawSoft) : undefined;
      const hard = hasHard ? Number(rawHard) : undefined;
      if (hasSoft && (soft === undefined || !Number.isSafeInteger(soft) || soft < 0)) {
        throw new BadRequestException('duesCaps.softPaise must be a non-negative integer paise amount');
      }
      if (hasHard && (hard === undefined || !Number.isSafeInteger(hard) || hard < 0)) {
        throw new BadRequestException('duesCaps.hardPaise must be a non-negative integer paise amount');
      }
      if (soft !== undefined && hard !== undefined && soft > hard) {
        throw new BadRequestException('duesCaps.softPaise must be less than or equal to duesCaps.hardPaise');
      }
      normalizedDuesCaps = {
        ...(soft !== undefined ? { softPaise: soft } : {}),
        ...(hard !== undefined ? { hardPaise: hard } : {}),
      };
    }

    await this.assertRiderExists(companyId, riderId);
    const before = await this.ensureState(companyId, riderId);

    const rollingPolicy = normalizeRidePaymentPolicy(
      before.rollingPaymentPolicy ?? before.paymentPolicy ?? 'standard',
    );
    let slabOverride = normalizeSlabOverrideRateBps(before.slabOverrideRateBps);
    let onlineOnlyOverride = before.onlineOnlyOverride === true;
    const set: Record<string, any> = {
      rollingPaymentPolicy: rollingPolicy,
      updatedBy: actorId,
      reason,
    };
    const unset: Record<string, any> = {};

    if (dto.clearOverrides === true) {
      slabOverride = undefined;
      onlineOnlyOverride = false;
      unset.slabOverrideRateBps = 1;
      set.onlineOnlyOverride = false;
      set.overrideClearedAt = now;
      set.overrideReason = reason;
      set.overrideAppliedBy = actorId;
      set.overrideAppliedAt = now;
      set.policyReason = 'override_cleared';
    } else if (dto.slabOverrideRateBps !== undefined || dto.onlineOnlyOverride !== undefined) {
      if (dto.slabOverrideRateBps !== undefined) {
        slabOverride = assertValidSlabOverrideRateBps(dto.slabOverrideRateBps);
        if (dto.onlineOnlyOverride === false) {
          throw new BadRequestException(
            `Slab/abuse override (${RIDE_ABUSE_OVERRIDE_RATE_BPS} bps canonical) requires ONLINE_ONLY; onlineOnlyOverride cannot be false`,
          );
        }
        // Abuse guardrail: setting a slab override keeps the rider ONLINE_ONLY
        // unless an explicit clearOverrides action is used.
        if (dto.onlineOnlyOverride === undefined) onlineOnlyOverride = true;
      }
      if (dto.onlineOnlyOverride !== undefined) {
        onlineOnlyOverride = dto.onlineOnlyOverride === true;
        if (!onlineOnlyOverride && slabOverride !== undefined) {
          throw new BadRequestException('onlineOnlyOverride cannot be false while slabOverrideRateBps is set; use clearOverrides');
        }
      }
      if (slabOverride !== undefined) {
        set.slabOverrideRateBps = slabOverride;
        unset.overrideClearedAt = 1;
      } else {
        unset.slabOverrideRateBps = 1;
      }
      set.onlineOnlyOverride = onlineOnlyOverride;
      set.overrideReason = reason;
      set.overrideAppliedBy = actorId;
      set.overrideAppliedAt = now;
      set.policyReason = slabOverride !== undefined || onlineOnlyOverride ? 'admin_override' : rollingPolicy;
      unset.overrideClearedAt = 1;
    }

    if (dto.clearDuesCaps === true) {
      unset.duesCaps = 1;
    } else if (normalizedDuesCaps) {
      set.duesCaps = normalizedDuesCaps;
    }

    if (dto.clearCooldown === true) {
      unset.cooldownUntil = 1;
      unset.cooldownStartedAt = 1;
      unset.cooldownReason = 1;
    } else if (dto.cooldownUntil !== undefined) {
      const cooldownUntil = asDate(dto.cooldownUntil);
      if (!cooldownUntil) throw new BadRequestException('cooldownUntil must be a valid ISO date');
      set.cooldownUntil = cooldownUntil;
      set.cooldownStartedAt = now;
      set.cooldownReason = reason;
    }

    const overrideActive = onlineOnlyOverride || slabOverride !== undefined;
    set.paymentPolicy = overrideActive ? 'online_only' : rollingPolicy;
    set.rollingPaymentPolicy = rollingPolicy;

    await updateOneModel(
      this.states,
      { companyId, riderId },
      {
        $set: set,
        ...(Object.keys(unset).length ? { $unset: unset } : {}),
        $inc: { version: 1 },
      },
    );
    const updated = (await findOneLean(this.states, { companyId, riderId })) ?? { ...before, ...set };
    const beforeDto = this.toComplianceDto(before, companyId, riderId, now);
    const afterDto = this.toComplianceDto(updated, companyId, riderId, now);
    await this.writeAudit({
      companyId,
      actorId,
      action: RIDE_COMPLIANCE_AUDIT_ACTIONS.updated,
      entity: 'rides.compliance',
      entityId: riderId,
      before: {
        paymentPolicy: beforeDto.paymentPolicy,
        rollingPaymentPolicy: beforeDto.rollingPaymentPolicy,
        slabOverrideRateBps: beforeDto.slabOverrideRateBps ?? null,
        onlineOnlyOverride: beforeDto.onlineOnlyOverride,
        duesCaps: beforeDto.duesCaps ?? null,
        cooldownUntil: beforeDto.cooldownUntil ?? null,
      },
      after: {
        paymentPolicy: afterDto.paymentPolicy,
        paymentPolicyLabel: afterDto.paymentPolicyLabel,
        rollingPaymentPolicy: afterDto.rollingPaymentPolicy,
        slabOverrideRateBps: afterDto.slabOverrideRateBps ?? null,
        onlineOnlyOverride: afterDto.onlineOnlyOverride,
        duesCaps: afterDto.duesCaps ?? null,
        cooldownUntil: afterDto.cooldownUntil ?? null,
        cooldownActive: afterDto.cooldownActive,
        clearedOverrides: dto.clearOverrides === true,
        clearedDuesCaps: dto.clearDuesCaps === true,
        clearedCooldown: dto.clearCooldown === true,
        reason,
      },
    });
    return afterDto;
  }
}
