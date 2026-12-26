import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Optional,
  UnprocessableEntityException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { createHash, randomBytes } from 'crypto';
import { Model } from 'mongoose';
import { AuditLogService } from '../../common/audit/audit-log.service';
import { istDayKey } from '../contracts/ride-money.rules';
import { parseRideFlag } from '../security/rides-feature-flags';
import { findManyLean, findOneAndUpdateLean, findOneLean, normalizeNow } from '../rides/ride-store.utils';
import { MobilityLedgerService } from '../finance/mobility-ledger.service';
import { RideFinancial } from '../finance/schemas/ride-financial.schema';
import { ReferralCode, type ReferralCodeDocument } from './schemas/referral-code.schema';
import { ReferralEvent, type ReferralEventDocument } from './schemas/referral-event.schema';
import { Ride, type RideDocument } from '../rides/schemas/ride.schema';
import {
  Rider,
  type RiderDocument,
} from '../../delivery/riders/schemas/rider.schema';
import {
  DeliveryJob,
  type DeliveryJobDocument,
} from '../../delivery/jobs/schemas/delivery-job.schema';
import {
  CaptainKycRecord,
  type CaptainKycRecordDocument,
} from '../../captain-kyc/schemas/captain-kyc-record.schema';
import {
  FraudEvent,
  type FraudEventDocument,
} from '../../delivery/fraud/schemas/fraud-event.schema';
import {
  computeReferralBudgetCap,
  evaluateReferralBudget,
  evaluateReferralGraphBlocks,
  evaluateReferralQualification,
  hashReferralAccount,
  hashReferralAddressCluster,
  referralClusterHashForPoint,
  referralTripFromDeliveryJob,
  referralTripFromRide,
  type ReferralTripLike,
} from './referral-fraud.rules';
import {
  captainQualificationRule,
  customerQualificationRule,
  generateRideReferralCode,
  hashRideReferralFingerprint,
  hashRideReferralPhone,
  isValidRideReferralCode,
  normalizeRideReferralCode,
  referralCaptainRewardTiers,
  resolveRideReferralConfig,
  rideReferralDeepLink,
  rideReferralShareMessage,
  type RideReferralConfig,
  type RideReferralOwnerType,
} from './referral.rules';
import {
  pickReferralVehicleClass,
  resolveReferralCaptainRewardPaise,
  REWARDS_V3_MIN_TRIP_FARE_PAISE,
  resolveRewardsV3RideFarePaise,
} from '../../delivery/rewards/reward-v3.rules';
import { NotificationDispatchService } from '../../push/notification-dispatch.service';
import { dispatchNotificationBestEffort } from '../../push/notification-dispatch.helper';

/**
 * Referral + joining bonus service (P1.2).
 *
 * Codes are tenant-scoped and auto-created per owner. Applying a code creates
 * exactly one pending event per referee. Qualification is evaluated lazily on
 * reads (and is idempotent): captain referees need N completed trips within
 * the window; customer referees need their first completed paid ride. On
 * qualification the referrer reward and referee joining bonus credit exactly
 * once — captains via incentive ledger credits, customers via ride-discount
 * credit balances drawn by the v3 discount engine.
 */

export const RIDE_REFERRAL_AUDIT_ACTIONS = {
  applied: 'rider.referral.applied',
  qualified: 'rider.referral.qualified',
  rewarded: 'rider.referral.rewarded',
  rewardFailed: 'rider.referral.reward_failed',
  blocked: 'rider.referral.blocked',
} as const;

export interface RideReferralOptions {
  now?: Date;
  env?: NodeJS.ProcessEnv;
  actorId?: string;
}

function clean(value: unknown): string {
  return String(value ?? '').trim();
}

function iso(value: unknown): string | undefined {
  if (!value) return undefined;
  const date = value instanceof Date ? value : new Date(String(value));
  return Number.isFinite(date.getTime()) ? date.toISOString() : undefined;
}

function asDate(value: unknown): Date | undefined {
  if (!value) return undefined;
  const date = value instanceof Date ? value : new Date(String(value));
  return Number.isFinite(date.getTime()) ? date : undefined;
}

function intOr0(value: unknown): number {
  const num = Number(value);
  return Number.isSafeInteger(num) ? num : 0;
}

function istMonthStart(now: Date): Date {
  const [year, month] = istDayKey(now).split('-').map(Number);
  return new Date(Date.UTC(year, month - 1, 1) - 330 * 60_000);
}

@Injectable()
export class RideReferralService {
  constructor(
    @InjectModel(ReferralCode.name)
    private readonly codes: Model<ReferralCodeDocument>,
    @InjectModel(ReferralEvent.name)
    private readonly events: Model<ReferralEventDocument>,
    @InjectModel(RideFinancial.name)
    private readonly financials: Model<any>,
    private readonly ledger: MobilityLedgerService,
    @Optional() private readonly audit?: AuditLogService,
    @Optional() @InjectModel(Ride.name)
    private readonly rides?: Model<RideDocument>,
    @Optional() @InjectModel(DeliveryJob.name)
    private readonly deliveryJobs?: Model<DeliveryJobDocument>,
    @Optional() @InjectModel(CaptainKycRecord.name)
    private readonly kycRecords?: Model<CaptainKycRecordDocument>,
    @Optional() @InjectModel(FraudEvent.name)
    private readonly fraudEvents?: Model<FraudEventDocument>,
    @Optional() @InjectModel(Rider.name)
    private readonly riders?: Model<RiderDocument>,
    @Optional() private readonly notifications?: NotificationDispatchService,
  ) {}

  private async writeAudit(entry: any): Promise<void> {
    if (!this.audit) return;
    try {
      await this.audit.write(entry);
    } catch {
      /* audit best-effort */
    }
  }

  private async recordFraudEvent(input: {
    companyId: string;
    eventType: string;
    action: string;
    reasonCode: string;
    riskFlags: string[];
    identifierHash?: string;
    riderId?: string;
    severity?: 'low' | 'medium' | 'high';
    blocked?: boolean;
    metadata?: Record<string, any>;
    now?: Date;
    dedupeKey?: string;
  }): Promise<void> {
    if (!this.fraudEvents) return;
    const now = input.now ?? new Date();
    const digest = createHash('sha256')
      .update(
        [
          'referral_fraud_v1',
          input.companyId,
          input.eventType,
          input.reasonCode,
          input.dedupeKey ?? input.identifierHash ?? '',
        ].join('|'),
      )
      .digest('hex')
      .slice(0, 24);
    const eventId = `rfevt_${digest}`;
    try {
      const existing: any = await this.fraudEvents.findOne({ eventId }).lean();
      if (existing) return;
      await this.fraudEvents.create({
        eventId,
        companyId: input.companyId,
        eventType: input.eventType,
        action: input.action,
        ...(input.riderId ? { riderId: input.riderId } : {}),
        ...(input.identifierHash ? { identifierHash: input.identifierHash } : {}),
        riskFlags: [...new Set(input.riskFlags)],
        severity: input.severity ?? 'medium',
        blocked: input.blocked ?? false,
        reasonCode: input.reasonCode,
        reasons: [input.reasonCode],
        metadata: input.metadata ?? {},
        createdAt: now,
      } as any);
    } catch {
      /* fraud evidence is best-effort; never fail referral flows */
    }
  }

  private referralIdentifierHash(companyId: string, refereeId: string): string {
    return createHash('sha256').update(`referral_referee:${companyId}:${refereeId}`).digest('hex');
  }

  private async loadKycBankHash(companyId: string, captainId: string): Promise<string | undefined> {
    if (!this.kycRecords || !companyId || !captainId) return undefined;
    try {
      let query: any = this.kycRecords.findOne({ companyId, captainId });
      if (query && typeof query.select === 'function') {
        query = query.select('+bankOrUpiHash');
      }
      const row = await (query && typeof query.lean === 'function' ? query.lean() : query);
      const hash = clean(row?.bankOrUpiHash);
      return hash || undefined;
    } catch {
      return undefined;
    }
  }

  private jobDeliveredAt(job: any): Date | undefined {
    const timeline = Array.isArray(job?.timeline) ? job.timeline : [];
    for (let i = timeline.length - 1; i >= 0; i -= 1) {
      if (String(timeline[i]?.status ?? '') === 'delivered') {
        const at = asDate(timeline[i]?.at);
        if (at) return at;
      }
    }
    return asDate(job?.deliveredAt) ?? asDate(job?.updatedAt);
  }

  private async loadCaptainQualificationTrips(
    companyId: string,
    riderId: string,
    from: Date,
    to: Date,
  ): Promise<ReferralTripLike[]> {
    const trips: ReferralTripLike[] = [];
    if (this.rides) {
      try {
        const rows: any[] = await this.rides
          .find({
            companyId,
            'assignment.riderId': riderId,
            status: 'completed',
            completedAt: { $gte: from, $lt: to },
          })
          .lean();
        for (const row of Array.isArray(rows) ? rows : []) {
          const completedAt = asDate(row?.completedAt);
          if (!completedAt || completedAt < from || completedAt >= to) continue;
          trips.push(referralTripFromRide(row));
        }
      } catch {
        /* source lookup is best-effort */
      }
    }
    if (this.deliveryJobs) {
      try {
        const rows: any[] = await this.deliveryJobs
          .find({
            companyId,
            'assignment.riderId': riderId,
            status: 'delivered',
            $or: [
              { deliveredAt: { $gte: from, $lt: to } },
              { deliveredAt: { $exists: false }, updatedAt: { $gte: from, $lt: to } },
            ],
          })
          .lean();
        for (const row of Array.isArray(rows) ? rows : []) {
          const deliveredAt = this.jobDeliveredAt(row);
          if (!deliveredAt || deliveredAt < from || deliveredAt >= to) continue;
          trips.push(referralTripFromDeliveryJob(row));
        }
      } catch {
        /* source lookup is best-effort */
      }
    }
    if (!this.rides && !this.deliveryJobs) {
      // Legacy/manual harness fallback: ride financial facts.
      const fins: any[] = await findManyLean(
        this.financials,
        {
          companyId,
          riderId,
          completedAt: { $gte: from, $lt: to },
        },
        undefined,
        { limit: 1000 },
      );
      for (const fin of Array.isArray(fins) ? fins : []) {
        const farePaise =
          Number(fin?.totalChargePaise) ||
          Number(fin?.fareSubtotalPaise) ||
          Number(fin?.riderFareNetPaise) ||
          Number(fin?.amountPaidPaise) ||
          0;
        trips.push({
          kind: 'ride',
          rideId: clean(fin?.rideId),
          status: 'completed',
          paymentStatus: clean(fin?.paymentStatus) || 'paid',
          valuePaise: Math.round(farePaise),
          isTest: fin?.isTest === true,
          ...(Number.isFinite(Number(fin?.distanceKm))
            ? { distanceKm: Number(fin.distanceKm) }
            : {}),
        });
      }
    }
    return trips;
  }

  private async checkFirstRideAddressCluster(row: any, companyId: string): Promise<boolean> {
    if (!this.rides) return false;
    try {
      const createdAt = asDate(row?.createdAt) ?? new Date(0);
      const loadFirst = async (ownerType: string, ownerId: string) => {
        if (!ownerId) return null;
        const filter: Record<string, any> = {
          companyId,
          status: 'completed',
          completedAt: { $gte: createdAt },
        };
        if (clean(ownerType).toLowerCase() === 'captain') filter['assignment.riderId'] = ownerId;
        else filter.customerId = ownerId;
        let query: any = this.rides!.findOne(filter);
        if (query && typeof query.sort === 'function') query = query.sort({ completedAt: 1 });
        return await (query && typeof query.lean === 'function' ? query.lean() : query);
      };
      const referrerRide = await loadFirst(clean(row?.referrerType), clean(row?.referrerId));
      const refereeRide = await loadFirst(clean(row?.refereeType), clean(row?.refereeId));
      if (!referrerRide || !refereeRide) return false;
      const checks: Array<[string | undefined, string | undefined]> = [
        [referralClusterHashForPoint(referrerRide.pickup), referralClusterHashForPoint(refereeRide.pickup)],
        [referralClusterHashForPoint(referrerRide.drop), referralClusterHashForPoint(refereeRide.drop)],
      ];
      return checks.some(([a, b]) => Boolean(a) && Boolean(b) && a === b);
    } catch {
      return false;
    }
  }

  private async checkRewardGraphBlocks(
    row: any,
    companyId: string,
  ): Promise<{ reasonCode: string } | null> {
    const eventId = clean(row?.eventId);
    const refereeId = clean(row?.refereeId);
    const otherEvents: any[] = await findManyLean(
      this.events,
      { companyId, eventId: { $ne: eventId } },
      undefined,
      { limit: 500 },
    );
    const graph = evaluateReferralGraphBlocks({
      referrerType: clean(row?.referrerType),
      referrerId: clean(row?.referrerId),
      refereeType: clean(row?.refereeType),
      refereeId,
      deviceFingerprintHash: clean(row?.deviceFingerprintHash) || undefined,
      phoneHash: clean(row?.phoneHash) || undefined,
      secondaryPhoneHash: clean(row?.secondaryPhoneHash) || undefined,
      accountHash: clean(row?.accountHash) || undefined,
      addressClusterHash: clean(row?.addressClusterHash) || undefined,
      existingEvents: otherEvents.map((event) => ({
        refereeId: clean(event?.refereeId),
        deviceFingerprintHash: clean(event?.deviceFingerprintHash) || undefined,
        phoneHash: clean(event?.phoneHash) || undefined,
        accountHash: clean(event?.accountHash) || undefined,
        addressClusterHash: clean(event?.addressClusterHash) || undefined,
      })),
    });
    if (graph.blocked) return { reasonCode: graph.reasonCode || 'REFERRAL_GRAPH_BLOCKED' };
    if (clean(row?.secondaryPhoneHash)) {
      const secondary = clean(row.secondaryPhoneHash);
      const duplicate = otherEvents.some(
        (event) =>
          clean(event?.phoneHash) === secondary || clean(event?.secondaryPhoneHash) === secondary,
      );
      if (duplicate) return { reasonCode: 'DUPLICATE_PHONE_BLOCKED' };
    }
    const referrerKyc = await this.loadKycBankHash(companyId, clean(row?.referrerId));
    const refereeKyc = await this.loadKycBankHash(companyId, clean(row?.refereeId));
    if (referrerKyc && refereeKyc && referrerKyc === refereeKyc) {
      return { reasonCode: 'SAME_PAYOUT_ACCOUNT_BLOCKED' };
    }
    if (await this.checkFirstRideAddressCluster(row, companyId)) {
      return { reasonCode: 'ADDRESS_CLUSTER_BLOCKED' };
    }
    return null;
  }

  private async evaluateMonthlyBudgetForEvent(
    companyId: string,
    claimed: any,
    config: RideReferralConfig,
    now: Date,
  ) {
    const monthStart = istMonthStart(now);
    const [year, month] = istDayKey(now).split('-').map(Number);
    const monthEnd = new Date(Date.UTC(year, month, 1) - 330 * 60_000);
    const monthRows: any[] = await findManyLean(
      this.events,
      {
        companyId,
        $or: [
          { referrerRewardedAt: { $gte: monthStart, $lt: monthEnd } },
          { refereeRewardedAt: { $gte: monthStart, $lt: monthEnd } },
        ],
      },
      undefined,
      { limit: 1000 },
    );
    let paidOutPaise = 0;
    for (const row of Array.isArray(monthRows) ? monthRows : []) {
      const referrerAt = asDate(row?.referrerRewardedAt);
      if (referrerAt && referrerAt >= monthStart && referrerAt < monthEnd) {
        paidOutPaise += Math.max(0, intOr0(row?.referrerRewardPaise));
      }
      const refereeAt = asDate(row?.refereeRewardedAt);
      if (refereeAt && refereeAt >= monthStart && refereeAt < monthEnd) {
        paidOutPaise += Math.max(0, intOr0(row?.refereeRewardPaise));
      }
    }
    const pendingRewardPaise =
      (!claimed?.referrerRewardedAt ? Math.max(0, intOr0(claimed?.referrerRewardPaise)) : 0) +
      (!claimed?.refereeRewardedAt ? Math.max(0, intOr0(claimed?.refereeRewardPaise)) : 0);
    const capPaise = computeReferralBudgetCap({
      monthlyBudgetPctOfNetProfit: config.monthlyBudgetPctOfNetProfit,
      monthlyBudgetCapPaise: config.monthlyBudgetCapPaise,
      projectedMonthlyNetProfitPaise: config.projectedMonthlyNetProfitPaise,
    });
    return evaluateReferralBudget({
      monthlyPaidOutPaise: paidOutPaise,
      pendingRewardPaise,
      capPaise,
    });
  }

  private assertRidesEnabled(env: NodeJS.ProcessEnv) {
    if (!parseRideFlag(env?.RIDES_ENABLED)) {
      throw new ForbiddenException({
        code: 'RIDES_DISABLED',
        reasonCode: 'RIDES_DISABLED',
        message: 'Local rides are disabled for this tenant',
      });
    }
  }

  async ensureCode(
    companyIdInput: string,
    ownerType: RideReferralOwnerType,
    ownerIdInput: string,
    options: RideReferralOptions = {},
  ): Promise<any> {
    const companyId = clean(companyIdInput);
    const ownerId = clean(ownerIdInput);
    if (!companyId || !ownerId) {
      throw new ForbiddenException({ code: 'RIDE_FORBIDDEN', message: 'Referral identity is incomplete' });
    }
    const now = normalizeNow(options.now);
    const existing = await findOneLean(this.codes, { companyId, ownerType, ownerId });
    if (existing) return existing;
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const code = generateRideReferralCode();
      try {
        const created = await this.codes.create({
          codeId: `rfc_${randomBytes(8).toString('hex')}`,
          companyId,
          ownerType,
          ownerId,
          code,
          active: true,
          createdAt: now,
          updatedAt: now,
        } as any);
        return created?.toObject?.() ?? created;
      } catch (error: any) {
        if (error?.code === 11000 || error?.keyPattern) {
          const raced = await findOneLean(this.codes, { companyId, ownerType, ownerId });
          if (raced) return raced;
          continue;
        }
        throw error;
      }
    }
    throw new BadRequestException({
      code: 'RIDE_REFERRAL_INVALID',
      reasonCode: 'CODE_GENERATION_FAILED',
      message: 'Could not generate a referral code; retry',
    });
  }

  private toEventDto(row: any, viewer: { ownerType: RideReferralOwnerType; ownerId: string }, config: RideReferralConfig) {
    const relation =
      clean(row?.referrerType) === viewer.ownerType && clean(row?.referrerId) === viewer.ownerId
        ? 'referrer'
        : 'referee';
    return {
      eventId: String(row?.eventId ?? ''),
      code: String(row?.code ?? ''),
      referrerType: String(row?.referrerType ?? ''),
      refereeType: String(row?.refereeType ?? ''),
      relation,
      status: String(row?.status ?? 'pending'),
      qualificationRule: String(row?.qualificationRule ?? ''),
      qualificationProgress: intOr0(row?.qualificationProgress),
      qualificationRequired:
        clean(row?.refereeType) === 'captain' ? config.captainQualifyTrips : 1,
      referrerRewardPaise: intOr0(row?.referrerRewardPaise),
      refereeRewardPaise: intOr0(row?.refereeRewardPaise),
      ...(iso(row?.qualifiedAt) ? { qualifiedAt: iso(row?.qualifiedAt) } : {}),
      ...(iso(row?.rewardedAt) ? { rewardedAt: iso(row?.rewardedAt) } : {}),
      ...(row?.rejectionReason ? { rejectionReason: String(row.rejectionReason) } : {}),
      ...(row?.pauseReason ? { pauseReason: String(row.pauseReason) } : {}),
      createdAt: iso(row?.createdAt) ?? iso(row?.updatedAt) ?? new Date(0).toISOString(),
    };
  }

  private sharePayload(ownerType: RideReferralOwnerType, codeRow: any, config: RideReferralConfig) {
    const code = String(codeRow?.code ?? '');
    return {
      code,
      deepLink: rideReferralDeepLink(ownerType, code),
      message: rideReferralShareMessage({ ownerType, code, config }),
    };
  }

  /** POST share endpoints: return code/deep-link/message (no SMS is sent). */
  async getShare(
    input: { companyId: string; ownerType: RideReferralOwnerType; ownerId: string },
    options: RideReferralOptions = {},
  ): Promise<Record<string, any>> {
    const env = options.env ?? process.env;
    this.assertRidesEnabled(env);
    const config = resolveRideReferralConfig(env);
    const codeRow = await this.ensureCode(input.companyId, input.ownerType, input.ownerId, options);
    return this.sharePayload(input.ownerType, codeRow, config);
  }

  /** GET referrals summary for the signed-in owner (captain or customer). */
  async getSummary(
    input: { companyId: string; ownerType: RideReferralOwnerType; ownerId: string },
    options: RideReferralOptions = {},
  ): Promise<Record<string, any>> {
    const env = options.env ?? process.env;
    this.assertRidesEnabled(env);
    const now = normalizeNow(options.now);
    const config = resolveRideReferralConfig(env);
    const companyId = clean(input.companyId);
    const ownerId = clean(input.ownerId);
    const codeRow = await this.ensureCode(companyId, input.ownerType, ownerId, options);
    const rows = await findManyLean(
      this.events,
      {
        companyId,
        $or: [
          { referrerType: input.ownerType, referrerId: ownerId },
          { refereeType: input.ownerType, refereeId: ownerId },
        ],
      },
      undefined,
      { sort: { createdAt: -1 }, limit: 200 },
    );
    const evaluated: any[] = [];
    for (const row of rows) {
      evaluated.push(await this.evaluate(row, { now, env, config }));
    }
    const viewer = { ownerType: input.ownerType, ownerId };
    const mine = evaluated.filter(
      (row) => clean(row.referrerType) === input.ownerType && clean(row.referrerId) === ownerId,
    );
    let totalRewardedPaise = 0;
    let joiningBonusPaise = 0;
    for (const row of evaluated) {
      if (clean(row.referrerType) === input.ownerType && clean(row.referrerId) === ownerId && row.referrerRewardedAt) {
        totalRewardedPaise += intOr0(row.referrerRewardPaise);
      }
      if (clean(row.refereeType) === input.ownerType && clean(row.refereeId) === ownerId && row.refereeRewardedAt) {
        totalRewardedPaise += intOr0(row.refereeRewardPaise);
        joiningBonusPaise += intOr0(row.refereeRewardPaise);
      }
    }
    const share = this.sharePayload(input.ownerType, codeRow, config);
    return {
      code: share.code,
      deepLink: share.deepLink,
      shareMessage: share.message,
      share,
      invitedCount: mine.length,
      pendingCount: mine.filter((row) => row.status === 'pending').length,
      pausedCount: mine.filter((row) => row.status === 'paused').length,
      qualifiedCount: mine.filter((row) => row.status === 'qualified').length,
      rewardedCount: mine.filter((row) => row.status === 'rewarded').length,
      totalRewardedPaise,
      joiningBonusPaise,
      captainQualifyTrips: config.captainQualifyTrips,
      captainQualifyWindowDays: config.captainQualifyWindowDays,
      events: evaluated.map((row) => this.toEventDto(row, viewer, config)),
    };
  }

  private async blocked(
    companyId: string,
    refereeId: string,
    code: string,
    reasonCode: string,
    message: string,
  ): Promise<never> {
    await this.writeAudit({
      companyId,
      actorId: refereeId,
      action: RIDE_REFERRAL_AUDIT_ACTIONS.blocked,
      entity: 'rides.referralEvent',
      entityId: refereeId,
      after: { code, reasonCode, refereeId },
    });
    await this.recordFraudEvent({
      companyId,
      eventType: 'referral_fraud',
      action: 'referral.blocked',
      reasonCode,
      riskFlags: [reasonCode],
      identifierHash: this.referralIdentifierHash(companyId, refereeId),
      blocked: true,
      severity: 'medium',
      metadata: {
        codeHash: createHash('sha256').update(clean(code)).digest('hex'),
      },
    });
    throw new UnprocessableEntityException({
      code: 'RIDE_REFERRAL_BLOCKED',
      reasonCode,
      message,
    });
  }

  private async resolveRefereeVehicleClass(
    companyId: string,
    refereeType: string,
    refereeId: string,
    dto: Record<string, any>,
  ): Promise<string | undefined> {
    const fromDto = pickReferralVehicleClass(
      dto?.vehicleClass ??
        dto?.vehicleType ??
        dto?.vehicleClasses ??
        dto?.refereeVehicleClass,
    );
    if (fromDto) return fromDto;
    if (clean(refereeType) !== 'captain' || !this.riders) return undefined;
    try {
      const rider: any = await findOneLean(this.riders, { companyId, riderId: refereeId });
      return pickReferralVehicleClass(rider?.vehicleClasses ?? rider?.vehicleClass);
    } catch {
      return undefined;
    }
  }

  /** POST apply: attach a referrer code to the signed-in referee. */
  async applyReferral(
    input: { companyId: string; refereeType: RideReferralOwnerType; refereeId: string },
    dto: { code?: string; deviceFingerprint?: string; phone?: string } | Record<string, any>,
    options: RideReferralOptions = {},
  ): Promise<Record<string, any>> {
    const env = options.env ?? process.env;
    this.assertRidesEnabled(env);
    const now = normalizeNow(options.now);
    const config = resolveRideReferralConfig(env);
    const companyId = clean(input.companyId);
    const refereeId = clean(input.refereeId);
    const refereeType = input.refereeType;
    const code = normalizeRideReferralCode((dto as any)?.code);
    if (!code || !isValidRideReferralCode(code)) {
      throw new BadRequestException({
        code: 'RIDE_REFERRAL_INVALID',
        reasonCode: 'INVALID_CODE',
        message: 'Referral code is invalid',
      });
    }
    const codeRow = await findOneLean(this.codes, { companyId, code, active: true });
    if (!codeRow) {
      throw new BadRequestException({
        code: 'RIDE_REFERRAL_INVALID',
        reasonCode: 'CODE_NOT_FOUND',
        message: 'Referral code is invalid or inactive',
      });
    }
    const referrerType = clean(codeRow.ownerType) as RideReferralOwnerType;
    const referrerId = clean(codeRow.ownerId);
    if (referrerType === refereeType && referrerId === refereeId) {
      await this.blocked(companyId, refereeId, code, 'SELF_REFERRAL_BLOCKED', 'You cannot refer yourself');
    }

    const existing = await findOneLean(this.events, {
      companyId,
      refereeType,
      refereeId,
    });
    if (existing) {
      const evaluated = await this.evaluate(existing, { now, env, config });
      return {
        ...this.toEventDto(evaluated, { ownerType: refereeType, ownerId: refereeId }, config),
        replayed: true,
      };
    }

    const deviceFingerprintHash = hashRideReferralFingerprint((dto as any)?.deviceFingerprint);
    if (deviceFingerprintHash) {
      const duplicate = await findOneLean(this.events, {
        companyId,
        deviceFingerprintHash,
        refereeId: { $ne: refereeId },
      });
      if (duplicate) {
        await this.blocked(companyId, refereeId, code, 'DUPLICATE_DEVICE_BLOCKED', 'This device has already used a referral code');
      }
    }
    const phoneHash = hashRideReferralPhone((dto as any)?.phone);
    const secondaryPhoneHash = hashRideReferralPhone(
      (dto as any)?.secondaryPhone ?? (dto as any)?.simPhone ?? (dto as any)?.alternatePhone,
    );
    const phoneHashes = [phoneHash, secondaryPhoneHash].filter(Boolean) as string[];
    if (phoneHashes.length) {
      const duplicatePhones = await findManyLean(
        this.events,
        {
          companyId,
          refereeId: { $ne: refereeId },
          $or: phoneHashes.flatMap((hash) => [{ phoneHash: hash }, { secondaryPhoneHash: hash }]),
        },
        undefined,
        { limit: 1 },
      );
      if (duplicatePhones.length > 0) {
        await this.blocked(companyId, refereeId, code, 'DUPLICATE_PHONE_BLOCKED', 'This phone number has already used a referral code');
      }
    }

    const rawAccount =
      (dto as any)?.accountNumber ??
      (dto as any)?.bankAccount ??
      (dto as any)?.upiId ??
      (dto as any)?.upi ??
      (dto as any)?.payoutAccount;
    const accountHash = hashReferralAccount(rawAccount);
    const referrerKycHash = await this.loadKycBankHash(companyId, referrerId);
    const refereeKycHash = await this.loadKycBankHash(companyId, refereeId);
    if (referrerKycHash && refereeKycHash && referrerKycHash === refereeKycHash) {
      await this.blocked(
        companyId,
        refereeId,
        code,
        'SAME_PAYOUT_ACCOUNT_BLOCKED',
        'This payout account/UPI has already been used for a referral',
      );
    }
    const storedAccountHash = accountHash ?? refereeKycHash;
    if (storedAccountHash) {
      const duplicateAccount = await findOneLean(this.events, {
        companyId,
        accountHash: storedAccountHash,
        refereeId: { $ne: refereeId },
      });
      if (duplicateAccount) {
        await this.blocked(
          companyId,
          refereeId,
          code,
          'SAME_PAYOUT_ACCOUNT_BLOCKED',
          'This payout account/UPI has already used a referral code',
        );
      }
    }

    const addressClusterHash = hashReferralAddressCluster(
      (dto as any)?.addressCluster ??
        (dto as any)?.address ??
        (dto as any)?.pincode ??
        (dto as any)?.dropPincode,
    );
    if (addressClusterHash) {
      const duplicateAddress = await findOneLean(this.events, {
        companyId,
        addressClusterHash,
        refereeId: { $ne: refereeId },
      });
      if (duplicateAddress) {
        await this.blocked(
          companyId,
          refereeId,
          code,
          'ADDRESS_CLUSTER_BLOCKED',
          'This address cluster has already used a referral code',
        );
      }
    }

    const monthStart = istMonthStart(now);
    const monthRows = await findManyLean(this.events, {
      companyId,
      referrerType,
      referrerId,
      createdAt: { $gte: monthStart },
    });
    const counted = monthRows.filter((row: any) => row.status !== 'rejected').length;
    if (counted >= config.maxPerMonth) {
      await this.blocked(companyId, refereeId, code, 'REFERRAL_CAP_EXCEEDED', 'This referrer has reached the monthly referral limit');
    }

    const eventId = `rfe_${randomBytes(8).toString('hex')}`;
    const refereeVehicleClass =
      refereeType === 'captain'
        ? await this.resolveRefereeVehicleClass(companyId, refereeType, refereeId, dto as any)
        : undefined;
    const referrerRewardPaise =
      refereeType === 'captain'
        ? resolveReferralCaptainRewardPaise({
            vehicleClass: refereeVehicleClass,
            fallbackPaise: config.captainRewardPaise,
            tierRewards: referralCaptainRewardTiers(config),
          })
        : config.customerRewardPaise;
    const doc: Record<string, any> = {
      eventId,
      companyId,
      codeId: String(codeRow.codeId ?? ''),
      code,
      referrerType,
      referrerId,
      refereeType,
      refereeId,
      status: 'pending',
      qualificationRule:
        refereeType === 'captain' ? captainQualificationRule(config) : customerQualificationRule(),
      qualificationProgress: 0,
      ...(refereeVehicleClass ? { refereeVehicleClass } : {}),
      referrerRewardPaise,
      refereeRewardPaise: config.joiningBonusPaise,
      ...(deviceFingerprintHash ? { deviceFingerprintHash } : {}),
      ...(phoneHash ? { phoneHash } : {}),
      ...(secondaryPhoneHash ? { secondaryPhoneHash } : {}),
      ...(storedAccountHash ? { accountHash: storedAccountHash } : {}),
      ...(addressClusterHash ? { addressClusterHash } : {}),
      version: 0,
      createdAt: now,
      updatedAt: now,
    };
    let created: any;
    try {
      created = await this.events.create(doc as any);
      created = created?.toObject?.() ?? created;
    } catch (error: any) {
      if (error?.code === 11000 || error?.keyPattern) {
        const raced = await findOneLean(this.events, { companyId, refereeType, refereeId });
        if (raced) {
          const evaluated = await this.evaluate(raced, { now, env, config });
          return {
            ...this.toEventDto(evaluated, { ownerType: refereeType, ownerId: refereeId }, config),
            replayed: true,
          };
        }
      }
      throw error;
    }
    await this.writeAudit({
      companyId,
      actorId: options.actorId || refereeId,
      action: RIDE_REFERRAL_AUDIT_ACTIONS.applied,
      entity: 'rides.referralEvent',
      entityId: eventId,
      after: {
        eventId,
        code,
        referrerType,
        referrerId,
        refereeType,
        refereeId,
        qualificationRule: doc.qualificationRule,
      },
    });
    const evaluated = await this.evaluate(created, { now, env, config });
    return this.toEventDto(evaluated, { ownerType: refereeType, ownerId: refereeId }, config);
  }

  private async creditCaptainIncentive(input: {
    companyId: string;
    riderId: string;
    amountPaise: number;
    referenceId: string;
    description: string;
    now: Date;
    actorId: string;
  }): Promise<string | undefined> {
    if (input.amountPaise <= 0) return undefined;
    const posted = await this.ledger.postEntry({
      companyId: input.companyId,
      riderId: input.riderId,
      type: 'incentive',
      amountPaise: input.amountPaise,
      referenceType: 'referral',
      referenceId: input.referenceId,
      description: input.description,
      occurredAt: input.now,
      createdBy: input.actorId,
      metadata: { source: 'referral', referenceId: input.referenceId },
      now: input.now,
    });
    return posted.entry?.entryId ? String(posted.entry.entryId) : undefined;
  }

  /**
   * Lazily evaluate qualification and credit rewards exactly once.
   * Status claim (pending -> qualified) is a conditional update; failed
   * credits leave the event `qualified` for the next read to retry.
   */
  async evaluate(
    rowInput: any,
    options: { now?: Date; env?: NodeJS.ProcessEnv; config?: RideReferralConfig; actorId?: string } = {},
  ): Promise<any> {
    const row = rowInput;
    if (!row || row.status === 'rewarded' || row.status === 'rejected') return row;
    const env = options.env ?? process.env;
    const config = options.config ?? resolveRideReferralConfig(env);
    const now = normalizeNow(options.now);
    const companyId = clean(row.companyId);
    const eventId = clean(row.eventId);
    const createdAt = row.createdAt instanceof Date ? row.createdAt : new Date(String(row.createdAt ?? ''));
    if (!companyId || !eventId || !Number.isFinite(createdAt.getTime())) return row;

    let progress = intOr0(row.qualificationProgress);
    let qualified = false;
    if (clean(row.refereeType) === 'captain') {
      const windowEnd = new Date(createdAt.getTime() + config.captainQualifyWindowDays * 86_400_000);
      const trips = await this.loadCaptainQualificationTrips(
        companyId,
        clean(row.refereeId),
        createdAt,
        windowEnd,
      );
      const qualification = evaluateReferralQualification({
        trips,
        requiredTrips: config.captainQualifyTrips,
        config: {
          passengerMinFarePaise: config.passengerMinFarePaise,
          parcelMinValuePaise: config.parcelMinValuePaise,
          minTripDistanceKm: config.minTripDistanceKm,
        },
      });
      progress = qualification.progress;
      qualified = qualification.qualified;
      if (qualification.rejectedDuplicateDestinations.length > 0) {
        await this.recordFraudEvent({
          companyId,
          eventType: 'referral_distinct_destination',
          action: 'referral.destination_flagged',
          reasonCode: 'REPEATED_DESTINATION_TRIPS',
          riskFlags: ['REPEATED_DESTINATION_TRIPS'],
          identifierHash: this.referralIdentifierHash(companyId, clean(row.refereeId)),
          dedupeKey: `${eventId}:repeated_destination`,
          metadata: {
            rejectedCount: qualification.rejectedDuplicateDestinations.length,
            qualifyingTrips: qualification.qualifyingTrips,
            distinctDestinations: qualification.distinctDestinations,
          },
          now,
        });
      }
      if (!qualified && now.getTime() >= windowEnd.getTime() && row.status === 'pending') {
        const expired = await findOneAndUpdateLean(
          this.events,
          { eventId, status: 'pending' },
          {
            $set: {
              status: 'rejected',
              rejectionReason: 'QUALIFICATION_WINDOW_EXPIRED',
              qualificationProgress: progress,
              updatedAt: now,
            },
            $inc: { version: 1 },
          },
          { new: true },
        );
        if (expired) {
          await this.writeAudit({
            companyId,
            actorId: options.actorId || 'referral_engine',
            action: RIDE_REFERRAL_AUDIT_ACTIONS.blocked,
            entity: 'rides.referralEvent',
            entityId: eventId,
            after: { eventId, reasonCode: 'QUALIFICATION_WINDOW_EXPIRED', progress },
          });
          return expired;
        }
        return (await findOneLean(this.events, { eventId })) ?? row;
      }
    } else {
      const fins = await findManyLean(
        this.financials,
        {
          companyId,
          customerId: clean(row.refereeId),
          paymentStatus: 'paid',
          completedAt: { $gte: createdAt },
        },
        undefined,
        { limit: 1000 },
      );
      const minFarePaise = Math.max(
        0,
        Number(config.passengerMinFarePaise ?? REWARDS_V3_MIN_TRIP_FARE_PAISE) || 0,
      );
      const qualifying = (Array.isArray(fins) ? fins : []).filter((fin: any) => {
        if (fin?.isTest === true || fin?.reversed === true || fin?.refundedAt) return false;
        return resolveRewardsV3RideFarePaise(fin) >= minFarePaise;
      });
      progress = Math.min(qualifying.length, 1);
      qualified = qualifying.length >= 1;
    }

    if (!qualified) {
      if (progress !== intOr0(row.qualificationProgress)) {
        const updated =
          (await findOneAndUpdateLean(
            this.events,
            { eventId },
            { $set: { qualificationProgress: progress, updatedAt: now }, $inc: { version: 1 } },
            { new: true },
          )) ?? row;
        return { ...updated, qualificationProgress: progress };
      }
      return row;
    }

    // Re-check graph/account/address blocks before marking qualified or
    // crediting any reward (race-safe: state may have changed since apply).
    const graphBlock = await this.checkRewardGraphBlocks(row, companyId);
    if (graphBlock) {
      const rejected = await findOneAndUpdateLean(
        this.events,
        { eventId, status: { $in: ['pending', 'qualified', 'paused'] } },
        {
          $set: {
            status: 'rejected',
            rejectionReason: graphBlock.reasonCode,
            qualificationProgress: progress,
            updatedAt: now,
          },
          $inc: { version: 1 },
        },
        { new: true },
      );
      await this.writeAudit({
        companyId,
        actorId: options.actorId || 'referral_engine',
        action: RIDE_REFERRAL_AUDIT_ACTIONS.blocked,
        entity: 'rides.referralEvent',
        entityId: eventId,
        after: { eventId, reasonCode: graphBlock.reasonCode, progress },
      });
      await this.recordFraudEvent({
        companyId,
        eventType: 'referral_graph',
        action: 'referral.blocked',
        reasonCode: graphBlock.reasonCode,
        riskFlags: [graphBlock.reasonCode],
        identifierHash: this.referralIdentifierHash(companyId, clean(row.refereeId)),
        dedupeKey: `${eventId}:${graphBlock.reasonCode}`,
        blocked: true,
        now,
      });
      return rejected ?? { ...row, status: 'rejected', rejectionReason: graphBlock.reasonCode };
    }

    const claimed =
      row.status === 'qualified'
        ? row
        : await findOneAndUpdateLean(
            this.events,
            { eventId, status: { $in: ['pending', 'qualified', 'paused'] } },
            {
              $set: {
                status: 'qualified',
                qualifiedAt: row.qualifiedAt ?? now,
                qualificationProgress: progress,
                pauseReason: null,
                pausedAt: null,
                updatedAt: now,
              },
              $inc: { version: 1 },
            },
            { new: true },
          );
    if (!claimed) {
      return (await findOneLean(this.events, { eventId })) ?? row;
    }
    if (clean(row.status) !== 'qualified') {
      await this.writeAudit({
        companyId,
        actorId: options.actorId || 'referral_engine',
        action: RIDE_REFERRAL_AUDIT_ACTIONS.qualified,
        entity: 'rides.referralEvent',
        entityId: eventId,
        after: {
          eventId,
          refereeType: clean(row.refereeType),
          refereeId: clean(row.refereeId),
          progress,
        },
      });
    }

    // Phase 8 monthly platform budget cap: pause payouts until next IST month.
    const budget = await this.evaluateMonthlyBudgetForEvent(companyId, claimed, config, now);
    if (!budget.allowed) {
      const paused =
        (await findOneAndUpdateLean(
          this.events,
          { eventId, status: { $in: ['qualified', 'paused'] } },
          {
            $set: {
              status: 'paused',
              pauseReason: 'REFERRAL_BUDGET_CAP_REACHED',
              pausedAt: now,
              qualificationProgress: progress,
              updatedAt: now,
            },
            $inc: { version: 1 },
          },
          { new: true },
        )) ?? { ...claimed, status: 'paused', pauseReason: 'REFERRAL_BUDGET_CAP_REACHED' };
      await this.writeAudit({
        companyId,
        actorId: options.actorId || 'referral_engine',
        action: RIDE_REFERRAL_AUDIT_ACTIONS.blocked,
        entity: 'rides.referralEvent',
        entityId: eventId,
        after: {
          eventId,
          reasonCode: 'REFERRAL_BUDGET_CAP_REACHED',
          capPaise: budget.capPaise,
          paidOutPaise: budget.paidOutPaise,
          pendingRewardPaise: budget.pendingRewardPaise,
        },
      });
      return paused;
    }

    try {
      const actorId = options.actorId || 'referral_engine';
      let referrerRewardedAt = claimed.referrerRewardedAt ?? null;
      let referrerLedgerEntryId = claimed.referrerLedgerEntryId ?? null;
      if (!referrerRewardedAt) {
        if (clean(claimed.referrerType) === 'captain' && intOr0(claimed.referrerRewardPaise) > 0) {
          referrerLedgerEntryId =
            (await this.creditCaptainIncentive({
              companyId,
              riderId: clean(claimed.referrerId),
              amountPaise: intOr0(claimed.referrerRewardPaise),
              referenceId: `referral:${eventId}:referrer`,
              description: 'Referral reward',
              now,
              actorId,
            })) ?? null;
        }
        referrerRewardedAt = now;
      }
      let refereeRewardedAt = claimed.refereeRewardedAt ?? null;
      let refereeLedgerEntryId = claimed.refereeLedgerEntryId ?? null;
      if (!refereeRewardedAt) {
        if (clean(claimed.refereeType) === 'captain' && intOr0(claimed.refereeRewardPaise) > 0) {
          refereeLedgerEntryId =
            (await this.creditCaptainIncentive({
              companyId,
              riderId: clean(claimed.refereeId),
              amountPaise: intOr0(claimed.refereeRewardPaise),
              referenceId: `referral:${eventId}:referee`,
              description: 'Referral joining bonus',
              now,
              actorId,
            })) ?? null;
        }
        refereeRewardedAt = now;
      }
      const rewarded =
        (await findOneAndUpdateLean(
          this.events,
          { eventId, status: 'qualified' },
          {
            $set: {
              status: 'rewarded',
              rewardedAt: now,
              referrerRewardedAt,
              refereeRewardedAt,
              ...(referrerLedgerEntryId ? { referrerLedgerEntryId } : {}),
              ...(refereeLedgerEntryId ? { refereeLedgerEntryId } : {}),
              updatedAt: now,
            },
            $inc: { version: 1 },
          },
          { new: true },
        )) ?? claimed;
      await this.writeAudit({
        companyId,
        actorId,
        action: RIDE_REFERRAL_AUDIT_ACTIONS.rewarded,
        entity: 'rides.referralEvent',
        entityId: eventId,
        after: {
          eventId,
          referrerRewardPaise: intOr0(claimed.referrerRewardPaise),
          refereeRewardPaise: intOr0(claimed.refereeRewardPaise),
          referrerLedgerEntryId: referrerLedgerEntryId ?? null,
          refereeLedgerEntryId: refereeLedgerEntryId ?? null,
        },
      });
      const referralCode = clean((claimed as any).code);
      const recipients = [
        { type: clean((claimed as any).referrerType), id: clean((claimed as any).referrerId) },
        { type: clean((claimed as any).refereeType), id: clean((claimed as any).refereeId) },
      ];
      const notified = new Set<string>();
      for (const recipient of recipients) {
        if (!recipient.id) continue;
        const audience = recipient.type === 'captain' ? 'captain' : 'customer';
        const dedupeKey = `referral:${eventId}:rewarded`;
        const dedupeIdentity = `${audience}:${recipient.id}`;
        if (notified.has(dedupeIdentity)) continue;
        notified.add(dedupeIdentity);
        await dispatchNotificationBestEffort(this.notifications, {
          companyId,
          audience,
          principalId: recipient.id,
          event: 'referral.rewarded',
          data: {
            referralId: eventId,
            ...(referralCode ? { code: referralCode } : {}),
          },
          dedupeKey,
          now,
          env,
        });
      }
      return rewarded;
    } catch (error: any) {
      await this.writeAudit({
        companyId,
        actorId: options.actorId || 'referral_engine',
        action: RIDE_REFERRAL_AUDIT_ACTIONS.rewardFailed,
        entity: 'rides.referralEvent',
        entityId: eventId,
        after: {
          eventId,
          reasonCode: String(error?.response?.reasonCode ?? error?.code ?? error?.message ?? 'REWARD_FAILED').slice(0, 200),
        },
      }).catch(() => undefined);
      return claimed;
    }
  }
}
