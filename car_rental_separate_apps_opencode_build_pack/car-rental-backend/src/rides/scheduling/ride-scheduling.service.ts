import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
  Optional,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { AuditLogService } from '../../common/audit/audit-log.service';
import { istDayKey } from '../contracts/ride-money.rules';
import { RIDES_FEATURE_FLAGS } from '../contracts/ride-domain';
import { isRideFeatureEnabled } from '../security/rides-feature-flags';
import {
  findManyLean,
  findOneAndUpdateLean,
  findOneLean,
  normalizeNow,
  updateOneModel,
} from '../rides/ride-store.utils';
import {
  buildRideTransitionSet,
  planRideTransition,
} from '../rides/ride-state';
import { Ride } from '../rides/schemas/ride.schema';
import { RideDispatchService } from '../dispatch/ride-dispatch.service';
import { resolveRideOtpTtlSeconds } from '../trip/ride-otp.rules';
import { RewardsPushService } from '../../delivery/rewards/rewards-push.service';
import { EngagementPushService } from '../engagement/engagement-push.service';
import {
  RiderShiftPlan,
  type RiderShiftPlanDocument,
} from './schemas/rider-shift-plan.schema';
import {
  resolveRideSchedulingConfig,
  shouldSendT10Reminder,
  shouldSendT30Reminder,
} from './ride-scheduling.rules';

/**
 * Scheduled-ride ticker (P1.3): promotes due `scheduled` rides into dispatch
 * at the configured lead time, sends T-30/T-10 customer reminders, and sends
 * shift-window-start reminders to captains. Runs on an unref'd interval;
 * `runTick` is public for tests/ops. No-ops entirely when
 * `RIDES_SCHEDULED_ENABLED` is off.
 */

export const RIDE_SCHEDULED_PROMOTED_AUDIT_ACTION = 'rides.scheduled.promoted';
export const RIDE_SCHEDULED_REMINDER_AUDIT_ACTION = 'rides.scheduled.reminder_sent';

const IST_OFFSET_MS = 330 * 60_000;

function clean(value: unknown): string {
  return String(value ?? '').trim();
}

@Injectable()
export class RideSchedulingService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(RideSchedulingService.name);
  private timer: ReturnType<typeof setInterval> | null = null;
  private running = false;

  constructor(
    @InjectModel(Ride.name) private readonly rides: Model<any>,
    @InjectModel(RiderShiftPlan.name)
    private readonly plans: Model<RiderShiftPlanDocument>,
    @Optional() private readonly dispatch?: RideDispatchService,
    @Optional() private readonly rewardsPush?: RewardsPushService,
    @Optional() private readonly audit?: AuditLogService,
    @Optional() private readonly engagementPush?: EngagementPushService,
  ) {}

  onModuleInit(): void {
    if (this.timer) return;
    const intervalMs = resolveRideSchedulingConfig(process.env).tickIntervalMs;
    this.timer = setInterval(() => {
      void this.runTick(new Date(), process.env).catch((error: any) => {
        this.logger.warn(`scheduled-ride tick failed: ${error?.message ?? error}`);
      });
    }, intervalMs);
    (this.timer as any).unref?.();
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  private async writeAudit(entry: any): Promise<void> {
    if (!this.audit) return;
    try {
      await this.audit.write(entry);
    } catch {
      /* audit best-effort */
    }
  }

  async runTick(
    nowInput?: Date,
    env: NodeJS.ProcessEnv = process.env,
  ): Promise<{ promoted: number; reminded30: number; reminded10: number; shiftReminders: number }> {
    if (this.running) return { promoted: 0, reminded30: 0, reminded10: 0, shiftReminders: 0 };
    if (!isRideFeatureEnabled(RIDES_FEATURE_FLAGS.scheduled, env)) {
      return { promoted: 0, reminded30: 0, reminded10: 0, shiftReminders: 0 };
    }
    this.running = true;
    const now = normalizeNow(nowInput);
    const config = resolveRideSchedulingConfig(env);
    let promoted = 0;
    let reminded30 = 0;
    let reminded10 = 0;
    let shiftReminders = 0;
    try {
      // 1) Promotions: scheduled -> searching_driver at lead time, then dispatch.
      const dueBy = new Date(now.getTime() + config.promoteLeadMinutes * 60_000);
      const dueRows = await findManyLean(
        this.rides,
        { status: 'scheduled', scheduledAt: { $lte: dueBy } },
        undefined,
        { sort: { scheduledAt: 1 }, limit: 100 },
      );
      for (const row of dueRows) {
        try {
          const planned = planRideTransition({
            ride: row,
            to: 'searching_driver',
            actor: { type: 'system', id: 'ride_scheduler' },
            reasonCode: 'SCHEDULED_PROMOTION',
            now,
          });
          const otpTtlSeconds = resolveRideOtpTtlSeconds(env);
          const otpRefresh = new Date(now.getTime() + otpTtlSeconds * 1000);
          const scheduling = {
            ...(row.scheduling && typeof row.scheduling === 'object' ? row.scheduling : {}),
            promotedAt: now.toISOString(),
          };
          const version = Number.isFinite(Number(row.version)) ? Number(row.version) : 0;
          const modified = await updateOneModel(
            this.rides,
            { companyId: String(row.companyId), rideId: String(row.rideId), status: 'scheduled', version },
            {
              $set: buildRideTransitionSet(planned, {
                scheduling,
                pickupOtpExpiresAt: otpRefresh,
                dropOtpExpiresAt: otpRefresh,
              }),
            },
          );
          if (modified === 0) continue;
          promoted += 1;
          const fresh =
            (await findOneLean(this.rides, {
              companyId: String(row.companyId),
              rideId: String(row.rideId),
            })) ?? row;
          await this.writeAudit({
            ...(planned.audit as any),
            actorId: 'ride_scheduler',
            action: RIDE_SCHEDULED_PROMOTED_AUDIT_ACTION,
          });
          if (this.dispatch) {
            await this.dispatch
              .startDispatch({
                ride: fresh,
                companyId: String(row.companyId),
                now,
                env,
                actor: { type: 'system', id: 'ride_scheduler' },
              })
              .catch(() => undefined);
          }
        } catch (error: any) {
          this.logger.warn(`scheduled promotion failed for ${row?.rideId}: ${error?.message ?? error}`);
        }
      }

      // 2) T-30 / T-10 customer reminders (still-scheduled rides only).
      const windowEnd = new Date(now.getTime() + 30 * 60_000);
      const soonRows = await findManyLean(
        this.rides,
        { status: 'scheduled', scheduledAt: { $gt: now, $lte: windowEnd } },
        undefined,
        { sort: { scheduledAt: 1 }, limit: 100 },
      );
      for (const row of soonRows) {
        const scheduledAt: Date =
          row.scheduledAt instanceof Date ? row.scheduledAt : new Date(String(row.scheduledAt ?? ''));
        if (!Number.isFinite(scheduledAt.getTime())) continue;
        const iso = scheduledAt.toISOString();
        const scheduling =
          row.scheduling && typeof row.scheduling === 'object' ? row.scheduling : {};
        const minutesToPickup = Math.round((scheduledAt.getTime() - now.getTime()) / 60_000);
        const sendReminder = async (kind: 'T-30' | 'T-10', stampField: string) => {
          const customerId = clean(row.customerId);
          let sentViaEngagement = false;
          if (kind === 'T-30' && this.engagementPush && customerId) {
            const scheduledTime = scheduledAt.toLocaleTimeString('en-IN', {
              hour: '2-digit',
              minute: '2-digit',
              hour12: false,
              timeZone: 'Asia/Kolkata',
            });
            try {
              const engagement = await this.engagementPush.dispatchEngagement({
                companyId: String(row.companyId),
                subjectType: 'customer',
                subjectId: customerId,
                templateId: 'ride.scheduled_reminder',
                variables: {
                  scheduledTime,
                  rideId: String(row.rideId),
                },
                now,
                env,
              });
              // If the engagement rollout is disabled, keep the legacy T-30
              // reminder so existing scheduling behavior is unchanged.
              sentViaEngagement = engagement.skipped !== 'feature_disabled';
            } catch {
              sentViaEngagement = true;
            }
          }
          if (!sentViaEngagement && this.rewardsPush && customerId) {
            await this.rewardsPush
              .sendToCustomer({
                companyId: String(row.companyId),
                customerId,
                event: 'ride.scheduled_reminder',
                title: kind === 'T-30' ? 'Your ride is in 30 minutes' : 'Your ride is in 10 minutes',
                body: `Pickup scheduled for ${scheduledAt.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'Asia/Kolkata' })} IST.`,
                data: {
                  rideId: String(row.rideId),
                  scheduledAt: iso,
                  minutesToPickup,
                  reminder: kind,
                },
                deepLink: `wheelhouse://ride/active?rideId=${encodeURIComponent(String(row.rideId))}`,
              })
              .catch(() => undefined);
          }
          await findOneAndUpdateLean(
            this.rides,
            { companyId: String(row.companyId), rideId: String(row.rideId), status: 'scheduled' },
            { $set: { [`scheduling.${stampField}`]: now.toISOString() } },
            { new: true },
          ).catch(() => undefined);
          await this.writeAudit({
            companyId: String(row.companyId),
            actorId: 'ride_scheduler',
            action: RIDE_SCHEDULED_REMINDER_AUDIT_ACTION,
            entity: 'rides.ride',
            entityId: String(row.rideId),
            after: { rideId: String(row.rideId), reminder: kind, minutesToPickup },
          });
        };
        if (shouldSendT30Reminder(iso, now.getTime(), Boolean(scheduling.reminder30SentAt))) {
          await sendReminder('T-30', 'reminder30SentAt');
          scheduling.reminder30SentAt = now.toISOString();
          reminded30 += 1;
        }
        if (shouldSendT10Reminder(iso, now.getTime(), Boolean(scheduling.reminder10SentAt))) {
          await sendReminder('T-10', 'reminder10SentAt');
          reminded10 += 1;
        }
      }

      // 3) Shift window-start reminders (within 30 min, once per window/day).
      const plans = await findManyLean(
        this.plans,
        { remindersEnabled: true },
        undefined,
        { limit: 200 },
      ).catch(() => []);
      const shifted = new Date(now.getTime() + IST_OFFSET_MS);
      const todayDow = shifted.getUTCDay();
      const istDayStartMs =
        Date.UTC(shifted.getUTCFullYear(), shifted.getUTCMonth(), shifted.getUTCDate()) - IST_OFFSET_MS;
      for (const plan of plans) {
        const windows: Array<Record<string, any>> = Array.isArray(plan.windows) ? plan.windows : [];
        for (const window of windows) {
          if (Number(window.dayOfWeek) !== todayDow) continue;
          const startHour = Number(window.startHour);
          if (!Number.isInteger(startHour) || startHour < 0 || startHour > 23) continue;
          const windowStart = new Date(istDayStartMs + startHour * 3600_000);
          const deltaMin = (windowStart.getTime() - now.getTime()) / 60_000;
          if (deltaMin <= 0 || deltaMin > 30) continue;
          const key = `${istDayKey(now)}:${todayDow}:${startHour}`;
          if (clean(plan.lastReminderKey) === key) continue;
          if (this.rewardsPush && clean(plan.riderId)) {
            await this.rewardsPush
              .sendToCaptain({
                companyId: String(plan.companyId),
                riderId: String(plan.riderId),
                event: 'shift.window_starting',
                title: 'Your shift window starts soon',
                body: `Planned online window ${String(startHour).padStart(2, '0')}:00–${String(Number(window.endHour) || startHour).padStart(2, '0')}:00 IST starts in ${Math.max(1, Math.round(deltaMin))} minutes.`,
                data: { dayOfWeek: todayDow, startHour, endHour: Number(window.endHour) || startHour },
                deepLink: 'wheelhouse-captain://shift-planner',
              })
              .catch(() => undefined);
          }
          await findOneAndUpdateLean(
            this.plans,
            { companyId: String(plan.companyId), riderId: String(plan.riderId) },
            { $set: { lastReminderKey: key, lastReminderAt: now, updatedAt: now }, $inc: { version: 1 } },
            { new: true },
          ).catch(() => undefined);
          shiftReminders += 1;
          plan.lastReminderKey = key;
          break;
        }
      }
      return { promoted, reminded30, reminded10, shiftReminders };
    } finally {
      this.running = false;
    }
  }
}
