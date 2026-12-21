import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { randomBytes } from 'crypto';
import { Model } from 'mongoose';
import { AuditLogService } from '../../common/audit/audit-log.service';
import type { AuthUser } from '../../common/decorators/current-user.decorator';
import { Rider } from '../../delivery/riders/schemas/rider.schema';
import type { RideRiderPrincipal } from '../security/ride-rider-auth';
import type { RiderLedgerAdjustmentDto } from '../contracts/rider-ride.dto';
import {
  RIDE_COMMISSION_SLABS,
  RIDE_DUES_CAPS_PAISE,
  RIDE_ONLINE_POLICY,
  commissionSlabForRideNumber,
  istDayKey,
} from '../contracts/ride-money.rules';
import { RideComplianceService } from '../compliance/ride-compliance.service';
import {
  evaluateRideRollingOnlinePolicy,
  isOnlineOnlyPolicy,
  normalizeSlabOverrideRateBps,
  resolveRideOnlinePolicyConfig,
  ridePaymentPolicyLabel,
} from '../compliance/rider-compliance.rules';
import { findManyLean, findOneLean } from '../rides/ride-store.utils';
import { MobilityLedgerService } from './mobility-ledger.service';
import { RideDailyCounter, type RideDailyCounterDocument } from './schemas/ride-daily-counter.schema';
import { RideFinancial, type RideFinancialDocument } from './schemas/ride-financial.schema';
import {
  RideSettlementTransfer,
  type RideSettlementTransferDocument,
} from './schemas/ride-settlement-transfer.schema';
import {
  buildRidePayoutUxData,
  isRideFreeInstantConsumedStatus,
  resolveRideIstDayBounds,
} from './ride-payout-policy.rules';

/**
 * Local Rides rider finance summary + ledger feed + admin adjustments (Phase 3.6).
 *
 * Summary combines the materialized append-only ledger balance, today's
 * immutable ride financials (IST day), today's slab progress, and the rolling
 * online-ratio policy snapshot. Ledger entries expose signed paise with a
 * chronological running `balanceAfterPaise` in newest-first pages.
 */

export const RIDE_LEDGER_ADJUSTMENT_AUDIT_ACTION = 'rides.ledger.admin_adjustment';

function clean(value: unknown, label: string): string {
  const text = typeof value === 'string' ? value.trim() : '';
  if (!text) throw new BadRequestException(`${label} is required`);
  return text;
}

function iso(value: unknown): string {
  if (!value) return new Date(0).toISOString();
  const date = value instanceof Date ? value : new Date(String(value));
  return Number.isFinite(date.getTime()) ? date.toISOString() : new Date(0).toISOString();
}

function actorIdOf(user: AuthUser): string {
  return String((user as any)?.sub || (user as any)?.email || 'admin').trim() || 'admin';
}

function istDayBounds(now: Date): { dayKey: string; start: Date; end: Date } {
  const dayKey = istDayKey(now);
  const [year, month, day] = dayKey.split('-').map(Number);
  const start = new Date(Date.UTC(year, month - 1, day) - 330 * 60_000);
  return { dayKey, start, end: new Date(start.getTime() + 86_400_000) };
}

export function toRiderLedgerEntryDto(entry: any, balanceAfterPaise?: number): Record<string, any> {
  const dto: Record<string, any> = {
    entryId: String(entry?.entryId ?? ''),
    riderId: String(entry?.riderId ?? ''),
    type: String(entry?.type ?? ''),
    amountPaise: Math.trunc(Number(entry?.amountPaise) || 0),
    ...(entry?.balanceAfterPaise !== undefined && entry?.balanceAfterPaise !== null
      ? { balanceAfterPaise: Math.trunc(Number(entry.balanceAfterPaise) || 0) }
      : balanceAfterPaise !== undefined
        ? { balanceAfterPaise: Math.trunc(Number(balanceAfterPaise) || 0) }
        : {}),
    ...(entry?.rideId ? { rideId: String(entry.rideId) } : {}),
    ...(entry?.referenceType ? { referenceType: String(entry.referenceType) } : {}),
    ...(entry?.referenceId ? { referenceId: String(entry.referenceId) } : {}),
    ...(entry?.description ? { description: String(entry.description).slice(0, 300) } : {}),
    occurredAt: iso(entry?.occurredAt),
  };
  return dto;
}

@Injectable()
export class RideFinanceSummaryService {
  constructor(
    @InjectModel(RideFinancial.name) private readonly financials: Model<RideFinancialDocument>,
    @InjectModel(RideDailyCounter.name) private readonly counters: Model<RideDailyCounterDocument>,
    private readonly ledger: MobilityLedgerService,
    private readonly compliance: RideComplianceService,
    @Optional() @InjectModel(Rider.name) private readonly riders?: Model<any>,
    @Optional() private readonly audit?: AuditLogService,
    @Optional() @InjectModel(RideSettlementTransfer.name)
    private readonly transfers?: Model<RideSettlementTransferDocument>,
  ) {}

  private async writeAudit(entry: any): Promise<void> {
    if (!this.audit) return;
    try {
      await this.audit.write(entry);
    } catch {
      /* audit best-effort in unit harness */
    }
  }

  private riderIdentity(rider: RideRiderPrincipal): { companyId: string; riderId: string } {
    const companyId = String(rider?.companyId || '').trim();
    const riderId = String(rider?.riderId || '').trim();
    if (!companyId || !riderId) {
      throw new ForbiddenException({ code: 'RIDE_FORBIDDEN', message: 'Rider identity is incomplete' });
    }
    return { companyId, riderId };
  }

  /**
   * Rider app finance summary: balance/dues, today's earnings/rides/commission,
   * slab progress (next ride's locked slab), online ratio + rolling policy
   * snapshot, class dues caps, instant payout defaults and commission slabs.
   */
  async getFinanceSummary(
    rider: RideRiderPrincipal,
    options: { now?: Date; env?: NodeJS.ProcessEnv } = {},
  ): Promise<Record<string, any>> {
    const { companyId, riderId } = this.riderIdentity(rider);
    const now =
      options.now instanceof Date && Number.isFinite(options.now.getTime()) ? options.now : new Date();
    const env = options.env ?? process.env;
    const { dayKey, start, end } = istDayBounds(now);

    const balance = await this.ledger.getBalance(companyId, riderId);
    const counter = await findOneLean(this.counters, { riderId, istDayKey: dayKey });
    const todayRows = await findManyLean(
      this.financials,
      { companyId, riderId, completedAt: { $gte: start, $lt: end } },
      undefined,
      { sort: { completedAt: -1 }, limit: 100_000 },
    );
    const todayRideCount = Math.max(Number(counter?.completedRides ?? 0) || 0, todayRows.length);
    let todayCommissionPaise = 0;
    let todayEarningsPaise = 0;
    for (const row of todayRows) {
      const commission = Math.trunc(Number(row?.commissionPaise) || 0);
      const net =
        row?.riderFareNetPaise !== undefined && row?.riderFareNetPaise !== null
          ? Math.trunc(Number(row.riderFareNetPaise) || 0)
          : Math.trunc(Number(row?.commissionBasePaise) || 0) - commission;
      todayCommissionPaise += commission;
      todayEarningsPaise += net;
    }
    if (todayEarningsPaise < 0) todayEarningsPaise = 0;
    if (todayCommissionPaise < 0) todayCommissionPaise = 0;

    const state = await this.compliance.getState(companyId, riderId).catch(() => null);
    const nextRidePosition = todayRideCount + 1;
    const baseSlab = commissionSlabForRideNumber(nextRidePosition);
    const overrideRateBps = normalizeSlabOverrideRateBps(state?.slabOverrideRateBps);
    const effectiveRateBps = overrideRateBps !== undefined ? overrideRateBps : baseSlab.rateBps;
    const nextSlabRidesRemaining = baseSlab.toRide ? Math.max(0, baseSlab.toRide - todayRideCount) : 0;

    const config = resolveRideOnlinePolicyConfig(env);
    let onlineSharePct = Math.max(0, Math.min(100, Math.trunc(Number(state?.onlineSharePct) || 0)));
    let rollingWindowRides = Math.max(0, Math.trunc(Number(state?.rollingWindowRides) || 0));
    let effectivePolicy: 'standard' | 'online_only' = isOnlineOnlyPolicy(state)
      ? 'online_only'
      : 'standard';
    if (!state || (!state.policyEvaluatedAt && onlineSharePct === 0 && rollingWindowRides === 0)) {
      const recent = await findManyLean(
        this.financials,
        { companyId, riderId },
        undefined,
        { sort: { completedAt: -1 }, limit: config.windowRides },
      );
      const evaluated = evaluateRideRollingOnlinePolicy({
        recentPaymentModes: recent.map((row: any) => String(row?.paymentMode ?? '')),
        currentlyOnlineOnly: false,
        env,
        config,
      });
      onlineSharePct = evaluated.onlineSharePct;
      rollingWindowRides = evaluated.rollingWindowRides;
      if (!isOnlineOnlyPolicy(state)) {
        effectivePolicy = evaluated.paymentPolicy;
      }
    }
    const forcedOnlineOnly = isOnlineOnlyPolicy(state);
    if (forcedOnlineOnly) effectivePolicy = 'online_only';

    const duesCaps: Record<string, any> = {};
    for (const [klass, caps] of Object.entries(RIDE_DUES_CAPS_PAISE)) {
      duesCaps[klass] = { ...caps };
    }
    if (state?.duesCaps && typeof state.duesCaps === 'object' && Object.keys(state.duesCaps).length) {
      duesCaps.override = { ...state.duesCaps };
    }

    const commissionSlabs = RIDE_COMMISSION_SLABS.map((entry) => ({
      slab: entry.slab,
      fromRide: entry.fromRide,
      toRide: entry.toRide,
      rateBps: entry.rateBps,
      ratePercent: entry.rateBps / 100,
      label: `slab_${entry.slab}_${entry.fromRide}-${entry.toRide ?? 'plus'}`,
      current: entry.slab === baseSlab.slab,
    }));

    let freeInstantUsedToday = 0;
    if (this.transfers && typeof this.transfers.find === 'function') {
      const { start, end } = resolveRideIstDayBounds(now);
      const transferRows = await findManyLean(
        this.transfers,
        {
          companyId,
          riderId,
          payoutSpeed: 'instant',
          freeInstantApplied: true,
          createdAt: { $gte: start, $lt: end },
        },
        undefined,
        { limit: 1000 },
      );
      freeInstantUsedToday = transferRows.filter((row: any) =>
        isRideFreeInstantConsumedStatus(row?.status),
      ).length;
    }
    const payablePaise = Math.max(0, Math.trunc(Number(balance.payablePaise) || 0));
    const duesPaise = Math.max(0, Math.trunc(Number(balance.duesPaise) || 0));
    const instantPayout = buildRidePayoutUxData({
      payablePaise,
      duesPaise,
      onlineSharePct,
      freeInstantUsedToday,
      env,
    });

    return {
      currency: 'INR',
      payablePaise,
      duesPaise,
      todayEarningsPaise,
      todayRideCount,
      todayCommissionPaise,
      slabNumber: baseSlab.slab,
      rateBps: effectiveRateBps,
      nextSlabRidesRemaining,
      onlineSharePct,
      rollingWindowRides,
      paymentPolicy: effectivePolicy,
      paymentPolicyLabel: ridePaymentPolicyLabel(effectivePolicy),
      duesCaps,
      instantPayout,
      commissionSlabs,
      onlinePolicy: {
        ...config,
        minOnlineSharePct: config.minOnlineSharePct,
        recoveryHysteresisPct: config.recoveryHysteresisPct,
        lockedDefaults: { ...RIDE_ONLINE_POLICY },
        rollingWindowRides,
        onlineSharePct,
        enforced: rollingWindowRides >= config.minSampleRides,
        policy: effectivePolicy,
        label: ridePaymentPolicyLabel(effectivePolicy),
      },
    };
  }

  /** Rider ledger feed (newest first) with signed running balance. */
  async listLedger(
    rider: RideRiderPrincipal,
    query: { page?: number; limit?: number } = {},
  ): Promise<Record<string, any>[]> {
    const { companyId, riderId } = this.riderIdentity(rider);
    const entries = await this.ledger.listEntriesWithRunningBalance(companyId, riderId, {
      page: query?.page,
      limit: query?.limit,
    });
    return entries.map((entry) => toRiderLedgerEntryDto(entry));
  }

  /**
   * Admin POST /admin/rides/riders/:riderId/ledger-adjustments
   * (`rides.compliance.manage`, idempotent/audited). Appends an `incentive`,
   * `penalty`, or signed `adjustment` ledger entry — never edits/deletes.
   */
  async adjustRiderLedger(
    user: AuthUser,
    riderIdInput: string,
    dto: RiderLedgerAdjustmentDto | Record<string, any>,
    options: { now?: Date } = {},
  ): Promise<Record<string, any>> {
    const companyId = String(user?.companyId || '').trim();
    if (!companyId) throw new ForbiddenException({ code: 'RIDE_FORBIDDEN', message: 'No company scope' });
    const riderId = clean(riderIdInput, 'riderId');
    if (!dto || typeof dto !== 'object') throw new BadRequestException('adjustment payload is required');
    const type = String((dto as any).type ?? '').trim();
    if (!['incentive', 'penalty', 'adjustment'].includes(type)) {
      throw new BadRequestException('type must be one of incentive, penalty, adjustment');
    }
    const amountPaise = Number((dto as any).amountPaise);
    if (!Number.isSafeInteger(amountPaise) || amountPaise === 0) {
      throw new BadRequestException('amountPaise must be a non-zero safe integer paise amount');
    }
    const reason = typeof (dto as any).reason === 'string' ? (dto as any).reason.trim() : '';
    if (reason.length < 5 || reason.length > 500) {
      throw new BadRequestException('reason is required (5..500 characters)');
    }
    let referenceId: string | undefined =
      (dto as any).referenceId !== undefined && (dto as any).referenceId !== null
        ? String((dto as any).referenceId).trim()
        : undefined;
    if (referenceId && referenceId.length > 120) {
      throw new BadRequestException('referenceId must be 120 characters or fewer');
    }
    if (!referenceId) referenceId = undefined;

    const now =
      options.now instanceof Date && Number.isFinite(options.now.getTime()) ? options.now : new Date();
    if (this.riders) {
      const rider = await findOneLean(this.riders, { companyId, riderId });
      if (!rider) {
        throw new NotFoundException({ code: 'RIDER_NOT_FOUND', message: 'Rider not found', riderId });
      }
    }
    const actorId = actorIdOf(user);
    const effectiveReferenceId =
      referenceId ?? `adj_${now.getTime().toString(36)}_${randomBytes(4).toString('hex')}`;
    const posted = await this.ledger.postEntry({
      companyId,
      riderId,
      type,
      amountPaise,
      referenceType: 'adjustment',
      referenceId: effectiveReferenceId,
      description: reason,
      occurredAt: now,
      createdBy: actorId,
      metadata: { reason, actorId, source: 'admin_adjustment' },
      now,
    });
    if (!posted.replayed) {
      await this.writeAudit({
        companyId,
        actorId,
        action: RIDE_LEDGER_ADJUSTMENT_AUDIT_ACTION,
        entity: 'rides.mobilityLedger',
        entityId: String(posted.entry.entryId),
        after: {
          riderId,
          type,
          amountPaise,
          referenceType: 'adjustment',
          referenceId: effectiveReferenceId,
          reason,
          payablePaise: posted.balance.payablePaise,
          duesPaise: posted.balance.duesPaise,
          signedBalancePaise: posted.balance.signedBalancePaise,
        },
      });
    }
    return toRiderLedgerEntryDto(posted.entry, posted.balance.signedBalancePaise);
  }
}
