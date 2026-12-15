import { BadRequestException, Injectable, Logger, OnModuleInit } from '@nestjs/common';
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
  isIgnoredNotificationEvent,
  isNotificationEventKey,
  notificationBodyFor,
  notificationDeepLinkFor,
  notificationEventFor,
  type NotificationAudience,
  type NotificationEventDefinition,
} from './notification-events';
import { NotificationTemplateService } from './notification-template.service';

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
  data?: Record<string, any>;
  idempotencyKey?: string;
  /** Trusted scheduler fan-out. Never accepted from an HTTP request body. */
  internal?: boolean;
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

  private async fromEvent(e: DomainEvent) {
    if (isIgnoredNotificationEvent(e.type)) return;
    const def: NotificationEventDefinition | undefined = notificationEventFor(e.type);
    if (!def || !def.notifyOnPublish) return;

    const title = def.title;
    const body = notificationBodyFor(def, e.payload);
    const payload = { ...(e.payload || {}) };
    let renderedTitle = title;
    let renderedBody = body;
    let renderedDeepLink: string | undefined;
    try {
      const rendered = await this.templateService?.renderForEvent(
        e.companyId,
        e.type,
        'in-app',
        payload,
        String(payload.locale || 'en-IN'),
      );
      if (rendered?.title) renderedTitle = rendered.title;
      if (rendered?.body) renderedBody = rendered.body;
      if (rendered?.deepLink) renderedDeepLink = rendered.deepLink;
    } catch (err: any) {
      this.logger.warn(`Template render fallback for ${e.type}: ${err?.message || err}`);
    }
    if (renderedDeepLink) payload.deepLink = renderedDeepLink;
    const targets: Array<{ key: string; userId?: string; customerId?: string }> = [];
    const addTarget = (target: { key: string; userId?: string; customerId?: string }) => {
      if (!targets.some((row) => row.key === target.key)) targets.push(target);
    };

    for (const audience of def.audiences as NotificationAudience[]) {
      if (audience === 'company') {
        addTarget({ key: 'company' });
      } else if (audience === 'customer') {
        if (payload.customerId) {
          addTarget({
            key: `customer:${String(payload.customerId)}`,
            customerId: String(payload.customerId),
          });
        }
      } else if (audience === 'assignee') {
        const userId = payload.assignedUserId ?? payload.userId;
        if (userId) addTarget({ key: `user:${String(userId)}`, userId: String(userId) });
        else addTarget({ key: 'company' });
      } else if (audience === 'driver') {
        const userId = await this.driverUserIdFor(payload);
        if (userId) addTarget({ key: `user:${userId}`, userId });
        else addTarget({ key: 'company' });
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
            addTarget({ key: `user:${userId}`, userId });
          }
        } else {
          addTarget({ key: 'company' });
        }
      }
    }

    await Promise.all(
      targets.map((target) =>
        this.notify(e.companyId, {
          event: e.type,
          channel: 'in-app',
          userId: target.userId,
          customerId: target.customerId,
          branchId: payload.branchId,
          title: renderedTitle,
          body: renderedBody,
          data: payload,
          idempotencyKey: `evt:${e.id}:${target.key}`,
          internal: true,
        }).catch((err: any) => {
          this.logger.warn(`Notification fan-out failed for ${e.type}: ${err?.message || err}`);
          return null;
        }),
      ),
    );
  }

  private async customerAllowsChannel(
    companyId: string,
    customerId: string,
    channel: string,
    event: string,
  ): Promise<boolean> {
    if (channel === 'in-app') return true;
    if (!isValidObjectId(customerId)) return true;
    const customer: any = await this.customers
      .findOne({ _id: customerId, companyId })
      .select('preferences')
      .lean();
    if (!customer) return true;
    const prefs = customer.preferences || {};
    if (channel === 'email' && prefs.emailNotify === false) return false;
    if (channel === 'sms' && prefs.smsNotify === false) return false;
    if (channel === 'whatsapp' && prefs.whatsappNotify === false) return false;
    if (channel === 'push' && prefs.pushNotify === false) return false;
    const marketing =
      event.includes('marketing') ||
      event.includes('offer') ||
      event === 'superadmin.broadcast_offer';
    if (marketing && prefs.marketingNotify === false) return false;
    const safetyOrSupport = event === 'driver.sos' || event.startsWith('support.');
    if (prefs.transactionalNotify === false && !safetyOrSupport) return false;
    return true;
  }

  private async userAllowsChannel(
    companyId: string,
    userId: string,
    channel: string,
    event: string,
  ): Promise<boolean> {
    if (channel === 'in-app' || !isValidObjectId(userId)) return true;
    const user: any = await this.users
      .findOne({ _id: userId, companyId })
      .select('notificationPreferences')
      .lean();
    if (!user) return true;
    const prefs = user.notificationPreferences || {};
    if (channel === 'email' && prefs.emailNotify === false) return false;
    if (channel === 'sms' && prefs.smsNotify === false) return false;
    if (channel === 'whatsapp' && prefs.whatsappNotify === false) return false;
    if (channel === 'push' && prefs.pushNotify === false) return false;
    if (event === 'approval.digest' && prefs.dailyDigest === false) return false;
    return true;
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
      await provider.send({
        to: n.to ?? n.userId ?? n.customerId,
        title: n.title,
        body: n.body,
        html: n.htmlBody,
        data: n.data,
      });
      n.status = 'sent';
      n.sentAt = new Date();
      await n.save();

      const payload = {
        id: String(n._id),
        event: n.event,
        title: n.title,
        body: n.body,
        data: n.data,
        createdAt: n.createdAt ?? new Date(),
        status: n.status,
      };

      // A targeted notification must never leak over the whole company room.
      if (n.userId) {
        this.realtime.emitToUser(String(n.userId), 'notification', payload);
      } else if (n.customerId) {
        this.realtime.emitToCustomerId(String(n.customerId), 'notification', payload);
      } else {
        this.realtime.emitToCompany(n.companyId, 'notification', payload);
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

  async list(user: AuthUser, q: any) {
    const filter: any = { companyId: user.companyId };
    if (q.status && q.status !== 'all') {
      if (q.status === 'unread') filter.status = { $ne: 'read' };
      else filter.status = q.status;
    }
    if (q.userId && String(q.userId) !== String(user.sub)) {
      // Users may only see notifications targeted to them or company-wide.
      filter.userId = user.sub;
    }
    if (q.event) filter.event = q.event;
    const and: any[] = filter.$and ?? [];
    and.push({
      $or: [
        { userId: user.sub },
        { userId: { $exists: false } },
        { userId: null },
      ],
    });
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
    const page = parseInt(q.page ?? '1', 10) || 1;
    const limit = Math.min(parseInt(q.limit ?? '20', 10) || 20, 100);

    const [items, total, unreadCount] = await Promise.all([
      this.model.find(filter).sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit).lean(),
      this.model.countDocuments(filter),
      this.model.countDocuments({ ...filter, status: { $ne: 'read' } }),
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
    return this.model.findOneAndUpdate(
      filter,
      { $set: { status: 'read', readAt: new Date() } },
      { new: true },
    );
  }

  async markAllRead(user: AuthUser) {
    const filter: any = {
      companyId: user.companyId,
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
    return { success: true };
  }

  async clearRead(user: AuthUser) {
    const filter: any = {
      companyId: user.companyId,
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
    await this.model.deleteMany(filter);
    return { success: true };
  }
}
