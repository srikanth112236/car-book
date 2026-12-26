import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { createHash, randomBytes } from 'node:crypto';
import { ClientSession, Model } from 'mongoose';
import { AuditLogService } from '../../common/audit/audit-log.service';
import type { AuthUser } from '../../common/decorators/current-user.decorator';
import type { DeliveryRiderPrincipal } from '../riders/rider-bearer.guard';
import type { PageQueryDto } from '../contracts/common.dto';
import type { RiderEarningsSummaryDto, RiderLedgerEntryDto } from '../contracts/response.dto';
import { DeliveryMetricsService } from '../observability/delivery-metrics.service';
import { CommissionSlabService } from '../rewards/commission-slab.service';
import { RewardsRealtimePublisherService } from '../rewards/rewards-realtime-publisher.service';
import { Rider, RiderDocument } from '../riders/schemas/rider.schema';
import {
  RIDER_INCENTIVE_TYPES,
  RIDER_LEDGER_ENTRY_TYPES,
  computeIstPeriodBoundaries,
  computeJobEarning,
  ledgerDirectionForAmount,
  roundRiderMoney,
  summarizeRiderEarnings,
  type RiderLedgerEntryType,
} from './rider-finance.rules';
import {
  RiderLedgerEntry,
  RiderLedgerEntryDocument,
} from './schemas/rider-ledger-entry.schema';
import { NotificationDispatchService } from '../../push/notification-dispatch.service';
import { dispatchNotificationBestEffort } from '../../push/notification-dispatch.helper';

function plain(value: any): any {
  if (!value) return value;
  return typeof value.toObject === 'function' ? value.toObject() : value;
}

function cleanId(value: unknown, label: string): string {
  const id = String(value ?? '').trim();
  if (!id) throw new BadRequestException(`${label} is required`);
  return id;
}

function isoDate(value: unknown): string | undefined {
  if (!value) return undefined;
  const date = value instanceof Date ? value : new Date(String(value));
  return Number.isFinite(date.getTime()) ? date.toISOString() : undefined;
}

const EARNING_TYPES = new Set(['job_earning', 'incentive', 'penalty', 'reversal', 'adjustment']);

export interface AppendRiderLedgerEntryInput {
  companyId: string;
  riderId: string;
  type: RiderLedgerEntryType;
  amount: number;
  referenceType: string;
  referenceId: string;
  jobId?: string;
  penaltyId?: string;
  payoutId?: string;
  reversalOfEntryId?: string;
  description?: string;
  snapshot?: Record<string, any>;
  createdBy?: string;
  now?: Date;
  session?: ClientSession;
  skipAudit?: boolean;
}

export interface AppendRiderLedgerResult {
  entry: any;
  duplicate: boolean;
  created: boolean;
}

export interface RecordJobEarningInput {
  companyId: string;
  job: any;
  riderId: string;
  completedAt?: Date;
  actorId?: string;
  session?: ClientSession;
}

export interface RecordIncentiveInput {
  companyId: string;
  riderId: string;
  type: string;
  amount: number;
  reason: string;
  referenceId?: string;
  actorId?: string;
  now?: Date;
}

export interface RecordPayoutEntryInput {
  companyId: string;
  riderId: string;
  payoutId: string;
  amount: number;
  method?: string;
  actorId?: string;
  now?: Date;
  session?: ClientSession;
}

/**
 * Append-only rider ledger service (Chunk 5.9).
 *
 * The only write path is `appendEntry` (insert-only — there is deliberately no
 * update/delete method). Job completion credits `job_earning` exactly once via
 * the unique `(riderId, referenceType, referenceId, type)` index + duplicate
 * fallback; penalties debit via `penalty`; waivers append a `reversal` credit;
 * payout batches debit via `payout`. `riders.ledgerBalance` and lifetime totals
 * are updated in the same call (session-aware) with compensating rollback if
 * the unique insert loses a race.
 */
@Injectable()
export class RiderLedgerService {
  private readonly logger = new Logger(RiderLedgerService.name);

  constructor(
    @InjectModel(RiderLedgerEntry.name)
    private readonly ledger: Model<RiderLedgerEntryDocument>,
    @InjectModel(Rider.name) private readonly riders: Model<RiderDocument>,
    @Optional() private readonly audit?: AuditLogService,
    @Optional() private readonly deliveryMetrics?: DeliveryMetricsService,
    @Optional() private readonly commissionSlabs?: CommissionSlabService,
    @Optional() private readonly rewardsRealtime?: RewardsRealtimePublisherService,
    @Optional() private readonly notifications?: NotificationDispatchService,
  ) {}

  private async findLean(
    model: any,
    filter: Record<string, any>,
    session?: ClientSession,
  ): Promise<any> {
    let query: any = model.findOne(filter);
    if (session && query && typeof query.session === 'function') query = query.session(session);
    if (query && typeof query.lean === 'function') query = query.lean();
    return await query;
  }

  private async findMany(
    model: any,
    filter: Record<string, any>,
    options: {
      session?: ClientSession;
      sort?: Record<string, 1 | -1>;
      skip?: number;
      limit?: number;
    } = {},
  ): Promise<any[]> {
    let query: any = model.find(filter);
    if (options.sort && query && typeof query.sort === 'function') query = query.sort(options.sort);
    if (options.skip && query && typeof query.skip === 'function') query = query.skip(options.skip);
    if (options.limit && query && typeof query.limit === 'function') query = query.limit(options.limit);
    if (options.session && query && typeof query.session === 'function') {
      query = query.session(options.session);
    }
    if (query && typeof query.lean === 'function') query = query.lean();
    const rows = await query;
    return Array.isArray(rows) ? rows : [];
  }

  private async writeAudit(entry: Parameters<AuditLogService['write']>[0]): Promise<void> {
    if (!this.audit) return;
    try {
      await this.audit.write(entry);
    } catch (error: any) {
      this.logger.warn(`rider ledger audit write failed: ${error?.message || error}`);
    }
  }

  private entryIdFor(
    companyId: string,
    riderId: string,
    referenceType: string,
    referenceId: string,
    type: string,
  ): string {
    const digest = createHash('sha256')
      .update(`${companyId}|${riderId}|${referenceType}|${referenceId}|${type}`)
      .digest('hex')
      .slice(0, 24);
    return `rle_${digest}`;
  }

  private async lastBalance(
    companyId: string,
    riderId: string,
    session?: ClientSession,
  ): Promise<number> {
    const rows = await this.findMany(
      this.ledger,
      { companyId, riderId },
      { session, sort: { createdAt: -1 }, limit: 1 },
    );
    const last = rows[0];
    const balance = Number(last?.balanceAfter);
    return Number.isFinite(balance) ? roundRiderMoney(balance) : 0;
  }

  private async updateRider(
    companyId: string,
    riderId: string,
    update: Record<string, any>,
    session?: ClientSession,
  ): Promise<void> {
    try {
      if (session) await this.riders.updateOne({ companyId, riderId }, update, { session });
      else await this.riders.updateOne({ companyId, riderId }, update);
    } catch (error: any) {
      this.logger.warn(`rider ledger snapshot update failed: ${error?.message || error}`);
    }
  }

  toDto(entry: any): RiderLedgerEntryDto {
    return this.ledgerDto(entry);
  }

  private ledgerDto(entry: any): RiderLedgerEntryDto {
    const amount = roundRiderMoney(Number(entry?.amount) || 0);
    return {
      entryId: String(entry?.entryId ?? ''),
      type: String(entry?.type ?? ''),
      amount,
      balanceAfter: roundRiderMoney(Number(entry?.balanceAfter) || 0),
      ...(entry?.jobId ? { jobId: String(entry.jobId) } : {}),
      createdAt: isoDate(entry?.createdAt ?? entry?.occurredAt) ?? new Date(0).toISOString(),
      direction: String(entry?.direction ?? ledgerDirectionForAmount(amount)),
      currency: String(entry?.currency ?? 'INR'),
      ...(entry?.referenceType ? { referenceType: String(entry.referenceType) } : {}),
      ...(entry?.referenceId ? { referenceId: String(entry.referenceId) } : {}),
      ...(entry?.penaltyId ? { penaltyId: String(entry.penaltyId) } : {}),
      ...(entry?.payoutId ? { payoutId: String(entry.payoutId) } : {}),
      ...(entry?.reversalOfEntryId ? { reversalOfEntryId: String(entry.reversalOfEntryId) } : {}),
      ...(entry?.description ? { description: String(entry.description) } : {}),
      ...(entry?.createdBy ? { createdBy: String(entry.createdBy) } : {}),
      ...(entry?.snapshot && typeof entry.snapshot === 'object' ? { snapshot: entry.snapshot } : {}),
    };
  }

  /**
   * Append one immutable ledger entry. Idempotent by
   * `(riderId, referenceType, referenceId, type)` and by deterministic entryId.
   * Duplicate calls return the existing entry and never alter the balance.
   */
  async appendEntry(input: AppendRiderLedgerEntryInput): Promise<AppendRiderLedgerResult> {
    if (!input || typeof input !== 'object') {
      throw new BadRequestException('Ledger entry input is required');
    }
    const companyId = cleanId(input.companyId, 'companyId');
    const riderId = cleanId(input.riderId, 'riderId');
    const type = String(input.type || '').trim() as RiderLedgerEntryType;
    if (!(RIDER_LEDGER_ENTRY_TYPES as readonly string[]).includes(type)) {
      throw new BadRequestException(`Unknown ledger entry type '${String(input.type)}'`);
    }
    const rawAmount = Number(input.amount);
    if (!Number.isFinite(rawAmount) || Math.abs(rawAmount) > 10_000_000) {
      throw new BadRequestException('Ledger amount must be a finite number within bounds');
    }
    const amount = roundRiderMoney(rawAmount);
    const referenceType = cleanId(input.referenceType, 'referenceType');
    const referenceId = cleanId(input.referenceId, 'referenceId');
    const now = input.now instanceof Date ? input.now : new Date();
    const session = input.session;

    const existing = plain(
      await this.findLean(
        this.ledger,
        { companyId, riderId, referenceType, referenceId, type },
        session,
      ),
    );
    if (existing) {
      this.deliveryMetrics?.inc('delivery_ledger_entries_total', { result: 'duplicate' });
      return { entry: existing, duplicate: true, created: false };
    }

    const entryId = this.entryIdFor(companyId, riderId, referenceType, referenceId, type);
    const byEntry = plain(await this.findLean(this.ledger, { entryId }, session));
    if (byEntry) {
      this.deliveryMetrics?.inc('delivery_ledger_entries_total', { result: 'duplicate' });
      return { entry: byEntry, duplicate: true, created: false };
    }

    const rider = plain(await this.findLean(this.riders, { companyId, riderId }, session));
    const priorBalance = rider
      ? roundRiderMoney(Number(rider.ledgerBalance ?? 0) || 0)
      : await this.lastBalance(companyId, riderId, session);
    const balanceAfter = roundRiderMoney(priorBalance + amount);

    const inc: Record<string, number> = { ledgerBalance: amount };
    if (type === 'job_earning' || type === 'incentive') inc.lifetimeEarnings = Math.abs(amount);
    if (type === 'penalty') inc.lifetimePenalties = Math.abs(amount);
    if (type === 'payout') inc.totalPaidOut = Math.abs(amount);
    if (type === 'job_earning') inc.completedJobs = 1;
    if (type === 'reversal') inc.lifetimeEarnings = 0; // lifetime earnings tracks credits; waiver is a reversal
    // Avoid writing zero increments for optional counters.
    for (const [key, value] of Object.entries({ ...inc })) {
      if (value === 0 && key !== 'ledgerBalance') delete inc[key];
    }
    const hasRider = Boolean(rider);
    if (hasRider) {
      await this.updateRider(companyId, riderId, { $inc: inc }, session);
    }

    const doc: Record<string, any> = {
      entryId,
      companyId,
      riderId,
      type,
      direction: ledgerDirectionForAmount(amount),
      amount,
      currency: 'INR',
      balanceAfter,
      referenceType,
      referenceId,
      ...(input.jobId ? { jobId: String(input.jobId) } : {}),
      ...(input.penaltyId ? { penaltyId: String(input.penaltyId) } : {}),
      ...(input.payoutId ? { payoutId: String(input.payoutId) } : {}),
      ...(input.reversalOfEntryId ? { reversalOfEntryId: String(input.reversalOfEntryId) } : {}),
      ...(input.description ? { description: String(input.description).slice(0, 500) } : {}),
      snapshot: input.snapshot && typeof input.snapshot === 'object' ? input.snapshot : {},
      ...(input.createdBy ? { createdBy: String(input.createdBy) } : {}),
      occurredAt: now,
      createdAt: now,
      updatedAt: now,
    };

    let created: any;
    try {
      created = session
        ? await this.ledger.create(doc as any, { session } as any)
        : await this.ledger.create(doc as any);
    } catch (error: any) {
      if (error?.code === 11000) {
        if (hasRider) {
          const reverse: Record<string, number> = {};
          for (const [key, value] of Object.entries(inc)) reverse[key] = -Number(value);
          await this.updateRider(companyId, riderId, { $inc: reverse }, session);
        }
        const raced = plain(
          await this.findLean(
            this.ledger,
            { companyId, riderId, referenceType, referenceId, type },
            session,
          ),
        );
        if (raced) {
          this.deliveryMetrics?.inc('delivery_ledger_entries_total', { result: 'duplicate' });
          return { entry: raced, duplicate: true, created: false };
        }
        const byId = plain(await this.findLean(this.ledger, { entryId }, session));
        if (byId) {
          this.deliveryMetrics?.inc('delivery_ledger_entries_total', { result: 'duplicate' });
          return { entry: byId, duplicate: true, created: false };
        }
      }
      throw error;
    }

    const entry = plain(created);
    if (!input.skipAudit) {
      await this.writeAudit({
        companyId,
        actorId: input.createdBy,
        action: 'delivery.rider.ledger.entry',
        entity: 'rider.ledger',
        entityId: entryId,
        after: {
          entryId,
          riderId,
          type,
          direction: doc.direction,
          amount,
          balanceAfter,
          referenceType,
          referenceId,
        },
      });
    }
    this.deliveryMetrics?.inc('delivery_ledger_entries_total', { result: 'created' });
    if (type === 'penalty') {
      const penaltyId = String(input.penaltyId ?? referenceId ?? entryId);
      await dispatchNotificationBestEffort(this.notifications, {
        companyId,
        audience: 'captain',
        principalId: riderId,
        event: 'earnings.penalty',
        data: {
          penaltyId,
          entryId,
          ...(input.jobId ? { jobId: String(input.jobId) } : {}),
          amount,
        },
        dedupeKey: `earnings:penalty:${penaltyId}`,
        now,
        env: process.env,
      });
    } else if (type === 'adjustment') {
      await dispatchNotificationBestEffort(this.notifications, {
        companyId,
        audience: 'captain',
        principalId: riderId,
        event: 'earnings.adjustment',
        data: { entryId, amount },
        dedupeKey: `earnings:adjustment:${entryId}`,
        now,
        env: process.env,
      });
    }
    return { entry, duplicate: false, created: true };
  }

  /** Credit net job earnings once when a job transitions to `delivered`. */
  async recordJobEarning(input: RecordJobEarningInput): Promise<AppendRiderLedgerResult> {
    const companyId = cleanId(input?.companyId, 'companyId');
    const riderId = cleanId(input?.riderId, 'riderId');
    const job = input?.job;
    const jobId = cleanId(job?.jobId, 'job.jobId');
    const earning = computeJobEarning(job);
    const when = input.completedAt instanceof Date ? input.completedAt : new Date();
    let amount = earning.amount;
    let snapshot: Record<string, any> = { ...earning.snapshot };
    let resolvedSlab:
      | {
          tripNumber: number;
          slabNumber: number;
          rateBps: number;
          baseRateBps: number;
          freeDayActive: boolean;
          commissionAmount: number;
          configVersion?: number;
        }
      | undefined;
    if (this.commissionSlabs) {
      try {
        const resolved = await this.commissionSlabs.resolveForDeliveryJob({
          companyId,
          riderId,
          job,
          now: when,
        });
        if (resolved) {
          const subtotal = Number(snapshot.subtotal) || 0;
          const rateBps = resolved.rateBps;
          const payoutPreview = roundRiderMoney(subtotal * (1 - rateBps / 10_000));
          const commissionAmount = roundRiderMoney(Math.max(0, subtotal - payoutPreview));
          amount = payoutPreview;
          resolvedSlab = {
            tripNumber: resolved.tripNumber,
            slabNumber: resolved.slabNumber,
            rateBps,
            baseRateBps: resolved.baseRateBps,
            freeDayActive: resolved.freeDayActive,
            commissionAmount,
            ...(resolved.configVersion !== undefined
              ? { configVersion: resolved.configVersion }
              : {}),
          };
          snapshot = {
            ...snapshot,
            payoutPreview,
            commissionPct: roundRiderMoney(rateBps / 100),
            commissionAmount,
            commissionSlab: {
              tripNumber: resolved.tripNumber,
              slabNumber: resolved.slabNumber,
              rateBps,
              baseRateBps: resolved.baseRateBps,
              mode: resolved.mode,
              freeDayActive: resolved.freeDayActive,
              ...(resolved.configId ? { configId: resolved.configId } : {}),
              ...(resolved.configVersion !== undefined
                ? { configVersion: resolved.configVersion }
                : {}),
              ...(resolved.overrideReason ? { overrideReason: resolved.overrideReason } : {}),
            },
          };
        }
      } catch {
        /* fall back to the pricing-rule payout */
      }
    }
    const result = await this.appendEntry({
      companyId,
      riderId,
      type: 'job_earning',
      amount,
      referenceType: 'job',
      referenceId: jobId,
      jobId,
      description: `Delivery earning for ${job?.jobNumber || jobId}`,
      snapshot,
      createdBy: input.actorId ?? riderId,
      now: when,
      session: input.session,
    });
    if (result.created) {
      await this.updateRider(
        companyId,
        riderId,
        { $set: { lastJobCompletedAt: when } },
        input.session,
      );
      if (resolvedSlab && this.rewardsRealtime) {
        try {
          await this.rewardsRealtime.publishCaptain(
            companyId,
            riderId,
            'commission.slab_changed',
            {
              jobId,
              service: 'delivery',
              tripNumber: resolvedSlab.tripNumber,
              slabNumber: resolvedSlab.slabNumber,
              rateBps: resolvedSlab.rateBps,
              baseRateBps: resolvedSlab.baseRateBps,
              freeDayActive: resolvedSlab.freeDayActive,
              ...(resolvedSlab.configVersion !== undefined
                ? { configVersion: resolvedSlab.configVersion }
                : {}),
              commissionAmount: resolvedSlab.commissionAmount,
              asOf: when.toISOString(),
            },
            when,
          );
        } catch {
          /* realtime hints are best-effort */
        }
      }
    }
    return result;
  }

  /** Append a zone/streak/peak/goodwill incentive credit (idempotent by reference id). */
  async recordIncentive(input: RecordIncentiveInput): Promise<AppendRiderLedgerResult> {
    const companyId = cleanId(input?.companyId, 'companyId');
    const riderId = cleanId(input?.riderId, 'riderId');
    const type = String(input?.type || '').trim();
    if (!(RIDER_INCENTIVE_TYPES as readonly string[]).includes(type)) {
      throw new BadRequestException(`Incentive type must be one of ${RIDER_INCENTIVE_TYPES.join(', ')}`);
    }
    const amount = roundRiderMoney(Number(input?.amount));
    if (!Number.isFinite(amount) || amount <= 0 || amount > 100000) {
      throw new BadRequestException('Incentive amount must be greater than 0 and at most 100000');
    }
    const reason = String(input?.reason ?? '').trim();
    if (reason.length < 3 || reason.length > 500) {
      throw new BadRequestException('Incentive reason must be 3-500 characters');
    }
    const providedRef = String(input?.referenceId ?? '').trim();
    if (providedRef && (providedRef.length < 3 || providedRef.length > 80)) {
      throw new BadRequestException('referenceId must be 3-80 characters');
    }
    const referenceId =
      providedRef || `inc_${Date.now().toString(36)}_${randomBytes(4).toString('hex')}`;
    return this.appendEntry({
      companyId,
      riderId,
      type: 'incentive',
      amount,
      referenceType: 'incentive',
      referenceId,
      description: `Incentive (${type}): ${reason}`,
      snapshot: {
        incentiveType: type,
        reason,
        ...(providedRef ? { referenceId: providedRef } : {}),
      },
      createdBy: input.actorId,
      now: input.now,
    });
  }

  /** Debit a penalty (negative ledger amount). */
  async recordPenaltyDebit(input: {
    companyId: string;
    riderId: string;
    penaltyId: string;
    amount: number;
    penaltyType: string;
    reason: string;
    actorId?: string;
    now?: Date;
    session?: ClientSession;
  }): Promise<AppendRiderLedgerResult> {
    const amount = roundRiderMoney(Math.abs(Number(input?.amount)));
    if (!Number.isFinite(amount)) throw new BadRequestException('Penalty amount must be finite');
    return this.appendEntry({
      companyId: input.companyId,
      riderId: input.riderId,
      type: 'penalty',
      amount: -amount,
      referenceType: 'penalty',
      referenceId: cleanId(input.penaltyId, 'penaltyId'),
      penaltyId: cleanId(input.penaltyId, 'penaltyId'),
      description: `Penalty (${input.penaltyType}): ${input.reason}`,
      snapshot: {
        penaltyType: input.penaltyType,
        reason: input.reason,
        ...(amount === 0 ? { warningOnly: true } : {}),
      },
      createdBy: input.actorId,
      now: input.now,
      session: input.session,
    });
  }

  /** Append a reversing credit when a penalty appeal is waived (never edits the debit). */
  async recordPenaltyReversal(input: {
    companyId: string;
    riderId: string;
    penaltyId: string;
    amount: number;
    reason: string;
    reversalOfEntryId?: string;
    actorId?: string;
    now?: Date;
    session?: ClientSession;
  }): Promise<AppendRiderLedgerResult> {
    const amount = roundRiderMoney(Math.abs(Number(input?.amount)));
    if (!Number.isFinite(amount)) throw new BadRequestException('Reversal amount must be finite');
    return this.appendEntry({
      companyId: input.companyId,
      riderId: input.riderId,
      type: 'reversal',
      amount,
      referenceType: 'penalty',
      referenceId: cleanId(input.penaltyId, 'penaltyId'),
      penaltyId: cleanId(input.penaltyId, 'penaltyId'),
      ...(input.reversalOfEntryId ? { reversalOfEntryId: input.reversalOfEntryId } : {}),
      description: `Penalty waiver reversal: ${input.reason}`,
      snapshot: {
        reason: input.reason,
        waived: true,
        ...(input.reversalOfEntryId ? { reversalOfEntryId: input.reversalOfEntryId } : {}),
      },
      createdBy: input.actorId,
      now: input.now,
      session: input.session,
    });
  }

  /** Debit a payout batch item (negative ledger amount). */
  async recordPayoutEntry(input: RecordPayoutEntryInput): Promise<AppendRiderLedgerResult> {
    const amount = roundRiderMoney(Math.abs(Number(input?.amount)));
    if (!Number.isFinite(amount) || amount <= 0) {
      throw new BadRequestException('Payout amount must be greater than 0');
    }
    const payoutId = cleanId(input.payoutId, 'payoutId');
    return this.appendEntry({
      companyId: input.companyId,
      riderId: input.riderId,
      type: 'payout',
      amount: -amount,
      referenceType: 'payout_batch',
      referenceId: payoutId,
      payoutId,
      description: `Payout batch ${payoutId}`,
      snapshot: {
        batchId: payoutId,
        ...(input.method ? { method: input.method } : {}),
      },
      createdBy: input.actorId,
      now: input.now,
      session: input.session,
    });
  }

  private riderScope(actor: DeliveryRiderPrincipal): { companyId: string; riderId: string } {
    const companyId = String(actor?.companyId ?? '').trim();
    const riderId = String(actor?.riderId ?? '').trim();
    if (!companyId || !riderId) {
      throw new BadRequestException('Rider scope is required');
    }
    return { companyId, riderId };
  }

  async requireRider(companyId: string, riderId: string): Promise<any> {
    const rider = plain(await this.findLean(this.riders, { companyId, riderId }));
    if (!rider) {
      throw new NotFoundException({ code: 'RIDER_NOT_FOUND', message: 'Rider not found', riderId });
    }
    return rider;
  }

  async listEntries(
    actor: DeliveryRiderPrincipal,
    query: PageQueryDto = {},
    options: { now?: Date } = {},
  ): Promise<RiderLedgerEntryDto[]> {
    const { companyId, riderId } = this.riderScope(actor);
    await this.requireRider(companyId, riderId);
    const page = Math.max(1, Number(query?.page) || 1);
    const limit = Math.min(100, Math.max(1, Number(query?.limit) || 20));
    const rows = await this.findMany(
      this.ledger,
      { companyId, riderId },
      { sort: { createdAt: -1 }, skip: (page - 1) * limit, limit },
    );
    return rows.map((row) => this.ledgerDto(row));
  }

  /**
   * Real rider incentives only (append-only ledger entries with
   * `type: 'incentive'`), scoped to the authenticated rider + company.
   * Newest first; no synthetic/demo credits are generated here.
   */
  async listIncentives(
    actor: DeliveryRiderPrincipal,
    query: PageQueryDto = {},
  ): Promise<RiderLedgerEntryDto[]> {
    const { companyId, riderId } = this.riderScope(actor);
    await this.requireRider(companyId, riderId);
    const page = Math.max(1, Number(query?.page) || 1);
    const limit = Math.min(100, Math.max(1, Number(query?.limit) || 20));
    const rows = await this.findMany(
      this.ledger,
      { companyId, riderId, type: 'incentive' },
      { sort: { createdAt: -1 }, skip: (page - 1) * limit, limit },
    );
    return rows.map((row) => this.ledgerDto(row));
  }

  async getEntriesRaw(
    companyId: string,
    riderId: string,
    filter: { from?: Date; to?: Date } = {},
  ): Promise<any[]> {
    const query: Record<string, any> = { companyId, riderId };
    if (filter.from || filter.to) {
      const range: Record<string, any> = {};
      if (filter.from) range.$gte = filter.from;
      if (filter.to) range.$lte = filter.to;
      query.createdAt = range;
    }
    return this.findMany(this.ledger, query, { sort: { createdAt: -1 } });
  }

  async getEarningsSummary(
    actor: DeliveryRiderPrincipal,
    options: { now?: Date } = {},
  ): Promise<RiderEarningsSummaryDto> {
    const { companyId, riderId } = this.riderScope(actor);
    const rider = await this.requireRider(companyId, riderId);
    const now = options.now instanceof Date ? options.now : new Date();
    const bounds = computeIstPeriodBoundaries(now);
    // Summary needs the widest window only (month = 30 IST days); rider
    // snapshot carries lifetime totals and available balance.
    const entries = await this.findMany(
      this.ledger,
      { companyId, riderId, createdAt: { $gte: bounds.monthStart } },
      { sort: { createdAt: -1 } },
    );
    const summary = summarizeRiderEarnings(entries, rider, now);
    // If the rider snapshot is missing a field, derive completed jobs from the
    // ledger window where possible (already handled by rules for 0 counts).
    return summary;
  }

  /** Whether a raw entry type counts toward earning summaries (test/helper). */
  static isEarningType(type: string): boolean {
    return EARNING_TYPES.has(String(type));
  }

  /** Create an admin-scoped audit on ledger reads? no-op placeholder for future metrics. */
  async getLedgerSummaryForAdmin(companyId: string, riderId: string): Promise<any[]> {
    return this.findMany(this.ledger, { companyId, riderId }, { sort: { createdAt: -1 }, limit: 100 });
  }
}
