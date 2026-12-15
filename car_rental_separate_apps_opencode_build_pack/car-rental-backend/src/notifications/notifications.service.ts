import {
  BadRequestException,
  Injectable,
  Logger,
  OnModuleInit,
  Optional,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, isValidObjectId } from 'mongoose';
import { AppNotification, NotificationDocument } from './schemas/notification.schema';
import { DomainEvent, EventsService } from '../events/events.service';
import {
  ChannelProvider,
  EmailProvider,
  InAppProvider,
  PushProvider,
  SmsProvider,
  WhatsappProvider,
} from './channels/channel.providers';
import { RealtimeGateway } from './realtime.gateway';
import { AuthUser } from '../common/decorators/current-user.decorator';
import { applyBranchFence, assertBranchAccess } from '../common/utils/scope.util';
import { QueueService } from '../common/queue/queue.service';
import { Driver, DriverDocument } from '../fleet/schemas/driver.schema';
import { Customer, CustomerDocument } from '../crm/schemas/customer.schema';
import { User, UserDocument } from '../users/schemas/user.schema';
import {
  NOTIFICATION_EVENTS,
  isIgnoredNotificationEvent,
  isNotificationEventKey,
  notificationBodyFor,
  notificationDeepLinkFor,
  notificationEventFor,
  type NotificationAudience,
  type NotificationEventDefinition,
} from './notification-events';
import { NotificationTemplateService } from './notification-template.service';
import { allowsChannelByPreferences } from './notification-preferences';
import { WebPushService } from '../push/web-push.service';

export interface NotifyInput {
  event: string;
  channel?: string;
  userId?: string;
  customerId?: string;
  to?: string;
  branchId?: string;
  title: string;
  body?: string;
  htmlBody?: string;
  dltTemplateId?: string;
  whatsappTemplateName?: string;
  whatsappLanguage?: string;
  data?: Record<string, any>;
  idempotencyKey?: string;
  /** Trusted scheduler fan-out. Never accepted from an HTTP request body. */
  internal?: boolean;
}

interface RoutedTarget {
  key: string;
  kind: 'user' | 'customer' | 'company';
  userId?: string;
  customerId?: string;
}

/**
 * Notification delivery with retries.
 * In-memory queue with the same interface a BullMQ queue would expose,
 * so Redis+BullMQ can replace it without touching callers.
 */
@Injectable()
export class NotificationsService implements OnModuleInit {
  private readonly logger = new Logger(NotificationsService.name);
  private providers = new Map<string, ChannelProvider>();
  private memoryQueue: string[] = [];
  private draining = false;
  private readonly MAX_ATTEMPTS = 5;

  constructor(
    @InjectModel(AppNotification.name) private model: Model<NotificationDocument>,
    private events: EventsService,
    private inApp: InAppProvider,
    private email: EmailProvider,
    private sms: SmsProvider,
    private whatsapp: WhatsappProvider,
    private push: PushProvider,
    private realtime: RealtimeGateway,
    private queueService: QueueService,
    @InjectModel(Driver.name) private readonly drivers: Model<DriverDocument>,
    @InjectModel(Customer.name) private readonly customers: Model<CustomerDocument>,
    @InjectModel(User.name) private readonly users: Model<UserDocument>,
    private readonly templateService: NotificationTemplateService,
    @Optional() private readonly webPush?: WebPushService,
  ) {}

  onModuleInit() {
    for (const p of [this.inApp, this.email, this.sms, this.whatsapp, this.push]) {
      this.providers.set(p.channel, p);
    }
    // domain events -> in-app notifications + realtime push
    this.events.subscribe('*', (e: DomainEvent) => this.fromEvent(e));
    // Access changes revoke stale socket rooms immediately.
    this.events.subscribe('auth.sessions_revoked', (e: DomainEvent) => {
      const userId = String(e.payload?.userId || '');
      if (userId) this.realtime.disconnectUser(userId);
    });
  }

  private async driverUserIdFor(payload: Record<string, any>): Promise<string | undefined> {
    if (payload.driverUserId) return String(payload.driverUserId);
    const driverId = payload.driverId;
    if (!driverId || !isValidObjectId(String(driverId))) return undefined;
    const driver: any = await this.drivers
      .findById(String(driverId))
      .select('userId')
      .lean();
    return driver?.userId ? String(driver.userId) : undefined;
  }

  private channelDeliverable(channel: string): boolean {
    if (channel === 'in-app') return true;
    if (channel === 'push') return Boolean(this.webPush?.isEnabled?.());
    const provider = this.providers.get(channel);
    return Boolean(provider?.isConfigured?.());
  }

  private async recipientForTarget(
    companyId: string,
    target: RoutedTarget,
    channel: string,
  ): Promise<{ to?: string; userId?: string; preferences?: Record<string, any> } | null> {
    if (channel === 'in-app') return {};
    if (target.kind === 'company' || (!target.customerId && !target.userId)) return null;
    if (target.kind === 'customer') {
      if (!isValidObjectId(String(target.customerId))) return null;
      const customer: any = await this.customers
        .findOne({ _id: target.customerId, companyId })
        .select('email phone userId preferences')
        .lean();
      if (!customer) return null;
      const preferences = customer.preferences || {};
      if (channel === 'email') {
        return customer.email ? { to: String(customer.email), preferences } : null;
      }
      if (channel === 'sms' || channel === 'whatsapp') {
        return customer.phone ? { to: String(customer.phone), preferences } : null;
      }
      if (channel === 'push') {
        const userId = customer.userId ? String(customer.userId) : undefined;
        if (!userId || !this.webPush?.isEnabled?.()) return null;
        const hasSubscription = await this.webPush.hasActiveSubscription(companyId, userId);
        return hasSubscription ? { userId, preferences } : null;
      }
      return null;
    }
    const userId = target.userId;
    if (!userId || !isValidObjectId(userId)) return null;
    const user: any = await this.users
      .findOne({ _id: userId, companyId })
      .select('email phone notificationPreferences')
      .lean();
    if (!user) return null;
    const preferences = user.notificationPreferences || {};
    if (channel === 'email') {
      return user.email ? { to: String(user.email), preferences } : null;
    }
    if (channel === 'sms' || channel === 'whatsapp') {
      return user.phone ? { to: String(user.phone), preferences } : null;
    }
    if (channel === 'push') {
      if (!this.webPush?.isEnabled?.()) return null;
      const hasSubscription = await this.webPush.hasActiveSubscription(companyId, userId);
      return hasSubscription ? { userId, preferences } : null;
    }
    return null;
  }

  private async renderedEventTemplate(
    companyId: string,
    type: string,
    channel: string,
    payload: Record<string, any>,
    locale: string,
  ): Promise<any | null> {
    try {
      return await this.templateService?.renderForEvent(
        companyId,
        type,
        channel,
        payload,
        locale,
      );
    } catch (err: any) {
      this.logger.warn(`Template render fallback for ${type} (${channel}): ${err?.message || err}`);
      return null;
    }
  }

  private async fromEvent(e: DomainEvent) {
    if (isIgnoredNotificationEvent(e.type)) return;
    const def: NotificationEventDefinition | undefined = notificationEventFor(e.type);
    if (!def || !def.notifyOnPublish) return;

    const payload = { ...(e.payload || {}) };
    const locale = String(payload.locale || 'en-IN');
    const channels = [...new Set<string>(['in-app', ...(def.defaultChannels || [])])];
    const renderedCache = new Map<string, any>();
    const renderedFor = async (channel: string) => {
      if (!renderedCache.has(channel)) {
        renderedCache.set(
          channel,
          await this.renderedEventTemplate(e.companyId, e.type, channel, payload, locale),
        );
      }
      return renderedCache.get(channel);
    };
    const targets: RoutedTarget[] = [];
    const addTarget = (target: RoutedTarget) => {
      if (!targets.some((row) => row.key === target.key)) targets.push(target);
    };

    for (const audience of def.audiences as NotificationAudience[]) {
      if (audience === 'company') {
        addTarget({ key: 'company', kind: 'company' });
      } else if (audience === 'customer') {
        if (payload.customerId) {
          addTarget({
            key: `customer:${String(payload.customerId)}`,
            kind: 'customer',
            customerId: String(payload.customerId),
          });
        }
      } else if (audience === 'assignee') {
        const userId = payload.assignedUserId ?? payload.userId;
        if (userId) addTarget({ key: `user:${String(userId)}`, kind: 'user', userId: String(userId) });
        else addTarget({ key: 'company', kind: 'company' });
      } else if (audience === 'driver') {
        const userId = await this.driverUserIdFor(payload);
        if (userId) addTarget({ key: `user:${userId}`, kind: 'user', userId });
        else addTarget({ key: 'company', kind: 'company' });
      } else if (audience === 'admins') {
        const opsUsers: any[] = await this.users
          .find({
            companyId: e.companyId,
            status: 'active',
            role: { $in: ['TENANT_ADMIN', 'STAFF'] },
          })
          .select('_id')
          .lean();
        if (opsUsers.length) {
          for (const ops of opsUsers) {
            const userId = String(ops._id);
            addTarget({ key: `user:${userId}`, kind: 'user', userId });
          }
        } else {
          addTarget({ key: 'company', kind: 'company' });
        }
      }
    }

    const jobs: Array<Promise<any>> = [];
    for (const target of targets) {
      for (const channel of channels) {
        if (!this.channelDeliverable(channel)) continue;
        const recipient = await this.recipientForTarget(e.companyId, target, channel);
        if (!recipient) continue;
        if (
          channel !== 'in-app' &&
          recipient.preferences &&
          !allowsChannelByPreferences(recipient.preferences, {
            audience: target.kind === 'customer' ? 'customer' : 'user',
            channel,
            event: e.type,
          })
        ) {
          continue;
        }
        const rendered = await renderedFor(channel);
        const channelPayload = {
          ...payload,
          ...(rendered?.deepLink ? { deepLink: rendered.deepLink } : {}),
        };
        const renderedTitle = rendered?.title || def.title;
        const renderedBody = rendered?.body || notificationBodyFor(def, payload);
        jobs.push(
          this.notify(e.companyId, {
            event: e.type,
            channel,
            userId:
              channel === 'in-app'
                ? target.userId
                : target.kind === 'user'
                  ? target.userId
                  : recipient.userId,
            customerId: target.kind === 'customer' ? target.customerId : undefined,
            ...(recipient.to ? { to: recipient.to } : {}),
            branchId: payload.branchId,
            title: renderedTitle,
            body: renderedBody,
            ...(rendered?.htmlBody ? { htmlBody: rendered.htmlBody } : {}),
            ...(rendered?.dltTemplateId ? { dltTemplateId: rendered.dltTemplateId } : {}),
            ...(rendered?.whatsappTemplateName
              ? { whatsappTemplateName: rendered.whatsappTemplateName }
              : {}),
            ...(rendered?.whatsappLanguage
              ? { whatsappLanguage: rendered.whatsappLanguage }
              : {}),
            data: channelPayload,
            idempotencyKey:
              channel === 'in-app'
                ? `evt:${e.id}:${target.key}`
                : `evt:${e.id}:${target.key}:${channel}`,
            internal: true,
          }).catch((err: any) => {
            this.logger.warn(
              `Notification fan-out failed for ${e.type} (${channel}): ${err?.message || err}`,
            );
            return null;
          }),
        );
      }
    }
    await Promise.all(jobs);
  }

  private async customerAllowsChannel(
    companyId: string,
    customerId: string,
    channel: string,
    event: string,
  ): Promise<boolean> {
    if (!isValidObjectId(customerId)) return true;
    const customer: any = await this.customers
      .findOne({ _id: customerId, companyId })
      .select('preferences')
      .lean();
    if (!customer) return true;
    return allowsChannelByPreferences(customer.preferences || {}, {
      audience: 'customer',
      channel,
      event,
    });
  }

  private async userAllowsChannel(
    companyId: string,
    userId: string,
    channel: string,
    event: string,
  ): Promise<boolean> {
    if (!isValidObjectId(userId)) return true;
    const user: any = await this.users
      .findOne({ _id: userId, companyId })
      .select('notificationPreferences')
      .lean();
    if (!user) return true;
    return allowsChannelByPreferences(user.notificationPreferences || {}, {
      audience: 'user',
      channel,
      event,
    });
  }

  async notify(companyId: string, input: NotifyInput) {
    // Single source of truth: the notification event catalogue.
    const def = notificationEventFor(input.event);
    const ALLOWED_CHANNELS = new Set(['in-app', 'email', 'sms', 'whatsapp', 'push']);
    if (!isNotificationEventKey(input.event) || !def) {
      throw new BadRequestException(`Event template '${input.event}' is not whitelisted`);
    }
    const channel = input.channel ?? 'in-app';
    if (!ALLOWED_CHANNELS.has(channel)) {
      throw new BadRequestException(`Channel '${channel}' is not allowed`);
    }
    input.channel = channel;
    if (!input.title || !input.title.trim()) {
      throw new BadRequestException('Notification title is required');
    }
    if (input.title.length > 200) {
      throw new BadRequestException('Notification title exceeds 200 characters');
    }
    if (input.body && input.body.length > 2000) {
      throw new BadRequestException('Notification body exceeds 2000 characters');
    }
    if (input.idempotencyKey) {
      const existing = await this.model
        .findOne({ companyId, idempotencyKey: input.idempotencyKey })
        .lean();
      if (existing) return existing; // idempotent
    }
    if (!input.internal) await this.checkThrottle(companyId, input.event);
    if (
      input.customerId &&
      !(await this.customerAllowsChannel(companyId, String(input.customerId), channel, input.event))
    ) {
      return null;
    }
    if (
      input.userId &&
      !(await this.userAllowsChannel(companyId, String(input.userId), channel, input.event))
    ) {
      return null;
    }
    const payloadData = input.data ? { ...input.data } : {};
    const deepLink = notificationDeepLinkFor(def, payloadData);
    const normalizedData = {
      ...payloadData,
      ...(deepLink ? { deepLink } : {}),
      templateKey: def.key,
      category: def.category,
      ...(payloadData.summary === undefined
        ? { summary: input.body || input.title }
        : {}),
    };
    let n: any;
    try {
      n = await this.model.create({
        companyId,
        branchId: input.branchId,
        userId: input.userId,
        customerId: input.customerId,
        to: input.to,
        event: input.event,
        channel: input.channel ?? 'in-app',
        title: input.title,
        body: input.body,
        htmlBody: input.htmlBody,
        ...(input.dltTemplateId ? { dltTemplateId: input.dltTemplateId } : {}),
        ...(input.whatsappTemplateName
          ? { whatsappTemplateName: input.whatsappTemplateName }
          : {}),
        ...(input.whatsappLanguage ? { whatsappLanguage: input.whatsappLanguage } : {}),
        data: normalizedData,
        status: 'pending',
        idempotencyKey: input.idempotencyKey,
      });
    } catch (err: any) {
      // The unique partial index can reject a concurrent duplicate; return the
      // winning row so callers stay idempotent.
      if (err?.code === 11000 && input.idempotencyKey) {
        const existing = await this.model
          .findOne({ companyId, idempotencyKey: input.idempotencyKey })
          .lean();
        if (existing) return existing;
      }
      throw err;
    }
    void this.enqueue(String(n._id));
    return n;
  }

  private async enqueue(id: string) {
    if (this.queueService.enabled) {
      await this.queueService.enqueueNotification(id);
      return;
    }
    if (!this.memoryQueue.includes(id)) this.memoryQueue.push(id);
    void this.drain();
  }

  private readonly sendBuckets = new Map<string, { count: number; resetAt: number }>();

  /** Phase 5 harden: max 30 sends/min per company+event. */
  private async checkThrottle(companyId: string, event: string) {
    const key = `${companyId}:${event}`;
    const now = Date.now();
    const cur = this.sendBuckets.get(key);
    if (!cur || cur.resetAt <= now) {
      this.sendBuckets.set(key, { count: 1, resetAt: now + 60000 });
      return;
    }
    cur.count += 1;
    if (cur.count > 30) {
      throw new BadRequestException('Notification send rate exceeded (30/min). Try again shortly.');
    }
  }

  /** Retry-safe drain: failures requeue with backoff, never lost. */
  private async drain() {
    if (this.draining) return;
    this.draining = true;
    try {
      while (this.memoryQueue.length) {
        const id = this.memoryQueue.shift() as string;
        await this.deliver(id);
      }
    } finally {
      this.draining = false;
    }
  }

  /** BullMQ worker entry point: failures must surface so BullMQ retries. */
  async deliverQueued(id: string) {
    return this.deliver(id, true);
  }

  private async deliver(id: string, rethrow = false) {
    const n: any = await this.model.findById(id);
    if (!n || n.status === 'sent' || n.status === 'read') return;
    const provider = this.providers.get(n.channel) ?? this.inApp;
    n.attempts += 1;
    try {
      if (n.channel === 'push' && n.userId && this.webPush?.isEnabled?.()) {
        const result = await this.webPush.sendToUser(n.companyId, String(n.userId), {
          title: n.title,
          body: n.body,
          deepLink: n.data?.deepLink,
          event: n.event,
          tag: n.event,
        });
        if (result.enabled && result.failed > 0 && result.sent === 0) {
          throw new Error('web push delivery failed');
        }
      } else {
        await provider.send({
          to: n.to ?? n.userId ?? n.customerId,
          title: n.title,
          body: n.body,
          html: n.htmlBody,
          dltTemplateId: n.dltTemplateId,
          whatsappTemplateName: n.whatsappTemplateName,
          whatsappLanguage: n.whatsappLanguage,
          data: n.data,
        });
      }
      n.status = 'sent';
      n.sentAt = new Date();
      await n.save();

      // Only the in-app channel belongs in the notification-centre feed over
      // Socket.IO; external channel rows must not fan out duplicate socket
      // events (Web Push has its own service-worker delivery path).
      if (n.channel === 'in-app') {
        const payload = {
          id: String(n._id),
          event: n.event,
          title: n.title,
          body: n.body,
          data: n.data,
          createdAt: n.createdAt ?? new Date(),
          status: n.status,
        };
        // Legacy generic event kept for older clients; granular N4 event
        // carries unread badge count + category/template metadata.
        this.emitToNotificationPrincipal(n, 'notification', payload);
        const unreadCount = await this.unreadCountForNotification(n);
        this.emitToNotificationPrincipal(n, 'notification:new', {
          ...payload,
          channel: 'in-app',
          category: n.data?.category,
          templateKey: n.data?.templateKey,
          unreadCount,
        });
      }
    } catch (err: any) {
      n.lastError = err.message;
      if (n.attempts >= this.MAX_ATTEMPTS) {
        n.status = 'failed';
        await n.save();
        this.logger.warn(`notification ${id} failed permanently: ${err.message}`);
      } else {
        await n.save();
        if (!rethrow) {
          const backoff = Math.min(60000, 2000 * 2 ** (n.attempts - 1));
          setTimeout(() => void this.enqueue(id), backoff);
        }
      }
      if (rethrow) throw err;
    }
  }

  /**
   * Recover notifications that were left `pending` because the process
   * restarted between enqueue and delivery. Safe to call repeatedly.
   */
  async requeuePending(limit = 200): Promise<number> {
    const rows = await this.model
      .find({ status: 'pending' })
      .sort({ createdAt: 1 })
      .limit(limit)
      .select('_id')
      .lean();
    for (const row of rows) {
      await this.enqueue(String((row as any)._id));
    }
    return rows.length;
  }

  /** Manual retry for failed items. */
  async retry(id: string, companyId: string) {
    const n: any = await this.model.findOne({ _id: id, companyId });
    if (!n) return null;
    n.status = 'pending';
    n.attempts = 0;
    n.lastError = undefined;
    await n.save();
    await this.enqueue(String(n._id));
    return n;
  }

  private emitToNotificationPrincipal(
    n: { userId?: string; customerId?: string; companyId: string },
    event: string,
    data: any,
  ) {
    try {
      // A targeted notification must never leak over the whole company room.
      if (n.userId) {
        this.realtime.emitToUser(String(n.userId), event, data);
      } else if (n.customerId) {
        this.realtime.emitToCustomerId(String(n.customerId), event, data);
      } else {
        this.realtime.emitToCompany(n.companyId, event, data);
      }
    } catch {
      /* realtime delivery must never break persistence */
    }
  }

  private async safeCount(filter: any): Promise<number | undefined> {
    try {
      if (typeof (this.model as any).countDocuments !== 'function') return undefined;
      return await this.model.countDocuments(filter);
    } catch {
      return undefined;
    }
  }

  private async unreadCountForNotification(n: {
    companyId: string;
    userId?: string;
    customerId?: string;
  }): Promise<number | undefined> {
    if (n.userId) {
      return this.safeCount({
        companyId: n.companyId,
        channel: 'in-app',
        status: { $ne: 'read' },
        $or: [
          { userId: String(n.userId) },
          { userId: { $exists: false } },
          { userId: null },
        ],
      });
    }
    if (n.customerId) {
      return this.safeCount({
        companyId: n.companyId,
        channel: 'in-app',
        status: { $ne: 'read' },
        customerId: String(n.customerId),
      });
    }
    return this.safeCount({
      companyId: n.companyId,
      channel: 'in-app',
      status: { $ne: 'read' },
    });
  }

  private buildListBaseFilter(user: AuthUser, q: any = {}): any {
    const filter: any = { companyId: user.companyId };
    // Notification centre is an in-app feed; pass channel=all (or another
    // channel) for delivery inspection/outbox views.
    if (q.channel && q.channel !== 'all') {
      filter.channel = String(q.channel);
    } else if (!q.channel) {
      filter.channel = 'in-app';
    }
    if (q.userId && String(q.userId) !== String(user.sub)) {
      // Users may only see notifications targeted to them or company-wide.
      filter.userId = user.sub;
    }
    const and: any[] = Array.isArray(filter.$and) ? filter.$and : [];
    and.push({
      $or: [
        { userId: user.sub },
        { userId: { $exists: false } },
        { userId: null },
      ],
    });
    if (q.event) and.push({ event: String(q.event) });
    if (q.category) {
      const keys = NOTIFICATION_EVENTS.filter((def) => def.category === String(q.category)).map(
        (def) => def.key,
      );
      and.push({ event: { $in: keys.length ? keys : ['__none__'] } });
    }
    if (q.search && String(q.search).trim()) {
      const text = String(q.search)
        .trim()
        .slice(0, 100)
        .replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      and.push({
        $or: [
          { title: { $regex: text, $options: 'i' } },
          { body: { $regex: text, $options: 'i' } },
        ],
      });
    }
    if (q.branchId && q.branchId !== 'all') {
      assertBranchAccess(user, q.branchId);
      filter.branchId = q.branchId;
    } else if (!user.allBranches) {
      and.push({
        $or: [
          { branchId: { $in: user.branchIds ?? [] } },
          { branchId: { $exists: false } },
          { branchId: null },
        ],
      });
    }
    filter.$and = and;
    return filter;
  }

  private async unreadCountForUser(user: AuthUser): Promise<number | undefined> {
    const base = this.buildListBaseFilter(user, {});
    return this.safeCount({ ...base, status: { $ne: 'read' } });
  }

  async list(user: AuthUser, q: any) {
    const base = this.buildListBaseFilter(user, q);
    const filter: any = { ...base };
    if (q.status && q.status !== 'all') {
      if (q.status === 'unread') filter.status = { $ne: 'read' };
      else filter.status = String(q.status);
    }
    const page = parseInt(q.page ?? '1', 10) || 1;
    const limit = Math.min(parseInt(q.limit ?? '20', 10) || 20, 100);

    const [items, total, unreadCount] = await Promise.all([
      this.model.find(filter).sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit).lean(),
      this.model.countDocuments(filter),
      this.model.countDocuments({ ...base, status: { $ne: 'read' } }),
    ]);

    return {
      success: true,
      data: items,
      unreadCount,
      meta: { total, page, limit, pages: Math.ceil(total / limit) },
    };
  }

  async markRead(user: AuthUser, id: string) {
    const filter: any = {
      _id: id,
      companyId: user.companyId,
      $or: [
        { userId: user.sub },
        { userId: { $exists: false } },
        { userId: null },
      ],
    };
    if (!user.allBranches) {
      filter.$and = [
        {
          $or: [
            { branchId: { $in: user.branchIds ?? [] } },
            { branchId: { $exists: false } },
            { branchId: null },
          ],
        },
      ];
    }
    const updated = await this.model.findOneAndUpdate(
      filter,
      { $set: { status: 'read', readAt: new Date() } },
      { new: true },
    );
    if (updated) {
      const unreadCount = await this.unreadCountForUser(user);
      try {
        this.realtime.emitToUser(String(user.sub), 'notification:read', {
          id: String((updated as any)._id),
          status: 'read',
          readAt: (updated as any).readAt,
          unreadCount,
        });
      } catch {
        /* ignore */
      }
    }
    return updated;
  }

  async markAllRead(user: AuthUser) {
    const filter: any = {
      companyId: user.companyId,
      channel: 'in-app',
      status: { $ne: 'read' },
      $or: [
        { userId: user.sub },
        { userId: { $exists: false } },
        { userId: null },
      ],
    };
    if (!user.allBranches) {
      filter.$and = [
        {
          $or: [
            { branchId: { $in: user.branchIds ?? [] } },
            { branchId: { $exists: false } },
            { branchId: null },
          ],
        },
      ];
    }
    await this.model.updateMany(filter, { $set: { status: 'read', readAt: new Date() } });
    try {
      this.realtime.emitToUser(String(user.sub), 'notification:read_all', {
        success: true,
        unreadCount: 0,
      });
    } catch {
      /* ignore */
    }
    return { success: true };
  }

  async clearRead(user: AuthUser) {
    const filter: any = {
      companyId: user.companyId,
      channel: 'in-app',
      status: 'read',
      $or: [
        { userId: user.sub },
        { userId: { $exists: false } },
        { userId: null },
      ],
    };
    if (!user.allBranches) {
      filter.$and = [
        {
          $or: [
            { branchId: { $in: user.branchIds ?? [] } },
            { branchId: { $exists: false } },
            { branchId: null },
          ],
        },
      ];
    }
    const result: any = await this.model.deleteMany(filter);
    const unreadCount = await this.unreadCountForUser(user);
    try {
      this.realtime.emitToUser(String(user.sub), 'notification:cleared', {
        success: true,
        cleared: result?.deletedCount ?? 0,
        unreadCount,
      });
    } catch {
      /* ignore */
    }
    return { success: true };
  }
}
