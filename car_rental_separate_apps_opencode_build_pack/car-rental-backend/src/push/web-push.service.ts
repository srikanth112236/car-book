import {
  BadRequestException,
  Injectable,
  Logger,
  OnModuleInit,
  Optional,
  ServiceUnavailableException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import webpush from 'web-push';
import { AuthUser } from '../common/decorators/current-user.decorator';
import { PlatformMessagingService } from '../messaging/platform-messaging.service';
import {
  PushSubscription,
  PushSubscriptionDocument,
} from './schemas/push-subscription.schema';

export type WebPushPayload = {
  title: string;
  body?: string;
  deepLink?: string;
  event?: string;
  tag?: string;
};

@Injectable()
export class WebPushService implements OnModuleInit {
  private readonly logger = new Logger(WebPushService.name);
  private enabled = false;
  private publicKey = '';

  isEnabled(): boolean {
    return this.enabled;
  }

  /** Cheap routing check used before creating a persisted push notification. */
  async hasActiveSubscription(companyId: string, userId: string): Promise<boolean> {
    if (!this.enabled || !companyId || !userId) return false;
    return (
      (await this.subscriptions.countDocuments({
        companyId,
        userId,
        status: 'active',
      })) > 0
    );
  }

  constructor(
    @InjectModel(PushSubscription.name)
    private readonly subscriptions: Model<PushSubscriptionDocument>,
    @Optional() private readonly platform?: PlatformMessagingService,
  ) {}

  onModuleInit() {
    this.apply(
      process.env.WEB_PUSH_VAPID_PUBLIC_KEY || process.env.VAPID_PUBLIC_KEY || '',
      process.env.WEB_PUSH_VAPID_PRIVATE_KEY || process.env.VAPID_PRIVATE_KEY || '',
      process.env.WEB_PUSH_VAPID_SUBJECT ||
        process.env.VAPID_SUBJECT ||
        process.env.WEB_URL ||
        'mailto:no-reply@wheelhouse.local',
    );
    void this.reload();
  }

  /** Reload VAPID keys after a SuperAdmin rotation. */
  async reload(): Promise<void> {
    if (!this.platform) return;
    try {
      const keys = await this.platform.resolveWebPushKeys();
      if (keys.source === 'none') {
        this.enabled = false;
        this.publicKey = '';
        this.logger.warn('Web Push disabled: no VAPID keys configured');
        return;
      }
      this.apply(keys.publicKey, keys.privateKey, keys.subject);
    } catch (error: any) {
      this.logger.warn(`Web Push key reload failed: ${error?.message || error}`);
    }
  }

  private apply(publicKey: string, privateKey: string, subject: string) {
    if (!publicKey || !privateKey) {
      this.logger.log('Web Push disabled: VAPID keys are not configured');
      return;
    }
    try {
      webpush.setVapidDetails(subject, publicKey, privateKey);
      this.publicKey = publicKey;
      this.enabled = true;
      this.logger.log('Web Push enabled');
    } catch (error: any) {
      this.logger.warn(`Web Push disabled: ${error?.message || error}`);
    }
  }

  async configFor(user: AuthUser) {
    const subscribed = this.enabled
      ? (await this.subscriptions.countDocuments({
          companyId: user.companyId,
          userId: user.sub,
          status: 'active',
        })) > 0
      : false;
    return {
      enabled: this.enabled,
      publicKey: this.enabled ? this.publicKey : null,
      subscribed,
    };
  }

  async subscribe(
    user: AuthUser,
    dto: {
      endpoint?: string;
      keys?: { p256dh?: string; auth?: string };
      expirationTime?: number | null;
      userAgent?: string;
    },
  ) {
    if (!this.enabled) {
      throw new ServiceUnavailableException('Web Push is not configured on this server.');
    }
    const endpoint = String(dto?.endpoint || '').trim();
    const p256dh = String(dto?.keys?.p256dh || '').trim();
    const auth = String(dto?.keys?.auth || '').trim();
    if (!/^https:\/\//i.test(endpoint) || endpoint.length > 4000) {
      throw new BadRequestException('A valid HTTPS push endpoint is required.');
    }
    if (!p256dh || !auth || p256dh.length > 500 || auth.length > 200) {
      throw new BadRequestException('Push subscription keys are missing or invalid.');
    }
    const row = await this.subscriptions.findOneAndUpdate(
      { endpoint },
      {
        $set: {
          companyId: user.companyId,
          userId: user.sub,
          keys: { p256dh, auth },
          userAgent: String(dto?.userAgent || '').slice(0, 500) || undefined,
          status: 'active',
          failureCount: 0,
        },
      },
      { upsert: true, new: true, setDefaultsOnInsert: true },
    );
    return { subscribed: true, id: String(row._id) };
  }

  async unsubscribe(user: AuthUser, endpoint: string) {
    const clean = String(endpoint || '').trim();
    if (!clean) throw new BadRequestException('Push endpoint is required.');
    const result = await this.subscriptions.deleteOne({
      endpoint: clean,
      companyId: user.companyId,
      userId: user.sub,
    });
    return { removed: result.deletedCount > 0 };
  }

  /**
   * Server-side worker entry point. Sends to every active subscription for the
   * user and prunes endpoints that the push service has permanently rejected.
   */
  async sendToUser(companyId: string, userId: string, payload: WebPushPayload) {
    if (!this.enabled) {
      return { enabled: false, sent: 0, pruned: 0, failed: 0 };
    }
    if (!payload?.title) throw new BadRequestException('Push title is required.');
    const rows = await this.subscriptions.find({
      companyId,
      userId,
      status: 'active',
    });
    return this.deliverToRows(rows, payload);
  }

  /**
   * Sends to every active staff/admin web-push subscription for a company
   * (used for critical ops alerts such as ride SOS). Best-effort by design.
   */
  async sendToCompany(companyId: string, payload: WebPushPayload) {
    if (!this.enabled) {
      return { enabled: false, sent: 0, pruned: 0, failed: 0 };
    }
    const cleanCompanyId = String(companyId || '').trim();
    if (!cleanCompanyId) {
      return { enabled: true, sent: 0, pruned: 0, failed: 0 };
    }
    if (!payload?.title) throw new BadRequestException('Push title is required.');
    const rows = await this.subscriptions.find({
      companyId: cleanCompanyId,
      status: 'active',
    });
    return this.deliverToRows(rows, payload);
  }

  private async deliverToRows(rows: any[], payload: WebPushPayload) {
    let sent = 0;
    let pruned = 0;
    let failed = 0;
    for (const row of rows) {
      try {
        await webpush.sendNotification(
          {
            endpoint: row.endpoint,
            keys: row.keys,
          },
          JSON.stringify({
            title: String(payload.title).slice(0, 200),
            body: payload.body ? String(payload.body).slice(0, 1000) : '',
            deepLink: payload.deepLink || '/',
            event: payload.event || 'manual',
            tag: payload.tag || 'wheelhouse',
          }),
          { TTL: 3600, urgency: 'normal' },
        );
        row.status = 'active';
        row.failureCount = 0;
        row.lastUsedAt = new Date();
        await row.save();
        sent += 1;
      } catch (error: any) {
        const status = Number(error?.statusCode || error?.status || 0);
        if (status === 404 || status === 410) {
          row.status = 'disabled';
          row.lastFailureAt = new Date();
          await row.save();
          pruned += 1;
          continue;
        }
        failed += 1;
        row.failureCount = (row.failureCount || 0) + 1;
        row.lastFailureAt = new Date();
        if (row.failureCount >= 5) row.status = 'disabled';
        await row.save().catch(() => undefined);
        this.logger.warn(`Web Push delivery failed (${status || 'unknown'}): ${error?.message || error}`);
      }
    }
    return { enabled: true, sent, pruned, failed };
  }

  async sendTest(user: AuthUser) {
    return this.sendToUser(user.companyId, user.sub, {
      title: 'Kwiqdo test notification',
      body: 'Device notifications are connected to this account.',
      deepLink: '/admin/offline-queue',
      event: 'manual',
      tag: 'wheelhouse-test',
    });
  }
}
