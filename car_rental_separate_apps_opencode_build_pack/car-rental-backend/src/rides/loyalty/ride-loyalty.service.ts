import { ForbiddenException, Injectable, Optional } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { AuditLogService } from '../../common/audit/audit-log.service';
import { DeliveryJob, type DeliveryJobDocument } from '../../delivery/jobs/schemas/delivery-job.schema';
import { deterministicGrantId } from '../../delivery/rewards/milestone-engine.rules';
import {
  isRewardsV3QualifyingParcelJob,
  isRewardsV3QualifyingRide,
} from '../../delivery/rewards/reward-v3.rules';
import { RewardGrant, type RewardGrantDocument } from '../../delivery/rewards/schemas/reward-grant.schema';
import type { RideCustomerPrincipal } from '../security/ride-customer-auth';
import type { RideRiderPrincipal } from '../security/ride-rider-auth';
import {
  createDoc,
  findManyLean,
  findOneAndUpdateLean,
  findOneLean,
  normalizeNow,
} from '../rides/ride-store.utils';
import { Ride, type RideDocument } from '../rides/schemas/ride.schema';
import {
  RIDE_LOYALTY_DISCLOSURE,
  computeCaptainLoyaltyStreaks,
  computeCustomerLoyaltyStreaks,
  deterministicLoyaltyProfileId,
  loyaltyBadgeRuleCode,
  loyaltyIstMonthKey,
  resolveRideLoyaltyConfig,
  resolveRideLoyaltyTier,
  selectRideLoyaltyBadgeAwards,
  type CustomerLoyaltyStreakResult,
  type CaptainLoyaltyStreakResult,
  type LoyaltyBadgeAward,
  type RideLoyaltyAudience,
  type RideLoyaltyConfig,
} from './ride-loyalty.rules';
import { LoyaltyProfile, type LoyaltyProfileDocument } from './schemas/loyalty-profile.schema';
import { NotificationDispatchService } from '../../push/notification-dispatch.service';
import { dispatchNotificationBestEffort } from '../../push/notification-dispatch.helper';

/**
 * Local Rides loyalty streaks, tiers and perk badges service (P2.5).
 *
 * Read-triggered deterministic evaluation from canonical completed rides /
 * delivered jobs in IST time. Badge grants are issued through the shared
 * `reward_grants` collection (rewards engine) with deterministic ids and
 * lifetime period keys so replays and repeat evaluations never duplicate.
 * Only the highest currently achieved badge per axis is granted, so a first
 * evaluation at a high tier/streak never backfills lower badges retroactively.
 */

export const RIDE_LOYALTY_AUDIT_ACTIONS = {
  badgeGranted: 'rides.loyalty.badge_granted',
} as const;

export interface RideLoyaltyOptions {
  now?: Date;
  env?: NodeJS.ProcessEnv;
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

function rideTimestamp(ride: any): Date | undefined {
  return asDate(ride?.completedAt) ?? asDate(ride?.updatedAt) ?? asDate(ride?.createdAt);
}

function deliveredJobTimestamp(job: any): Date | undefined {
  const timeline = Array.isArray(job?.timeline) ? job.timeline : [];
  for (let i = timeline.length - 1; i >= 0; i -= 1) {
    if (String(timeline[i]?.status ?? '') === 'delivered') {
      const at = asDate(timeline[i]?.at);
      if (at) return at;
    }
  }
  return asDate(job?.deliveredAt) ?? asDate(job?.updatedAt) ?? asDate(job?.createdAt);
}

@Injectable()
export class RideLoyaltyService {
  constructor(
    @InjectModel(LoyaltyProfile.name)
    private readonly profiles: Model<LoyaltyProfileDocument>,
    @InjectModel(RewardGrant.name)
    private readonly grants: Model<RewardGrantDocument>,
    @InjectModel(Ride.name)
    private readonly rides: Model<RideDocument>,
    @InjectModel(DeliveryJob.name)
    private readonly deliveryJobs: Model<DeliveryJobDocument>,
    @Optional() private readonly audit?: AuditLogService,
    @Optional() private readonly notifications?: NotificationDispatchService,
  ) {}

  private async writeAudit(entry: Record<string, any>): Promise<void> {
    if (!this.audit) return;
    try {
      await this.audit.write(entry as any);
    } catch {
      /* audit is best-effort; grants remain deterministic */
    }
  }

  private customerScope(customer: RideCustomerPrincipal): { companyId: string; subjectId: string } {
    const companyId = clean(customer?.companyId);
    const subjectId = clean(customer?.customerId);
    if (!companyId || !subjectId) {
      throw new ForbiddenException({ code: 'RIDE_FORBIDDEN', message: 'Customer identity is incomplete' });
    }
    return { companyId, subjectId };
  }

  private captainScope(rider: RideRiderPrincipal): { companyId: string; subjectId: string } {
    const companyId = clean((rider as any)?.companyId);
    const subjectId = clean((rider as any)?.riderId);
    if (!companyId || !subjectId) {
      throw new ForbiddenException({ code: 'RIDE_FORBIDDEN', message: 'Rider identity is incomplete' });
    }
    return { companyId, subjectId };
  }

  private async collectCustomerTimestamps(companyId: string, customerId: string): Promise<Date[]> {
    const rows = await findManyLean(
      this.rides,
      { companyId, customerId, status: 'completed' },
      undefined,
      { sort: { completedAt: 1 } },
    );
    return rows
      .filter((row: any) => isRewardsV3QualifyingRide(row))
      .map((row: any) => rideTimestamp(row))
      .filter((d: Date | undefined): d is Date => Boolean(d));
  }

  private async collectCaptainTimestamps(companyId: string, riderId: string): Promise<Date[]> {
    const [rideRows, jobRows] = await Promise.all([
      findManyLean(
        this.rides,
        { companyId, 'assignment.riderId': riderId, status: 'completed' },
        undefined,
        { sort: { completedAt: 1 } },
      ),
      findManyLean(
        this.deliveryJobs,
        { companyId, 'assignment.riderId': riderId, status: 'delivered' },
        undefined,
        { sort: { deliveredAt: 1 } },
      ),
    ]);
    const timestamps: Date[] = [];
    for (const ride of rideRows) {
      if (!isRewardsV3QualifyingRide(ride)) continue;
      const at = rideTimestamp(ride);
      if (at) timestamps.push(at);
    }
    for (const job of jobRows) {
      if (!isRewardsV3QualifyingParcelJob(job)) continue;
      const at = deliveredJobTimestamp(job);
      if (at) timestamps.push(at);
    }
    return timestamps;
  }

  async getCustomerSnapshot(
    customer: RideCustomerPrincipal,
    options: RideLoyaltyOptions = {},
  ): Promise<Record<string, any>> {
    const { companyId, subjectId } = this.customerScope(customer);
    return this.getSnapshot('customer', companyId, subjectId, options);
  }

  async getCaptainSnapshot(
    rider: RideRiderPrincipal,
    options: RideLoyaltyOptions = {},
  ): Promise<Record<string, any>> {
    const { companyId, subjectId } = this.captainScope(rider);
    return this.getSnapshot('captain', companyId, subjectId, options);
  }

  async getSnapshot(
    audience: RideLoyaltyAudience,
    companyId: string,
    subjectId: string,
    options: RideLoyaltyOptions = {},
  ): Promise<Record<string, any>> {
    const env = options.env ?? process.env;
    const now = normalizeNow(options.now);
    const config = resolveRideLoyaltyConfig(env);
    const timestamps =
      audience === 'customer'
        ? await this.collectCustomerTimestamps(companyId, subjectId)
        : await this.collectCaptainTimestamps(companyId, subjectId);
    const completedTrips = timestamps.length;
    const tierResult = resolveRideLoyaltyTier(audience, completedTrips, config);
    const customerStreaks: CustomerLoyaltyStreakResult | undefined =
      audience === 'customer' ? computeCustomerLoyaltyStreaks(timestamps, now) : undefined;
    const captainStreaks: CaptainLoyaltyStreakResult | undefined =
      audience === 'captain'
        ? computeCaptainLoyaltyStreaks(timestamps, now, config.captainDailyMinTrips)
        : undefined;
    const desiredAwards: LoyaltyBadgeAward[] = selectRideLoyaltyBadgeAwards({
      audience,
      tier: tierResult.tier,
      ...(customerStreaks ? { customerStreaks } : {}),
      ...(captainStreaks ? { captainStreaks } : {}),
      config,
    });

    const existingProfile = await findOneLean(this.profiles, { companyId, audience, subjectId });
    const existingGrants = await findManyLean(
      this.grants,
      { companyId, audience, subjectId, rewardType: 'loyalty_badge' },
      undefined,
      { sort: { grantedAt: -1, createdAt: -1 } },
    );
    const grantsByKey = new Map<string, any>();
    const grantsById = new Map<string, any>();
    for (const grant of existingGrants) {
      grantsByKey.set(`${String(grant.ruleId)}|${String(grant.periodKey)}`, grant);
      grantsById.set(String(grant.grantId), grant);
    }

    const badgeMap = new Map<string, Record<string, any>>();
    for (const badge of Array.isArray(existingProfile?.badges) ? existingProfile.badges : []) {
      const code = clean(badge?.code);
      if (!code) continue;
      badgeMap.set(code, { ...badge });
    }

    for (const award of desiredAwards) {
      const ruleId = award.code;
      const periodKey = 'lifetime';
      const key = `${ruleId}|${periodKey}`;
      let grant = grantsByKey.get(key) ?? null;
      let created = false;
      if (!grant) {
        const grantId = deterministicGrantId({
          companyId,
          audience,
          subjectId,
          ruleId,
          periodKey,
        });
        const doc: Record<string, any> = {
          grantId,
          companyId,
          audience,
          subjectId,
          ruleId,
          ruleCode: loyaltyBadgeRuleCode(ruleId),
          periodType: 'lifetime',
          periodKey,
          monthKey: loyaltyIstMonthKey(now),
          rewardType: 'loyalty_badge',
          status: 'issued',
          note: award.title,
          grantedAt: now,
          createdBy: 'loyalty_engine',
          version: 1,
        };
        try {
          grant = await createDoc(this.grants, doc);
          created = true;
        } catch (error: any) {
          if (error?.code === 11000) {
            grant =
              (await findOneLean(this.grants, {
                companyId,
                audience,
                subjectId,
                ruleId,
                periodKey,
              })) ?? doc;
          } else {
            throw error;
          }
        }
      }
      if (!grant) continue;
      const grantId = String(grant.grantId);
      grantsByKey.set(key, grant);
      grantsById.set(grantId, grant);
      if (created) {
        await this.writeAudit({
          companyId,
          actorId: 'loyalty_engine',
          action: RIDE_LOYALTY_AUDIT_ACTIONS.badgeGranted,
          entity: 'rewards.rewardGrant',
          entityId: grantId,
          after: {
            grantId,
            audience,
            subjectId,
            ruleId,
            rewardType: 'loyalty_badge',
            status: 'issued',
            title: award.title,
            kind: award.kind,
          },
        });
        if (String(award.kind) === 'tier') {
          const istMonth = loyaltyIstMonthKey(now);
          await dispatchNotificationBestEffort(this.notifications, {
            companyId,
            audience,
            principalId: subjectId,
            event: 'tier.level_up',
            data: { tier: String(award.code), istMonth, title: String(award.title) },
            dedupeKey: `tier:${istMonth}:level_up:${award.code}`,
            now,
            env,
          });
        }
      }
      const existingBadge = badgeMap.get(award.code);
      if (!existingBadge) {
        badgeMap.set(award.code, {
          code: award.code,
          title: award.title,
          kind: award.kind,
          grantedAt: asDate(grant.grantedAt) ?? now,
          grantId,
        });
      } else if (!existingBadge.grantId) {
        badgeMap.set(award.code, { ...existingBadge, grantId });
      }
    }

    const kindOrder: Record<string, number> = {
      tier: 0,
      week_streak: 1,
      month_streak: 2,
      day_streak: 1,
    };
    const badges = [...badgeMap.values()]
      .map((badge) => ({
        code: String(badge.code ?? ''),
        title: String(badge.title ?? ''),
        kind: String(badge.kind ?? 'tier'),
        grantedAt: asDate(badge.grantedAt) ?? now,
        ...(badge.grantId ? { grantId: String(badge.grantId) } : {}),
      }))
      .sort(
        (a, b) =>
          (kindOrder[a.kind] ?? 9) - (kindOrder[b.kind] ?? 9) ||
          a.grantedAt.getTime() - b.grantedAt.getTime(),
      );
    const grantIds = [...new Set([...grantsById.keys(), ...badges.map((badge) => badge.grantId).filter(Boolean) as string[]])].sort();

    const patch: Record<string, any> = {
      companyId,
      audience,
      subjectId,
      tierCode: tierResult.tier.code,
      tierRank: tierResult.tier.rank,
      completedTrips,
      weeklyCurrent: customerStreaks?.currentWeeks ?? 0,
      weeklyBest: customerStreaks?.bestWeeks ?? 0,
      monthlyCurrent: customerStreaks?.currentMonths ?? 0,
      monthlyBest: customerStreaks?.bestMonths ?? 0,
      dailyCurrent: captainStreaks?.currentDays ?? 0,
      dailyBest: captainStreaks?.bestDays ?? 0,
      ...(customerStreaks
        ? {
            currentWeekKey: customerStreaks.currentWeekKey,
            currentMonthKey: customerStreaks.currentMonthKey,
          }
        : {}),
      ...(captainStreaks ? { currentDayKey: captainStreaks.currentDayKey } : {}),
      badges,
      grantIds,
      evaluatedAt: now,
      updatedAt: now,
    };
    await this.upsertProfile(companyId, audience, subjectId, patch, now);

    const allGrantSummaries = [...grantsById.values()]
      .map((grant) => ({
        grantId: String(grant.grantId ?? ''),
        ruleCode: String(grant.ruleCode ?? ''),
        rewardType: String(grant.rewardType ?? 'loyalty_badge'),
        status: String(grant.status ?? 'issued'),
        ...(grant.note ? { note: String(grant.note) } : {}),
        ...(iso(grant.grantedAt) ? { grantedAt: iso(grant.grantedAt) as string } : {}),
      }))
      .sort((a, b) => String(b.grantedAt ?? '').localeCompare(String(a.grantedAt ?? '')))
      .slice(0, 20);

    const streaks: Record<string, any> = {};
    if (customerStreaks) {
      streaks.weekly = {
        current: customerStreaks.currentWeeks,
        best: customerStreaks.bestWeeks,
        weekKey: customerStreaks.currentWeekKey,
        currentWeekQualified: customerStreaks.currentWeekQualified,
        resetsAt: customerStreaks.weekResetsAt.toISOString(),
      };
      streaks.monthly = {
        current: customerStreaks.currentMonths,
        best: customerStreaks.bestMonths,
        monthKey: customerStreaks.currentMonthKey,
        currentMonthQualified: customerStreaks.currentMonthQualified,
        resetsAt: customerStreaks.monthResetsAt.toISOString(),
      };
    }
    if (captainStreaks) {
      streaks.daily = {
        current: captainStreaks.currentDays,
        best: captainStreaks.bestDays,
        dayKey: captainStreaks.currentDayKey,
        currentDayQualified: captainStreaks.currentDayQualified,
        minTripsPerDay: captainStreaks.minTripsPerDay,
        resetsAt: captainStreaks.dayResetsAt.toISOString(),
      };
    }

    return {
      audience,
      companyId,
      subjectId,
      asOf: now.toISOString(),
      timezone: 'Asia/Kolkata',
      tier: {
        code: tierResult.tier.code,
        name: tierResult.tier.name,
        rank: tierResult.tier.rank,
        minCompletedTrips: tierResult.tier.minCompletedTrips,
        ...(tierResult.tier.badgeCode ? { badgeCode: tierResult.tier.badgeCode } : {}),
        ...(tierResult.tier.badgeTitle ? { badgeTitle: tierResult.tier.badgeTitle } : {}),
      },
      tierProgress: {
        completedTrips: tierResult.completedTrips,
        currentTierMinTrips: tierResult.tier.minCompletedTrips,
        ...(tierResult.nextTier
          ? {
              nextTierCode: tierResult.nextTier.code,
              nextTierName: tierResult.nextTier.name,
              nextTierMinTrips: tierResult.nextTier.minCompletedTrips,
            }
          : {}),
        tripsToNextTier: tierResult.tripsToNextTier,
        progressPct: tierResult.progressPct,
      },
      perks: tierResult.tier.perks.map((perk) => ({ ...perk })),
      streaks,
      badges: badges.map((badge) => ({
        code: badge.code,
        title: badge.title,
        kind: badge.kind,
        grantedAt: badge.grantedAt.toISOString(),
        ...(badge.grantId ? { grantId: badge.grantId } : {}),
      })),
      grants: allGrantSummaries,
      disclosure: RIDE_LOYALTY_DISCLOSURE,
    };
  }

  private async upsertProfile(
    companyId: string,
    audience: RideLoyaltyAudience,
    subjectId: string,
    patch: Record<string, any>,
    now: Date,
  ): Promise<any> {
    const profileId = deterministicLoyaltyProfileId({ companyId, audience, subjectId });
    for (let attempt = 0; attempt < 4; attempt += 1) {
      try {
        return await findOneAndUpdateLean(
          this.profiles,
          { companyId, audience, subjectId },
          {
            $set: patch,
            $setOnInsert: { profileId, createdAt: now },
            $inc: { version: 1 },
          },
          { upsert: true, new: true, setDefaultsOnInsert: true },
        );
      } catch (error: any) {
        if (error?.code !== 11000 || attempt === 3) throw error;
      }
    }
    return null;
  }
}
