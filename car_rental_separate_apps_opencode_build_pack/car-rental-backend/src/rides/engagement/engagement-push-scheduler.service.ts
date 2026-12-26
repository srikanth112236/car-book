import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
  Optional,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { FreeDayCredit } from '../../delivery/rewards/schemas/free-day-credit.schema';
import { Rider } from '../../delivery/riders/schemas/rider.schema';
import { Customer } from '../../crm/schemas/customer.schema';
import {
  engagementIstDayKey,
  engagementIstMinutesOfDay,
  engagementIstMonthKey,
  engagementIstWeekday,
  isEngagementQuietHours,
  resolveEngagementFeatureFlags,
  resolveEngagementRuntimeConfig,
} from './engagement-push.rules';
import { EngagementPushService } from './engagement-push.service';
import {
  EngagementPushLog,
  type EngagementPushLogDocument,
} from './schemas/engagement-push-log.schema';
import { Ride, type RideDocument } from '../rides/schemas/ride.schema';
import { findManyLean, findOneLean, normalizeNow } from '../rides/ride-store.utils';

const IST_OFFSET_MS = 330 * 60_000;
const DAY_MS = 86_400_000;

export interface EngagementSchedulerTickResult {
  attempted: number;
  dispatched: number;
  skipped: number;
  byTemplate: Record<string, number>;
}

interface CompletedRideRow {
  companyId: string;
  customerId: string;
  riderId?: string;
  zoneId?: string;
  vehicleClass?: string;
  pickup?: any;
  drop?: any;
  farePaise?: number;
  savedPaise?: number;
  completedAt: Date;
}

function clean(value: unknown): string {
  return String(value ?? '').trim();
}

function labelForPoint(point: any): string {
  if (!point || typeof point !== 'object') return '';
  return clean(point.label ?? point.addressLabel ?? point.name);
}

function friendlyVehicle(value: unknown): string {
  const raw = clean(value).toLowerCase();
  if (!raw) return '';
  if (raw.includes('bike') || raw.includes('scooty')) return 'Bike';
  if (raw.includes('auto')) return 'Auto';
  if (raw.includes('cab') || raw.includes('suv')) return 'Cab';
  return raw;
}

function ordinalSuffix(value: number): string {
  const n = Math.max(1, Math.trunc(Number(value) || 1));
  const mod100 = n % 100;
  if (mod100 >= 11 && mod100 <= 13) return `${n}th`;
  if (n % 10 === 1) return `${n}st`;
  if (n % 10 === 2) return `${n}nd`;
  if (n % 10 === 3) return `${n}rd`;
  return `${n}th`;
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

function istWeekBounds(now: Date): { start: Date; end: Date } {
  const shifted = new Date(now.getTime() + IST_OFFSET_MS);
  const dow = shifted.getUTCDay(); // 0=Sun..6=Sat
  const daysSinceMonday = (dow + 6) % 7;
  const istDayStart =
    Date.UTC(shifted.getUTCFullYear(), shifted.getUTCMonth(), shifted.getUTCDate()) -
    IST_OFFSET_MS;
  const start = new Date(istDayStart - daysSinceMonday * DAY_MS);
  return { start, end: new Date(start.getTime() + 7 * DAY_MS) };
}

/**
 * Engagement push scheduler (Phase 3).
 *
 * Unref'd interval ticker (injectable `runTick(now, env)` for tests/ops) that
 * evaluates IST time-windowed commute nudges, scheduled-ride reminders,
 * discount reminders, captain kickoff/parcel/slab/milestone/free-day-expiry
 * triggers. All sends route through `EngagementPushService` so limits, quiet
 * hours, opt-outs, mutes, dedupe, inbox and SMS policy stay central.
 */
@Injectable()
export class EngagementPushSchedulerService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(EngagementPushSchedulerService.name);
  private timer: ReturnType<typeof setInterval> | null = null;
  private running = false;

  constructor(
    @InjectModel(Ride.name) private readonly rides: Model<RideDocument>,
    @InjectModel(EngagementPushLog.name)
    private readonly pushLogs: Model<EngagementPushLogDocument>,
    private readonly engagementPush: EngagementPushService,
    @Optional() @InjectModel(Rider.name) private readonly riders?: Model<any>,
    @Optional() @InjectModel(Customer.name) private readonly customers?: Model<any>,
    @Optional()
    @InjectModel(FreeDayCredit.name)
    private readonly freeDayCredits?: Model<any>,
  ) {}

  onModuleInit(): void {
    if (this.timer) return;
    const intervalMs = resolveEngagementRuntimeConfig(process.env).schedulerTickIntervalMs;
    this.timer = setInterval(() => {
      void this.runTick(new Date(), process.env).catch((error: any) => {
        this.logger.warn(`engagement scheduler tick failed: ${error?.message ?? error}`);
      });
    }, intervalMs);
    (this.timer as any).unref?.();
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  private async firstNameFor(
    subjectType: 'customer' | 'captain',
    companyId: string,
    subjectId: string,
  ): Promise<string | undefined> {
    try {
      if (subjectType === 'captain' && this.riders) {
        const rider: any = await findOneLean(this.riders, {
          companyId,
          riderId: subjectId,
        });
        const name = clean(rider?.fullName ?? rider?.name);
        if (name) return name.split(/\s+/)[0];
      }
      if (subjectType === 'customer' && this.customers) {
        const customer: any = await findOneLean(this.customers, {
          companyId,
          _id: subjectId,
        });
        const name = clean(customer?.name);
        if (name) return name.split(/\s+/)[0];
      }
    } catch {
      /* name lookup is best-effort; template has clean fallback */
    }
    return undefined;
  }

  private async completedRideRows(now: Date): Promise<CompletedRideRow[]> {
    let rows: any[] = [];
    try {
      rows = await findManyLean(
        this.rides,
        { status: 'completed' },
        undefined,
        { sort: { completedAt: -1 }, limit: 3000 },
      );
    } catch {
      rows = [];
    }
    const out: CompletedRideRow[] = [];
    for (const row of rows) {
      const companyId = clean(row?.companyId);
      const customerId = clean(row?.customerId);
      const riderId = clean(row?.assignment?.riderId);
      if (!companyId) continue;
      const at =
        row?.completedAt instanceof Date
          ? row.completedAt
          : new Date(String(row?.completedAt ?? row?.updatedAt ?? ''));
      if (!Number.isFinite(at.getTime())) continue;
      if (at.getTime() > now.getTime()) continue;
      const fare = Number(
        row?.fareSnapshot?.totalChargePaise ?? row?.amountPaidPaise ?? row?.amountDuePaise ?? 0,
      );
      out.push({
        companyId,
        customerId,
        ...(riderId ? { riderId } : {}),
        ...(clean(row?.zoneId) ? { zoneId: clean(row?.zoneId) } : {}),
        ...(clean(row?.vehicleClass) ? { vehicleClass: clean(row?.vehicleClass) } : {}),
        ...(row?.pickup ? { pickup: row.pickup } : {}),
        ...(row?.drop ? { drop: row.drop } : {}),
        ...(Number.isFinite(fare) && fare >= 0 ? { farePaise: Math.round(fare) } : {}),
        ...(Number.isFinite(Number(row?.discountAppliedPaise ?? row?.cashbackAppliedPaise)) &&
        Number(row?.discountAppliedPaise ?? row?.cashbackAppliedPaise) > 0
          ? { savedPaise: Math.round(Number(row?.discountAppliedPaise ?? row?.cashbackAppliedPaise)) }
          : {}),
        completedAt: at,
      });
    }
    return out;
  }

  private groupByCustomer(rows: CompletedRideRow[]): Map<string, CompletedRideRow[]> {
    const map = new Map<string, CompletedRideRow[]>();
    for (const row of rows) {
      if (!row.customerId) continue;
      const key = `${row.companyId}|${row.customerId}`;
      const list = map.get(key) ?? [];
      list.push(row);
      map.set(key, list);
    }
    return map;
  }

  private groupByCaptain(rows: CompletedRideRow[]): Map<string, CompletedRideRow[]> {
    const map = new Map<string, CompletedRideRow[]>();
    for (const row of rows) {
      if (!row.riderId) continue;
      const key = `${row.companyId}|${row.riderId}`;
      const list = map.get(key) ?? [];
      list.push(row);
      map.set(key, list);
    }
    return map;
  }

  private mostFrequentLabel(rows: CompletedRideRow[], field: 'drop' | 'pickup'): string {
    const counts = new Map<string, number>();
    for (const row of rows.slice(0, 15)) {
      const label = labelForPoint((row as any)[field]);
      if (!label) continue;
      counts.set(label, (counts.get(label) ?? 0) + 1);
    }
    let best = '';
    let bestCount = 0;
    for (const [label, count] of counts.entries()) {
      if (count > bestCount) {
        best = label;
        bestCount = count;
      }
    }
    return best;
  }

  private inWindow(now: Date, hour: number, minute: number, windowMinutes: number): boolean {
    const current = engagementIstMinutesOfDay(now);
    const target = hour * 60 + minute;
    return current >= target && current < target + windowMinutes;
  }

  async runTick(
    nowInput?: Date,
    env: NodeJS.ProcessEnv = process.env,
  ): Promise<EngagementSchedulerTickResult> {
    const empty: EngagementSchedulerTickResult = {
      attempted: 0,
      dispatched: 0,
      skipped: 0,
      byTemplate: {},
    };
    if (this.running) return empty;
    const flags = resolveEngagementFeatureFlags(env);
    if (!flags.pushesEnabled) return empty;
    this.running = true;
    const now = normalizeNow(nowInput);
    const runtime = resolveEngagementRuntimeConfig(env);
    const result: EngagementSchedulerTickResult = {
      attempted: 0,
      dispatched: 0,
      skipped: 0,
      byTemplate: {},
    };
    const record = async (
      templateId: string,
      input: {
        companyId: string;
        subjectType: 'customer' | 'captain';
        subjectId: string;
        variables?: Record<string, unknown>;
      },
    ) => {
      result.attempted += 1;
      const dispatched = await this.engagementPush.dispatchEngagement({
        companyId: input.companyId,
        subjectType: input.subjectType,
        subjectId: input.subjectId,
        templateId,
        variables: input.variables,
        now,
        env,
      });
      if (dispatched.dispatched) {
        result.dispatched += 1;
        result.byTemplate[templateId] = (result.byTemplate[templateId] ?? 0) + 1;
      } else {
        result.skipped += 1;
      }
      return dispatched;
    };

    try {
      const daytime = !isEngagementQuietHours(now);
      const weekday = engagementIstWeekday(now) >= 1 && engagementIstWeekday(now) <= 5;
      const completed = await this.completedRideRows(now);
      const customers = this.groupByCustomer(completed);
      const captains = this.groupByCaptain(completed);
      if (this.riders) {
        try {
          const riderRows = await findManyLean(this.riders, {}, undefined, { limit: 500 });
          for (const rider of riderRows) {
            const companyId = clean(rider?.companyId);
            const riderId = clean(rider?.riderId);
            if (!companyId || !riderId) continue;
            const key = `${companyId}|${riderId}`;
            if (!captains.has(key)) captains.set(key, []);
          }
        } catch {
          /* captain roster lookup is best-effort */
        }
      }
      const monthBounds = istMonthBounds(now);
      const weekBounds = istWeekBounds(now);
      const dayKey = engagementIstDayKey(now);

      // 1) Customer morning / evening commute nudges (Mon-Fri, IST windows).
      if (weekday && (this.inWindow(now, 8, 15, runtime.schedulerWindowMinutes) || this.inWindow(now, 18, 0, runtime.schedulerWindowMinutes))) {
        const evening = this.inWindow(now, 18, 0, runtime.schedulerWindowMinutes);
        for (const [key, rows] of customers.entries()) {
          if (rows.length < 2) continue;
          const [companyId, customerId] = key.split('|');
          const latest = rows[0];
          const firstName = await this.firstNameFor('customer', companyId, customerId);
          await record(evening ? 'commute.evening' : 'commute.morning', {
            companyId,
            subjectType: 'customer',
            subjectId: customerId,
            variables: {
              ...(firstName ? { firstName } : {}),
              frequentDestination:
                (evening
                  ? this.mostFrequentLabel(rows, 'pickup')
                  : this.mostFrequentLabel(rows, 'drop')) || 'your usual stop',
              vehicleType: friendlyVehicle(latest.vehicleClass) || 'ride',
              nearestEtaMins: 4,
              ...(latest.farePaise !== undefined
                ? { estimatedFare: String(Math.round(latest.farePaise / 100)) }
                : {}),
            },
          });
        }
      }

      // 2) Customer scheduled pickup reminder (30 min before scheduledAt).
      if (daytime) {
        const dueBy = new Date(now.getTime() + 30 * 60_000);
        const scheduledRows = await findManyLean(
          this.rides,
          { status: 'scheduled', scheduledAt: { $gt: now, $lte: dueBy } },
          undefined,
          { sort: { scheduledAt: 1 }, limit: 200 },
        );
        for (const row of scheduledRows) {
          const companyId = clean(row?.companyId);
          const customerId = clean(row?.customerId);
          const at = row?.scheduledAt instanceof Date ? row.scheduledAt : new Date(String(row?.scheduledAt ?? ''));
          if (!companyId || !customerId || !Number.isFinite(at.getTime())) continue;
          const firstName = await this.firstNameFor('customer', companyId, customerId);
          await record('ride.scheduled_reminder', {
            companyId,
            subjectType: 'customer',
            subjectId: customerId,
            variables: {
              ...(firstName ? { firstName } : {}),
              scheduledTime: at.toLocaleTimeString('en-IN', {
                hour: '2-digit',
                minute: '2-digit',
                hour12: false,
                timeZone: 'Asia/Kolkata',
              }),
            },
          });
        }
      }

      // 3) Discount reminder: inactive >= 3 days, next ride ordinal 1/3/5.
      if (daytime) {
        for (const [key, rows] of customers.entries()) {
          const latest = rows[0];
          const inactiveDays = Math.floor((now.getTime() - latest.completedAt.getTime()) / DAY_MS);
          if (inactiveDays < 3) continue;
          const [companyId, customerId] = key.split('|');
          const monthCount = rows.filter(
            (row) =>
              row.completedAt.getTime() >= monthBounds.start.getTime() &&
              row.completedAt.getTime() < monthBounds.end.getTime(),
          ).length;
          const nextOrdinal = monthCount + 1;
          if (![1, 3, 5].includes(nextOrdinal)) continue;
          // Only once per inactive stretch (no daily repeat until the next completed ride).
          let alreadySent = false;
          try {
            const existing = await findOneLean(this.pushLogs, {
              companyId,
              subjectType: 'customer',
              subjectId: customerId,
              templateId: 'discount.reminder',
              status: 'sent',
              sentAt: { $gt: latest.completedAt },
            });
            alreadySent = Boolean(existing);
          } catch {
            alreadySent = false;
          }
          if (alreadySent) continue;
          const firstName = await this.firstNameFor('customer', companyId, customerId);
          await record('discount.reminder', {
            companyId,
            subjectType: 'customer',
            subjectId: customerId,
            variables: {
              ...(firstName ? { firstName } : {}),
              stampNumber: ordinalSuffix(nextOrdinal),
              discountPct: '5',
            },
          });
        }
      }

      // 3b) Pass upsell once after the customer's 3rd completed ride in the month.
      if (daytime) {
        const monthKey = engagementIstMonthKey(now);
        for (const [key, rows] of customers.entries()) {
          const monthRows = rows.filter(
            (row) =>
              row.completedAt.getTime() >= monthBounds.start.getTime() &&
              row.completedAt.getTime() < monthBounds.end.getTime(),
          );
          if (monthRows.length < 3) continue;
          const [companyId, customerId] = key.split('|');
          let alreadySent = false;
          try {
            const existingLogs = await findManyLean(this.pushLogs, {
              companyId,
              subjectType: 'customer',
              subjectId: customerId,
              templateId: 'pass.upsell',
              status: 'sent',
            });
            alreadySent = existingLogs.some((row) => clean(row?.istDate).startsWith(`${monthKey}-`));
          } catch {
            alreadySent = false;
          }
          if (alreadySent) continue;
          const savedPaise = monthRows.reduce((sum, row) => sum + (row.savedPaise ?? 0), 0);
          const firstName = await this.firstNameFor('customer', companyId, customerId);
          await record('pass.upsell', {
            companyId,
            subjectType: 'customer',
            subjectId: customerId,
            variables: {
              ...(firstName ? { firstName } : {}),
              savedThisMonth: String(Math.round(savedPaise / 100)),
            },
          });
        }
      }

      // 4) Captain morning kickoff / afternoon parcels (IST windows).
      if (
        this.inWindow(now, 7, 45, runtime.schedulerWindowMinutes) ||
        this.inWindow(now, 12, 30, runtime.schedulerWindowMinutes)
      ) {
        const parcels = this.inWindow(now, 12, 30, runtime.schedulerWindowMinutes);
        for (const [key, rows] of captains.entries()) {
          const [companyId, riderId] = key.split('|');
          const firstName = await this.firstNameFor('captain', companyId, riderId);
          const zoneCounts = new Map<string, number>();
          for (const row of rows.slice(0, 20)) {
            if (row.zoneId) zoneCounts.set(row.zoneId, (zoneCounts.get(row.zoneId) ?? 0) + 1);
          }
          const zoneName = [...zoneCounts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0];
          await record(parcels ? 'captain.afternoon_parcels' : 'captain.morning_kickoff', {
            companyId,
            subjectType: 'captain',
            subjectId: riderId,
            variables: {
              ...(firstName ? { firstName } : {}),
              ...(zoneName ? { zoneName } : {}),
            },
          });
        }
      }

      // 5) Captain slab nudge after trip #8 or #9 today.
      if (daytime) {
        for (const [key, rows] of captains.entries()) {
          const [companyId, riderId] = key.split('|');
          const todayTrips = rows.filter(
            (row) => engagementIstDayKey(row.completedAt) === dayKey,
          ).length;
          if (todayTrips !== 8 && todayTrips !== 9) continue;
          const firstName = await this.firstNameFor('captain', companyId, riderId);
          await record('captain.slab_nudge', {
            companyId,
            subjectType: 'captain',
            subjectId: riderId,
            variables: {
              ...(firstName ? { firstName } : {}),
              tripsToNextSlab: Math.max(1, 10 - todayTrips),
            },
          });
        }
      }

      // 6) Captain milestone nudge (80% and 1-away for weekly 100 / monthly 400).
      if (daytime) {
        for (const [key, rows] of captains.entries()) {
          const [companyId, riderId] = key.split('|');
          const weekTrips = rows.filter(
            (row) =>
              row.completedAt.getTime() >= weekBounds.start.getTime() &&
              row.completedAt.getTime() < weekBounds.end.getTime(),
          ).length;
          const monthTrips = rows.filter(
            (row) =>
              row.completedAt.getTime() >= monthBounds.start.getTime() &&
              row.completedAt.getTime() < monthBounds.end.getTime(),
          ).length;
          let milestone:
            | { tripsRemaining: number; rewardLabel: string }
            | undefined;
          if (weekTrips === 80 || weekTrips === 99) {
            milestone = {
              tripsRemaining: 100 - weekTrips,
              rewardLabel: '₹200 weekly bonus',
            };
          } else if (monthTrips === 320 || monthTrips === 399) {
            milestone = {
              tripsRemaining: 400 - monthTrips,
              rewardLabel: '1 Commission-Free Day',
            };
          }
          if (!milestone) continue;
          const firstName = await this.firstNameFor('captain', companyId, riderId);
          await record('captain.milestone_nudge', {
            companyId,
            subjectType: 'captain',
            subjectId: riderId,
            variables: {
              ...(firstName ? { firstName } : {}),
              ...milestone,
            },
          });
        }
      }

      // 7) Captain free-day credit expiry reminder (7 days before expiry).
      if (daytime && this.freeDayCredits) {
        const dueBy = new Date(now.getTime() + 7 * DAY_MS);
        for (const [key, rows] of captains.entries()) {
          const [companyId, riderId] = key.split('|');
          let expiring = 0;
          try {
            const credits = await findManyLean(this.freeDayCredits, {
              companyId,
              riderId,
              status: 'available',
              expiresAt: { $gt: now, $lte: dueBy },
            });
            expiring = credits.length;
          } catch {
            expiring = 0;
          }
          if (expiring <= 0) continue;
          const firstName = await this.firstNameFor('captain', companyId, riderId);
          await record('captain.free_day_expiry', {
            companyId,
            subjectType: 'captain',
            subjectId: riderId,
            variables: {
              ...(firstName ? { firstName } : {}),
              creditsExpiringSoon: expiring,
            },
          });
        }
      }
      return result;
    } finally {
      this.running = false;
    }
  }
}
