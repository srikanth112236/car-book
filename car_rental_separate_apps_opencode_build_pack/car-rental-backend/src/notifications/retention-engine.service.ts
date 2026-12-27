import { Injectable, Logger, OnModuleDestroy, OnModuleInit, Optional } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { Customer, CustomerDocument } from '../crm/schemas/customer.schema';
import { Driver, DriverDocument } from '../fleet/schemas/driver.schema';
import { Booking, BookingDocument } from '../bookings/schemas/booking.schema';
import { FLEET_RIDE_MODEL, Ride, RideDocument } from '../fleet/schemas/ride.schema';
import { EventsService } from '../events/events.service';
import { RedisService } from '../redis/redis.service';
import {
  RetentionConfig,
  RetentionConfigDocument,
} from './schemas/retention-config.schema';
import {
  RetentionDecisionLog,
  RetentionDecisionLogDocument,
} from './schemas/retention-decision-log.schema';
import { classifyLifecycleSegment, LifecycleAudience } from './lifecycle-segmenter.rules';
import { computeBestSendHour, createEmptyHistogram, isWithinStoWindow } from './send-time-optimizer.rules';
import { BanditArm, createBanditArm, selectBanditArm } from './engagement-bandit.rules';
import { decideWaterfallChannel } from './channel-waterfall.rules';
import { evaluatePilotRetentionLoops } from './pilot-retention-loops.rules';
import { evaluateContextualMicroTriggers } from './contextual-micro-triggers.rules';
import {
  computeFunnelMetrics,
  evaluateBudgetAndMuteGuard,
  isPromoPushKilled,
} from './budget-fatigue-guard.rules';
import { evaluateSmartRollout } from './smart-rollout.rules';

const DEFAULT_BANDIT_ARMS: BanditArm[] = [
  createBanditArm({ armId: 'arm_direct_chime', copyId: 'direct', style: 'big_text', sound: 'kwiqdo_chime', incentiveRs: 0 }),
  createBanditArm({ armId: 'arm_playful_alert', copyId: 'playful', style: 'text', sound: 'kwiqdo_ride_alert', incentiveRs: 0 }),
  createBanditArm({ armId: 'arm_incentive_25', copyId: 'save_25', style: 'big_text', sound: 'kwiqdo_chime', incentiveRs: 25 }),
];

export interface RetentionSimulateInput {
  audience: LifecycleAudience;
  userId?: string;
  accountAgeDays: number;
  daysSinceLastActivity: number;
  tripsLast30Days: number;
  valueLast30Days: number;
  online?: boolean;
  inActiveRide?: boolean;
  idleMinutes?: number;
  dailyTargetRs?: number;
  earnedTodayRs?: number;
  zeroCancelStreakDays?: number;
  priceSensitive?: boolean;
  ignoredLast7Days?: number;
  dismissedLast7Days?: number;
  appNotificationsMuted?: boolean;
  promoChannelMuted?: boolean;
  requestedIncentiveRs?: number;
  weeklyPromoSpentRs?: number;
  weeklyBudgetCapRs?: number;
  userLtvRs?: number;
  appForeground?: boolean;
  socketConnected?: boolean;
  whatsappOptedIn?: boolean;
  localHour?: number;
}

@Injectable()
export class RetentionEngineService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(RetentionEngineService.name);
  private timer: NodeJS.Timeout | null = null;
  private running = false;

  constructor(
    @InjectModel(RetentionConfig.name)
    private readonly configModel: Model<RetentionConfigDocument>,
    @InjectModel(RetentionDecisionLog.name)
    private readonly logModel: Model<RetentionDecisionLogDocument>,
    @InjectModel(Customer.name)
    private readonly customerModel: Model<CustomerDocument>,
    @InjectModel(Driver.name)
    private readonly driverModel: Model<DriverDocument>,
    @InjectModel(Booking.name)
    private readonly bookingModel: Model<BookingDocument>,
    @InjectModel(FLEET_RIDE_MODEL)
    private readonly rideModel: Model<RideDocument>,
    private readonly events: EventsService,
    @Optional() private readonly redis?: RedisService,
  ) {}

  onModuleInit() {
    // Poll every 5 minutes; only executes a sweep when config.enabled === true
    // and elapsed time >= config.cronIntervalMinutes.
    const pollMs = Math.max(60_000, Number(process.env.RETENTION_POLL_MS || 5 * 60_000));
    this.timer = setInterval(() => {
      void this.tick().catch((err) => {
        this.logger.warn(`Retention cron tick failed: ${err?.message || err}`);
      });
    }, pollMs);
    if (typeof this.timer.unref === 'function') this.timer.unref();
  }

  onModuleDestroy() {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  private async tick() {
    if (isPromoPushKilled()) return;
    const cfg = await this.getConfig();
    if (!cfg.enabled) return;
    const intervalMs = Math.max(5, cfg.cronIntervalMinutes || 30) * 60_000;
    const lastMs = cfg.lastRunAt ? new Date(cfg.lastRunAt).getTime() : 0;
    if (Date.now() - lastMs < intervalMs) return;

    // Single-leader Redis lock so multi-node deployments never double-send.
    const client = this.redis?.getClient?.();
    if (client) {
      const lockTtlSec = Math.max(60, Math.min(3600, Math.floor(intervalMs / 1000) - 10));
      const acquired = await client
        .set('retention:cron:lock', `${process.pid}:${Date.now()}`, 'EX', lockTtlSec, 'NX')
        .catch(() => null);
      if (acquired !== 'OK') return;
    }

    await this.runNow({ dryRun: cfg.dryRun });
  }

  async getConfig() {
    let doc = await this.configModel.findOne({ scope: 'global' }).lean();
    if (!doc) {
      const created = await this.configModel.create({ scope: 'global' });
      doc = created.toObject();
    }
    return doc;
  }

  async updateConfig(patch: Partial<RetentionConfig>) {
    const allowed: Partial<RetentionConfig> = {};
    if (typeof patch.enabled === 'boolean') allowed.enabled = patch.enabled;
    if (typeof patch.dryRun === 'boolean') allowed.dryRun = patch.dryRun;
    if (typeof patch.rolloutPct === 'number') {
      allowed.rolloutPct = Math.max(0, Math.min(100, Math.round(patch.rolloutPct)));
    }
    if (typeof patch.weeklyBudgetCapRs === 'number') {
      allowed.weeklyBudgetCapRs = Math.max(0, Math.round(patch.weeklyBudgetCapRs));
    }
    if (typeof patch.weeklyPromoSpentRs === 'number') {
      allowed.weeklyPromoSpentRs = Math.max(0, Math.round(patch.weeklyPromoSpentRs));
    }
    if (typeof patch.quietStart === 'string' && /^\d{2}:\d{2}$/.test(patch.quietStart)) {
      allowed.quietStart = patch.quietStart;
    }
    if (typeof patch.quietEnd === 'string' && /^\d{2}:\d{2}$/.test(patch.quietEnd)) {
      allowed.quietEnd = patch.quietEnd;
    }
    if (typeof patch.cronIntervalMinutes === 'number') {
      allowed.cronIntervalMinutes = Math.max(5, Math.min(1440, Math.round(patch.cronIntervalMinutes)));
    }
    const updated = await this.configModel
      .findOneAndUpdate(
        { scope: 'global' },
        { $set: allowed, $setOnInsert: { scope: 'global' } },
        { upsert: true, new: true },
      )
      .lean();
    return { success: true, config: updated };
  }

  simulate(input: RetentionSimulateInput) {
    const now = new Date();
    const localHour = typeof input.localHour === 'number' ? input.localHour : now.getHours();
    const localMinutesOfDay = localHour * 60 + now.getMinutes();
    const userId = input.userId || 'sim-user-01';

    // R1: Lifecycle segmenter
    const r1 = classifyLifecycleSegment({
      audience: input.audience,
      accountAgeDays: input.accountAgeDays,
      daysSinceLastActivity: input.daysSinceLastActivity,
      tripsLast30Days: input.tripsLast30Days,
      valueLast30Days: input.valueLast30Days,
    });

    // R2: Send-Time Optimizer (uses fallback peak hour for simulation)
    const r2 = computeBestSendHour(createEmptyHistogram(), {
      defaultPeakHour: input.audience === 'captain' ? 17 : 19,
    });
    const inStoWindow = isWithinStoWindow(localMinutesOfDay, r2.bestHour, 60);

    // R3: Engagement Bandit
    const r3Arm = selectBanditArm(DEFAULT_BANDIT_ARMS);

    // R5 / R6: Candidate triggers
    const r5Candidates =
      input.audience === 'captain'
        ? evaluatePilotRetentionLoops({
            pilotId: userId,
            online: Boolean(input.online),
            inActiveRide: Boolean(input.inActiveRide),
            localMinutesOfDay,
            dailyTargetRs: input.dailyTargetRs ?? 1500,
            earnedTodayRs: input.earnedTodayRs ?? 1150,
            tripsToday: input.daysSinceLastActivity === 0 ? 3 : 0,
            idleMinutes: input.idleMinutes ?? 0,
            bestDemandHex: { zone: 'City Center', distanceKm: 1.8, pingMultiplier: 1.4 },
            zeroCancelStreakDays: input.zeroCancelStreakDays ?? 0,
            zoneSocialProof: {
              zone: 'Airport Belt',
              avgEarningsRs: 1650,
              windowLabel: 'evening',
              sampleSize: 24,
            },
          })
        : [];

    const r6Candidates =
      input.audience === 'customer'
        ? evaluateContextualMicroTriggers({
            userId,
            dayOfWeek: now.getDay(),
            dayOfMonth: now.getDate(),
            localMinutesOfDay,
            priceSensitive: Boolean(input.priceSensitive),
            outboundAirportDaysAgo: input.daysSinceLastActivity >= 3 && input.daysSinceLastActivity <= 7 ? input.daysSinceLastActivity : null,
            fareDropOff:
              input.daysSinceLastActivity >= 1
                ? { destination: 'Airport', checksCount: 2, minutesSinceLastCheck: 15 }
                : null,
          })
        : [];

    const topTrigger =
      input.audience === 'captain'
        ? r5Candidates[0]
          ? {
              trigger: r5Candidates[0].loop,
              title: r5Candidates[0].title,
              body: r5Candidates[0].body,
              incentiveRs: 0,
            }
          : null
        : r6Candidates[0]
          ? {
              trigger: r6Candidates[0].trigger,
              title: r6Candidates[0].title,
              body: r6Candidates[0].body,
              incentiveRs: r6Candidates[0].incentiveRs,
            }
          : null;

    // R7: Budget & Fatigue Guard
    const r7 = evaluateBudgetAndMuteGuard({
      ignoredLast7Days: input.ignoredLast7Days ?? 0,
      dismissedLast7Days: input.dismissedLast7Days ?? 0,
      appNotificationsMuted: Boolean(input.appNotificationsMuted),
      promoChannelMuted: Boolean(input.promoChannelMuted),
      requestedIncentiveRs: input.requestedIncentiveRs ?? topTrigger?.incentiveRs ?? r3Arm?.incentiveRs ?? 0,
      weeklyPromoSpentRs: input.weeklyPromoSpentRs ?? 0,
      weeklyBudgetCapRs: input.weeklyBudgetCapRs ?? 5000,
      userLtvRs: input.userLtvRs ?? input.valueLast30Days,
    });

    // R4: Channel Waterfall
    const r4 = decideWaterfallChannel({
      eventKey: topTrigger?.trigger || 'retention.nudge',
      priority: 'promo',
      acknowledged: false,
      appForeground: Boolean(input.appForeground),
      socketConnected: Boolean(input.socketConnected),
      pushEnabled: !input.appNotificationsMuted,
      promoChannelMuted: Boolean(input.promoChannelMuted),
      nowMs: Date.now(),
      whatsappOptedIn: Boolean(input.whatsappOptedIn),
      smsAvailable: true,
      ivrAvailable: false,
      fallbackAlreadySent: false,
    });

    return {
      success: true,
      phases: {
        r1Lifecycle: r1,
        r2SendTime: { ...r2, inStoWindow },
        r3Bandit: r3Arm,
        r4Waterfall: r4,
        r5PilotLoops: r5Candidates,
        r6MicroTriggers: r6Candidates,
        r7Guard: r7,
      },
      summary: {
        trigger: topTrigger?.trigger || 'none',
        title: topTrigger?.title || 'No eligible trigger right now',
        body: topTrigger?.body || 'User did not match any active retention loop.',
        action: r7.action,
        channel: r4.channel,
        allowedIncentiveRs: r7.allowedIncentiveRs,
        fatigueScore: r7.fatigueScore,
      },
    };
  }

  async runNow(opts: { dryRun?: boolean; companyId?: string; limit?: number } = {}) {
    if (this.running) {
      return { success: false, message: 'Retention sweep already running' };
    }
    this.running = true;
    const startedAt = new Date();
    const cfg = await this.getConfig();
    const dryRun = typeof opts.dryRun === 'boolean' ? opts.dryRun : Boolean(cfg.dryRun);
    const limit = Math.max(1, Math.min(200, opts.limit ?? 50));

    let scanned = 0;
    let matched = 0;
    let dispatched = 0;
    let suppressed = 0;
    let spentInRun = 0;
    const segmentCounts: Record<string, number> = {};

    try {
      const since30d = new Date(Date.now() - 30 * 86_400_000);
      const dayKey = startedAt.toISOString().slice(0, 10);
      const localMinutesOfDay = startedAt.getHours() * 60 + startedAt.getMinutes();

      const customerFilter: any = opts.companyId ? { companyId: opts.companyId } : {};
      const driverFilter: any = {
        status: { $ne: 'deleted' },
        ...(opts.companyId ? { companyId: opts.companyId } : {}),
      };

      const [customers, drivers] = await Promise.all([
        this.customerModel.find(customerFilter).limit(limit).lean(),
        this.driverModel.find(driverFilter).limit(limit).lean(),
      ]);

      // Process customers (R1 -> R6 -> R2 -> R3 -> R7 -> R4)
      for (const c of customers as any[]) {
        scanned += 1;
        const companyId = String(c.companyId || '');
        const userId = String(c._id);
        const rollout = evaluateSmartRollout({
          userId,
          topic: 'retention.customer',
          rolloutPct: cfg.rolloutPct ?? 100,
          enabled: true,
        });
        if (!rollout.eligible) continue;

        const recentBookings: any[] = await this.bookingModel
          .find({ companyId, customerId: userId, createdAt: { $gte: since30d } })
          .select('total createdAt')
          .lean();

        const tripsLast30Days = recentBookings.length;
        const valueLast30Days = recentBookings.reduce((sum, b) => sum + Number(b.total || 0), 0);
        const lastBookingMs = recentBookings.reduce(
          (max, b) => Math.max(max, new Date(b.createdAt || 0).getTime()),
          0,
        );
        const daysSinceLastActivity = lastBookingMs
          ? Math.max(0, Math.floor((Date.now() - lastBookingMs) / 86_400_000))
          : 15;
        const accountAgeDays = c.createdAt
          ? Math.max(0, Math.floor((Date.now() - new Date(c.createdAt).getTime()) / 86_400_000))
          : 30;

        const r1 = classifyLifecycleSegment({
          audience: 'customer',
          accountAgeDays,
          daysSinceLastActivity,
          tripsLast30Days,
          valueLast30Days,
        });
        segmentCounts[r1.segment] = (segmentCounts[r1.segment] || 0) + 1;

        const triggers = evaluateContextualMicroTriggers({
          userId,
          dayOfWeek: startedAt.getDay(),
          dayOfMonth: startedAt.getDate(),
          localMinutesOfDay,
          priceSensitive: r1.segment === 'at_risk' || r1.segment === 'cooling',
          outboundAirportDaysAgo:
            daysSinceLastActivity >= 3 && daysSinceLastActivity <= 7 ? daysSinceLastActivity : null,
          fareDropOff:
            daysSinceLastActivity >= 2
              ? { destination: 'your usual spot', checksCount: 2, minutesSinceLastCheck: 15 }
              : null,
        });
        if (triggers.length === 0) continue;

        const top = triggers[0];
        const dedupKey = `${top.dedupKey}:${dayKey}`;
        const exists = await this.logModel.exists({
          companyId,
          dedupKey,
          ...(dryRun ? {} : { dryRun: false }),
        });
        if (exists) continue;

        matched += 1;
        const r2 = computeBestSendHour(createEmptyHistogram(), {
          defaultPeakHour: 19,
          quietStart: cfg.quietStart,
          quietEnd: cfg.quietEnd,
        });
        const arm = selectBanditArm(DEFAULT_BANDIT_ARMS);
        const r7 = evaluateBudgetAndMuteGuard({
          ignoredLast7Days: 0,
          dismissedLast7Days: 0,
          appNotificationsMuted: false,
          promoChannelMuted: false,
          requestedIncentiveRs: top.incentiveRs || arm?.incentiveRs || 0,
          weeklyPromoSpentRs: (cfg.weeklyPromoSpentRs || 0) + spentInRun,
          weeklyBudgetCapRs: cfg.weeklyBudgetCapRs || 5000,
          userLtvRs: valueLast30Days,
        });
        const r4 = decideWaterfallChannel({
          eventKey: top.trigger,
          priority: 'promo',
          acknowledged: false,
          appForeground: false,
          socketConnected: false,
          pushEnabled: true,
          promoChannelMuted: false,
          nowMs: Date.now(),
          whatsappOptedIn: false,
          smsAvailable: false,
          ivrAvailable: false,
          fallbackAlreadySent: false,
        });

        let didDispatch = false;
        if (r7.action === 'suppress') {
          suppressed += 1;
        } else if (!dryRun && r4.channel === 'notifee_push') {
          this.events.publish(
            'retention.nudge',
            companyId,
            {
              customerId: userId,
              title: top.title,
              body: top.body,
              summary: top.body,
              deepLink: top.deepLink,
              segment: r1.segment,
              trigger: top.trigger,
              incentiveRs: r7.allowedIncentiveRs,
            },
            dedupKey,
          );
          didDispatch = true;
          dispatched += 1;
          spentInRun += r7.allowedIncentiveRs;
        }

        await this.logModel.create({
          companyId,
          userId,
          audience: 'customer',
          segment: r1.segment,
          rfmScore: r1.rfmScore,
          churnRisk: r1.churnRisk,
          bestHour: r2.bestHour,
          armId: arm?.armId || 'default',
          trigger: top.trigger,
          dedupKey,
          channel: r4.channel,
          action: r7.action,
          incentiveRs: r7.allowedIncentiveRs,
          fatigueScore: r7.fatigueScore,
          title: top.title,
          body: top.body,
          dryRun,
          dispatched: didDispatch,
          outcome: didDispatch ? 'sent' : dryRun ? 'dry_run' : 'suppressed',
        });
      }

      // Process drivers/pilots (R1 -> R5 -> R2 -> R3 -> R7 -> R4)
      for (const d of drivers as any[]) {
        scanned += 1;
        const companyId = String(d.companyId || '');
        const pilotId = String(d._id);
        const rollout = evaluateSmartRollout({
          userId: pilotId,
          topic: 'retention.captain',
          rolloutPct: cfg.rolloutPct ?? 100,
          enabled: true,
        });
        if (!rollout.eligible) continue;

        const recentRides: any[] = await this.rideModel
          .find({ companyId, driverId: pilotId, createdAt: { $gte: since30d } })
          .select('status createdAt fare')
          .lean();

        const tripsLast30Days = recentRides.length;
        const lastRideMs = recentRides.reduce(
          (max, r) => Math.max(max, new Date(r.createdAt || 0).getTime()),
          0,
        );
        const daysSinceLastActivity = lastRideMs
          ? Math.max(0, Math.floor((Date.now() - lastRideMs) / 86_400_000))
          : 10;
        const accountAgeDays = d.createdAt
          ? Math.max(0, Math.floor((Date.now() - new Date(d.createdAt).getTime()) / 86_400_000))
          : 30;
        const valueLast30Days = tripsLast30Days * 220;

        const r1 = classifyLifecycleSegment({
          audience: 'captain',
          accountAgeDays,
          daysSinceLastActivity,
          tripsLast30Days,
          valueLast30Days,
        });
        segmentCounts[r1.segment] = (segmentCounts[r1.segment] || 0) + 1;

        const loops = evaluatePilotRetentionLoops({
          pilotId,
          online: d.availability === 'online' || d.status === 'active',
          inActiveRide: false,
          localMinutesOfDay,
          dailyTargetRs: 1500,
          earnedTodayRs: 1200,
          tripsToday: daysSinceLastActivity === 0 ? 2 : 0,
          idleMinutes: 25,
          zeroCancelStreakDays: 3,
          bestDemandHex: { zone: 'City Center', distanceKm: 2.0, pingMultiplier: 1.3 },
        });
        if (loops.length === 0) continue;

        const top = loops[0];
        const dedupKey = `pilot:${top.loop}:${pilotId}:${dayKey}`;
        const exists = await this.logModel.exists({
          companyId,
          dedupKey,
          ...(dryRun ? {} : { dryRun: false }),
        });
        if (exists) continue;

        matched += 1;
        const r2 = computeBestSendHour(createEmptyHistogram(), {
          defaultPeakHour: 17,
          quietStart: cfg.quietStart,
          quietEnd: cfg.quietEnd,
        });
        const arm = selectBanditArm(DEFAULT_BANDIT_ARMS);
        const r7 = evaluateBudgetAndMuteGuard({
          ignoredLast7Days: 0,
          dismissedLast7Days: 0,
          appNotificationsMuted: false,
          promoChannelMuted: false,
          requestedIncentiveRs: 0,
          weeklyPromoSpentRs: (cfg.weeklyPromoSpentRs || 0) + spentInRun,
          weeklyBudgetCapRs: cfg.weeklyBudgetCapRs || 5000,
          userLtvRs: valueLast30Days,
        });
        const r4 = decideWaterfallChannel({
          eventKey: top.loop,
          priority: 'promo',
          acknowledged: false,
          appForeground: false,
          socketConnected: false,
          pushEnabled: true,
          promoChannelMuted: false,
          nowMs: Date.now(),
          whatsappOptedIn: false,
          smsAvailable: false,
          ivrAvailable: false,
          fallbackAlreadySent: false,
        });

        let didDispatch = false;
        if (r7.action === 'suppress') {
          suppressed += 1;
        } else if (!dryRun && r4.channel === 'notifee_push') {
          this.events.publish(
            'retention.pilot_nudge',
            companyId,
            {
              driverId: pilotId,
              title: top.title,
              body: top.body,
              summary: top.body,
              deepLink: top.deepLink,
              segment: r1.segment,
              trigger: top.loop,
            },
            dedupKey,
          );
          didDispatch = true;
          dispatched += 1;
        }

        await this.logModel.create({
          companyId,
          userId: pilotId,
          audience: 'captain',
          segment: r1.segment,
          rfmScore: r1.rfmScore,
          churnRisk: r1.churnRisk,
          bestHour: r2.bestHour,
          armId: arm?.armId || 'default',
          trigger: top.loop,
          dedupKey,
          channel: r4.channel,
          action: r7.action,
          incentiveRs: r7.allowedIncentiveRs,
          fatigueScore: r7.fatigueScore,
          title: top.title,
          body: top.body,
          dryRun,
          dispatched: didDispatch,
          outcome: didDispatch ? 'sent' : dryRun ? 'dry_run' : 'suppressed',
        });
      }

      const summary = {
        dryRun,
        scanned,
        matched,
        dispatched,
        suppressed,
        spentInRun,
        segmentCounts,
        durationMs: Date.now() - startedAt.getTime(),
      };

      await this.configModel.updateOne(
        { scope: 'global' },
        {
          $set: { lastRunAt: new Date(), lastSummary: summary },
          ...(spentInRun > 0 ? { $inc: { weeklyPromoSpentRs: spentInRun } } : {}),
        },
        { upsert: true },
      );

      return { success: true, summary };
    } finally {
      this.running = false;
    }
  }

  async getOverview() {
    const config = await this.getConfig();
    const since7d = new Date(Date.now() - 7 * 86_400_000);
    const logs: any[] = await this.logModel
      .find({ createdAt: { $gte: since7d } })
      .sort({ createdAt: -1 })
      .limit(500)
      .lean();

    const segments: Record<string, number> = {};
    let sent = 0;
    let delivered = 0;
    let opened = 0;
    let booked = 0;
    let promoCostRs = 0;

    for (const row of logs) {
      segments[row.segment] = (segments[row.segment] || 0) + 1;
      if (row.dispatched || row.outcome === 'sent' || row.outcome === 'opened' || row.outcome === 'booked') {
        sent += 1;
        delivered += 1;
      }
      if (row.outcome === 'opened' || row.outcome === 'booked') opened += 1;
      if (row.outcome === 'booked') booked += 1;
      promoCostRs += Number(row.incentiveRs || 0);
    }

    const funnel = computeFunnelMetrics({
      eligible: logs.length,
      sent,
      delivered,
      opened,
      booked,
      revenueRs: booked * 220,
      promoCostRs,
    });

    return {
      success: true,
      config,
      funnel,
      segments,
      recentLogs: logs.slice(0, 30),
    };
  }

  async listLogs(query: Record<string, any> = {}) {
    const limit = Math.max(1, Math.min(100, Number(query.limit || 50)));
    const filter: any = {};
    if (query.audience) filter.audience = String(query.audience);
    if (query.segment) filter.segment = String(query.segment);
    if (query.action) filter.action = String(query.action);
    const data = await this.logModel
      .find(filter)
      .sort({ createdAt: -1 })
      .limit(limit)
      .lean();
    return { success: true, data };
  }
}
