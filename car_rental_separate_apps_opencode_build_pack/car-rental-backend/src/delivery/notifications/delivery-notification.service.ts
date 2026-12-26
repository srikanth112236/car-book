import {
  BadRequestException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { DeliveryProvidersService } from '../providers/delivery-providers.service';
import { DeliveryRealtimeGateway } from '../realtime/delivery-realtime.gateway';
import type { DeliveryActionAckDto, PageQueryDto } from '../contracts/common.dto';
import type { RiderNotificationDto } from '../contracts/response.dto';
import type { DeliveryRiderPrincipal } from '../riders/rider-bearer.guard';
import {
  RiderNotification,
  RiderNotificationDocument,
} from './schemas/rider-notification.schema';
import { DeliveryDeviceService, type RiderPushDevice } from './delivery-device.service';
import { DeliveryMetricsService } from '../observability/delivery-metrics.service';
import {
  DELIVERY_MESSAGING_TRANSPORT,
  type DeliveryMessagingChannel,
  type DeliveryMessagingTransport,
} from './delivery-messaging.transport';
import {
  resolveDeliveryNotificationRoute,
  type DeliveryNotificationAudience,
  type DeliveryNotificationChannel,
  type ResolvedDeliveryNotificationRoute,
} from './delivery-notification-matrix';
import { isHardBlockedSmsTemplate } from '../../rides/engagement/engagement-push.rules';

export interface DeliveryNotificationRecipient {
  audience: DeliveryNotificationAudience;
  riderId?: string;
  customerId?: string;
  userId?: string;
  phone?: string;
  deviceId?: string;
}

export interface DeliveryNotificationInput {
  companyId: string;
  event: string;
  notificationId: string;
  eventSeq?: number;
  title?: string;
  body?: string;
  data?: Record<string, any>;
  payload?: Record<string, any>;
  recipient: DeliveryNotificationRecipient;
  expiresAt?: string | Date;
  now?: Date;
  /** Attempt optional SMS/WhatsApp fallback channels as well. */
  includeOptionalChannels?: boolean;
}

export interface DeliveryNotificationChannelResult {
  channel: DeliveryNotificationChannel;
  status: 'sent' | 'failed' | 'skipped';
  provider?: string;
  messageId?: string;
  deviceId?: string;
  transport?: string;
  error?: string;
  pruned?: boolean;
  retryScheduled?: boolean;
  deadLetterId?: string;
}

export interface DeliveryNotificationDispatchResult {
  notificationId: string;
  event: string;
  eventSeq: number;
  audience: DeliveryNotificationAudience;
  duplicate: boolean;
  channels: DeliveryNotificationChannelResult[];
  deliveredChannels: DeliveryNotificationChannel[];
  failedChannels: DeliveryNotificationChannel[];
  skippedChannels: DeliveryNotificationChannel[];
}

export interface DeliveryNotificationDeadLetter {
  id: string;
  key: string;
  companyId: string;
  notificationId: string;
  event: string;
  eventSeq: number;
  audience: DeliveryNotificationAudience;
  channel: DeliveryNotificationChannel;
  deviceId?: string;
  attempts: number;
  reason: string;
  error?: string;
  deadAt: string;
}

export interface DeliveryRetrySummary {
  processed: number;
  delivered: number;
  retried: number;
  deadLettered: number;
}

export const DELIVERY_NOTIFICATION_DEFAULT_MAX_ATTEMPTS = 3;
export const DELIVERY_NOTIFICATION_MIN_MAX_ATTEMPTS = 1;
export const DELIVERY_NOTIFICATION_MAX_MAX_ATTEMPTS = 10;
export const DELIVERY_NOTIFICATION_DEFAULT_RETRY_BACKOFF_MS = 5_000;
export const DELIVERY_NOTIFICATION_MAX_RETRY_BACKOFF_MS = 600_000;

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, value));
}

function envInt(env: NodeJS.ProcessEnv | undefined, key: string, fallback: number): number {
  const raw = env?.[key];
  if (raw === undefined || raw === null || String(raw).trim() === '') return fallback;
  const parsed = Number.parseInt(String(raw), 10);
  return Number.isFinite(parsed) ? parsed : fallback;
}

export function resolveDeliveryNotificationMaxAttempts(env: NodeJS.ProcessEnv = process.env): number {
  return clamp(
    envInt(env, 'DELIVERY_NOTIFICATION_MAX_ATTEMPTS', DELIVERY_NOTIFICATION_DEFAULT_MAX_ATTEMPTS),
    DELIVERY_NOTIFICATION_MIN_MAX_ATTEMPTS,
    DELIVERY_NOTIFICATION_MAX_MAX_ATTEMPTS,
  );
}

export function resolveDeliveryNotificationRetryBackoffMs(
  env: NodeJS.ProcessEnv = process.env,
): number {
  return clamp(
    envInt(env, 'DELIVERY_NOTIFICATION_RETRY_BACKOFF_MS', DELIVERY_NOTIFICATION_DEFAULT_RETRY_BACKOFF_MS),
    0,
    DELIVERY_NOTIFICATION_MAX_RETRY_BACKOFF_MS,
  );
}

function cleanId(value: unknown, label: string): string {
  const id = typeof value === 'string' ? value.trim() : '';
  if (!id) throw new BadRequestException(`${label} is required`);
  return id;
}

function flattenData(data: Record<string, any>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(data ?? {})) {
    if (value === undefined || value === null) continue;
    if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
      out[key] = String(value).slice(0, 500);
    } else {
      try {
        out[key] = JSON.stringify(value).slice(0, 500);
      } catch {
        /* skip unserializable */
      }
    }
  }
  return out;
}

interface RetryTarget {
  device?: RiderPushDevice;
  phone?: string;
  riderId?: string;
  jobId?: string;
  zoneId?: string;
}

interface RetryEntry {
  id: string;
  key: string;
  input: DeliveryNotificationInput;
  route: ResolvedDeliveryNotificationRoute;
  channel: DeliveryNotificationChannel;
  target: RetryTarget;
  title: string;
  body?: string;
  data: Record<string, any>;
  attempts: number;
  nextAttemptAt: number;
  lastError?: string;
}

interface DeliveryState {
  event: string;
  eventSeq: number;
  audience: DeliveryNotificationAudience;
  status: 'processing' | 'sent' | 'partial' | 'failed' | 'skipped';
  at: number;
}

/**
 * Delivery push/notification dispatcher (Chunk 4.5, Plan 8.5).
 *
 * - Resolves event/audience routes from the frozen matrix.
 * - Deduplicates by `(companyId, notificationId)` (same eventSeq retries must
 *   reuse the notificationId; duplicates are rejected without resending).
 * - Fans out to realtime rooms, rider device push tokens (provider abstraction:
 *   dev or fail-closed production) and SMS/WhatsApp fallback transport.
 * - Prunes invalid push tokens/devices on provider feedback.
 * - Retries transient failures with exponential backoff and moves exhausted or
 *   permanent failures to an in-memory dead-letter queue (`processDueRetries`).
 */
@Injectable()
export class DeliveryNotificationService {
  private readonly logger = new Logger(DeliveryNotificationService.name);
  private readonly deliveries = new Map<string, DeliveryState>();
  private readonly retries = new Map<string, RetryEntry>();
  private readonly deadLetters: DeliveryNotificationDeadLetter[] = [];
  private readonly deadLetterEntries = new Map<string, RetryEntry>();
  private sequence = 0;

  constructor(
    private readonly providers: DeliveryProvidersService,
    private readonly devices: DeliveryDeviceService,
    @Inject(DELIVERY_MESSAGING_TRANSPORT)
    private readonly messaging: DeliveryMessagingTransport,
    @Optional() private readonly realtime?: DeliveryRealtimeGateway,
    @Optional()
    @InjectModel(RiderNotification.name)
    private readonly riderNotifications?: Model<RiderNotificationDocument>,
    @Optional() private readonly deliveryMetrics?: DeliveryMetricsService,
  ) {}

  private nextId(prefix: string): string {
    this.sequence += 1;
    return `${prefix}_${Date.now().toString(36)}_${this.sequence.toString(36)}`;
  }

  private routeFor(input: DeliveryNotificationInput): ResolvedDeliveryNotificationRoute {
    const route = resolveDeliveryNotificationRoute(
      input.event,
      input.recipient.audience,
      input.payload ?? {},
    );
    if (!route) {
      throw new BadRequestException(
        `Delivery notification event '${input.event}' has no route for audience '${input.recipient.audience}'`,
      );
    }
    return route;
  }

  private buildMessage(
    input: DeliveryNotificationInput,
    route: ResolvedDeliveryNotificationRoute,
    now: Date,
  ): { title: string; body?: string; data: Record<string, any>; expiresAt?: string } {
    const title = String(input.title || route.title).trim().slice(0, 200);
    if (!title) throw new BadRequestException('Notification title is required');
    let expiresAt: string | undefined;
    const explicitExpiry = input.expiresAt ?? input.payload?.expiresAt ?? input.data?.expiresAt;
    if (explicitExpiry) {
      const parsed = explicitExpiry instanceof Date ? explicitExpiry : new Date(String(explicitExpiry));
      if (Number.isFinite(parsed.getTime())) expiresAt = parsed.toISOString();
    }
    if (!expiresAt && route.ttlSec !== undefined) {
      expiresAt = new Date(now.getTime() + route.ttlSec * 1000).toISOString();
    }
    const inputData = {
      ...(input.payload ?? {}),
      ...(input.data ?? {}),
    };
    const data: Record<string, any> = {
      ...inputData,
      notificationId: input.notificationId,
      event: input.event,
      eventSeq: Number(input.eventSeq ?? 0),
      audience: input.recipient.audience,
      priority: route.priority,
      ...(route.deepLink ? { deepLink: route.deepLink } : {}),
      ...(expiresAt ? { expiresAt } : {}),
      ...(route.pushDataOnly ? { pushDataOnly: true } : {}),
      ...(route.sound ? { sound: true } : {}),
    };
    const body = input.body !== undefined && input.body !== null
      ? String(input.body).slice(0, 2000)
      : undefined;
    return { title, body, data, expiresAt };
  }

  private async sendOnChannel(
    input: DeliveryNotificationInput,
    route: ResolvedDeliveryNotificationRoute,
    channel: DeliveryNotificationChannel,
    target: RetryTarget,
    message: { title: string; body?: string; data: Record<string, any> },
    now: Date,
  ): Promise<{
    result: DeliveryNotificationChannelResult;
    retryable: boolean;
    permanent?: boolean;
  }> {
    const title = message.title;
    const body = message.body;
    const data = message.data;
    const eventSeq = Number(input.eventSeq ?? 0);

    if (channel === 'ws' || channel === 'in_app') {
      const payload = { ...data, title, body };
      try {
        if (route.audience === 'rider' && target.riderId && this.realtime) {
          await this.realtime.publishToRider(target.riderId, 'delivery:notification', payload);
          return {
            result: { channel, status: 'sent', provider: 'realtime-gateway' },
            retryable: false,
          };
        }
        if (route.audience === 'customer' && target.jobId && this.realtime) {
          await this.realtime.publishToJob(target.jobId, 'delivery:notification', payload);
          return {
            result: { channel, status: 'sent', provider: 'realtime-gateway' },
            retryable: false,
          };
        }
        if (route.audience === 'admin' && target.zoneId && this.realtime) {
          await this.realtime.publishToZone(target.zoneId, 'delivery:notification', payload);
          return {
            result: { channel, status: 'sent', provider: 'realtime-gateway' },
            retryable: false,
          };
        }
        return {
          result: { channel, status: 'skipped', error: 'no_realtime_target' },
          retryable: false,
        };
      } catch (error: any) {
        return {
          result: { channel, status: 'failed', error: String(error?.message || error) },
          retryable: true,
        };
      }
    }

    if (channel === 'push') {
      const device = target.device;
      if (!device) {
        return {
          result: { channel, status: 'skipped', error: 'no_active_device' },
          retryable: false,
        };
      }
      const provider = this.providers?.push;
      if (!provider) {
        return {
          result: { channel, status: 'failed', deviceId: device.deviceId, error: 'push_provider_unavailable' },
          retryable: true,
        };
      }
      const transport: 'webpush' | 'fcm' | 'apns' =
        device.platform === 'android' ? 'fcm' : device.platform === 'ios' ? 'apns' : 'webpush';
      try {
        const result = await provider.send({
          endpoint: device.pushSubscription,
          title,
          body,
          event: input.event,
          notificationId: input.notificationId,
          eventSeq,
          transport,
          data: flattenData({ ...data, deviceId: device.deviceId, platform: device.platform }),
        });
        if (result.invalidToken) {
          try {
            await this.devices.markPushInvalid(
              device.companyId,
              device.riderId,
              device.deviceId,
              'provider_invalid_token',
              { now },
            );
          } catch (error: any) {
            this.logger.warn(`push token prune failed for ${device.deviceId}: ${error?.message || error}`);
          }
          return {
            result: {
              channel: 'push',
              status: 'failed',
              deviceId: device.deviceId,
              provider: result.provider,
              transport: result.transport ?? transport,
              error: 'invalid_token',
              pruned: true,
            },
            retryable: false,
            permanent: true,
          };
        }
        if (result.delivered) {
          return {
            result: {
              channel: 'push',
              status: 'sent',
              deviceId: device.deviceId,
              provider: result.provider,
              transport: result.transport ?? transport,
              messageId: result.messageId,
            },
            retryable: false,
          };
        }
        return {
          result: {
            channel: 'push',
            status: 'failed',
            deviceId: device.deviceId,
            provider: result.provider,
            transport: result.transport ?? transport,
            error: 'not_delivered',
          },
          retryable: true,
        };
      } catch (error: any) {
        return {
          result: {
            channel: 'push',
            status: 'failed',
            deviceId: device.deviceId,
            transport,
            error: String(error?.message || error).slice(0, 300),
          },
          retryable: true,
        };
      }
    }

    // SMS / WhatsApp fallback transport.
    const phone = String(target.phone || '').trim();
    if (!phone) {
      return { result: { channel, status: 'skipped', error: 'no_phone' }, retryable: false };
    }
    try {
      const result = await this.messaging.send({
        channel: channel as DeliveryMessagingChannel,
        to: phone,
        title,
        body,
        notificationId: input.notificationId,
        eventSeq,
        data,
      });
      if (result.invalidToken) {
        return {
          result: {
            channel,
            status: 'failed',
            provider: result.provider,
            error: 'invalid_recipient',
            pruned: true,
          },
          retryable: false,
          permanent: true,
        };
      }
      if (result.delivered) {
        return {
          result: {
            channel,
            status: 'sent',
            provider: result.provider,
            messageId: result.messageId,
          },
          retryable: false,
        };
      }
      return {
        result: { channel, status: 'failed', provider: result.provider, error: 'not_delivered' },
        retryable: true,
      };
    } catch (error: any) {
      return {
        result: { channel, status: 'failed', error: String(error?.message || error).slice(0, 300) },
        retryable: true,
      };
    }
  }

  private targetForChannel(
    input: DeliveryNotificationInput,
    channel: DeliveryNotificationChannel,
    devices: RiderPushDevice[],
  ): RetryTarget[] {
    const recipient = input.recipient;
    if (channel === 'push') {
      return devices.map((device) => ({ device }));
    }
    if (channel === 'sms' || channel === 'whatsapp') {
      return [{ phone: recipient.phone }];
    }
    return [
      {
        riderId: recipient.riderId,
        jobId: String(input.payload?.jobId ?? input.data?.jobId ?? '') || undefined,
        zoneId: String(input.payload?.zoneId ?? input.data?.zoneId ?? '') || undefined,
      },
    ];
  }

  private adderForFailure(
    args: {
      key: string;
      input: DeliveryNotificationInput;
      route: ResolvedDeliveryNotificationRoute;
      channel: DeliveryNotificationChannel;
      target: RetryTarget;
      message: { title: string; body?: string; data: Record<string, any> };
      attempts: number;
      error?: string;
      permanent?: boolean;
      pruned?: boolean;
    },
    nowMs: number,
    env: NodeJS.ProcessEnv,
  ): DeliveryNotificationChannelResult {
    const maxAttempts = resolveDeliveryNotificationMaxAttempts(env);
    const backoffMs = resolveDeliveryNotificationRetryBackoffMs(env);
    const retryTemplate: RetryEntry = {
      id: this.nextId('retry'),
      key: args.key,
      input: args.input,
      route: args.route,
      channel: args.channel,
      target: args.target,
      title: args.message.title,
      body: args.message.body,
      data: args.message.data,
      attempts: args.attempts,
      nextAttemptAt: nowMs + backoffMs * 2 ** Math.max(0, args.attempts - 1),
      ...(args.error ? { lastError: args.error } : {}),
    };
    const baseResult: DeliveryNotificationChannelResult = {
      channel: args.channel,
      status: 'failed',
      ...(args.target.device ? { deviceId: args.target.device.deviceId } : {}),
      ...(args.pruned ? { pruned: true } : {}),
      ...(args.error === 'invalid_token' && args.target.device
        ? {
            transport:
              args.target.device.platform === 'android'
                ? 'fcm'
                : args.target.device.platform === 'ios'
                  ? 'apns'
                  : 'webpush',
          }
        : {}),
      error: args.error || 'delivery_failed',
    };
    if (args.permanent || args.attempts >= maxAttempts) {
      const dead: DeliveryNotificationDeadLetter = {
        id: this.nextId('dlq'),
        key: args.key,
        companyId: args.input.companyId,
        notificationId: args.input.notificationId,
        event: args.input.event,
        eventSeq: Number(args.input.eventSeq ?? 0),
        audience: args.input.recipient.audience,
        channel: args.channel,
        ...(args.target.device ? { deviceId: args.target.device.deviceId } : {}),
        attempts: args.attempts,
        reason: args.permanent ? 'permanent_failure' : 'max_attempts_exhausted',
        ...(args.error ? { error: args.error } : {}),
        deadAt: new Date(nowMs).toISOString(),
      };
      this.deadLetters.push(dead);
      this.deadLetterEntries.set(dead.id, retryTemplate);
      this.deliveryMetrics?.inc('delivery_notifications_dead_lettered_total');
      return { ...baseResult, deadLetterId: dead.id, retryScheduled: false };
    }
    this.retries.set(retryTemplate.id, retryTemplate);
    this.deliveryMetrics?.inc('delivery_notifications_retries_total');
    return { ...baseResult, retryScheduled: true };
  }

  async dispatch(
    input: DeliveryNotificationInput,
    options: { now?: Date; env?: NodeJS.ProcessEnv } = {},
  ): Promise<DeliveryNotificationDispatchResult> {
    if (!input || typeof input !== 'object') {
      throw new BadRequestException('Notification input is required');
    }
    const companyId = cleanId(input.companyId, 'companyId');
    const event = cleanId(input.event, 'event');
    const notificationId = cleanId(input.notificationId, 'notificationId');
    const audience = input.recipient?.audience;
    if (!audience || !['customer', 'rider', 'admin'].includes(audience)) {
      throw new BadRequestException('recipient.audience must be customer, rider or admin');
    }
    const eventSeq = Number(input.eventSeq ?? 0);
    if (!Number.isInteger(eventSeq) || eventSeq < 0) {
      throw new BadRequestException('eventSeq must be a non-negative integer');
    }
    const normalizedInput: DeliveryNotificationInput = {
      ...input,
      companyId,
      event,
      notificationId,
      eventSeq,
      recipient: { ...input.recipient, audience },
    };
    const route = this.routeFor(normalizedInput);
    const now = options.now instanceof Date && Number.isFinite(options.now.getTime()) ? options.now : new Date();
    const env = options.env ?? process.env;
    const key = `${companyId}:${notificationId}`;
    const duplicateResult = (): DeliveryNotificationDispatchResult => {
      this.deliveryMetrics?.inc('delivery_notifications_deduped_total');
      return {
        notificationId,
        event,
        eventSeq,
        audience,
        duplicate: true,
        channels: [],
        deliveredChannels: [],
        failedChannels: [],
        skippedChannels: [],
      };
    };
    if (this.deliveries.has(key)) return duplicateResult();
    // Persistent inbox dedupe (Chunk 5.10): deterministic notification ids
    // (e.g. reminder jobs) never re-notify or duplicate the inbox row across
    // process restarts.
    const persistsInbox =
      Boolean(this.riderNotifications) &&
      audience === 'rider' &&
      Boolean(normalizedInput.recipient.riderId) &&
      route.channels.includes('in_app');
    if (persistsInbox) {
      try {
        const existing: any = await this.riderNotifications!
          .findOne({ companyId, notificationId })
          .lean();
        if (existing) return duplicateResult();
      } catch (error: any) {
        this.logger.warn(`rider notification dedupe lookup failed: ${error?.message || error}`);
      }
    }
    this.deliveries.set(key, {
      event,
      eventSeq,
      audience,
      status: 'processing',
      at: now.getTime(),
    });

    const message = this.buildMessage(normalizedInput, route, now);
    if (persistsInbox) {
      try {
        const deepLink = route.deepLink ? String(route.deepLink) : undefined;
        await this.riderNotifications!.findOneAndUpdate(
          { companyId, notificationId },
          {
            $setOnInsert: {
              notificationId,
              companyId,
              riderId: String(normalizedInput.recipient.riderId),
              type: event,
              title: message.title,
              ...(message.body ? { body: message.body } : {}),
              data: { ...message.data, ...(deepLink ? { deepLink } : {}) },
              eventSeq,
              read: false,
              deliveredAt: now,
            },
          },
          { upsert: true, new: true },
        );
      } catch (error: any) {
        this.logger.warn(`rider notification inbox persist failed: ${error?.message || error}`);
      }
    }
    const optional = options.env?.DELIVERY_NOTIFICATION_INCLUDE_OPTIONAL === 'false'
      ? []
      : normalizedInput.includeOptionalChannels
        ? route.optionalChannels
        : [];
    // Promo/milestone/discount/engagement templates are hard-blocked from
    // SMS/WhatsApp even if a legacy route/caller opts into fallback channels.
    const smsHardBlocked = isHardBlockedSmsTemplate(event);
    const channels = [...new Set([...route.channels, ...optional])].filter(
      (channel) =>
        !((channel === 'sms' || channel === 'whatsapp') && smsHardBlocked),
    );
    const results: DeliveryNotificationChannelResult[] = [];

    let devices: RiderPushDevice[] = [];
    if (channels.includes('push') && audience === 'rider' && normalizedInput.recipient.riderId) {
      try {
        devices = await this.devices.listActivePushDevices(
          companyId,
          String(normalizedInput.recipient.riderId),
          normalizedInput.recipient.deviceId,
        );
      } catch (error: any) {
        this.logger.warn(`push device lookup failed: ${error?.message || error}`);
        devices = [];
      }
    }

    for (const channel of channels) {
      const targets = this.targetForChannel(normalizedInput, channel, devices);
      if (channel === 'push' && targets.length === 0) {
        results.push({ channel: 'push', status: 'skipped', error: 'no_active_device' });
        continue;
      }
      for (const target of targets) {
        const attempt = await this.sendOnChannel(normalizedInput, route, channel, target, message, now);
        if (attempt.result.status === 'failed' && attempt.retryable) {
          results.push(
            this.adderForFailure(
              {
                key,
                input: normalizedInput,
                route,
                channel,
                target,
                message,
                attempts: 1,
                error: attempt.result.error,
              },
              now.getTime(),
              env,
            ),
          );
        } else if (attempt.result.status === 'failed' && attempt.permanent) {
          results.push(
            this.adderForFailure(
              {
                key,
                input: normalizedInput,
                route,
                channel,
                target,
                message,
                attempts: 1,
                error: attempt.result.error,
                permanent: true,
                pruned: attempt.result.pruned,
              },
              now.getTime(),
              env,
            ),
          );
        } else {
          results.push(attempt.result);
        }
      }
    }

    const deliveredChannels = [...new Set(results.filter((r) => r.status === 'sent').map((r) => r.channel))];
    const failedChannels = [...new Set(results.filter((r) => r.status === 'failed').map((r) => r.channel))];
    const skippedChannels = [
      ...new Set(
        results
          .filter((r) => r.status === 'skipped')
          .map((r) => r.channel)
          .filter((channel) => !deliveredChannels.includes(channel) && !failedChannels.includes(channel)),
      ),
    ];
    const state = this.deliveries.get(key);
    if (state) {
      state.status =
        failedChannels.length > 0
          ? deliveredChannels.length > 0
            ? 'partial'
            : 'failed'
          : deliveredChannels.length > 0
            ? 'sent'
            : 'skipped';
    }
    for (const channelResult of results) {
      this.deliveryMetrics?.inc('delivery_notifications_total', {
        channel: channelResult.channel,
        status: channelResult.status,
      });
    }
    return {
      notificationId,
      event,
      eventSeq,
      audience,
      duplicate: false,
      channels: results,
      deliveredChannels,
      failedChannels,
      skippedChannels,
    };
  }

  async processDueRetries(
    options: { now?: Date; env?: NodeJS.ProcessEnv } = {},
  ): Promise<DeliveryRetrySummary> {
    const now = options.now instanceof Date && Number.isFinite(options.now.getTime()) ? options.now : new Date();
    const env = options.env ?? process.env;
    const nowMs = now.getTime();
    const due = [...this.retries.values()]
      .filter((entry) => entry.nextAttemptAt <= nowMs)
      .sort((a, b) => a.nextAttemptAt - b.nextAttemptAt || a.id.localeCompare(b.id));
    let delivered = 0;
    let retried = 0;
    let deadLettered = 0;

    for (const entry of due) {
      if (!this.retries.has(entry.id)) continue;
      this.retries.delete(entry.id);
      const attempts = entry.attempts + 1;
      const result = await this.sendOnChannel(
        entry.input,
        entry.route,
        entry.channel,
        entry.target,
        { title: entry.title, body: entry.body, data: entry.data },
        now,
      );
      if (result.result.status === 'sent') {
        delivered += 1;
        const state = this.deliveries.get(entry.key);
        if (state && state.status !== 'sent') state.status = 'sent';
      } else if (result.result.status === 'failed' && (result.retryable || result.permanent)) {
        const scheduled = this.adderForFailure(
          {
            key: entry.key,
            input: entry.input,
            route: entry.route,
            channel: entry.channel,
            target: entry.target,
            message: { title: entry.title, body: entry.body, data: entry.data },
            attempts,
            error: result.result.error,
            permanent: result.permanent,
            pruned: result.result.pruned,
          },
          nowMs,
          env,
        );
        if (scheduled.deadLetterId) deadLettered += 1;
        else retried += 1;
      }
    }
    return { processed: due.length, delivered, retried, deadLettered };
  }

  private riderScope(actor: DeliveryRiderPrincipal): { companyId: string; riderId: string } {
    const companyId = String(actor?.companyId ?? '').trim();
    const riderId = String(actor?.riderId ?? '').trim();
    if (!companyId || !riderId) throw new BadRequestException('Rider scope is required');
    return { companyId, riderId };
  }

  /** Rider inbox listing (Chunk 5.10): persisted in-app notifications, newest first. */
  async listRiderNotifications(
    actor: DeliveryRiderPrincipal,
    query: PageQueryDto = {},
  ): Promise<RiderNotificationDto[]> {
    const { companyId, riderId } = this.riderScope(actor);
    if (!this.riderNotifications) return [];
    const page = Math.max(1, Number(query?.page) || 1);
    const limit = Math.min(100, Math.max(1, Number(query?.limit) || 20));
    const rows: any[] = await this.riderNotifications
      .find({ companyId, riderId })
      .sort({ createdAt: -1 })
      .skip((page - 1) * limit)
      .limit(limit)
      .lean();
    return (rows ?? []).map((row) => {
      const created = row.createdAt;
      let createdAtIso = '';
      if (created instanceof Date && Number.isFinite(created.getTime())) {
        createdAtIso = created.toISOString();
      } else if (typeof created === 'string' || typeof created === 'number') {
        const parsed = new Date(created);
        createdAtIso = Number.isFinite(parsed.getTime()) ? parsed.toISOString() : new Date().toISOString();
      } else {
        createdAtIso = new Date().toISOString();
      }
      return {
        notificationId: String(row.notificationId ?? ''),
        type: String(row.type ?? row.event ?? 'delivery'),
        title: String(row.title ?? 'Notification'),
        ...(row.body ? { body: String(row.body) } : {}),
        createdAt: createdAtIso,
        ...(row.eventSeq !== undefined && row.eventSeq !== null ? { eventSeq: Number(row.eventSeq) } : {}),
        read: Boolean(row.read),
      };
    });
  }

  async markRiderNotificationRead(
    actor: DeliveryRiderPrincipal,
    notificationIdInput: string,
  ): Promise<DeliveryActionAckDto> {
    const { companyId, riderId } = this.riderScope(actor);
    const notificationId = String(notificationIdInput ?? '').trim();
    if (!notificationId) throw new BadRequestException('notificationId is required');
    if (!this.riderNotifications) {
      throw new NotFoundException({ code: 'NOTIFICATION_NOT_FOUND', message: 'Notification not found' });
    }
    const now = new Date();
    const updated: any = await this.riderNotifications.findOneAndUpdate(
      { companyId, riderId, notificationId },
      { $set: { read: true, readAt: now } },
      { new: true },
    );
    if (!updated) {
      throw new NotFoundException({
        code: 'NOTIFICATION_NOT_FOUND',
        message: 'Rider notification not found',
        notificationId,
      });
    }
    return { ok: true, id: notificationId, status: 'read', message: 'Notification marked read' };
  }

  async markAllRiderNotificationsRead(
    actor: DeliveryRiderPrincipal,
  ): Promise<DeliveryActionAckDto> {
    const { companyId, riderId } = this.riderScope(actor);
    if (!this.riderNotifications) {
      return { ok: true, status: 'read', message: '0 notification(s) marked read' };
    }
    const now = new Date();
    const result: any = await this.riderNotifications.updateMany(
      { companyId, riderId, read: false },
      { $set: { read: true, readAt: now } },
    );
    const count = Number(result?.modifiedCount ?? 0);
    return {
      ok: true,
      status: 'read',
      message: `${count} notification(s) marked read`,
    };
  }

  listDeadLetters(): DeliveryNotificationDeadLetter[] {
    return this.deadLetters.map((entry) => ({ ...entry }));
  }

  requeueDeadLetter(
    deadLetterId: string,
    options: { now?: Date; env?: NodeJS.ProcessEnv } = {},
  ): boolean {
    const index = this.deadLetters.findIndex((entry) => entry.id === deadLetterId);
    if (index < 0) return false;
    const dead = this.deadLetters[index];
    const template = this.deadLetterEntries.get(dead.id);
    this.deadLetters.splice(index, 1);
    this.deadLetterEntries.delete(dead.id);
    if (!template) return false;
    const now = options.now instanceof Date ? options.now : new Date();
    const retry: RetryEntry = {
      ...template,
      id: this.nextId('retry'),
      attempts: 0,
      nextAttemptAt: now.getTime(),
    };
    delete (retry as any).lastError;
    this.retries.set(retry.id, retry);
    return true;
  }

  getDeliveryState(companyId: string, notificationId: string): DeliveryState | null {
    const state = this.deliveries.get(`${companyId}:${notificationId}`);
    return state ? { ...state } : null;
  }

  getPendingRetryCount(): number {
    return this.retries.size;
  }

  /** Tenant-scoped queue stats for the observability dashboard (no payload/PII). */
  stats(companyId?: string): { pendingRetries: number; deadLetters: number; deadLetterEntries: number } {
    const cid = String(companyId ?? '').trim();
    const matches = (entry: any) => !cid || String(entry?.input?.companyId ?? entry?.companyId ?? '') === cid;
    return {
      pendingRetries: [...this.retries.values()].filter(matches).length,
      deadLetters: this.deadLetters.filter((entry) => !cid || String(entry.companyId) === cid).length,
      deadLetterEntries: [...this.deadLetterEntries.values()].filter(matches).length,
    };
  }

  clearState(): void {
    this.deliveries.clear();
    this.retries.clear();
    this.deadLetters.length = 0;
    this.deadLetterEntries.clear();
  }
}
