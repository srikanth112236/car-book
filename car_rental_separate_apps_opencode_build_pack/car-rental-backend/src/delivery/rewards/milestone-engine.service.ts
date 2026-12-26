import {
  BadRequestException,
  Injectable,
  Logger,
  Optional,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { AuditLogService } from '../../common/audit/audit-log.service';
import { DeliveryMetricsService } from '../observability/delivery-metrics.service';
import { DeliveryNotificationService } from '../notifications/delivery-notification.service';
import { DeliveryRealtimeGateway } from '../realtime/delivery-realtime.gateway';
import { RiderLedgerService } from '../finance/rider-ledger.service';
import { roundRiderMoney } from '../finance/rider-finance.rules';
import { DeliveryJob, type DeliveryJobDocument } from '../jobs/schemas/delivery-job.schema';
import { Ride, type RideDocument } from '../../rides/rides/schemas/ride.schema';
import { RideOffer, type RideOfferDocument } from '../../rides/dispatch/schemas/ride-offer.schema';
import { FreeDayCredit, type FreeDayCreditDocument } from './schemas/free-day-credit.schema';
import { MilestoneProgress, type MilestoneProgressDocument } from './schemas/milestone-progress.schema';
import { RewardGrant, type RewardGrantDocument } from './schemas/reward-grant.schema';
import { RewardProgram, type RewardProgramDocument } from './schemas/reward-program.schema';
import { RewardRule, type RewardRuleDocument } from './schemas/reward-rule.schema';
import { CommissionSlabService, deliveryJobParcelValuePaise } from './commission-slab.service';
import { CaptainKycService } from '../../captain-kyc/captain-kyc.service';
import { extractKycErrorCode } from '../../captain-kyc/captain-kyc.rules';
import { FraudEvent, type FraudEventDocument } from '../fraud/schemas/fraud-event.schema';
import { createHash } from 'node:crypto';
import {
  evaluateCancellationAbuse,
  evaluatePairCap,
  evaluateRideIntegrity,
  evaluateRideSettlementCleanliness,
  evaluateSharedSignalFlags,
  extractRideSignal,
  isQualifyingCompletedRide,
  resolveMilestoneFraudConfig,
} from '../fraud/ride-milestone-fraud.rules';
import { RewardsRealtimePublisherService } from './rewards-realtime-publisher.service';
import { RewardsPushService } from './rewards-push.service';
import { RewardNotificationsService } from './reward-notifications.service';
import { EngagementPushService } from '../../rides/engagement/engagement-push.service';
import { resolveCaptainProgressNudge } from './reward-nudges.rules';
import { FreeDayCreditService } from './free-day-credit.service';
import {
  DEFAULT_PARCEL_MIN_VALUE_PAISE,
  type RewardRuleDefinition,
} from './reward-eligibility.rules';
import {
  DEFAULT_CREDIT_EXPIRY_DAYS,
  DEFAULT_MONTHLY_BUDGET_CAP_PAISE,
} from './reward-defaults';
import {
  resolveKwiqdoVehicleCategory,
  type KwiqdoVehicleCategory,
} from '../../rides/pricing/ride-kwiqdo.rules';
import { rewardPeriodKey, resolveRewardPeriodBounds } from './reward-periods.rules';
import { plain, toRuleDefinition } from './reward-mappers';
import { canGrantWithinBudget, summarizeRewardBudget } from './reward-budget.rules';
import {
  MILESTONE_OUTBOX_TYPES,
  MILESTONE_VALUE_RIDE_FARE_PAISE,
  computeAcceptanceRateBps,
  computeActiveDayCounts,
  computeCaptainCancelRateBps,
  computeRatingMetrics,
  deterministicGrantId,
  deterministicProgressId,
  evaluateCaptainRule,
  formatGrantRewardLabel,
  incentiveTypeForRule,
  ruleEffectiveAt,
  tripTimestampWithinBounds,
  type CaptainPeriodMetrics,
} from './milestone-engine.rules';

export { MILESTONE_OUTBOX_TYPES };

export interface MilestoneOutboxEvent {
  eventId: string;
  companyId: string;
  type: string;
  payload: Record<string, any>;
  attempts?: number;
  createdAt?: Date | string;
}

export interface ProcessMilestoneEventResult {
  eventId: string;
  status: 'processed' | 'skipped';
  reason?: string;
  subjects: string[];
  rulesEvaluated: number;
  progressUpdated: number;
  grantsCreated: number;
  grantsFulfilled: number;
  grantsCapped: number;
  grantsRevoked: number;
}

export interface EvaluateSubjectResult {
  rulesEvaluated: number;
  progressUpdated: number;
  grantsCreated: number;
  grantsFulfilled: number;
  grantsCapped: number;
  grantsRevoked: number;
}

function clean(value: unknown): string {
  return String(value ?? '').trim();
}

function isDuplicateKey(error: any): boolean {
  return error?.code === 11000 || Boolean(error?.keyPattern);
}

function asDate(value: unknown): Date | undefined {
  if (!value) return undefined;
  const date = value instanceof Date ? value : new Date(String(value));
  return Number.isFinite(date.getTime()) ? date : undefined;
}

function deliveredTimestamp(job: any): Date | undefined {
  const timeline = Array.isArray(job?.timeline) ? job.timeline : [];
  for (let i = timeline.length - 1; i >= 0; i -= 1) {
    if (String(timeline[i]?.status ?? '') === 'delivered') {
      const at = asDate(timeline[i]?.at);
      if (at) return at;
    }
  }
  return asDate(job?.deliveredAt) ?? asDate(job?.updatedAt);
}

/**
 * Captain milestone engine (Phase 3).
 *
 * Consumes durable outbox events (`trip.completed`, `rating.submitted`,
 * `trip.reversed`), recomputes canonical period metrics from `rides` +
 * qualifying `deliveryjobs` (>= parcel threshold) + customer ratings, updates
 * `milestone_progress`, and grants rewards idempotently:
 *  - bonus rules -> append-only rider ledger `type:'incentive'` (`referenceId = grantId`)
 *  - free-day rules -> `free_day_credits` via FreeDayCreditService
 *  - reversals -> revoke unspent grant + append a reversing ledger entry
 *
 * All grants are unique per company + subject + rule + period and respect the
 * monthly company budget cap (`status:'capped'` when exhausted).
 */
@Injectable()
export class MilestoneEngineService {
  private readonly logger = new Logger(MilestoneEngineService.name);

  constructor(
    @InjectModel(RewardProgram.name)
    private readonly programs: Model<RewardProgramDocument>,
    @InjectModel(RewardRule.name)
    private readonly rules: Model<RewardRuleDocument>,
    @InjectModel(MilestoneProgress.name)
    private readonly progress: Model<MilestoneProgressDocument>,
    @InjectModel(RewardGrant.name)
    private readonly grants: Model<RewardGrantDocument>,
    @InjectModel(FreeDayCredit.name)
    private readonly freeDayCredits: Model<FreeDayCreditDocument>,
    @InjectModel(Ride.name)
    private readonly rides: Model<RideDocument>,
    @InjectModel(DeliveryJob.name)
    private readonly deliveryJobs: Model<DeliveryJobDocument>,
    private readonly freeDays: FreeDayCreditService,
    private readonly riderLedger: RiderLedgerService,
    @Optional() private readonly audit?: AuditLogService,
    @Optional() private readonly notifications?: DeliveryNotificationService,
    @Optional() private readonly realtime?: DeliveryRealtimeGateway,
    @Optional() private readonly deliveryMetrics?: DeliveryMetricsService,
    @Optional() private readonly rewardsRealtime?: RewardsRealtimePublisherService,
    @Optional() private readonly rewardsPush?: RewardsPushService,
    @Optional() @InjectModel(RideOffer.name)
    private readonly rideOffers?: Model<RideOfferDocument>,
    @Optional() private readonly rewardNotifications?: RewardNotificationsService,
    @Optional() private readonly commissionSlabs?: CommissionSlabService,
    @Optional() private readonly captainKyc?: CaptainKycService,
    @Optional() @InjectModel(FraudEvent.name)
    private readonly fraudEvents?: Model<FraudEventDocument>,
    @Optional() private readonly engagementPush?: EngagementPushService,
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
      /* audit is additive */
    }
  }

  private async recordFraudEvent(input: {
    companyId: string;
    riderId?: string;
    eventType: string;
    action: string;
    reasonCode: string;
    riskFlags: string[];
    identifierHash?: string;
    deviceIdHash?: string;
    severity?: 'low' | 'medium' | 'high';
    blocked?: boolean;
    metadata?: Record<string, any>;
    now: Date;
    dedupeKey?: string;
  }): Promise<void> {
    if (!this.fraudEvents) return;
    const digest = createHash('sha256')
      .update(
        [
          'milestone_fraud_v1',
          input.companyId,
          input.eventType,
          input.reasonCode,
          input.dedupeKey ?? input.identifierHash ?? input.riderId ?? '',
        ].join('|'),
      )
      .digest('hex')
      .slice(0, 24);
    const eventId = `mev_fraud_${digest}`;
    const doc: Record<string, any> = {
      eventId,
      companyId: input.companyId,
      eventType: input.eventType,
      action: input.action,
      ...(input.riderId ? { riderId: input.riderId } : {}),
      ...(input.identifierHash ? { identifierHash: input.identifierHash } : {}),
      ...(input.deviceIdHash ? { deviceIdHash: input.deviceIdHash } : {}),
      riskFlags: [...new Set(input.riskFlags)],
      severity: input.severity ?? 'medium',
      blocked: input.blocked ?? false,
      reasonCode: input.reasonCode,
      reasons: [input.reasonCode],
      metadata: input.metadata ?? {},
      createdAt: input.now,
    };
    try {
      const existing: any = await this.fraudEvents.findOne({ eventId }).lean();
      if (existing) return;
      await this.fraudEvents.create(doc as any);
    } catch (error: any) {
      this.logger.warn(`milestone fraud event write failed: ${error?.message || error}`);
    }
  }

  private rideIdentifierHash(companyId: string, rideId?: string): string | undefined {
    const id = clean(rideId);
    if (!id) return undefined;
    return createHash('sha256').update(`ride:${companyId}:${id}`).digest('hex');
  }

  private isDuplicateKey(error: any): boolean {
    return isDuplicateKey(error);
  }

  /** Active reward program + its active captain rules (or null when disabled). */
  async getActiveProgram(
    companyIdInput: string,
    now: Date = new Date(),
  ): Promise<{ program: any; rules: any[] } | null> {
    const companyId = clean(companyIdInput);
    if (!companyId) return null;
    const program: any = plain(
      await this.programs.findOne({ companyId, active: true }).sort({ createdAt: -1 }).lean(),
    );
    if (!program) return null;
    if (String(program.status ?? '') !== 'active') return null;
    const effectiveFrom = asDate(program.effectiveFrom);
    const effectiveTo = asDate(program.effectiveTo);
    if (effectiveFrom && now.getTime() < effectiveFrom.getTime()) return null;
    if (effectiveTo && now.getTime() >= effectiveTo.getTime()) return null;
    const rules: any[] = await this.rules
      .find({
        companyId,
        programId: program.programId,
        audience: 'captain',
        active: true,
      })
      .sort({ displayOrder: 1, code: 1 })
      .lean();
    return { program, rules: Array.isArray(rules) ? rules : [] };
  }

  async listActivePrograms(now: Date = new Date()): Promise<any[]> {
    const rows: any[] = await this.programs.find({ active: true, status: 'active' }).lean();
    return (Array.isArray(rows) ? rows : []).filter((program) => {
      const effectiveFrom = asDate(program.effectiveFrom);
      const effectiveTo = asDate(program.effectiveTo);
      if (effectiveFrom && now.getTime() < effectiveFrom.getTime()) return false;
      if (effectiveTo && now.getTime() >= effectiveTo.getTime()) return false;
      return true;
    });
  }

  /**
   * Resolve the rider's current tuned Kwiqdo vehicle category from their most
   * recent ride. Returns null when the rider has no ride history yet.
   */
  async resolveRiderVehicleCategory(
    companyIdInput: string,
    riderIdInput: string,
  ): Promise<KwiqdoVehicleCategory | null> {
    const companyId = clean(companyIdInput);
    const riderId = clean(riderIdInput);
    if (!companyId || !riderId) return null;
    try {
      const recent: any = await this.rides
        .findOne({
          companyId,
          'assignment.riderId': riderId,
          vehicleClass: { $exists: true, $ne: null },
        })
        .sort({ completedAt: -1, updatedAt: -1 })
        .lean();
      return recent?.vehicleClass ? resolveKwiqdoVehicleCategory(recent.vehicleClass) : null;
    } catch {
      return null;
    }
  }

  /**
   * Canonical captain metrics for one IST calendar period, computed from the
   * source collections (rides, qualifying delivered jobs, customer ratings).
   */
  async computeMetricsForPeriod(input: {
    companyId: string;
    riderId: string;
    periodType: RewardRuleDefinition['periodType'];
    now: Date;
    parcelMinValuePaise?: number;
    serviceScope?: RewardRuleDefinition['serviceScope'];
    minRideFarePaise?: number;
    minTripsPerDay?: number;
    /** Optional tuned vehicle category filter for vehicle-specific milestones. */
    vehicleCategory?: KwiqdoVehicleCategory;
  }): Promise<CaptainPeriodMetrics> {
    const companyId = clean(input.companyId);
    const riderId = clean(input.riderId);
    const scope = input.serviceScope ?? 'all';
    const bounds = resolveRewardPeriodBounds(input.periodType, input.now);
    const parcelMin = Math.max(
      0,
      Number(input.parcelMinValuePaise ?? DEFAULT_PARCEL_MIN_VALUE_PAISE) || 0,
    );
    const valueFareMin = Math.max(
      0,
      Number(input.minRideFarePaise ?? MILESTONE_VALUE_RIDE_FARE_PAISE) || 0,
    );
    const requestedVehicleCategory: KwiqdoVehicleCategory | undefined = [
      'bike',
      'auto',
      'cab',
    ].includes(String(input.vehicleCategory ?? ''))
      ? (String(input.vehicleCategory) as KwiqdoVehicleCategory)
      : undefined;
    const enforceMinFareFloor =
      input.minRideFarePaise !== undefined && input.minRideFarePaise !== null;

    const tripTimestamps: Date[] = [];
    const ratings: number[] = [];
    let completedRides = 0;
    let valueRides = 0;
    const fraudConfig = resolveMilestoneFraudConfig();
    const metricFraudFlags = new Set<string>();
    const excludedRideIds: string[] = [];
    let cancellationAbuse = false;

    if (scope !== 'delivery') {
      const rideRows: any[] = await this.rides
        .find({
          companyId,
          'assignment.riderId': riderId,
          status: 'completed',
          completedAt: { $gte: bounds.start, $lt: bounds.end },
        })
        .lean();
      const rawRideRows: any[] = Array.isArray(rideRows) ? rideRows : [];
      const scopedRideRows = requestedVehicleCategory
        ? rawRideRows.filter(
            (ride) => resolveKwiqdoVehicleCategory(ride?.vehicleClass) === requestedVehicleCategory,
          )
        : rawRideRows;
      const fareQualifying = scopedRideRows.filter((ride) =>
        isQualifyingCompletedRide(ride, { minRideFarePaise: fraudConfig.minRideFarePaise }),
      );
      if (fareQualifying.length) {
        const hasSignal = fareQualifying.some((ride) =>
          (['device', 'ip', 'payment'] as const).some((kind) => Boolean(extractRideSignal(ride, kind))),
        );
        let signalPeers: any[] = fareQualifying;
        if (hasSignal) {
          try {
            const peerRows: any[] = await this.rides
              .find({
                companyId,
                completedAt: { $gte: bounds.start, $lt: bounds.end },
              })
              .lean();
            if (Array.isArray(peerRows) && peerRows.length) signalPeers = peerRows;
          } catch {
            /* peer lookup is best-effort; fall back to own period rows */
          }
        }
        const integrityPassed: any[] = [];
        for (const ride of fareQualifying) {
          const rideId = clean(ride?.rideId);
          const identifierHash = this.rideIdentifierHash(companyId, rideId);
          const integrity = evaluateRideIntegrity(ride, fraudConfig);
          if (!integrity.ok) {
            if (rideId) excludedRideIds.push(rideId);
            for (const flag of integrity.violations) metricFraudFlags.add(flag);
            await this.recordFraudEvent({
              companyId,
              riderId,
              eventType: 'ride_integrity',
              action: 'milestone.ride_excluded',
              reasonCode: integrity.violations[0] || 'ROUTE_INTEGRITY_FAILED',
              riskFlags: integrity.violations,
              identifierHash,
              dedupeKey: `${rideId}:integrity`,
              now: input.now,
              metadata: identifierHash ? { rideIdHash: identifierHash } : {},
            });
            continue;
          }
          if (hasSignal) {
            const sharedFlags = evaluateSharedSignalFlags(ride, signalPeers, process.env);
            if (sharedFlags.length) {
              if (rideId) excludedRideIds.push(rideId);
              for (const flag of sharedFlags) metricFraudFlags.add(flag);
              await this.recordFraudEvent({
                companyId,
                riderId,
                eventType: 'ride_shared_signal',
                action: 'milestone.ride_excluded',
                reasonCode: sharedFlags[0],
                riskFlags: sharedFlags,
                identifierHash,
                dedupeKey: `${rideId}:${sharedFlags[0]}`,
                now: input.now,
                metadata: identifierHash ? { rideIdHash: identifierHash } : {},
              });
              continue;
            }
          }
          integrityPassed.push(ride);
        }

        const pairEval = evaluatePairCap(integrityPassed, {
          maxPerDay: fraudConfig.maxPairRidesPerDay,
        });
        for (const ride of pairEval.excluded) {
          const rideId = clean(ride?.rideId);
          if (rideId) excludedRideIds.push(rideId);
          metricFraudFlags.add('SAME_PAIR_DAILY_CAP');
          const identifierHash = this.rideIdentifierHash(companyId, rideId);
          await this.recordFraudEvent({
            companyId,
            riderId,
            eventType: 'ride_collusion',
            action: 'milestone.ride_excluded',
            reasonCode: 'PAIR_DAILY_CAP_EXCEEDED',
            riskFlags: ['SAME_PAIR_DAILY_CAP'],
            identifierHash,
            dedupeKey: `${rideId}:pair_cap`,
            now: input.now,
            metadata: identifierHash ? { rideIdHash: identifierHash } : {},
          });
        }

        for (const ride of pairEval.allowed) {
          const completedAt = asDate(ride?.completedAt);
          if (!completedAt || !tripTimestampWithinBounds(completedAt, bounds)) continue;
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
          // Tuned Kwiqdo milestone rules declare an explicit vehicle-class
          // qualifying fare floor (Bike Rs 60 / Auto Rs 80 / Cab Rs 200).
          if (enforceMinFareFloor && fare < valueFareMin) continue;
          completedRides += 1;
          tripTimestamps.push(completedAt);
          if (fare >= valueFareMin) valueRides += 1;
          const rating = Number(ride?.rating);
          if (Number.isFinite(rating) && rating >= 1 && rating <= 5) ratings.push(rating);
        }
      }
    }

    let qualifyingDeliveryJobs = 0;
    if (scope !== 'rides') {
      const jobRows: any[] = await this.deliveryJobs
        .find({
          companyId,
          'assignment.riderId': riderId,
          status: 'delivered',
          $or: [
            { deliveredAt: { $gte: bounds.start, $lt: bounds.end } },
            {
              deliveredAt: { $exists: false },
              updatedAt: { $gte: bounds.start, $lt: bounds.end },
            },
          ],
        })
        .lean();
      for (const job of Array.isArray(jobRows) ? jobRows : []) {
        const deliveredAt = deliveredTimestamp(job);
        if (!deliveredAt || !tripTimestampWithinBounds(deliveredAt, bounds)) continue;
        if (deliveryJobParcelValuePaise(job) < parcelMin) continue;
        qualifyingDeliveryJobs += 1;
        tripTimestamps.push(deliveredAt);
        const rating = Number(job?.rating);
        if (Number.isFinite(rating) && rating >= 1 && rating <= 5) ratings.push(rating);
      }
    }

    const { activeDays, streakDays } = computeActiveDayCounts(
      tripTimestamps,
      input.minTripsPerDay,
    );
    const ratingMetrics = computeRatingMetrics(ratings);

    // Anti-gaming gates: resolved ride offers + captain-cancelled rides in the period.
    let captainCancelledRides = 0;
    let acceptedOffers = 0;
    let declinedOffers = 0;
    let expiredOffers = 0;
    let cancelledOffers = 0;
    if (scope !== 'delivery') {
      const cancelledRows: any[] = await this.rides
        .find({
          companyId,
          'assignment.riderId': riderId,
          status: 'cancelled_by_driver',
          $or: [
            { cancelledAt: { $gte: bounds.start, $lt: bounds.end } },
            { cancelledAt: { $exists: false }, updatedAt: { $gte: bounds.start, $lt: bounds.end } },
          ],
        })
        .lean();
      const validCancelledRows = (Array.isArray(cancelledRows) ? cancelledRows : []).filter(
        (ride: any) => {
          const at = asDate(ride?.cancelledAt) ?? asDate(ride?.updatedAt);
          if (!at || !tripTimestampWithinBounds(at, bounds)) return false;
          captainCancelledRides += 1;
          return true;
        },
      );
      if (validCancelledRows.length > 0) {
        const cancelTimes = validCancelledRows
          .map((ride: any) => asDate(ride?.cancelledAt) ?? asDate(ride?.updatedAt))
          .filter(Boolean)
          .map((date: Date) => date.getTime());
        const latestCancelAt = cancelTimes.length
          ? new Date(Math.max(...cancelTimes))
          : asDate(input.now) ?? new Date();
        const abuse = evaluateCancellationAbuse(validCancelledRows, fraudConfig, latestCancelAt);
        if (abuse.abuse) {
          cancellationAbuse = true;
          for (const flag of abuse.flags) metricFraudFlags.add(flag);
          const identifierHash = createHash('sha256')
            .update(`rider:${companyId}:${riderId}`)
            .digest('hex');
          await this.recordFraudEvent({
            companyId,
            riderId,
            eventType: 'ride_cancellation_abuse',
            action: 'milestone.subject_held',
            reasonCode: abuse.flags[0],
            riskFlags: abuse.flags,
            identifierHash,
            dedupeKey: `${riderId}:${bounds.start.toISOString()}:cancellation_abuse`,
            blocked: true,
            severity: 'high',
            now: input.now,
            metadata: {
              cancelCount: abuse.cancelCount,
              rapidCancelCount: abuse.rapidCancelCount,
              phantomPickupCount: abuse.phantomPickupCount,
            },
          });
        }
      }
      if (this.rideOffers) {
        const offerRows: any[] = await this.rideOffers
          .find({
            companyId,
            riderId,
            status: { $in: ['accepted', 'declined', 'expired', 'cancelled'] },
            $or: [
              { acceptedAt: { $gte: bounds.start, $lt: bounds.end } },
              { declinedAt: { $gte: bounds.start, $lt: bounds.end } },
              { expiredAt: { $gte: bounds.start, $lt: bounds.end } },
              { cancelledAt: { $gte: bounds.start, $lt: bounds.end } },
              { respondedAt: { $gte: bounds.start, $lt: bounds.end } },
            ],
          })
          .lean();
        for (const offer of Array.isArray(offerRows) ? offerRows : []) {
          const at =
            asDate(offer?.acceptedAt) ??
            asDate(offer?.declinedAt) ??
            asDate(offer?.expiredAt) ??
            asDate(offer?.cancelledAt) ??
            asDate(offer?.respondedAt) ??
            asDate(offer?.updatedAt);
          if (!at || !tripTimestampWithinBounds(at, bounds)) continue;
          const offerStatus = String(offer?.status ?? '').toLowerCase();
          if (offerStatus === 'accepted') acceptedOffers += 1;
          else if (offerStatus === 'declined') declinedOffers += 1;
          else if (offerStatus === 'expired') expiredOffers += 1;
          else if (offerStatus === 'cancelled') cancelledOffers += 1;
        }
      }
    }
    const acceptance = computeAcceptanceRateBps({
      acceptedOffers,
      declinedOffers,
      expiredOffers,
      cancelledOffers,
    });
    const cancelRate = computeCaptainCancelRateBps({
      completedRides,
      captainCancelledRides,
    });
    return {
      completedRides,
      qualifyingDeliveryJobs,
      completedTrips: completedRides + qualifyingDeliveryJobs,
      ratedTrips: ratingMetrics.ratedTrips,
      ratingSum: ratingMetrics.ratingSum,
      ratingAvg: ratingMetrics.ratingAvg,
      activeDays,
      streakDays,
      valueRides,
      acceptanceRateBps: acceptance.acceptanceRateBps,
      cancelRateBps: cancelRate.cancelRateBps,
      resolvedOffers: acceptance.resolvedOffers,
      acceptedOffers: acceptance.acceptedOffers,
      captainCancelledRides: cancelRate.captainCancelledRides,
      ...(cancellationAbuse ? { cancellationAbuse: true } : {}),
      ...(metricFraudFlags.size ? { fraudFlags: [...metricFraudFlags] } : {}),
      ...(excludedRideIds.length ? { excludedRideIds } : {}),
    };
  }

  private resolveEventAnchor(event: MilestoneOutboxEvent, now: Date): Date {
    const payload = event?.payload ?? {};
    return (
      asDate(payload.completedAt) ??
      asDate(payload.ratedAt) ??
      asDate(payload.reversedAt) ??
      asDate(payload.occurredAt) ??
      asDate(event?.createdAt) ??
      now
    );
  }

  /** Process one durable outbox event. Idempotent on eventId + grant keys. */
  async processEvent(
    event: MilestoneOutboxEvent,
    options: { now?: Date } = {},
  ): Promise<ProcessMilestoneEventResult> {
    const eventId = clean(event?.eventId);
    const companyId = clean(event?.companyId ?? event?.payload?.companyId);
    const type = clean(event?.type);
    if (!eventId) throw new BadRequestException('eventId is required');
    if (!companyId) throw new BadRequestException('companyId is required');
    if (!type) throw new BadRequestException('event type is required');
    const now = options.now instanceof Date && Number.isFinite(options.now.getTime())
      ? options.now
      : new Date();
    const base: ProcessMilestoneEventResult = {
      eventId,
      status: 'skipped',
      subjects: [],
      rulesEvaluated: 0,
      progressUpdated: 0,
      grantsCreated: 0,
      grantsFulfilled: 0,
      grantsCapped: 0,
      grantsRevoked: 0,
    };

    const supported = (Object.values(MILESTONE_OUTBOX_TYPES) as string[]).includes(type);
    if (!supported) return { ...base, reason: 'unsupported_event_type' };

    const active = await this.getActiveProgram(companyId, now);
    if (!active || active.rules.length === 0) {
      return { ...base, reason: active ? 'no_active_rules' : 'no_active_program' };
    }

    const riderId = clean(event?.payload?.riderId);
    if (!riderId) return { ...base, reason: 'missing_rider_id' };

    const anchor = this.resolveEventAnchor(event, now);
    const outcome = await this.evaluateRules({
      companyId,
      riderId,
      program: active.program,
      rules: active.rules,
      anchor,
      now,
      eventId,
      allowNudge: type !== MILESTONE_OUTBOX_TYPES.tripReversed,
    });
    if (type === MILESTONE_OUTBOX_TYPES.tripCompleted && this.commissionSlabs) {
      try {
        const counts = await this.commissionSlabs.countQualifyingTripsToday({
          companyId,
          riderId,
          now: anchor,
        });
        const tripNumber = counts.total;
        if (tripNumber === 11 || tripNumber === 16) {
          const snapshot = await this.commissionSlabs.resolveForTrip({
            companyId,
            riderId,
            tripNumber,
            now: anchor,
          });
          const payload = {
            tripNumber,
            rateBps: snapshot.rateBps,
            baseRateBps: snapshot.baseRateBps,
            slabNumber: snapshot.slabNumber,
            mode: snapshot.mode,
            freeDayActive: snapshot.freeDayActive,
            istDate: snapshot.istDate,
            asOf: now.toISOString(),
          };
          try {
            await this.realtime?.publishToRider(riderId, 'commission.slab_changed', payload);
          } catch {
            /* realtime hints are best-effort */
          }
          try {
            await this.rewardsRealtime?.publishCaptain(
              companyId,
              riderId,
              'commission.slab_changed',
              payload,
              now,
            );
          } catch {
            /* subject-room realtime hints are best-effort */
          }
        }
      } catch (error: any) {
        this.logger.warn(`slab change event failed: ${error?.message || error}`);
      }
    }
    this.deliveryMetrics?.inc('rewards_outbox_events_processed_total', { type });
    return {
      ...base,
      ...outcome,
      status: 'processed',
      subjects: [riderId],
    };
  }

  /** Recompute + grant for one subject across all active rules (reconciler). */
  async evaluateSubject(input: {
    companyId: string;
    riderId: string;
    now?: Date;
    anchor?: Date;
  }): Promise<EvaluateSubjectResult> {
    const companyId = clean(input.companyId);
    const riderId = clean(input.riderId);
    const now = input.now instanceof Date && Number.isFinite(input.now.getTime())
      ? input.now
      : new Date();
    const empty: EvaluateSubjectResult = {
      rulesEvaluated: 0,
      progressUpdated: 0,
      grantsCreated: 0,
      grantsFulfilled: 0,
      grantsCapped: 0,
      grantsRevoked: 0,
    };
    if (!companyId || !riderId) return empty;
    const active = await this.getActiveProgram(companyId, now);
    if (!active || active.rules.length === 0) return empty;
    return this.evaluateRules({
      companyId,
      riderId,
      program: active.program,
      rules: active.rules,
      anchor:
        input.anchor instanceof Date && Number.isFinite(input.anchor.getTime())
          ? input.anchor
          : now,
      now,
      allowNudge: true,
    });
  }

  private async evaluateRules(input: {
    companyId: string;
    riderId: string;
    program: any;
    rules: any[];
    anchor: Date;
    now: Date;
    eventId?: string;
    allowNudge?: boolean;
  }): Promise<EvaluateSubjectResult> {
    const { companyId, riderId, program, rules, anchor, now, eventId, allowNudge = true } = input;
    const parcelMin = Number(program?.parcelMinValuePaise ?? DEFAULT_PARCEL_MIN_VALUE_PAISE);
    const metricsCache = new Map<string, CaptainPeriodMetrics>();
    const outcome: EvaluateSubjectResult = {
      rulesEvaluated: 0,
      progressUpdated: 0,
      grantsCreated: 0,
      grantsFulfilled: 0,
      grantsCapped: 0,
      grantsRevoked: 0,
    };

    for (const ruleDoc of rules) {
      if (!ruleEffectiveAt(ruleDoc, anchor)) continue;
      const definition = toRuleDefinition(ruleDoc);
      if (definition.audience !== 'captain') continue;
      if (!definition.ruleId) continue;
      outcome.rulesEvaluated += 1;

      const scope = definition.serviceScope ?? 'all';
      const cacheKey = `${definition.periodType}|${scope}|${definition.minRideFarePaise ?? ''}|${definition.minTripsPerDay ?? ''}|${definition.vehicleCategory ?? ''}`;
      let metrics = metricsCache.get(cacheKey);
      if (!metrics) {
        metrics = await this.computeMetricsForPeriod({
          companyId,
          riderId,
          periodType: definition.periodType,
          now: anchor,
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

      const evaluation = evaluateCaptainRule(definition, metrics, anchor);
      const periodKey = evaluation.periodKey;
      const periodType = definition.periodType;
      const periodBounds = resolveRewardPeriodBounds(periodType, anchor);
      const progressFilter = {
        companyId,
        audience: 'captain',
        subjectId: riderId,
        periodType,
        periodKey,
        ruleId: definition.ruleId,
      };
      const existingProgress: any = plain(
        await this.progress.findOne(progressFilter).lean(),
      );

      let grant: any = null;
      let grantCreated = false;
      let grantFulfilled = false;
      let grantCapped = false;

      if (evaluation.achieved) {
        const ensured = await this.ensureGrant({
          companyId,
          riderId,
          program,
          ruleDoc,
          definition,
          periodKey,
          monthKey: rewardPeriodKey('month', anchor),
          periodBounds,
          now,
        });
        grant = ensured.grant;
        grantCreated = ensured.created;
        grantFulfilled = ensured.fulfilled;
        grantCapped = ensured.capped;
        if (grantCreated) outcome.grantsCreated += 1;
        if (grantCapped) outcome.grantsCapped += 1;
        if (grantFulfilled) {
          outcome.grantsFulfilled += 1;
          await this.emitUnlock({
            companyId,
            riderId,
            program,
            rule: definition,
            grant,
            now,
          });
        }
      } else {
        const revoked = await this.revokeGrantIfNeeded({
          companyId,
          riderId,
          rule: definition,
          periodKey,
          now,
        });
        if (revoked.revoked) outcome.grantsRevoked += 1;
        grant = revoked.grant;
      }

      const rewardStatus =
        grant?.status ?? (evaluation.achieved ? 'eligible' : 'in_progress');
      const progressId = deterministicProgressId({
        companyId,
        audience: 'captain',
        subjectId: riderId,
        periodType,
        periodKey,
        ruleId: definition.ruleId,
      });
      const setFields: Record<string, any> = {
        completedTrips: metrics.completedTrips,
        completedRides: metrics.completedRides,
        qualifyingDeliveryJobs: metrics.qualifyingDeliveryJobs,
        ratedTrips: metrics.ratedTrips,
        ratingSum: metrics.ratingSum,
        activeDays: metrics.activeDays,
        streakDays: metrics.streakDays,
        valueRides: metrics.valueRides,
        acceptanceRateBps: metrics.acceptanceRateBps,
        cancelRateBps: metrics.cancelRateBps,
        currentValue: evaluation.current,
        target: evaluation.target,
        achieved: evaluation.achieved,
        rewardStatus,
        ruleVersion: Math.max(1, Math.floor(Number(ruleDoc?.version) || 1)),
        reconciledAt: now,
      };
      if (evaluation.achieved && !existingProgress?.achievedAt) {
        setFields.achievedAt = now;
      }
      const update: Record<string, any> = {
        $set: setFields,
        $setOnInsert: {
          progressId,
          companyId,
          audience: 'captain',
          subjectId: riderId,
          periodType,
          periodKey,
          ruleId: definition.ruleId,
        },
        $inc: { version: 1 },
      };
      if (eventId) update.$addToSet = { appliedEventIds: eventId };
      if (!evaluation.achieved && existingProgress?.achievedAt) {
        update.$unset = { achievedAt: 1 };
      }
      try {
        await this.progress.findOneAndUpdate(progressFilter, update, {
          upsert: true,
          new: true,
          setDefaultsOnInsert: true,
        });
      } catch (error) {
        if (!isDuplicateKey(error)) throw error;
        await this.progress.findOneAndUpdate(progressFilter, update, { new: true });
      }
      outcome.progressUpdated += 1;

      const progressPayload = {
        ruleId: definition.ruleId,
        ruleCode: definition.code,
        title: definition.title,
        periodType,
        periodKey,
        current: evaluation.current,
        target: evaluation.target,
        progressPct: evaluation.progressPct,
        achieved: evaluation.achieved,
        rewardStatus,
        asOf: now.toISOString(),
      };
      try {
        await this.realtime?.publishToRider(riderId, 'milestone.progress', progressPayload);
      } catch {
        /* realtime hints are best-effort */
      }
      try {
        await this.rewardsRealtime?.publishCaptain(
          companyId,
          riderId,
          'milestone.progress',
          progressPayload,
          now,
        );
      } catch {
        /* subject-room realtime hints are best-effort */
      }
      if (allowNudge && !evaluation.achieved && this.rewardNotifications) {
        const nudge = resolveCaptainProgressNudge({
          rule: definition,
          evaluation: {
            current: evaluation.current,
            target: evaluation.target,
            progressPct: evaluation.progressPct,
            achieved: evaluation.achieved,
            periodKey,
          },
        });
        if (nudge) {
          if (this.engagementPush) {
            const tripsRemaining = Math.max(
              1,
              Math.ceil(Number(evaluation.target) - Number(evaluation.current)),
            );
            const rewardLabel = formatGrantRewardLabel({
              rewardType: String(definition.rewardType ?? 'bonus_paise'),
              rewardValuePaise: definition.rewardValuePaise,
              rewardDays: definition.rewardDays,
            });
            try {
              await this.engagementPush.dispatchEngagement({
                companyId,
                subjectType: 'captain',
                subjectId: riderId,
                templateId: 'captain.milestone_nudge',
                variables: { tripsRemaining, rewardLabel },
                now,
              });
            } catch {
              /* engagement dispatch is additive; legacy nudge below still runs */
            }
          }
          try {
            await this.rewardNotifications.sendOnce({
              companyId,
              audience: 'captain',
              subjectId: riderId,
              eventType: 'milestone.progress_nudge',
              dedupeKey: nudge.dedupeKey,
              event: 'milestone.progress_nudge',
              title: nudge.title,
              body: nudge.body,
              deepLink: nudge.deepLink,
              data: {
                ruleId: definition.ruleId,
                ruleCode: definition.code,
                periodType,
                periodKey,
                thresholdKey: nudge.thresholdKey,
                current: evaluation.current,
                target: evaluation.target,
                progressPct: evaluation.progressPct,
                deepLink: nudge.deepLink,
              },
              now,
            });
          } catch (error: any) {
            this.logger.warn(`progress nudge failed: ${error?.message || error}`);
          }
        }
      }
    }

    return outcome;
  }

  private async ensureGrant(input: {
    companyId: string;
    riderId: string;
    program: any;
    ruleDoc: any;
    definition: RewardRuleDefinition;
    periodKey: string;
    monthKey: string;
    periodBounds?: { start: Date; end: Date };
    now: Date;
  }): Promise<{ grant: any; created: boolean; fulfilled: boolean; capped: boolean }> {
    const { companyId, riderId, program, ruleDoc, definition, periodKey, monthKey, periodBounds, now } = input;
    const ruleId = definition.ruleId!;
    const filter = {
      companyId,
      audience: 'captain',
      subjectId: riderId,
      ruleId,
      periodKey,
    };
    const isRetryableStatus = (status: unknown) => {
      const value = String(status ?? '');
      return value === 'pending' || value === 'pending_review';
    };
    let existing: any = plain(await this.grants.findOne(filter).lean());
    if (existing) {
      if (isRetryableStatus(existing.status)) {
        const fulfilledDoc = await this.fulfillGrant(existing, definition, program, now, periodBounds);
        const fulfilled =
          String(fulfilledDoc?.status ?? '') === 'credited' ||
          String(fulfilledDoc?.status ?? '') === 'issued';
        return { grant: fulfilledDoc, created: false, fulfilled, capped: false };
      }
      return {
        grant: existing,
        created: false,
        fulfilled: false,
        capped: String(existing.status ?? '') === 'capped',
      };
    }

    const rewardValuePaise =
      definition.rewardType === 'bonus_paise'
        ? Math.max(0, Math.round(Number(definition.rewardValuePaise) || 0))
        : undefined;
    let status = 'pending';
    let note: string | undefined;
    if (definition.rewardType === 'bonus_paise') {
      const capPaise =
        program?.monthlyBudgetCapPaise !== undefined && program?.monthlyBudgetCapPaise !== null
          ? Math.max(0, Math.floor(Number(program.monthlyBudgetCapPaise) || 0))
          : DEFAULT_MONTHLY_BUDGET_CAP_PAISE;
      const monthGrants: any[] = await this.grants.find({ companyId, monthKey }).lean();
      const summary = summarizeRewardBudget({
        monthKey,
        capPaise,
        grants: (Array.isArray(monthGrants) ? monthGrants : []).map((row) => ({
          status: row?.status,
          rewardType: row?.rewardType,
          rewardValuePaise: row?.rewardValuePaise,
          periodKey: row?.periodKey,
          monthKey: row?.monthKey,
        })),
      });
      const check = canGrantWithinBudget({
        capPaise,
        grantedPaise: summary.grantedPaise,
        amountPaise: rewardValuePaise ?? 0,
      });
      if (!check.allowed) {
        status = 'capped';
        note = `Monthly reward budget cap reached (${check.grantedPaise}/${check.capPaise} paise)`;
      }
    }

    const grantId = deterministicGrantId({
      companyId,
      audience: 'captain',
      subjectId: riderId,
      ruleId,
      periodKey,
    });
    const doc: Record<string, any> = {
      grantId,
      companyId,
      audience: 'captain',
      subjectId: riderId,
      ruleId,
      ruleCode: definition.code,
      programId: program?.programId,
      periodType: definition.periodType,
      periodKey,
      monthKey,
      rewardType: definition.rewardType,
      ...(rewardValuePaise !== undefined ? { rewardValuePaise } : {}),
      ...(definition.rewardDays !== undefined ? { rewardDays: definition.rewardDays } : {}),
      ...(definition.maxRides !== undefined ? { maxRides: definition.maxRides } : {}),
      status,
      ...(note ? { note } : {}),
      version: 1,
      createdBy: 'milestone_engine',
      creditIds: [],
    };
    let createdDoc: any;
    try {
      createdDoc = plain(await this.grants.create(doc as any));
    } catch (error) {
      if (isDuplicateKey(error)) {
        existing = plain(await this.grants.findOne(filter).lean());
        if (existing) {
          if (isRetryableStatus(existing.status)) {
            const fulfilledDoc = await this.fulfillGrant(existing, definition, program, now, periodBounds);
            const fulfilled =
              String(fulfilledDoc?.status ?? '') === 'credited' ||
              String(fulfilledDoc?.status ?? '') === 'issued';
            return { grant: fulfilledDoc, created: false, fulfilled, capped: false };
          }
          return {
            grant: existing,
            created: false,
            fulfilled: false,
            capped: String(existing.status ?? '') === 'capped',
          };
        }
      }
      throw error;
    }

    await this.writeAudit({
      companyId,
      actorId: 'milestone_engine',
      action: status === 'capped' ? 'delivery.rewardGrant.capped' : 'delivery.rewardGrant.create',
      entity: 'delivery.rewardGrant',
      entityId: grantId,
      after: {
        grantId,
        ruleId,
        ruleCode: definition.code,
        periodKey,
        rewardType: definition.rewardType,
        ...(rewardValuePaise !== undefined ? { rewardValuePaise } : {}),
        ...(definition.rewardDays !== undefined ? { rewardDays: definition.rewardDays } : {}),
        status,
        ...(note ? { note } : {}),
      },
    });

    if (status === 'capped') {
      this.deliveryMetrics?.inc('rewards_grants_capped_total', { rule: definition.code });
      return { grant: createdDoc, created: true, fulfilled: false, capped: true };
    }
    const fulfilledDoc = await this.fulfillGrant(createdDoc, definition, program, now, periodBounds);
    const fulfilled =
      String(fulfilledDoc?.status ?? '') === 'credited' ||
      String(fulfilledDoc?.status ?? '') === 'issued';
    return { grant: fulfilledDoc, created: true, fulfilled, capped: false };
  }

  private async findSettlementHold(input: {
    companyId: string;
    riderId: string;
    definition: RewardRuleDefinition;
    periodBounds?: { start: Date; end: Date };
  }): Promise<string | undefined> {
    const { companyId, riderId, periodBounds } = input;
    if (!periodBounds) return undefined;
    const rows: any[] = await this.rides
      .find({
        companyId,
        'assignment.riderId': riderId,
        status: 'completed',
        completedAt: { $gte: periodBounds.start, $lt: periodBounds.end },
      })
      .lean();
    const fraudConfig = resolveMilestoneFraudConfig();
    for (const ride of Array.isArray(rows) ? rows : []) {
      const settlement = evaluateRideSettlementCleanliness(ride);
      if (!settlement.clean) return settlement.reasons[0] || 'SETTLEMENT_NOT_CLEAN';
      const paymentStatus = clean(ride?.paymentStatus ?? ride?.payment?.status).toLowerCase();
      if (
        paymentStatus &&
        !['paid', 'settled', 'captured', 'success', 'completed', 'collected'].includes(paymentStatus)
      ) {
        return 'UNSETTLED_PAYMENT';
      }
      const refundStatus = clean(ride?.refund?.status ?? ride?.refundStatus).toLowerCase();
      if (['pending', 'processing', 'refunded', 'completed'].includes(refundStatus)) {
        return 'ACTIVE_REFUND';
      }
      const integrity = evaluateRideIntegrity(ride, fraudConfig);
      if (!integrity.ok) return integrity.violations[0] || 'RIDE_INTEGRITY_FAILED';
      const rideFraudFlags = Array.isArray(ride?.fraudFlags)
        ? ride.fraudFlags.map((flag: any) => clean(flag)).filter(Boolean)
        : [];
      if (ride?.fraudSuspected === true || rideFraudFlags.length > 0) {
        return rideFraudFlags[0] || 'RIDE_FRAUD_FLAGGED';
      }
    }
    return undefined;
  }

  private async fulfillGrant(
    grantInput: any,
    definition: RewardRuleDefinition,
    program: any,
    now: Date,
    periodBounds?: { start: Date; end: Date },
  ): Promise<any> {
    const grant = plain(grantInput);
    const grantStatus = String(grant?.status ?? '');
    if (!grant || (grantStatus !== 'pending' && grantStatus !== 'pending_review')) return grant;
    const companyId = String(grant.companyId);
    const riderId = String(grant.subjectId);
    const grantId = String(grant.grantId);
    const ruleId = definition.ruleId ?? String(grant.ruleId);
    const periodKey = String(grant.periodKey);
    const filter = { companyId, grantId, status: grantStatus };

    // Phase 8 anti-fraud hold: only release after contributing rides settle cleanly.
    const holdReason = await this.findSettlementHold({
      companyId,
      riderId,
      definition,
      periodBounds,
    });
    if (holdReason) {
      const note = `settlement_hold:${holdReason}`;
      const heldDoc: any = await this.grants.findOneAndUpdate(
        { companyId, grantId, status: { $in: ['pending', 'pending_review'] } },
        {
          $set: {
            status: 'pending_review',
            note,
            holdReason,
          },
          $inc: { version: 1 },
        },
        { new: true },
      );
      const out = plain(heldDoc) ?? {
        ...grant,
        status: 'pending_review',
        note,
        holdReason,
      };
      await this.writeAudit({
        companyId,
        actorId: 'milestone_engine',
        action: 'delivery.rewardGrant.held',
        entity: 'delivery.rewardGrant',
        entityId: grantId,
        before: { status: grantStatus },
        after: {
          grantId,
          ruleId,
          ruleCode: definition.code,
          periodKey,
          status: 'pending_review',
          reasonCode: holdReason,
        },
      });
      await this.recordFraudEvent({
        companyId,
        riderId,
        eventType: 'reward_settlement_hold',
        action: 'milestone.grant_held',
        reasonCode: holdReason,
        riskFlags: [holdReason],
        identifierHash: createHash('sha256')
          .update(`grant:${companyId}:${grantId}`)
          .digest('hex'),
        dedupeKey: `${grantId}:${holdReason}`,
        now,
        metadata: { grantId },
      });
      return out;
    }

    // Stage 2 payout gate: cash bonuses + Free-Day credits require verified KYC + bank/UPI.
    const gatedRewardType =
      definition.rewardType === 'bonus_paise' ||
      definition.rewardType === 'commission_free_day';
    if (this.captainKyc && gatedRewardType) {
      try {
        await this.captainKyc.ensureBankVerifiedForPayout(riderId, companyId, { now });
      } catch (error: any) {
        const reasonCode = extractKycErrorCode(error, 'KYC_INCOMPLETE');
        await this.grants.updateOne(
          { companyId, grantId, status: { $in: ['pending', 'pending_review'] } },
          { $set: { note: `kyc_blocked:${reasonCode}` } },
        );
        await this.writeAudit({
          companyId,
          actorId: 'milestone_engine',
          action: 'delivery.rewardGrant.blocked',
          entity: 'delivery.rewardGrant',
          entityId: grantId,
          after: { grantId, ruleId, periodKey, status: grantStatus, reasonCode },
        });
        return { ...grant, note: `kyc_blocked:${reasonCode}` };
      }
    }

    if (definition.rewardType === 'bonus_paise') {
      const valuePaise = Math.max(
        0,
        Math.round(Number(grant.rewardValuePaise ?? definition.rewardValuePaise ?? 0) || 0),
      );
      const amountRupees = roundRiderMoney(valuePaise / 100);
      let ledgerEntryId: string | undefined;
      if (amountRupees > 0) {
        const ledgerResult = await this.riderLedger.recordIncentive({
          companyId,
          riderId,
          type: incentiveTypeForRule(definition),
          amount: amountRupees,
          reason: `${definition.title} (${periodKey})`,
          referenceId: grantId,
          actorId: 'milestone_engine',
          now,
        });
        ledgerEntryId = ledgerResult?.entry?.entryId
          ? String(ledgerResult.entry.entryId)
          : undefined;
      }
      const updated: any = await this.grants.findOneAndUpdate(
        filter,
        {
          $set: {
            status: 'credited',
            grantedAt: now,
            ...(ledgerEntryId ? { ledgerEntryId } : {}),
          },
          $inc: { version: 1 },
        },
        { new: true },
      );
      const out = plain(updated) ?? { ...grant, status: 'credited', grantedAt: now, ...(ledgerEntryId ? { ledgerEntryId } : {}) };
      await this.writeAudit({
        companyId,
        actorId: 'milestone_engine',
        action: 'delivery.rewardGrant.credited',
        entity: 'delivery.rewardGrant',
        entityId: grantId,
        after: {
          grantId,
          ruleId,
          ruleCode: definition.code,
          periodKey,
          amountRupees,
          ...(ledgerEntryId ? { ledgerEntryId } : {}),
          status: 'credited',
        },
      });
      this.deliveryMetrics?.inc('rewards_grants_credited_total', { type: 'bonus_paise' });
      return out;
    }

    if (definition.rewardType === 'commission_free_day') {
      const days = Math.max(
        1,
        Math.floor(Number(grant.rewardDays ?? definition.rewardDays ?? 1) || 1),
      );
      const expiryDaysRaw =
        definition.creditExpiryDays !== undefined && definition.creditExpiryDays !== null
          ? Number(definition.creditExpiryDays)
          : program?.creditExpiryDays !== undefined && program?.creditExpiryDays !== null
            ? Number(program.creditExpiryDays)
            : DEFAULT_CREDIT_EXPIRY_DAYS;
      const expiryDays = Number.isFinite(expiryDaysRaw)
        ? Math.max(0, Math.min(3650, Math.floor(expiryDaysRaw)))
        : DEFAULT_CREDIT_EXPIRY_DAYS;
      const expiresAt =
        expiryDays > 0 ? new Date(now.getTime() + expiryDays * 86_400_000) : undefined;
      const creditIds: string[] = [];
      for (let sequence = 0; sequence < days; sequence += 1) {
        const issued = await this.freeDays.issueCredit({
          companyId,
          riderId,
          sourceRuleId: ruleId,
          sourcePeriodKey: periodKey,
          sequence,
          ...(expiresAt ? { expiresAt } : {}),
          now,
        });
        if (issued?.credit?.creditId) creditIds.push(String(issued.credit.creditId));
      }
      const updated: any = await this.grants.findOneAndUpdate(
        filter,
        {
          $set: {
            status: 'issued',
            grantedAt: now,
            creditIds,
          },
          $inc: { version: 1 },
        },
        { new: true },
      );
      const out = plain(updated) ?? { ...grant, status: 'issued', grantedAt: now, creditIds };
      await this.writeAudit({
        companyId,
        actorId: 'milestone_engine',
        action: 'delivery.rewardGrant.issued',
        entity: 'delivery.rewardGrant',
        entityId: grantId,
        after: {
          grantId,
          ruleId,
          ruleCode: definition.code,
          periodKey,
          rewardDays: days,
          creditIds,
          status: 'issued',
        },
      });
      this.deliveryMetrics?.inc('rewards_grants_issued_total', { type: 'commission_free_day' });
      return out;
    }

    return grant;
  }

  private async revokeGrantIfNeeded(input: {
    companyId: string;
    riderId: string;
    rule: RewardRuleDefinition;
    periodKey: string;
    now: Date;
  }): Promise<{ revoked: boolean; grant: any | null }> {
    const { companyId, riderId, rule, periodKey, now } = input;
    const ruleId = rule.ruleId!;
    const filter = {
      companyId,
      audience: 'captain',
      subjectId: riderId,
      ruleId,
      periodKey,
    };
    const existing: any = plain(await this.grants.findOne(filter).lean());
    if (!existing) return { revoked: false, grant: null };
    const status = String(existing.status ?? '');
    if (status === 'revoked' || status === 'used' || status === 'expired') {
      return { revoked: false, grant: existing };
    }

    const grantId = String(existing.grantId);
    let note: string | undefined;

    if (status === 'credited' && rule.rewardType === 'bonus_paise') {
      const valuePaise = Math.max(
        0,
        Math.round(Number(existing.rewardValuePaise ?? rule.rewardValuePaise ?? 0) || 0),
      );
      const amountRupees = roundRiderMoney(valuePaise / 100);
      if (amountRupees > 0) {
        await this.riderLedger.appendEntry({
          companyId,
          riderId,
          type: 'reversal',
          amount: -amountRupees,
          referenceType: 'reward_grant_reversal',
          referenceId: grantId,
          description: `Reward reversal for ${String(existing.ruleCode ?? rule.code)} (${periodKey})`,
          snapshot: {
            grantId,
            ruleId,
            ruleCode: String(existing.ruleCode ?? rule.code),
            periodKey,
            reason: 'trip_reversed',
          },
          createdBy: 'milestone_engine',
          now,
        });
      }
    }

    if (rule.rewardType === 'commission_free_day') {
      const credits: any[] = await this.freeDayCredits
        .find({
          companyId,
          riderId,
          sourceRuleId: ruleId,
          sourcePeriodKey: periodKey,
        })
        .lean();
      const usedCount = (Array.isArray(credits) ? credits : []).filter(
        (credit) => String(credit?.status ?? '') === 'used',
      ).length;
      const expiredCount = await this.freeDays.revokeUnusedCreditsForSource({
        companyId,
        riderId,
        sourceRuleId: ruleId,
        sourcePeriodKey: periodKey,
        now,
      });
      if (usedCount > 0) {
        note = `Trip reversed after ${usedCount} free-day credit(s) were already used; ${expiredCount} unused credit(s) expired`;
        await this.grants.updateOne(
          { companyId, grantId },
          { $set: { note }, $inc: { version: 1 } },
        );
        return {
          revoked: false,
          grant: { ...existing, note },
        };
      }
    }

    const updated: any = await this.grants.findOneAndUpdate(
      { companyId, grantId, status },
      {
        $set: {
          status: 'revoked',
          revokedAt: now,
          revokedBy: 'milestone_engine',
          revokeReason: 'Trip reversed; rule is no longer achieved',
          ...(note ? { note } : {}),
        },
        $inc: { version: 1 },
      },
      { new: true },
    );
    if (!updated) {
      const fresh: any = plain(await this.grants.findOne({ companyId, grantId }).lean());
      return { revoked: false, grant: fresh ?? existing };
    }
    const out = plain(updated);
    await this.writeAudit({
      companyId,
      actorId: 'milestone_engine',
      action: 'delivery.rewardGrant.revoked',
      entity: 'delivery.rewardGrant',
      entityId: grantId,
      before: { status, grantId },
      after: {
        grantId,
        ruleId,
        ruleCode: String(existing.ruleCode ?? rule.code),
        periodKey,
        status: 'revoked',
        reason: 'trip_reversed',
      },
    });
    this.deliveryMetrics?.inc('rewards_grants_revoked_total', { type: String(existing.rewardType ?? '') });
    return { revoked: true, grant: out };
  }

  private async emitUnlock(input: {
    companyId: string;
    riderId: string;
    program: any;
    rule: RewardRuleDefinition;
    grant: any;
    now: Date;
  }): Promise<void> {
    const { companyId, riderId, rule, grant, now } = input;
    const grantId = String(grant?.grantId ?? '');
    if (!grantId) return;
    const rewardLabel = formatGrantRewardLabel({
      rewardType: String(grant.rewardType ?? rule.rewardType),
      rewardValuePaise: grant.rewardValuePaise ?? rule.rewardValuePaise,
      rewardDays: grant.rewardDays ?? rule.rewardDays,
    });
    const unlockPayload = {
      grantId,
      ruleId: rule.ruleId,
      ruleCode: rule.code,
      title: rule.title,
      periodType: rule.periodType,
      periodKey: grant.periodKey,
      rewardType: String(grant.rewardType ?? rule.rewardType),
      rewardValuePaise: grant.rewardValuePaise ?? rule.rewardValuePaise,
      rewardDays: grant.rewardDays ?? rule.rewardDays,
      rewardLabel,
      deepLink: 'wheelhouse-captain://rewards',
      asOf: now.toISOString(),
    };
    try {
      await this.realtime?.publishToRider(riderId, 'milestone.unlocked', unlockPayload);
    } catch {
      /* realtime hints are best-effort */
    }
    try {
      await this.rewardsRealtime?.publishCaptain(
        companyId,
        riderId,
        'milestone.unlocked',
        unlockPayload,
        now,
      );
    } catch {
      /* subject-room realtime hints are best-effort */
    }
    if (this.rewardsPush) {
      try {
        await this.rewardsPush.sendToCaptain({
          companyId,
          riderId,
          event: 'milestone.unlocked',
          notificationId: `milestone_unlocked:${grantId}`,
          title: `Reward unlocked: ${rule.title}`,
          body: `You earned ${rewardLabel} for ${rule.periodType} ${grant.periodKey}.`,
          deepLink: 'wheelhouse-captain://rewards',
          data: {
            grantId,
            ruleId: rule.ruleId,
            ruleCode: rule.code,
            rewardType: String(grant.rewardType ?? rule.rewardType),
            periodKey: grant.periodKey,
            deepLink: 'wheelhouse-captain://rewards',
          },
        });
      } catch (error: any) {
        this.logger.warn(`milestone push failed: ${error?.message || error}`);
      }
    }
    if (!this.notifications) return;
    try {
      await this.notifications.dispatch(
        {
          companyId,
          event: 'milestone.unlocked',
          notificationId: `milestone_unlocked:${grantId}`,
          title: `Reward unlocked: ${rule.title}`,
          body: `You earned ${rewardLabel} for ${rule.periodType} ${grant.periodKey}.`,
          data: {
            grantId,
            ruleId: rule.ruleId,
            ruleCode: rule.code,
            rewardType: String(grant.rewardType ?? rule.rewardType),
            periodKey: grant.periodKey,
            deepLink: 'wheelhouse-captain://rewards',
          },
          recipient: { audience: 'rider', riderId },
          now,
        },
        { now },
      );
    } catch (error: any) {
      this.logger.warn(`milestone unlock notification failed: ${error?.message || error}`);
    }
  }
}
