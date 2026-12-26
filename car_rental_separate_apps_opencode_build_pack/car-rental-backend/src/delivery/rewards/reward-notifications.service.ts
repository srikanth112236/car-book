import { Injectable, Logger, Optional } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { DeliveryMetricsService } from '../observability/delivery-metrics.service';
import { RewardsPushService } from './rewards-push.service';
import {
  RewardNotificationLog,
  type RewardNotificationLogDocument,
} from './schemas/reward-notification-log.schema';

export interface RewardNotificationInput {
  companyId: string;
  audience: 'captain' | 'customer';
  subjectId: string;
  eventType: string;
  dedupeKey: string;
  event?: string;
  title: string;
  body?: string;
  deepLink?: string;
  data?: Record<string, any>;
  now?: Date;
}

export interface RewardNotificationResult {
  sent: boolean;
  deduped: boolean;
  devices: number;
  skipped?: string;
}

function clean(value: unknown): string {
  return String(value ?? '').trim();
}

function isDuplicateKey(error: any): boolean {
  return error?.code === 11000 || Boolean(error?.keyPattern);
}

/**
 * Deduped rewards push dispatcher (progress nudges + expiry reminders).
 * Claims a unique dedupe row before sending; replay/reconciler sweeps never
 * duplicate a nudge or reminder for the same rule/period/threshold or credit.
 */
@Injectable()
export class RewardNotificationsService {
  private readonly logger = new Logger(RewardNotificationsService.name);

  constructor(
    @InjectModel(RewardNotificationLog.name)
    private readonly logs: Model<RewardNotificationLogDocument>,
    @Optional() private readonly push?: RewardsPushService,
    @Optional() private readonly metrics?: DeliveryMetricsService,
  ) {}

  async sendOnce(input: RewardNotificationInput): Promise<RewardNotificationResult> {
    const companyId = clean(input?.companyId);
    const subjectId = clean(input?.subjectId);
    const eventType = clean(input?.eventType);
    const dedupeKey = clean(input?.dedupeKey);
    if (!companyId || !subjectId || !eventType || !dedupeKey || !this.push) {
      return { sent: false, deduped: false, devices: 0, skipped: 'invalid_or_unavailable' };
    }
    const audience = input.audience === 'customer' ? 'customer' : 'captain';
    const now = input.now instanceof Date && Number.isFinite(input.now.getTime()) ? input.now : new Date();
    const notificationId = `${eventType}:${dedupeKey}`.slice(0, 160);
    const filter = { companyId, audience, subjectId, eventType, dedupeKey };
    try {
      await this.logs.create({
        ...filter,
        notificationId,
        status: 'pending',
        deviceCount: 0,
        sentAt: now,
        metadata: input.data ?? {},
        createdAt: now,
        updatedAt: now,
      } as any);
    } catch (error) {
      if (isDuplicateKey(error)) {
        this.metrics?.inc('rewards_notifications_total', {
          audience,
          eventType,
          result: 'deduped',
        });
        return { sent: false, deduped: true, devices: 0 };
      }
      this.logger.warn(`reward notification claim failed: ${(error as any)?.message || error}`);
      return { sent: false, deduped: false, devices: 0, skipped: 'claim_failed' };
    }
    try {
      const event = clean(input.event) || eventType;
      const payload = {
        companyId,
        event,
        notificationId,
        title: input.title,
        ...(input.body ? { body: input.body } : {}),
        ...(input.data ? { data: input.data } : {}),
      };
      const result =
        audience === 'captain'
          ? await this.push.sendToCaptain({
              ...payload,
              riderId: subjectId,
              deepLink: input.deepLink ?? 'wheelhouse-captain://rewards',
            })
          : await this.push.sendToCustomer({
              ...payload,
              customerId: subjectId,
              deepLink: input.deepLink ?? 'wheelhouse://rewards',
            });
      const sent = Number(result?.sent ?? 0) > 0;
      const skipped = result?.skipped;
      const status = sent ? 'sent' : skipped === 'no_active_device' ? 'skipped' : 'failed';
      await this.logs
        .updateOne(filter, {
          $set: {
            status,
            deviceCount: Math.max(0, Math.floor(Number(result?.devices) || 0)),
            sentAt: now,
            updatedAt: now,
          },
        })
        .catch(() => undefined);
      if (!sent && skipped !== 'no_active_device') {
        // Allow retry on provider failures by releasing the dedupe claim.
        try {
          const model: any = this.logs as any;
          if (typeof model.deleteOne === 'function') await model.deleteOne(filter);
        } catch {
          /* best-effort retry unlock */
        }
      }
      this.metrics?.inc('rewards_notifications_total', {
        audience,
        eventType,
        result: sent ? 'sent' : status,
      });
      return {
        sent,
        deduped: false,
        devices: Math.max(0, Math.floor(Number(result?.devices) || 0)),
        ...(skipped ? { skipped: String(skipped) } : {}),
      };
    } catch (error: any) {
      this.logger.warn(`reward notification send failed: ${error?.message || error}`);
      await this.logs
        .updateOne(filter, { $set: { status: 'failed', updatedAt: now } })
        .catch(() => undefined);
      return { sent: false, deduped: false, devices: 0, skipped: 'send_failed' };
    }
  }
}
