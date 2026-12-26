import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
  Optional,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { NotificationDispatchService } from '../../push/notification-dispatch.service';
import { dispatchNotificationBestEffort } from '../../push/notification-dispatch.helper';
import { CustomerDiscountUsage, type CustomerDiscountUsageDocument } from '../../delivery/rewards/schemas/customer-discount-usage.schema';
import { RiderAvailability, type RiderAvailabilityDocument } from '../../delivery/riders/schemas/rider-availability.schema';
import { CustomerPass, type CustomerPassDocument } from '../pass/schemas/customer-pass.schema';
import { Ride, type RideDocument } from '../rides/schemas/ride.schema';
import { findManyLean, findOneLean, normalizeNow } from '../rides/ride-store.utils';
import {
  engagementIstDayKey,
  engagementIstMinutesOfDay,
  engagementIstMonthKey,
  engagementIstWeekday,
  isEngagementQuietHours,
  resolveEngagementFeatureFlags,
  resolveEngagementRuntimeConfig,
} from './engagement-push.rules';

const DAY_MS = 86_400_000;
const IST_OFFSET_MS = 330 * 60_000;

export interface DailyNotificationPolicy {
  enabled: boolean;
  tickIntervalMs: number;
  windowMinutes: number;
}

export interface DailyNotificationTickResult {
  attempted: number;
  dispatched: number;
  skipped: number;
  byEvent: Record<string, number>;
}

function clean(value: unknown): string {
  return String(value ?? '').trim();
}

function parseBoolFlag(value: unknown, fallback: boolean): boolean {
  if (typeof value === 'boolean') return value;
  const text = String(value ?? '').trim().toLowerCase();
  if (!text) return fallback;
  return ['1', 'true', 'yes', 'on'].includes(text);
}

function asDate(value: unknown): Date | null {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(String(value));
  return Number.isFinite(date.getTime()) ? date : null;
}

/**
 * Phase 5 daily & playful notification cadence policy. Falls back to the
 * engagement push master flag when the dedicated daily flag is unset so
 * existing local/production config keeps one obvious kill switch.
 */
export function resolveDailyNotificationPolicy(
  env: NodeJS.ProcessEnv = process.env,
): DailyNotificationPolicy {
  const raw = env?.NOTIFICATION_DAILY_PUSHES_ENABLED;
  const fallback = resolveEngagementFeatureFlags(env).pushesEnabled;
  const enabled = parseBoolFlag(raw, fallback);
  const runtime = resolveEngagementRuntimeConfig(env);
  return {
    enabled,
    tickIntervalMs: runtime.schedulerTickIntervalMs,
    windowMinutes: runtime.schedulerWindowMinutes,
  };
}

function istMonthBounds(now: Date): { start: Date; end: Date } {
  const shifted = new Date(now.getTime() + IST_OFFSET_MS);
  const start = new Date(
    Date.UTC(shifted.getUTCFullYear(), shifted.getUTCMonth(), 1) - IST_OFFSET_MS,
  );
  const end = new Date(
    Date.UTC(shifted.getUTCFullYear(), shifted.getUTCMonth() + 1, 1) - IST_OFFSET_MS,
  );
  return { start, end };
}

function istWeekStart(now: Date): Date {
  const shifted = new Date(now.getTime() + IST_OFFSET_MS);
  const dow = shifted.getUTCDay();
  const daysSinceMonday = (dow + 6) % 7;
  const dayStart =
    Date.UTC(shifted.getUTCFullYear(), shifted.getUTCMonth(), shifted.getUTCDate()) -
    IST_OFFSET_MS;
  return new Date(dayStart - daysSinceMonday * DAY_MS);
}

interface CustomerCadenceEntry {
  companyId: string;
  customerId: string;
  rides: Array<{ at: Date; savedPaise: number; riderId?: string }>;
}

interface CaptainCadenceEntry {
  companyId: string;
  riderId: string;
  rides: Array<{ at: Date; farePaise: number; zoneId?: string }>;
  lastZone?: string;
  lastAt?: Date;
}

/**
 * Phase 5 daily & playful notification scheduler.
 *
 * Complements the engagement template scheduler (`EngagementPushSchedulerService`)
 * with catalog events that are cadence-driven rather than transactional:
 * payment pending reminders, expiring passes/discounts, streak-at-risk,
 * favourite-captain nearby, weekly recaps (customer + captain) and busy-zone
 * nudges. Every dispatch goes through the unified `NotificationDispatchService`
 * (catalog copy/deep links, preferences/topic/quiet-hours policy, inbox row,
 * FCM v1 push and delivery log; deterministic dedupe keys make ticks replay-safe).
 */
@Injectable()
export class NotificationDailySchedulerService
  implements OnModuleInit, OnModuleDestroy
{
  private readonly logger = new Logger(NotificationDailySchedulerService.name);
  private timer: ReturnType<typeof setInterval> | null = null;
  private running = false;

  constructor(
    @InjectModel(Ride.name) private readonly rides: Model<RideDocument>,
    @Optional() @InjectModel(CustomerPass.name)
    private readonly passes?: Model<CustomerPassDocument>,
    @Optional() @InjectModel(CustomerDiscountUsage.name)
    private readonly discountUsages?: Model<CustomerDiscountUsageDocument>,
    @Optional() @InjectModel(RiderAvailability.name)
    private readonly availabilities?: Model<RiderAvailabilityDocument>,
    @Optional() private readonly notifications?: NotificationDispatchService,
  ) {}

  onModuleInit(): void {
    if (this.timer) return;
    const policy = resolveDailyNotificationPolicy(process.env);
    if (!policy.enabled) return;
    this.timer = setInterval(() => {
      void this.runTick(new Date(), process.env).catch((error: any) => {
        this.logger.warn(`daily notification tick failed: ${error?.message ?? error}`);
      });
    }, policy.tickIntervalMs);
    (this.timer as any).unref?.();
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  private inWindow(now: Date, hour: number, minute: number, windowMinutes: number): boolean {
    const current = engagementIstMinutesOfDay(now);
    const target = hour * 60 + minute;
    const window = Math.max(1, Math.trunc(Number(windowMinutes) || 5));
    return current >= target && current < target + window;
  }

  private inDayHours(now: Date, startHour: number, endHour: number): boolean {
    const current = engagementIstMinutesOfDay(now);
    return current >= startHour * 60 && current < endHour * 60;
  }

  async runTick(
    nowInput?: Date,
    env: NodeJS.ProcessEnv = process.env,
  ): Promise<DailyNotificationTickResult> {
    const empty: DailyNotificationTickResult = {
      attempted: 0,
      dispatched: 0,
      skipped: 0,
      byEvent: {},
    };
    if (this.running) return empty;
    const policy = resolveDailyNotificationPolicy(env);
    if (!policy.enabled || !this.notifications) return empty;
    const now = normalizeNow(nowInput);
    const quiet = isEngagementQuietHours(now);
    this.running = true;
    const result: DailyNotificationTickResult = {
      attempted: 0,
      dispatched: 0,
      skipped: 0,
      byEvent: {},
    };
    const windowMinutes = policy.windowMinutes;

    const record = async (
      event: string,
      input: {
        companyId: string;
        audience: 'customer' | 'captain';
        principalId: string;
        data?: Record<string, any>;
        dedupeKey: string;
      },
    ): Promise<void> => {
      if (!input.companyId || !input.principalId) return;
      result.attempted += 1;
      const dispatched = await dispatchNotificationBestEffort(this.notifications, {
        companyId: input.companyId,
        audience: input.audience,
        principalId: input.principalId,
        event,
        data: input.data ?? {},
        dedupeKey: input.dedupeKey,
        now,
        env,
      });
      if (dispatched?.ok) {
        const shaped =
          typeof dispatched.inboxCreated === 'boolean' || dispatched.push !== undefined;
        const newlyDelivered =
          !shaped ||
          dispatched.inboxCreated === true ||
          Number(dispatched.push?.sent ?? 0) > 0;
        if (newlyDelivered) {
          result.dispatched += 1;
          result.byEvent[event] = (result.byEvent[event] ?? 0) + 1;
        } else {
          // Deduped replay (existing inbox row + no fresh push) is a skip.
          result.skipped += 1;
        }
      } else {
        result.skipped += 1;
      }
    };

    try {
      const dayKey = engagementIstDayKey(now);
      const yesterdayKey = engagementIstDayKey(new Date(now.getTime() - DAY_MS));
      const monthKey = engagementIstMonthKey(now);
      const monthBounds = istMonthBounds(now);
      const weekStart = istWeekStart(now);
      const prevWeekStart = new Date(weekStart.getTime() - 7 * DAY_MS);
      const prevWeekKey = engagementIstDayKey(prevWeekStart);
      const weekday = engagementIstWeekday(now);

      const completedRows = await findManyLean(
        this.rides,
        { status: 'completed' },
        undefined,
        { sort: { completedAt: -1 }, limit: 3000 },
      );
      const customers = new Map<string, CustomerCadenceEntry>();
      const captains = new Map<string, CaptainCadenceEntry>();

      for (const row of completedRows) {
        const companyId = clean((row as any).companyId);
        const at =
          asDate((row as any).completedAt) ??
          asDate((row as any).updatedAt) ??
          asDate((row as any).createdAt);
        if (!companyId || !at || at.getTime() > now.getTime()) continue;
        const customerId = clean((row as any).customerId);
        const riderId = clean((row as any).assignment?.riderId);
        const savedPaise = Math.max(
          0,
          Math.trunc(
            Number((row as any).discountAppliedPaise ?? (row as any).cashbackAppliedPaise ?? 0) || 0,
          ),
        );
        const farePaise = Math.max(
          0,
          Math.trunc(
            Number(
              (row as any).fareSnapshot?.totalChargePaise ??
                (row as any).amountPaidPaise ??
                (row as any).amountDuePaise ??
                0,
            ) || 0,
          ),
        );
        const zoneId = clean((row as any).zoneId);

        if (customerId) {
          const key = `${companyId}|${customerId}`;
          const entry =
            customers.get(key) ?? { companyId, customerId, rides: [] };
          entry.rides.push({ at, savedPaise, ...(riderId ? { riderId } : {}) });
          customers.set(key, entry);
        }
        if (riderId) {
          const key = `${companyId}|${riderId}`;
          const entry =
            captains.get(key) ?? { companyId, riderId, rides: [] };
          entry.rides.push({ at, farePaise, ...(zoneId ? { zoneId } : {}) });
          if (!entry.lastAt || at.getTime() >= entry.lastAt.getTime()) {
            entry.lastAt = at;
            if (zoneId) entry.lastZone = zoneId;
          }
          captains.set(key, entry);
        }
      }

      // 1) Payment pending reminders (idle >= 10 min; bounded 30-min slots).
      const pendingRows = await findManyLean(
        this.rides,
        { status: 'payment_pending' },
        undefined,
        { limit: 200 },
      );
      for (const row of pendingRows as any[]) {
        const companyId = clean(row.companyId);
        const rideId = clean(row.rideId);
        const customerId = clean(row.customerId);
        if (!companyId || !rideId || !customerId) continue;
        const pendingAt =
          asDate(row.paymentPendingAt) ?? asDate(row.updatedAt) ?? asDate(row.createdAt);
        if (!pendingAt) continue;
        const idleMinutes = Math.floor((now.getTime() - pendingAt.getTime()) / 60_000);
        if (idleMinutes < 10) continue;
        const slotNumber = Math.min(3, Math.floor((idleMinutes - 10) / 30) + 1);
        await record('payment.pending_reminder', {
          companyId,
          audience: 'customer',
          principalId: customerId,
          data: { rideId, slot: slotNumber },
          dedupeKey: `payment:${rideId}:pending_reminder:${slotNumber}`,
        });
      }

      // 2) Pass expiring within 3 days (morning expiry digest window, 10:00 IST).
      if (this.passes && !quiet && this.inWindow(now, 10, 0, windowMinutes)) {
        const dueBy = new Date(now.getTime() + 3 * DAY_MS);
        const passRows = await findManyLean(
          this.passes,
          { isActive: true, periodEnd: { $gt: now, $lte: dueBy } },
          undefined,
          { limit: 200 },
        );
        for (const pass of passRows as any[]) {
          const companyId = clean(pass.companyId);
          const customerId = clean(pass.customerId);
          const passId = clean(pass.passId);
          const periodEnd = asDate(pass.periodEnd);
          if (!companyId || !customerId || !passId || !periodEnd) continue;
          const daysLeft = Math.max(
            1,
            Math.ceil((periodEnd.getTime() - now.getTime()) / DAY_MS),
          );
          if (daysLeft > 3) continue;
          await record('pass.expiring', {
            companyId,
            audience: 'customer',
            principalId: customerId,
            data: { passId, daysLeft, periodEnd: periodEnd.toISOString() },
            dedupeKey: `pass:${passId}:expiring:${daysLeft}d`,
          });
        }
      }

      // 3) Instant ride discount allowance expiring with the IST month (10:00 IST digest).
      if (this.discountUsages && !quiet && this.inWindow(now, 10, 0, windowMinutes)) {
        const daysLeft = Math.max(
          0,
          Math.ceil((monthBounds.end.getTime() - now.getTime()) / DAY_MS),
        );
        if (daysLeft >= 1 && daysLeft <= 3) {
          const usageRows = await findManyLean(
            this.discountUsages,
            { monthKey },
            undefined,
            { limit: 500 },
          );
          for (const usage of usageRows as any[]) {
            const companyId = clean(usage.companyId);
            const customerId = clean(usage.customerId);
            if (!companyId || !customerId) continue;
            const entries = Array.isArray(usage.entries) ? usage.entries : [];
            const activeEntries = entries.filter(
              (entry: any) => entry?.status === 'reserved' || entry?.status === 'applied',
            );
            const latest = activeEntries[activeEntries.length - 1];
            const couponId = clean(latest?.discountId);
            if (!couponId) continue;
            const validUntil = monthBounds.end.toISOString();
            await record('discount.expiring', {
              companyId,
              audience: 'customer',
              principalId: customerId,
              data: { couponId, validUntil, daysLeft },
              dedupeKey: `discount:${couponId}:expiring:${validUntil}`,
            });
          }
        }
      }

      // 4) Streak at risk (evening nudge: rode yesterday, none today).
      if (!quiet && this.inWindow(now, 18, 0, windowMinutes)) {
        for (const entry of customers.values()) {
          const rodeToday = entry.rides.some(
            (ride) => engagementIstDayKey(ride.at) === dayKey,
          );
          const rodeYesterday = entry.rides.some(
            (ride) => engagementIstDayKey(ride.at) === yesterdayKey,
          );
          if (rodeToday || !rodeYesterday) continue;
          await record('streak.at_risk', {
            companyId: entry.companyId,
            audience: 'customer',
            principalId: entry.customerId,
            data: { istDate: dayKey },
            dedupeKey: `streak:${dayKey}:at_risk`,
          });
        }
      }

      // 5) Favourite captain nearby (online/idle favourite, no ride today).
      if (this.availabilities && !quiet && this.inDayHours(now, 9, 20)) {
        for (const entry of customers.values()) {
          if (entry.rides.some((ride) => engagementIstDayKey(ride.at) === dayKey)) continue;
          const counts = new Map<string, number>();
          for (const ride of entry.rides) {
            if (ride.riderId) counts.set(ride.riderId, (counts.get(ride.riderId) ?? 0) + 1);
          }
          const favorite = [...counts.entries()]
            .filter(([, count]) => count >= 2)
            .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0];
          if (!favorite) continue;
          const captainId = favorite[0];
          const availability = await findOneLean(this.availabilities, {
            companyId: entry.companyId,
            riderId: captainId,
          });
          if (
            !availability ||
            clean(availability.status).toUpperCase() !== 'ONLINE' ||
            availability.activeJobId ||
            availability.stale === true
          ) {
            continue;
          }
          await record('favorite_captain.nearby', {
            companyId: entry.companyId,
            audience: 'customer',
            principalId: entry.customerId,
            data: { captainId, istDate: dayKey },
            dedupeKey: `favorite_captain:${captainId}:${dayKey}`,
          });
        }
      }

      // 6) Weekly recaps (Monday morning IST, previous Monday-Sunday).
      if (!quiet && weekday === 1 && this.inWindow(now, 9, 0, windowMinutes)) {
        for (const entry of customers.values()) {
          const weekly = entry.rides.filter(
            (ride) =>
              ride.at.getTime() >= prevWeekStart.getTime() &&
              ride.at.getTime() < weekStart.getTime(),
          );
          if (weekly.length === 0) continue;
          const savedPaise = weekly.reduce((sum, ride) => sum + ride.savedPaise, 0);
          await record('rewards.weekly_recap', {
            companyId: entry.companyId,
            audience: 'customer',
            principalId: entry.customerId,
            data: { istWeek: prevWeekKey, trips: weekly.length, savedPaise },
            dedupeKey: `rewards:weekly_recap:${prevWeekKey}`,
          });
        }
        for (const entry of captains.values()) {
          const weekly = entry.rides.filter(
            (ride) =>
              ride.at.getTime() >= prevWeekStart.getTime() &&
              ride.at.getTime() < weekStart.getTime(),
          );
          if (weekly.length === 0) continue;
          const earningsPaise = weekly.reduce((sum, ride) => sum + ride.farePaise, 0);
          await record('captain.weekly_recap', {
            companyId: entry.companyId,
            audience: 'captain',
            principalId: entry.riderId,
            data: { istWeek: prevWeekKey, trips: weekly.length, earningsPaise },
            dedupeKey: `captain:weekly_recap:${prevWeekKey}`,
          });
        }
      }

      // 7) Busy-zone captain nudge (recent searching rides in the captain's zone).
      if (!quiet && this.inDayHours(now, 7, 22)) {
        const recentSince = new Date(now.getTime() - 15 * 60_000);
        const searching = await findManyLean(
          this.rides,
          { status: 'searching_driver', createdAt: { $gte: recentSince } },
          undefined,
          { limit: 500 },
        );
        const zoneDemand = new Map<string, number>();
        for (const row of searching as any[]) {
          const zoneId = clean(row.zoneId);
          if (zoneId) zoneDemand.set(zoneId, (zoneDemand.get(zoneId) ?? 0) + 1);
        }
        if (zoneDemand.size > 0) {
          const activeRides = await findManyLean(
            this.rides,
            {
              status: {
                $in: [
                  'driver_assigned',
                  'en_route_pickup',
                  'arrived_pickup',
                  'in_progress',
                  'arrived_drop',
                  'payment_pending',
                ],
              },
            },
            undefined,
            { limit: 500 },
          );
          const busyRiders = new Set(
            (activeRides as any[])
              .map((ride) => clean(ride.assignment?.riderId))
              .filter(Boolean),
          );
          for (const entry of captains.values()) {
            if (busyRiders.has(entry.riderId)) continue;
            const zoneId = entry.lastZone ?? '';
            if (!zoneId || !(zoneDemand.get(zoneId) ?? 0)) continue;
            if (this.availabilities) {
              const availability = await findOneLean(this.availabilities, {
                companyId: entry.companyId,
                riderId: entry.riderId,
              });
              const presenceStatus = clean(availability?.status).toUpperCase();
              // Only nudge captains who are not already live on the platform.
              if (
                presenceStatus === 'ONLINE' ||
                presenceStatus === 'IDLE' ||
                presenceStatus === 'BUSY'
              ) {
                continue;
              }
            }
            await record('captain.zone_busy', {
              companyId: entry.companyId,
              audience: 'captain',
              principalId: entry.riderId,
              data: { istDate: dayKey, zoneId },
              dedupeKey: `captain:zone_busy:${dayKey}`,
            });
          }
        }
      }

      return result;
    } finally {
      this.running = false;
    }
  }
}
