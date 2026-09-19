import { BadRequestException, Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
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

export interface NotifyInput {
  event: string;
  channel?: string;
  userId?: string;
  customerId?: string;
  title: string;
  body?: string;
  data?: Record<string, any>;
  idempotencyKey?: string;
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
  private queue: string[] = [];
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
  ) {}

  onModuleInit() {
    for (const p of [this.inApp, this.email, this.sms, this.whatsapp, this.push]) {
      this.providers.set(p.channel, p);
    }
    // domain events -> in-app notifications + realtime push
    this.events.subscribe('*', (e: DomainEvent) => this.fromEvent(e));
  }

  private async fromEvent(e: DomainEvent) {
    const titles: Record<string, string> = {
      'lead.created': 'New lead received',
      'lead.assigned': 'Lead assigned to you',
      'lead.status_changed': 'Lead status updated',
      'lead.note_added': 'New note added to lead',
      'followup.due': 'Follow-up due',
      'booking.created': 'New booking created',
      'booking.confirmed': 'Booking confirmed',
      'booking.cancelled': 'Booking cancelled',
      'payment.received': 'Payment received',
      'driver.assigned': 'Driver assigned',
      'ride.completed': 'Ride completed',
      'invoice.created': 'Invoice issued',
      'reward.earned': 'Reward points earned',
      'referral.rewarded': 'Referral rewarded',
      'document.expiring': 'Document expiring soon',
      'billing.trial_expiring_soon': 'Your trial or subscription expires soon',
      'marketing.promotional_offer': 'Special promotional offer',
    };
    const title = titles[e.type];
    if (!title) return;
    await this.notify(e.companyId, {
      event: e.type,
      channel: 'in-app',
      userId: e.payload.assignedUserId ?? e.payload.userId,
      title,
      body: e.payload.summary ?? e.payload.bookingNumber ?? e.payload.leadNumber,
      data: e.payload,
      idempotencyKey: `evt:${e.id}`,
    });
  }

  async notify(companyId: string, input: NotifyInput) {
    // Phase 5 harden: whitelist event templates + channels, throttle manual sends.
    const ALLOWED_EVENTS = new Set([
      'manual', 'lead.created', 'lead.assigned', 'lead.status_changed', 'lead.note_added',
      'followup.due', 'booking.created', 'booking.confirmed', 'booking.cancelled',
      'payment.received', 'driver.assigned', 'ride.completed', 'invoice.created',
      'reward.earned', 'referral.rewarded', 'document.expiring', 'review.requested',
      'support.new_ticket', 'support.ticket_reply', 'support.ticket_status_update',
      'superadmin.broadcast_offer', 'marketing.promotional_offer', 'billing.trial_expiring_soon',
    ]);
    const ALLOWED_CHANNELS = new Set(['in-app', 'email', 'sms', 'whatsapp', 'push']);
    if (!ALLOWED_EVENTS.has(input.event)) {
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
    await this.checkThrottle(companyId, input.event);
    if (input.idempotencyKey) {
      const existing = await this.model
        .findOne({ companyId, idempotencyKey: input.idempotencyKey })
        .lean();
      if (existing) return existing; // idempotent
    }
    const n = await this.model.create({
      companyId,
      userId: input.userId,
      customerId: input.customerId,
      event: input.event,
      channel: input.channel ?? 'in-app',
      title: input.title,
      body: input.body,
      data: input.data,
      status: 'pending',
      idempotencyKey: input.idempotencyKey,
    });
    this.queue.push(String(n._id));
    void this.drain();
    return n;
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
      while (this.queue.length) {
        const id = this.queue.shift() as string;
        await this.deliver(id);
      }
    } finally {
      this.draining = false;
    }
  }

  private async deliver(id: string) {
    const n: any = await this.model.findById(id);
    if (!n || n.status === 'sent' || n.status === 'read') return;
    const provider = this.providers.get(n.channel) ?? this.inApp;
    n.attempts += 1;
    try {
      await provider.send({ to: n.userId ?? n.customerId, title: n.title, body: n.body, data: n.data });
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

      this.realtime.emitToCompany(n.companyId, 'notification', payload);
      if (n.userId) {
        this.realtime.emitToUser(n.userId, 'notification', payload);
      }
    } catch (err: any) {
      n.lastError = err.message;
      if (n.attempts >= this.MAX_ATTEMPTS) {
        n.status = 'failed';
        await n.save();
        this.logger.warn(`notification ${id} failed permanently: ${err.message}`);
      } else {
        await n.save();
        const backoff = Math.min(60000, 2000 * 2 ** (n.attempts - 1));
        setTimeout(() => {
          this.queue.push(id);
          void this.drain();
        }, backoff);
      }
    }
  }

  /** Manual retry for failed items. */
  async retry(id: string, companyId: string) {
    const n: any = await this.model.findOne({ _id: id, companyId });
    if (!n) return null;
    n.status = 'pending';
    n.attempts = 0;
    n.lastError = undefined;
    await n.save();
    this.queue.push(String(n._id));
    void this.drain();
    return n;
  }

  async list(companyId: string, q: any) {
    const filter: any = { companyId };
    if (q.status && q.status !== 'all') {
      if (q.status === 'unread') filter.status = { $ne: 'read' };
      else filter.status = q.status;
    }
    if (q.userId) filter.userId = q.userId;
    if (q.event) filter.event = q.event;
    if (q.branchId) filter.branchId = q.branchId;
    const page = parseInt(q.page ?? '1', 10) || 1;
    const limit = Math.min(parseInt(q.limit ?? '20', 10) || 20, 100);

    const [items, total, unreadCount] = await Promise.all([
      this.model.find(filter).sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit).lean(),
      this.model.countDocuments(filter),
      this.model.countDocuments({ companyId, status: { $ne: 'read' } }),
    ]);

    return {
      success: true,
      data: items,
      unreadCount,
      meta: { total, page, limit, pages: Math.ceil(total / limit) },
    };
  }

  async markRead(companyId: string, id: string) {
    return this.model.findOneAndUpdate(
      { _id: id, companyId },
      { $set: { status: 'read', readAt: new Date() } },
      { new: true },
    );
  }

  async markAllRead(companyId: string, userId?: string) {
    const filter: any = { companyId, status: { $ne: 'read' } };
    if (userId) filter.userId = userId;
    await this.model.updateMany(filter, { $set: { status: 'read', readAt: new Date() } });
    return { success: true };
  }

  async clearRead(companyId: string) {
    await this.model.deleteMany({ companyId, status: 'read' });
    return { success: true };
  }
}
