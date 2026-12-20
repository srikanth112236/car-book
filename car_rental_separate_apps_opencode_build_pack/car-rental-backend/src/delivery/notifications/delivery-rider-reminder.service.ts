import { Injectable, Logger, Optional } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { AuditLogService } from '../../common/audit/audit-log.service';
import {
  RiderDocumentRecord,
  RiderDocumentRecordDocument,
} from '../riders/schemas/rider-document.schema';
import {
  RiderSubscription,
  RiderSubscriptionDocument,
} from '../riders/schemas/rider-subscription.schema';
import { DeliveryNotificationService } from './delivery-notification.service';
import {
  buildDocumentReminderMessage,
  buildSubscriptionExpiredMessage,
  buildSubscriptionReminderMessage,
  daysUntilExpiry,
  documentReminderNotificationId,
  resolveDocumentReminderThreshold,
  resolveSubscriptionReminderThreshold,
  subscriptionExpiredNotificationId,
  subscriptionReminderNotificationId,
} from './rider-reminder.rules';

const DAY_MS = 24 * 60 * 60 * 1000;

export interface RiderReminderRunOptions {
  now?: Date;
  env?: NodeJS.ProcessEnv;
  limit?: number;
}

export interface RiderReminderRunResult {
  documentsScanned: number;
  documentsDue: number;
  documentNotifications: number;
  documentDuplicates: number;
  subscriptionsScanned: number;
  subscriptionsDue: number;
  subscriptionNotifications: number;
  subscriptionDuplicates: number;
  expiredScanned: number;
  expiredNotifications: number;
  expiredDuplicates: number;
  dispatched: number;
  duplicates: number;
}

interface ReminderCounter {
  scanned: number;
  due: number;
  notifications: number;
  duplicates: number;
}

/**
 * Rider document + subscription reminder job (Chunk 5.10).
 *
 * Scans `riderdocuments` (D-30/D-7/D-1 before expiry) and `ridersubscriptions`
 * (D-3/D-1/D0 before expiry + recent expired notices), dispatching the frozen
 * matrix events `delivery.rider.document_expiring`,
 * `delivery.rider.subscription_expiring` and
 * `delivery.rider.subscription_expired` to `DeliveryNotificationService`.
 * Deterministic notification ids + the persisted `ridernotifications` inbox
 * make repeated runs idempotent: the second run only reports duplicates.
 * Push delivery stays dev-only / fail-closed until Track 8.4; in-app inbox
 * rows are always persisted for affected riders.
 */
@Injectable()
export class DeliveryRiderReminderService {
  private readonly logger = new Logger(DeliveryRiderReminderService.name);

  constructor(
    @InjectModel(RiderDocumentRecord.name)
    private readonly documents: Model<RiderDocumentRecordDocument>,
    @InjectModel(RiderSubscription.name)
    private readonly subscriptions: Model<RiderSubscriptionDocument>,
    private readonly notifications: DeliveryNotificationService,
    @Optional() private readonly audit?: AuditLogService,
  ) {}

  private resolveNow(options: RiderReminderRunOptions): Date {
    return options?.now instanceof Date && Number.isFinite(options.now.getTime())
      ? options.now
      : new Date();
  }

  private resolveLimit(options: RiderReminderRunOptions): number {
    const raw = Number(options?.limit);
    if (!Number.isFinite(raw) || raw <= 0) return 1000;
    return Math.min(5000, Math.max(1, Math.trunc(raw)));
  }

  private async writeAudit(entry: Parameters<AuditLogService['write']>[0]): Promise<void> {
    if (!this.audit) return;
    try {
      await this.audit.write(entry);
    } catch (error: any) {
      this.logger.warn(`rider reminder audit write failed: ${error?.message || error}`);
    }
  }

  async runDocuments(options: RiderReminderRunOptions = {}): Promise<ReminderCounter> {
    const now = this.resolveNow(options);
    const env = options?.env ?? process.env;
    const limit = this.resolveLimit(options);
    const counter: ReminderCounter = { scanned: 0, due: 0, notifications: 0, duplicates: 0 };
    const horizon = new Date(now.getTime() + 31 * DAY_MS);
    let rows: any[] = [];
    try {
      rows =
        (await this.documents
          .find({ expiresAt: { $gte: now, $lte: horizon } })
          .limit(limit)
          .lean()) ?? [];
    } catch (error: any) {
      this.logger.warn(`rider document reminder scan failed: ${error?.message || error}`);
      return counter;
    }
    for (const row of rows) {
      counter.scanned += 1;
      const status = String(row?.status ?? '').toLowerCase();
      if (status === 'rejected' || status === 'expired') continue;
      const expiresAt = row?.expiresAt instanceof Date ? row.expiresAt : new Date(String(row?.expiresAt));
      if (!Number.isFinite(expiresAt.getTime())) continue;
      const days = daysUntilExpiry(expiresAt, now);
      const threshold = resolveDocumentReminderThreshold(days);
      if (threshold === undefined || days === undefined) continue;
      const companyId = String(row?.companyId ?? '').trim();
      const riderId = String(row?.riderId ?? '').trim();
      const documentId = String(row?.documentId ?? '').trim();
      if (!companyId || !riderId || !documentId) continue;
      counter.due += 1;
      const notificationId = documentReminderNotificationId(
        companyId,
        riderId,
        documentId,
        threshold,
      );
      const message = buildDocumentReminderMessage({
        documentType: String(row?.type ?? 'other'),
        expiresAt,
        daysUntilExpiry: days,
        thresholdDays: threshold,
      });
      try {
        const result = await this.notifications.dispatch(
          {
            companyId,
            event: 'delivery.rider.document_expiring',
            notificationId,
            eventSeq: 0,
            title: message.title,
            body: message.body,
            payload: {
              documentId,
              documentType: String(row?.type ?? 'other'),
              expiresAt: expiresAt.toISOString(),
              daysUntilExpiry: days,
              thresholdDays: threshold,
              deepLink: '/rider/documents',
            },
            recipient: { audience: 'rider', riderId },
            data: { documentId, thresholdDays: String(threshold) },
            now,
          },
          { now, env },
        );
        if (result.duplicate) counter.duplicates += 1;
        else counter.notifications += 1;
      } catch (error: any) {
        this.logger.warn(`rider document reminder dispatch failed: ${error?.message || error}`);
      }
    }
    return counter;
  }

  async runSubscriptions(options: RiderReminderRunOptions = {}): Promise<{
    expiring: ReminderCounter;
    expired: ReminderCounter;
  }> {
    const now = this.resolveNow(options);
    const env = options?.env ?? process.env;
    const limit = this.resolveLimit(options);
    const expiring: ReminderCounter = { scanned: 0, due: 0, notifications: 0, duplicates: 0 };
    const expired: ReminderCounter = { scanned: 0, due: 0, notifications: 0, duplicates: 0 };
    let activeRows: any[] = [];
    try {
      activeRows =
        (await this.subscriptions
          .find({
            status: { $in: ['active', 'renewal_due', 'grace'] },
            endsAt: {
              $gte: new Date(now.getTime() - 60 * 60 * 1000),
              $lte: new Date(now.getTime() + 4 * DAY_MS),
            },
          })
          .limit(limit)
          .lean()) ?? [];
    } catch (error: any) {
      this.logger.warn(`rider subscription reminder scan failed: ${error?.message || error}`);
    }
    for (const row of activeRows) {
      expiring.scanned += 1;
      const endsAt = row?.endsAt instanceof Date ? row.endsAt : new Date(String(row?.endsAt));
      if (!Number.isFinite(endsAt.getTime())) continue;
      const days = daysUntilExpiry(endsAt, now);
      const threshold = resolveSubscriptionReminderThreshold(days);
      if (threshold === undefined || days === undefined) continue;
      const companyId = String(row?.companyId ?? '').trim();
      const riderId = String(row?.riderId ?? '').trim();
      const subscriptionId = String(row?.subscriptionId ?? '').trim();
      if (!companyId || !riderId || !subscriptionId) continue;
      expiring.due += 1;
      const notificationId = subscriptionReminderNotificationId(
        companyId,
        riderId,
        subscriptionId,
        threshold,
      );
      const message = buildSubscriptionReminderMessage({
        planCode: String(row?.planCode ?? 'delivery'),
        endsAt,
        daysUntilExpiry: days,
        thresholdDays: threshold,
      });
      try {
        const result = await this.notifications.dispatch(
          {
            companyId,
            event: 'delivery.rider.subscription_expiring',
            notificationId,
            eventSeq: 0,
            title: message.title,
            body: message.body,
            payload: {
              subscriptionId,
              planCode: String(row?.planCode ?? ''),
              endsAt: endsAt.toISOString(),
              daysUntilExpiry: days,
              thresholdDays: threshold,
              deepLink: '/rider/plan',
            },
            recipient: { audience: 'rider', riderId },
            data: { subscriptionId, thresholdDays: String(threshold) },
            now,
          },
          { now, env },
        );
        if (result.duplicate) expiring.duplicates += 1;
        else expiring.notifications += 1;
      } catch (error: any) {
        this.logger.warn(`rider subscription reminder dispatch failed: ${error?.message || error}`);
      }
    }

    let expiredRows: any[] = [];
    try {
      expiredRows =
        (await this.subscriptions
          .find({
            status: 'expired',
            endsAt: {
              $gte: new Date(now.getTime() - 7 * DAY_MS),
              $lte: now,
            },
          })
          .limit(limit)
          .lean()) ?? [];
    } catch (error: any) {
      this.logger.warn(`rider expired subscription scan failed: ${error?.message || error}`);
    }
    for (const row of expiredRows) {
      expired.scanned += 1;
      const companyId = String(row?.companyId ?? '').trim();
      const riderId = String(row?.riderId ?? '').trim();
      const subscriptionId = String(row?.subscriptionId ?? '').trim();
      const endsAt = row?.endsAt instanceof Date ? row.endsAt : new Date(String(row?.endsAt));
      if (!companyId || !riderId || !subscriptionId || !Number.isFinite(endsAt.getTime())) continue;
      expired.due += 1;
      const notificationId = subscriptionExpiredNotificationId(companyId, riderId, subscriptionId);
      const message = buildSubscriptionExpiredMessage({
        planCode: String(row?.planCode ?? 'delivery'),
        endsAt,
      });
      try {
        const result = await this.notifications.dispatch(
          {
            companyId,
            event: 'delivery.rider.subscription_expired',
            notificationId,
            eventSeq: 0,
            title: message.title,
            body: message.body,
            payload: {
              subscriptionId,
              planCode: String(row?.planCode ?? ''),
              endsAt: endsAt.toISOString(),
              deepLink: '/rider/plan',
            },
            recipient: { audience: 'rider', riderId },
            data: { subscriptionId },
            now,
          },
          { now, env },
        );
        if (result.duplicate) expired.duplicates += 1;
        else expired.notifications += 1;
      } catch (error: any) {
        this.logger.warn(`rider expired subscription reminder failed: ${error?.message || error}`);
      }
    }
    return { expiring, expired };
  }

  /** Run both reminder sweeps (scheduler + BullMQ entry point). */
  async run(options: RiderReminderRunOptions = {}): Promise<RiderReminderRunResult> {
    const startedAt = this.resolveNow(options);
    const documents = await this.runDocuments(options);
    const subscriptions = await this.runSubscriptions(options);
    const result: RiderReminderRunResult = {
      documentsScanned: documents.scanned,
      documentsDue: documents.due,
      documentNotifications: documents.notifications,
      documentDuplicates: documents.duplicates,
      subscriptionsScanned: subscriptions.expiring.scanned,
      subscriptionsDue: subscriptions.expiring.due,
      subscriptionNotifications: subscriptions.expiring.notifications,
      subscriptionDuplicates: subscriptions.expiring.duplicates,
      expiredScanned: subscriptions.expired.scanned,
      expiredNotifications: subscriptions.expired.notifications,
      expiredDuplicates: subscriptions.expired.duplicates,
      dispatched:
        documents.notifications +
        subscriptions.expiring.notifications +
        subscriptions.expired.notifications,
      duplicates:
        documents.duplicates +
        subscriptions.expiring.duplicates +
        subscriptions.expired.duplicates,
    };
    await this.writeAudit({
      companyId: 'platform',
      actorId: 'scheduler',
      action: 'delivery.rider.reminders.run',
      entity: 'delivery.rider.reminder',
      entityId: startedAt.toISOString(),
      after: { ...result },
    });
    return result;
  }
}
