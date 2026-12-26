import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { AuditLogService } from '../../common/audit/audit-log.service';
import { istDayKey } from '../contracts/ride-money.rules';
import {
  isRewardsV3QualifyingRide,
  REWARDS_V3_MIN_TRIP_FARE_PAISE,
} from '../../delivery/rewards/reward-v3.rules';
import { RiderAvailability } from '../../delivery/riders/schemas/rider-availability.schema';
import { RideAssignment, type RideAssignmentDocument } from '../dispatch/schemas/ride-assignment.schema';
import { RideComplianceService } from '../compliance/ride-compliance.service';
import { CommissionSlabService } from '../../delivery/rewards/commission-slab.service';
import { MilestoneOutboxService } from '../../delivery/rewards/milestone-outbox.service';
import { RewardsRealtimePublisherService } from '../../delivery/rewards/rewards-realtime-publisher.service';
import { RidePushDispatcherService } from '../notifications/ride-push-dispatcher.service';
import { NotificationDispatchService } from '../../push/notification-dispatch.service';
import { dispatchNotificationBestEffort } from '../../push/notification-dispatch.helper';
import { EngagementPushService } from '../engagement/engagement-push.service';
import {
  MILESTONE_OUTBOX_TYPES,
  deterministicOutboxEventId,
} from '../../delivery/rewards/milestone-engine.rules';
import { normalizeSlabOverrideRateBps } from '../compliance/rider-compliance.rules';
import { Ride, type RideDocument } from '../rides/schemas/ride.schema';
import { buildRideTransitionSet, planRideTransition, type RideActorInput } from '../rides/ride-state';
import {
  createDoc,
  findOneAndUpdateLean,
  findOneLean,
  normalizeNow,
  runRideTransaction,
  toPlain,
  updateManyModel,
  updateOneModel,
} from '../rides/ride-store.utils';
import { RideDailyCounter, type RideDailyCounterDocument } from './schemas/ride-daily-counter.schema';
import { RideFinancial, type RideFinancialDocument } from './schemas/ride-financial.schema';
import {
  buildRideFinancialSnapshot,
  isOnlineRidePaymentMode,
  resolveRideFinancialCompletedAt,
  resolveRideFinancialPaymentMode,
  type RideCommissionSlabConfigInput,
  type RideFinancialSnapshot,
} from './ride-financial.rules';

/**
 * Local Rides financial core (Phase 3.1).
 *
 * Creates the immutable per-ride `ride_financials` snapshot exactly once from
 * the completed ride's fare snapshot and atomically assigns the per-driver
 * per-IST-day commission slab position via `ride_daily_counters` (`$inc` +
 * upsert with retry on concurrent first insert). The commission rate is
 * locked on the financial row and never recalculated.
 *
 * `completeRideAndRecordFinancial` performs the locked
 * `payment_pending -> completed` transition, frees the assignment/availability
 * and records the financial row in one transaction (when MongoDB supports
 * transactions; otherwise standalone compensation keeps logical atomicity).
 */

export const RIDE_FINANCIAL_DUPLICATE_RIDE = 'RIDE_FINANCIAL_DUPLICATE_RIDE';

class DuplicateRideFinancialError extends Error {
  readonly code = RIDE_FINANCIAL_DUPLICATE_RIDE;
}

export interface RecordRideCompletionInput {
  ride: Record<string, any>;
  completedAt?: Date | string | null;
  now?: Date;
  companyId?: string;
  riderId?: string;
  vehicleId?: string;
  paymentMode?: string;
  paymentStatus?: string;
  env?: NodeJS.ProcessEnv;
  /** Explicit override rate (tests/tools); otherwise taken from compliance state. */
  commissionRateOverrideBps?: number | null;
  session?: any;
}

export interface RecordRideCompletionResult {
  financial: any;
  replayed: boolean;
  counter?: any;
}

export interface CompleteRideFinancialInput {
  companyId: string;
  rideId: string;
  actor?: RideActorInput;
  reasonCode?: string;
  note?: string;
  completedAt?: Date | string | null;
  now?: Date;
  env?: NodeJS.ProcessEnv;
  /** Non-state-machine ride fields persisted atomically with completion (payment snapshot etc.). */
  patch?: Record<string, any>;
  session?: any;
}

export interface CompleteRideFinancialResult {
  financial: any;
  replayed: boolean;
  ride: any;
  transition?: any;
}

function clean(value: unknown, label: string): string {
  const text = typeof value === 'string' ? value.trim() : '';
  if (!text) throw new BadRequestException(`${label} is required`);
  return text;
}

function isDuplicateKey(error: any): boolean {
  return error?.code === 11000 || Boolean(error?.keyPattern);
}

@Injectable()
export class RideFinancialService {
  constructor(
    @InjectModel(RideFinancial.name) private readonly financials: Model<RideFinancialDocument>,
    @InjectModel(RideDailyCounter.name) private readonly counters: Model<RideDailyCounterDocument>,
    @InjectModel(Ride.name) private readonly rides: Model<RideDocument>,
    @Optional() @InjectModel(RideAssignment.name)
    private readonly assignments?: Model<RideAssignmentDocument>,
    @Optional() @InjectModel(RiderAvailability.name) private readonly availabilities?: Model<any>,
    @Optional() private readonly audit?: AuditLogService,
    @Optional() private readonly compliance?: RideComplianceService,
    @Optional() private readonly commissionSlabs?: CommissionSlabService,
    @Optional() private readonly milestoneOutbox?: MilestoneOutboxService,
    @Optional() private readonly rewardsRealtime?: RewardsRealtimePublisherService,
    @Optional() private readonly engagementPush?: EngagementPushService,
    @Optional() private readonly ridePush?: RidePushDispatcherService,
    @Optional() private readonly notifications?: NotificationDispatchService,
  ) {}

  private async resolveSlabConfigForTrip(args: {
    companyId: string;
    riderId: string;
    tripNumber: number;
    now: Date;
    vehicleClass?: unknown;
  }): Promise<RideCommissionSlabConfigInput | undefined> {
    if (!this.commissionSlabs) return undefined;
    try {
      const resolved = await this.commissionSlabs.resolveForTrip({
        companyId: args.companyId,
        riderId: args.riderId,
        tripNumber: args.tripNumber,
        now: args.now,
        ...(args.vehicleClass !== undefined ? { vehicleClass: args.vehicleClass } : {}),
      });
      return {
        ...(resolved.configId ? { configId: resolved.configId } : {}),
        ...(resolved.configVersion !== undefined ? { configVersion: resolved.configVersion } : {}),
        mode: resolved.mode,
        slabNumber: resolved.slabNumber,
        fromRide: resolved.slab.fromRide,
        toRide: resolved.slab.toRide,
        rateBps: resolved.rateBps,
        baseRateBps: resolved.baseRateBps,
        freeDayActive: resolved.freeDayActive,
        ...(resolved.overrideReason ? { overrideReason: resolved.overrideReason } : {}),
      };
    } catch {
      return undefined;
    }
  }

  private async writeAudit(entry: any): Promise<void> {
    if (!this.audit) return;
    try {
      await this.audit.write(entry);
    } catch {
      /* audit best-effort in unit harness */
    }
  }

  /**
   * Atomically increment the per-driver per-IST-day counter and return the new
   * slab position (`completedRides`). Upsert retries absorb concurrent first
   * insert races on the unique `(riderId, istDayKey)` index.
   */
  private async allocateDailyPosition(args: {
    riderId: string;
    companyId: string;
    istDayKey: string;
    rideId: string;
    paymentMode: string;
    completedAt: Date;
    /** Rewards v3: only rides at/above the trip floor advance the slab counter. */
    countsTowardSlab?: boolean;
    session?: any;
  }): Promise<any> {
    const online = isOnlineRidePaymentMode(args.paymentMode);
    const countsTowardSlab = args.countsTowardSlab !== false;
    const update: Record<string, any> = countsTowardSlab
      ? {
          $inc: {
            completedRides: 1,
            ...(online ? { onlineRides: 1 } : { cashRides: 1 }),
          },
          $set: {
            companyId: args.companyId,
            lastRideId: args.rideId,
            lastCompletedAt: args.completedAt,
          },
          $setOnInsert: online ? { cashRides: 0 } : { onlineRides: 0 },
        }
      : {
          $inc: online ? { onlineRides: 1 } : { cashRides: 1 },
          $set: {
            companyId: args.companyId,
            lastRideId: args.rideId,
            lastCompletedAt: args.completedAt,
          },
          $setOnInsert: {
            completedRides: 0,
            ...(online ? { cashRides: 0 } : { onlineRides: 0 }),
          },
        };
    for (let attempt = 0; attempt < 6; attempt += 1) {
      try {
        const counter = await findOneAndUpdateLean(
          this.counters,
          { riderId: args.riderId, istDayKey: args.istDayKey },
          update,
          { upsert: true, new: true },
          args.session,
        );
        if (counter) return counter;
      } catch (error) {
        if (!isDuplicateKey(error)) throw error;
        continue;
      }
    }
    throw new ConflictException({
      code: 'RIDE_DAILY_COUNTER_CONTENTION',
      message: 'Could not allocate the daily commission slab position; retry',
      riderId: args.riderId,
      istDayKey: args.istDayKey,
    });
  }

  private async rollbackDailyPosition(args: {
    riderId: string;
    istDayKey: string;
    paymentMode: string;
    countsTowardSlab?: boolean;
    session?: any;
  }): Promise<void> {
    const online = isOnlineRidePaymentMode(args.paymentMode);
    const countsTowardSlab = args.countsTowardSlab !== false;
    await updateOneModel(
      this.counters,
      { riderId: args.riderId, istDayKey: args.istDayKey },
      {
        $inc: {
          ...(countsTowardSlab ? { completedRides: -1 } : {}),
          ...(online ? { onlineRides: -1 } : { cashRides: -1 }),
        },
      },
      args.session,
    );
  }

  /** Return the immutable financial record for a ride (tenant-scoped). */
  async getFinancialByRideId(companyIdInput: string, rideIdInput: string): Promise<any> {
    const companyId = clean(companyIdInput, 'companyId');
    const rideId = clean(rideIdInput, 'rideId');
    const record = await findOneLean(this.financials, { companyId, rideId });
    if (!record) {
      throw new NotFoundException({ code: 'RIDE_FINANCIAL_NOT_FOUND', message: 'Ride financial record not found', rideId });
    }
    return record;
  }

  /** Tenant-scoped lookup without throwing when no financial row exists yet. */
  async findFinancialByRideId(companyIdInput: string, rideIdInput: string): Promise<any | null> {
    const companyId = clean(companyIdInput, 'companyId');
    const rideId = clean(rideIdInput, 'rideId');
    return findOneLean(this.financials, { companyId, rideId });
  }

  async getDailyCounter(riderIdInput: string, dayKeyInput: string): Promise<any | null> {
    const riderId = clean(riderIdInput, 'riderId');
    const istDayKeyValue = clean(dayKeyInput, 'istDayKey');
    return findOneLean(this.counters, { riderId, istDayKey: istDayKeyValue });
  }

  /**
   * Compute the financial snapshot preview (including the next slab position)
   * for a not-yet-completed ride without mutating counters or writing rows.
   * Used for cash eligibility cap checks and payment UI amounts.
   */
  async previewFinancialForRide(
    ride: Record<string, any>,
    options: {
      completedAt?: Date | string | null;
      now?: Date;
      paymentMode?: string;
      paymentStatus?: string;
    } = {},
  ): Promise<RideFinancialSnapshot> {
    if (!ride || typeof ride !== 'object') {
      throw new BadRequestException('ride snapshot is required');
    }
    const riderId = clean(ride.assignment?.riderId ?? ride.riderId, 'riderId');
    const completedAt = resolveRideFinancialCompletedAt(ride, options.completedAt, options.now);
    const dayKey = istDayKey(completedAt);
    const counter = await findOneLean(this.counters, { riderId, istDayKey: dayKey });
    const countsTowardSlab = isRewardsV3QualifyingRide(
      {
        ...ride,
        status: 'completed',
        completedAt: completedAt.toISOString(),
      },
      { minTripFarePaise: REWARDS_V3_MIN_TRIP_FARE_PAISE },
    );
    const completedBefore = Math.max(0, Math.trunc(Number(counter?.completedRides ?? 0) || 0));
    const rideNumberToday = countsTowardSlab
      ? Math.max(1, completedBefore + 1)
      : Math.max(1, completedBefore);
    const complianceState = this.compliance
      ? await this.compliance.getState(ride.companyId, riderId)
      : null;
    const commissionRateOverrideBps = normalizeSlabOverrideRateBps(complianceState?.slabOverrideRateBps);
    const commissionSlabConfig = await this.resolveSlabConfigForTrip({
      companyId: String(ride.companyId ?? ''),
      riderId,
      tripNumber: rideNumberToday,
      now: completedAt,
      vehicleClass: ride.vehicleClass ?? ride.assignment?.vehicleClass,
    });
    return buildRideFinancialSnapshot({
      ride,
      rideNumberToday,
      completedAt,
      now: options.now,
      companyId: ride.companyId,
      riderId,
      ...(options.paymentMode ? { paymentMode: options.paymentMode } : {}),
      ...(options.paymentStatus ? { paymentStatus: options.paymentStatus } : {}),
      ...(commissionRateOverrideBps !== undefined ? { commissionRateOverrideBps } : {}),
      ...(commissionSlabConfig ? { commissionSlabConfig } : {}),
    });
  }

  /**
   * Record the immutable financial snapshot for a completed ride. Idempotent:
   * replay/retry for an existing `rideId` returns the original record without
   * incrementing the daily counter. Safe under concurrent completions for the
   * same driver (atomic counter) and concurrent duplicates of the same ride
   * (unique `rideId` + counter rollback / transaction abort).
   */
  async recordRideCompletion(input: RecordRideCompletionInput): Promise<RecordRideCompletionResult> {
    if (!input || typeof input !== 'object' || !input.ride || typeof input.ride !== 'object') {
      throw new BadRequestException('ride snapshot is required');
    }
    const ride = input.ride;
    const rideId = clean(ride.rideId, 'rideId');
    const companyId = clean(input.companyId ?? ride.companyId, 'companyId');
    const riderId = clean(input.riderId ?? ride.assignment?.riderId ?? ride.riderId, 'riderId');
    const completedAt = resolveRideFinancialCompletedAt(ride, input.completedAt, input.now);
    const paymentMode = resolveRideFinancialPaymentMode(ride, input.paymentMode);
    const dayKey = istDayKey(completedAt);
    const countsTowardSlab = isRewardsV3QualifyingRide(
      {
        ...ride,
        status: 'completed',
        completedAt: completedAt.toISOString(),
      },
      { minTripFarePaise: REWARDS_V3_MIN_TRIP_FARE_PAISE },
    );

    const existing = await findOneLean(this.financials, { rideId }, input.session);
    if (existing) {
      if (String(existing.companyId) !== companyId) {
        throw new ConflictException({
          code: RIDE_FINANCIAL_DUPLICATE_RIDE,
          message: 'Financial record already exists for this ride under another tenant',
          rideId,
        });
      }
      return { financial: existing, replayed: true };
    }

    const run = async (session?: any): Promise<RecordRideCompletionResult> => {
      let counter: any;
      counter = await this.allocateDailyPosition({
        riderId,
        companyId,
        istDayKey: dayKey,
        rideId,
        paymentMode,
        completedAt,
        countsTowardSlab,
        session,
      });
      const rideNumberToday = Math.max(1, Math.trunc(Number(counter?.completedRides) || 0));
      const complianceState = this.compliance
        ? await this.compliance.getState(companyId, riderId, session)
        : null;
      const complianceOverrideRate = normalizeSlabOverrideRateBps(complianceState?.slabOverrideRateBps);
      const commissionRateOverrideBps =
        input.commissionRateOverrideBps !== undefined && input.commissionRateOverrideBps !== null
          ? input.commissionRateOverrideBps
          : complianceOverrideRate;
      const commissionSlabConfig = await this.resolveSlabConfigForTrip({
        companyId,
        riderId,
        tripNumber: rideNumberToday,
        now: completedAt,
        vehicleClass: ride.vehicleClass ?? ride.assignment?.vehicleClass,
      });
      const snapshot = buildRideFinancialSnapshot({
        ride,
        rideNumberToday,
        completedAt,
        now: input.now,
        companyId,
        riderId,
        vehicleId: input.vehicleId,
        paymentMode,
        paymentStatus: input.paymentStatus,
        commissionRateOverrideBps,
        ...(commissionSlabConfig ? { commissionSlabConfig } : {}),
        ...(complianceOverrideRate !== undefined
          ? { commissionOverrideReason: complianceState?.overrideReason ?? 'compliance_slab_override' }
          : {}),
      });
      const { commissionResult: _commissionResult, ...doc } = snapshot;
      let created: any;
      try {
        created = await createDoc(this.financials, doc, session);
      } catch (error) {
        if (isDuplicateKey(error)) {
          if (session) throw new DuplicateRideFinancialError('duplicate ride financial');
          await this.rollbackDailyPosition({ riderId, istDayKey: dayKey, paymentMode, countsTowardSlab });
          throw new DuplicateRideFinancialError('duplicate ride financial');
        }
        if (!session) {
          await this.rollbackDailyPosition({ riderId, istDayKey: dayKey, paymentMode, countsTowardSlab });
        }
        throw error;
      }
      if (this.compliance) {
        await this.compliance.recomputeAfterCompletion({
          companyId,
          riderId,
          now: input.now ?? completedAt,
          env: input.env,
          ...(session ? { session } : {}),
        });
      }
      if (this.milestoneOutbox) {
        try {
          await this.milestoneOutbox.appendEvent({
            eventId: deterministicOutboxEventId({
              type: MILESTONE_OUTBOX_TYPES.tripCompleted,
              companyId,
              subjectKey: rideId,
            }),
            companyId,
            type: MILESTONE_OUTBOX_TYPES.tripCompleted,
            payload: {
              rideId,
              riderId,
              ...(ride.customerId ? { customerId: String(ride.customerId) } : {}),
              service: 'ride',
              completedAt: completedAt.toISOString(),
              rideNumberToday,
              totalChargePaise: snapshot.totalChargePaise,
              commissionBasePaise: snapshot.commissionBasePaise,
              commissionPaise: snapshot.commissionPaise,
            },
            now: input.now ?? completedAt,
            ...(session ? { session } : {}),
          });
        } catch (error) {
          // Inside a transaction, abort so the ride/outbox stay atomic.
          // Standalone writes are reconciled later from canonical collections.
          if (session) throw error;
        }
      }
      return { financial: created, replayed: false, counter };
    };

    try {
      const outcome = input.session ? await run(input.session) : await runRideTransaction(this.financials, run);
      if (!outcome.replayed) {
        await this.writeAudit({
          companyId,
          actorId: riderId,
          action: 'rides.financial.created',
          entity: 'rides.financial',
          entityId: rideId,
          after: {
            rideId,
            riderId,
            completedAt: completedAt.toISOString(),
            istDayKey: dayKey,
            rideNumberToday: outcome.financial.rideNumberToday,
            slabNumber: outcome.financial.slabNumber,
            rateBps: outcome.financial.rateBps,
            slabOverrideApplied: outcome.financial.slabOverrideApplied === true,
            ...(outcome.financial.slabOverrideRateBps !== undefined
              ? { slabOverrideRateBps: outcome.financial.slabOverrideRateBps }
              : {}),
            commissionBasePaise: outcome.financial.commissionBasePaise,
            commissionPaise: outcome.financial.commissionPaise,
            riderFareNetPaise: outcome.financial.riderFareNetPaise,
            totalChargePaise: outcome.financial.totalChargePaise,
            paymentMode: outcome.financial.paymentMode,
            paymentStatus: outcome.financial.paymentStatus,
          },
        });
        try {
          await this.rewardsRealtime?.publishCaptain(
            companyId,
            riderId,
            'commission.slab_changed',
            {
              rideId,
              service: 'ride',
              tripNumber: outcome.financial.rideNumberToday,
              slabNumber: outcome.financial.slabNumber,
              rateBps: outcome.financial.rateBps,
              baseRateBps: outcome.financial.commissionSlab?.baseRateBps ?? outcome.financial.rateBps,
              freeDayActive: outcome.financial.commissionFreeDayApplied === true,
              ...(outcome.financial.commissionConfigVersion !== undefined
                ? { configVersion: outcome.financial.commissionConfigVersion }
                : {}),
              commissionPaise: outcome.financial.commissionPaise,
              asOf: completedAt.toISOString(),
            },
            input.now ?? completedAt,
          );
        } catch {
          /* realtime hints are best-effort */
        }
        const tripNumberToday = Number(outcome.financial.rideNumberToday ?? 0);
        if (this.engagementPush && (tripNumberToday === 8 || tripNumberToday === 9)) {
          try {
            await this.engagementPush.dispatchEngagement({
              companyId,
              subjectType: 'captain',
              subjectId: riderId,
              templateId: 'captain.slab_nudge',
              variables: { tripsToNextSlab: Math.max(1, 10 - tripNumberToday) },
              now: input.now ?? completedAt,
              env: input.env,
            });
          } catch {
            /* engagement push is additive; financial completion stays committed */
          }
        }
      }
      return outcome;
    } catch (error) {
      if (error instanceof DuplicateRideFinancialError || isDuplicateKey(error)) {
        const raced = await findOneLean(this.financials, { rideId });
        if (raced) {
          if (String(raced.companyId) !== companyId) {
            throw new ConflictException({
              code: RIDE_FINANCIAL_DUPLICATE_RIDE,
              message: 'Financial record already exists for this ride under another tenant',
              rideId,
            });
          }
          return { financial: raced, replayed: true };
        }
      }
      throw error;
    }
  }

  /**
   * Atomically complete a `payment_pending` ride (`-> completed`), free the
   * active assignment/driver availability, and create the immutable financial
   * record + daily slab counter once. Idempotent replay returns the existing
   * financial record/ride without double-counting the counter.
   */
  async completeRideAndRecordFinancial(
    input: CompleteRideFinancialInput,
  ): Promise<CompleteRideFinancialResult> {
    if (!input || typeof input !== 'object') throw new BadRequestException('input is required');
    const companyId = clean(input.companyId, 'companyId');
    const rideId = clean(input.rideId, 'rideId');
    const now = normalizeNow(input.now);

    const work = async (session?: any): Promise<CompleteRideFinancialResult> => {
      const ride = await findOneLean(this.rides, { companyId, rideId }, session);
      if (!ride) {
        throw new NotFoundException({ code: 'RIDE_NOT_FOUND', message: 'Ride not found', rideId });
      }
      const existingFinancial = await findOneLean(this.financials, { rideId }, session);
      if (String(ride.status) === 'completed') {
        if (existingFinancial) {
          return { financial: existingFinancial, replayed: true, ride };
        }
        const recorded = await this.recordRideCompletion({
          ride,
          completedAt: ride.completedAt ?? input.completedAt ?? now,
          now,
          env: input.env,
          session,
        });
        return { financial: recorded.financial, replayed: false, ride };
      }
      if (String(ride.status) !== 'payment_pending') {
        throw new ConflictException({
          code: 'RIDE_INVALID_TRANSITION',
          message: `Ride status '${String(ride.status)}' cannot be completed; expected 'payment_pending'`,
          rideId,
          status: String(ride.status),
        });
      }

      const planned = planRideTransition({
        ride,
        to: 'completed',
        actor: input.actor ?? { type: 'system', id: 'ride_completion' },
        reasonCode: input.reasonCode ?? 'RIDE_COMPLETED',
        note: input.note ?? 'Ride completed and financial snapshot recorded',
        ...(input.patch ? { patch: { ...input.patch } } : {}),
        now,
      });
      const currentVersion = Number.isFinite(Number(ride.version)) ? Number(ride.version) : 0;
      const modified = await updateOneModel(
        this.rides,
        { companyId, rideId, status: 'payment_pending', version: currentVersion },
        { $set: buildRideTransitionSet(planned) },
        session,
      );
      if (modified === 0) {
        throw new ConflictException({
          code: 'RIDE_INVALID_TRANSITION',
          reasonCode: 'RIDE_CHANGED',
          message: 'Ride changed before completion could be recorded',
          rideId,
        });
      }
      const assignmentId =
        String(planned.ride.assignment?.assignmentId ?? ride.assignment?.assignmentId ?? '').trim() || undefined;
      const riderId = String(planned.ride.assignment?.riderId ?? ride.assignment?.riderId ?? '').trim();
      if (this.assignments) {
        await updateManyModel(
          this.assignments,
          { companyId, rideId, isActive: true },
          {
            $set: { status: 'completed', isActive: false, endedAt: now },
            $inc: { version: 1 },
          },
          session,
        );
      }
      if (this.availabilities && riderId) {
        await updateManyModel(
          this.availabilities,
          {
            companyId,
            riderId,
            $or: [
              { activeJobId: rideId },
              ...(assignmentId ? [{ activeAssignmentId: assignmentId }] : []),
            ],
          },
          {
            $set: { status: 'ONLINE' },
            $unset: { activeJobId: 1, activeAssignmentId: 1 },
            $inc: { version: 1 },
          },
          session,
        );
      }
      const completedRide = { ...planned.ride, assignment: planned.ride.assignment ?? {} };
      const recorded = existingFinancial
        ? { financial: existingFinancial, replayed: true, counter: undefined }
        : await this.recordRideCompletion({
            ride: completedRide,
            completedAt: planned.ride.completedAt ?? now,
            now,
            env: input.env,
            session,
          });
      return {
        financial: recorded.financial,
        replayed: recorded.replayed,
        ride: completedRide,
        transition: planned,
        ...({ counter: recorded.counter } as any),
      };
    };

    let result: CompleteRideFinancialResult;
    try {
      result = input.session ? await work(input.session) : await runRideTransaction(this.rides, work);
    } catch (error) {
      if (error instanceof DuplicateRideFinancialError || isDuplicateKey(error)) {
        const ride = await findOneLean(this.rides, { companyId, rideId });
        const financial = await findOneLean(this.financials, { companyId, rideId });
        if (ride && financial && String(ride.status) === 'completed') {
          return { financial, replayed: true, ride };
        }
      }
      throw error;
    }
    if ((result as any).transition?.audit) {
      await this.writeAudit((result as any).transition.audit);
    }
    if (String(result.ride?.status) === 'completed' && !result.replayed) {
      await this.writeAudit({
        companyId,
        actorId: String(result.ride?.assignment?.riderId ?? 'system'),
        action: 'rides.ride.complete',
        entity: 'rides.ride',
        entityId: rideId,
        after: {
          status: 'completed',
          completedAt: result.ride.completedAt ? new Date(result.ride.completedAt).toISOString() : now.toISOString(),
          financialRideId: rideId,
        },
      });
    }
    if (String(result.ride?.status) === 'completed' && !result.replayed && this.ridePush) {
      const seq =
        Number((result as any).transition?.event?.seq ?? result.ride?.eventSequence ?? 0) || 1;
      try {
        await this.ridePush.dispatchRideStateChange({
          companyId,
          rideId,
          seq,
          toStatus: 'completed',
          audience: 'customer',
          now,
          env: input.env,
        });
      } catch {
        /* ride.completed push is best-effort; completion remains authoritative */
      }
      try {
        const paymentReference =
          String(
            (result.financial as any)?.paymentReference ??
              (result.financial as any)?.paymentId ??
              (result.ride as any)?.payment?.paymentReference ??
              (result.ride as any)?.paymentReference ??
              '',
          ).trim() || undefined;
        await this.ridePush.dispatchPaymentCollected({
          companyId,
          rideId,
          paymentReference,
          now,
          env: input.env,
        });
      } catch {
        /* payment.collected push is best-effort */
      }
      const completedCustomerId = String(result.ride?.customerId ?? '').trim();
      if (completedCustomerId) {
        await dispatchNotificationBestEffort(this.notifications, {
          companyId,
          audience: 'customer',
          principalId: completedCustomerId,
          event: 'payment.receipt_ready',
          data: { rideId },
          dedupeKey: `payment:${rideId}:receipt_ready`,
          now,
          env: input.env,
        });
        await dispatchNotificationBestEffort(this.notifications, {
          companyId,
          audience: 'customer',
          principalId: completedCustomerId,
          event: 'rating.requested',
          data: { rideId },
          dedupeKey: `rating:${rideId}:requested`,
          now,
          env: input.env,
        });
      }
      const completedRiderId = String(result.ride?.assignment?.riderId ?? '').trim();
      if (completedRiderId) {
        await dispatchNotificationBestEffort(this.notifications, {
          companyId,
          audience: 'captain',
          principalId: completedRiderId,
          event: 'rating.requested',
          data: { rideId },
          dedupeKey: `rating:${rideId}:captain_requested`,
          now,
          env: input.env,
        });
      }
    }
    return result;
  }
}
