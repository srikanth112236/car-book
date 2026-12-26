import { Injectable, Logger, Optional } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { createHash } from 'crypto';
import { AuditLogService } from '../common/audit/audit-log.service';
import {
  InAppNotification,
  type InAppNotificationDocument,
} from '../rides/engagement/schemas/in-app-notification.schema';
import { RidesRealtimePubSubService } from '../rides/realtime/rides-realtime-pubsub.service';
import {
  createDoc,
  findOneAndUpdateLean,
  findOneLean,
  normalizeNow,
} from '../rides/rides/ride-store.utils';
import {
  findNotificationEventDefinition,
  notificationEventKey,
} from './notification-event-catalog';
import {
  CRITICAL_NOTIFICATION_CATEGORIES,
  evaluateNotificationDelivery,
  notificationCategoryForEvent,
  notificationTopicForEvent,
} from './notification-preferences.rules';
import { NotificationPreferencesService } from './notification-preferences.service';
import { PushDevicesService } from './push-devices.service';
import { FirebasePushProvider, type FirebasePushPriority } from './firebase-push.provider';
import { buildFcmRichMessage } from '../notifications/fcm-rich-payload';
import {
  getDefaultEventStyleRule,
  getDefaultRichPushConfig,
} from '../../../wheelhouse-shared/notifications/event-style-map';
import { NotificationDelivery } from './schemas/notification-delivery.schema';

/**
 * Unified server notification pipeline (Phase 1).
 *
 * One entry point (`dispatch`) for every notification to the customer or
 * captain apps:
 *   1. resolve the frozen catalog definition (or fall back to preference rules)
 *   2. evaluate topic opt-in + category push/inApp + quiet hours
 *      (critical categories bypass quiet hours; already-guarded callers may
 *      pass `skipPreferenceCheck`)
 *   3. write the unified in-app inbox row (idempotent notificationId) and
 *      publish the `inbox.updated` realtime hint
 *   4. send FCM v1 push to active devices via `FirebasePushProvider`
 *      (deduped per notificationId + deviceId, invalid tokens pruned)
 *   5. record per-device/channel deliveries in `notification_deliveries`
 *
 * All channels are best-effort and never throw into business flows; callers
 * get a structured result for logs/metrics.
 */

export type NotificationAudience = 'customer' | 'captain';

export interface NotificationDispatchInput {
  companyId: string;
  audience: NotificationAudience;
  principalId: string;
  event: string;
  title?: string;
  body?: string;
  deepLink?: string;
  data?: Record<string, any>;
  /** Deterministic dedupe key for the inbox row + logs. */
  dedupeKey?: string;
  /** Existing notification id (push/inbox) when the caller already has one. */
  notificationId?: string;
  /** Explicit inbox notificationId (engagement legacy id scheme). */
  inboxNotificationId?: string;
  /** Inbox template id (defaults to catalog event name). */
  templateId?: string;
  /** Inbox display category (defaults to catalog category). */
  inboxCategory?: string;
  /** Extra inbox metadata merged (sanitized) into the inbox row. */
  inboxMetadata?: Record<string, any>;
  /** Set by callers that already ran topic/quiet-hours/cap guards. */
  skipPreferenceCheck?: boolean;
  /** Force inbox persistence even if the catalog says push-only / disabled. */
  forceInbox?: boolean;
  /** Skip inbox persistence (e.g. critical push without inbox flag). */
  disableInbox?: boolean;
  /** Skip push (inbox-only notifications). */
  disablePush?: boolean;
  now?: Date;
  env?: NodeJS.ProcessEnv;
}

export interface NotificationDispatchPushResult {
  allowed: boolean;
  sent: number;
  failed: number;
  deduped: number;
  devices: number;
  prunedTokens: number;
  skipped?: string;
}

export interface NotificationDispatchResult {
  ok: boolean;
  event: string;
  notificationId: string;
  inboxNotificationId?: string;
  inboxCreated: boolean;
  inboxOk: boolean;
  skipped?: string;
  push: NotificationDispatchPushResult;
  /** Convenience mirrors (RewardsPushService result shape). */
  sent: number;
  failed: number;
  devices: number;
  prunedTokens: number;
}

function clean(value: unknown): string {
  return String(value ?? '').trim();
}

function sha24(value: string): string {
  return createHash('sha256').update(value).digest('hex').slice(0, 24);
}

function nonNeg(value: unknown): number {
  const num = Number(value);
  return Number.isFinite(num) && num > 0 ? Math.trunc(num) : 0;
}

function renderTemplate(template: string | undefined, data: Record<string, any> | undefined): string | undefined {
  if (!template) return undefined;
  let unresolved = false;
  const rendered = template.replace(/\{([A-Za-z][A-Za-z0-9_]*)\}/g, (_match, key: string) => {
    const value = data?.[key];
    if (value === undefined || value === null || String(value).trim() === '') {
      unresolved = true;
      return '';
    }
    return String(value).slice(0, 200);
  });
  return unresolved ? undefined : rendered;
}

function isDuplicateKey(error: any): boolean {
  return error?.code === 11000 || error?.code === 11001 || Boolean(error?.keyPattern);
}

function sanitizeInboxEntry(value: unknown, depth: number): unknown {
  if (value === undefined || value === null) return undefined;
  if (typeof value === 'string') return value.slice(0, 300);
  if (typeof value === 'number') return Number.isFinite(value) ? value : undefined;
  if (typeof value === 'boolean') return value;
  if (depth >= 2) return undefined;
  if (Array.isArray(value)) {
    return value
      .slice(0, 10)
      .map((item) => sanitizeInboxEntry(item, depth + 1))
      .filter((item) => item !== undefined);
  }
  if (typeof value === 'object') {
    const out: Record<string, any> = {};
    let count = 0;
    for (const [key, inner] of Object.entries(value as Record<string, any>)) {
      if (count >= 20) break;
      if (/(phone|otp|token|secret|password)/i.test(key)) continue;
      const safe = sanitizeInboxEntry(inner, depth + 1);
      if (safe === undefined) continue;
      out[key.slice(0, 60)] = safe;
      count += 1;
    }
    return out;
  }
  return undefined;
}

/**
 * Keep inbox payloads bounded and free of secrets/raw phones while preserving
 * shallow action objects (`[{ identifier, title }]`) used by engagement
 * notification categories.
 */
function sanitizeInboxData(data: Record<string, any> | undefined): Record<string, any> {
  const out: Record<string, any> = {};
  for (const [key, value] of Object.entries(data ?? {})) {
    if (/(phone|otp|token|secret|password)/i.test(key)) continue;
    const safe = sanitizeInboxEntry(value, 0);
    if (safe === undefined) continue;
    out[key.slice(0, 60)] = safe;
  }
  return out;
}

const EMPTY_PUSH: NotificationDispatchPushResult = {
  allowed: false,
  sent: 0,
  failed: 0,
  deduped: 0,
  devices: 0,
  prunedTokens: 0,
};

@Injectable()
export class NotificationDispatchService {
  private readonly logger = new Logger(NotificationDispatchService.name);

  constructor(
    @InjectModel(InAppNotification.name)
    private readonly inbox: Model<InAppNotificationDocument>,
    @InjectModel(NotificationDelivery.name)
    private readonly deliveries: Model<NotificationDelivery>,
    private readonly pushDevices: PushDevicesService,
    private readonly preferences: NotificationPreferencesService,
    private readonly firebase: FirebasePushProvider,
    @Optional() private readonly realtime?: RidesRealtimePubSubService,
    @Optional() private readonly audit?: AuditLogService,
  ) {}

  private async writeAudit(entry: Record<string, any>): Promise<void> {
    if (!this.audit) return;
    try {
      await this.audit.write(entry as any);
    } catch {
      /* audit is best-effort */
    }
  }

  private inboxIdFor(input: {
    companyId: string;
    audience: NotificationAudience;
    principalId: string;
    event: string;
    dedupeKey?: string;
    notificationId?: string;
    inboxNotificationId?: string;
    now: Date;
  }): string {
    if (clean(input.inboxNotificationId)) return clean(input.inboxNotificationId);
    if (clean(input.notificationId)) return clean(input.notificationId);
    const basis =
      clean(input.dedupeKey) ||
      `${input.now.toISOString().slice(0, 10)}`;
    return `inapp_${sha24(
      [
        input.companyId,
        input.audience,
        input.principalId,
        input.event,
        basis,
      ].join('|'),
    )}`;
  }

  private async publishInboxHint(input: {
    companyId: string;
    audience: NotificationAudience;
    principalId: string;
    notificationId: string;
    templateId: string;
    category?: string;
    dedupeKey?: string;
    now: Date;
  }): Promise<void> {
    if (!this.realtime) return;
    try {
      await this.realtime.publishSubjectEvent({
        companyId: input.companyId,
        role: input.audience === 'captain' ? 'captain' : 'customer',
        subjectId: input.principalId,
        event: 'inbox.updated',
        data: {
          notificationId: input.notificationId,
          templateId: input.templateId,
          category: input.category ?? null,
          ...(input.dedupeKey ? { dedupeKey: input.dedupeKey } : {}),
          asOf: input.now.toISOString(),
        },
        now: input.now,
      });
    } catch {
      /* realtime hint is best-effort */
    }
  }

  private async recordDelivery(input: {
    notificationId: string;
    channel: 'push' | 'inbox' | 'sms';
    event: string;
    companyId: string;
    audience: NotificationAudience;
    principalId: string;
    deviceId: string;
    platform?: string;
    status: 'sent' | 'skipped' | 'failed' | 'dead';
    provider?: string;
    providerMessageId?: string;
    errorCode?: string;
    reason?: string;
    now: Date;
  }): Promise<void> {
    try {
      await findOneAndUpdateLean(
        this.deliveries,
        {
          notificationId: input.notificationId,
          deviceId: input.deviceId,
          channel: input.channel,
        },
        {
          $set: {
            event: input.event,
            companyId: input.companyId,
            audience: input.audience,
            principalId: input.principalId,
            ...(input.platform ? { platform: input.platform } : {}),
            status: input.status,
            ...(input.provider ? { provider: input.provider } : {}),
            ...(input.providerMessageId ? { providerMessageId: input.providerMessageId } : {}),
            ...(input.errorCode ? { errorCode: input.errorCode } : {}),
            ...(input.reason ? { reason: input.reason } : {}),
            lastAttemptAt: input.now,
            ...(input.status === 'sent' ? { sentAt: input.now } : {}),
          },
          $inc: { attempts: 1 },
          $setOnInsert: {
            notificationId: input.notificationId,
            deviceId: input.deviceId,
            channel: input.channel,
          },
        },
        { upsert: true, new: true },
      );
    } catch (error: any) {
      this.logger.warn(`delivery log write failed: ${error?.message ?? error}`);
    }
  }

  /**
   * Dispatch one notification through inbox + FCM v1. Never throws for
   * channel/provider failures; returns a structured summary.
   */
  async dispatch(input: NotificationDispatchInput): Promise<NotificationDispatchResult> {
    const companyId = clean(input?.companyId);
    const audience = input?.audience === 'captain' ? 'captain' : 'customer';
    const principalId = clean(input?.principalId);
    const event = clean(input?.event).toLowerCase();
    const now = normalizeNow(input?.now);
    if (!companyId || !principalId || !event) {
      return {
        ok: false,
        event,
        notificationId: '',
        inboxCreated: false,
        inboxOk: false,
        skipped: 'invalid_input',
        push: { ...EMPTY_PUSH, skipped: 'invalid_input' },
        sent: 0,
        failed: 0,
        devices: 0,
        prunedTokens: 0,
      };
    }

    const def = findNotificationEventDefinition(audience, event);
    const templateData = input.data ?? {};
    const title =
      clean(input.title) ||
      renderTemplate(def?.title, templateData) ||
      def?.title ||
      'Kwiqdo update';
    const body =
      input.body !== undefined
        ? clean(input.body)
        : renderTemplate(def?.body, templateData) ||
          (def?.body && !/\{[^}]+\}/.test(def.body) ? def.body : undefined);
    const catalogDeepLink =
      renderTemplate(def?.deepLink, templateData) ||
      (def?.deepLink && !/\{[^}]+\}/.test(def.deepLink) ? def.deepLink : undefined);
    const deepLink = clean(input.deepLink) || catalogDeepLink || undefined;
    const inboxId = this.inboxIdFor({
      companyId,
      audience,
      principalId,
      event,
      dedupeKey: input.dedupeKey,
      notificationId: input.notificationId,
      inboxNotificationId: input.inboxNotificationId,
      now,
    });
    const pushNotificationId = clean(input.notificationId) || inboxId;
    const fallbackCategory = notificationCategoryForEvent(event);
    const category = def?.category ?? fallbackCategory;
    const topic = def?.topic ?? notificationTopicForEvent(event);
    const critical =
      def?.critical === true ||
      (category !== null && CRITICAL_NOTIFICATION_CATEGORIES.has(category));
    const priority: FirebasePushPriority =
      def?.priority ?? (critical ? 'high' : 'normal');
    const templateId = clean(input.templateId) || def?.event || event;

    // 1) Preference / policy gate
    let pushAllowed = true;
    let inboxPrefAllowed = true;
    let pushSkipReason: string | undefined;
    if (input.skipPreferenceCheck !== true) {
      let prefs: any = null;
      try {
        prefs = await this.preferences.getMine(companyId, audience, principalId);
      } catch {
        prefs = null; // fail-open on preference read errors (critical alerts never lost)
      }
      if (prefs) {
        if (topic && (prefs as any)[topic] === false) {
          const skipped = 'topic_disabled';
          return {
            ok: false,
            event,
            notificationId: pushNotificationId,
            inboxNotificationId: inboxId,
            inboxCreated: false,
            inboxOk: false,
            skipped,
            push: { ...EMPTY_PUSH, skipped },
            sent: 0,
            failed: 0,
            devices: 0,
            prunedTokens: 0,
          };
        }
        const pushDecision = evaluateNotificationDelivery({
          preferences: prefs,
          event,
          now,
          channel: 'push',
        });
        const inboxDecision = evaluateNotificationDelivery({
          preferences: prefs,
          event,
          now,
          channel: 'inApp',
        });
        pushAllowed = pushDecision.allowed;
        inboxPrefAllowed = inboxDecision.allowed;
        if (!pushAllowed) pushSkipReason = pushDecision.reason ?? 'category_push_disabled';
        if (!pushAllowed && !inboxPrefAllowed) {
          const skipped = pushDecision.reason ?? inboxDecision.reason ?? 'category_push_disabled';
          return {
            ok: false,
            event,
            notificationId: pushNotificationId,
            inboxNotificationId: inboxId,
            inboxCreated: false,
            inboxOk: false,
            skipped,
            push: { ...EMPTY_PUSH, skipped },
            sent: 0,
            failed: 0,
            devices: 0,
            prunedTokens: 0,
          };
        }
      }
    }

    // 2) Inbox row + realtime hint
    const inboxChannelInCatalog = def ? def.channels.inbox : true;
    const inboxRequested =
      input.disableInbox !== true &&
      inboxPrefAllowed &&
      (input.forceInbox === true || inboxChannelInCatalog);
    let inboxCreated = false;
    let inboxOk = false;
    if (inboxRequested) {
      const data = sanitizeInboxData(input.data);
      try {
        await createDoc(this.inbox, {
          notificationId: inboxId,
          companyId,
          subjectType: audience,
          subjectId: principalId,
          templateId,
          eventType: event,
          ...(category ? { category: input.inboxCategory || category } : {}),
          title: title.slice(0, 200) || 'Kwiqdo update',
          ...(body ? { body: body.slice(0, 2000) } : {}),
          ...(deepLink ? { deepLink: deepLink.slice(0, 1024) } : {}),
          data,
          read: false,
          deliveredAt: now,
          metadata: {
            ...sanitizeInboxData(input.inboxMetadata),
            ...(input.dedupeKey ? { dedupeKey: input.dedupeKey } : {}),
            source: 'notification_dispatch',
          },
          createdAt: now,
          updatedAt: now,
        });
        inboxCreated = true;
        inboxOk = true;
      } catch (error: any) {
        if (isDuplicateKey(error)) {
          const existing = await findOneLean(this.inbox, { notificationId: inboxId });
          inboxOk = Boolean(existing);
          inboxCreated = false;
        } else {
          this.logger.warn(`inbox persist failed: ${error?.message ?? error}`);
        }
      }
      if (inboxCreated) {
        await this.publishInboxHint({
          companyId,
          audience,
          principalId,
          notificationId: inboxId,
          templateId,
          category: input.inboxCategory || category || undefined,
          dedupeKey: input.dedupeKey,
          now,
        });
      }
      await this.recordDelivery({
        notificationId: inboxId,
        channel: 'inbox',
        event,
        companyId,
        audience,
        principalId,
        deviceId: 'inbox',
        status: inboxCreated ? 'sent' : inboxOk ? 'skipped' : 'failed',
        reason: inboxCreated ? undefined : inboxOk ? 'duplicate' : 'persist_failed',
        now,
      });
    }

    // 3) Push (FCM v1) to active devices
    const pushFeatureEnabled =
      typeof (this.firebase as any)?.isEnabled === 'function'
        ? this.firebase.isEnabled(input.env)
        : true;
    const pushChannelInCatalog = def ? def.channels.push : true;
    const pushWanted =
      input.disablePush !== true &&
      pushAllowed &&
      pushChannelInCatalog &&
      pushFeatureEnabled;
    let pushResult: NotificationDispatchPushResult = {
      allowed: pushWanted,
      sent: 0,
      failed: 0,
      deduped: 0,
      devices: 0,
      prunedTokens: 0,
      ...(pushWanted
        ? {}
        : { skipped: pushFeatureEnabled ? (pushSkipReason ?? 'push_disabled') : 'push_disabled' }),
    };
    if (pushWanted) {
      let devices: any[] = [];
      try {
        devices = await this.pushDevices.listActiveDevices(companyId, audience, principalId);
      } catch (error: any) {
        this.logger.warn(`push device lookup failed: ${error?.message ?? error}`);
        pushResult = { ...pushResult, skipped: 'device_lookup_failed' };
      }
      pushResult.devices = devices.length;
      if (pushResult.skipped === undefined && devices.length === 0) {
        pushResult.skipped = 'no_active_device';
      }
      const collapseKey = `notif:${companyId}:${audience}:${pushNotificationId}`;
      for (const device of devices) {
        const deviceId = clean(device?.deviceId) || String(device?._id ?? '');
        const platform = String(device?.platform ?? '').toLowerCase() === 'ios' ? 'ios' : 'android';
        const token = clean(device?.pushToken);
        if (!token) {
          pushResult.failed += 1;
          continue;
        }
        const existing = await findOneLean(this.deliveries, {
          notificationId: pushNotificationId,
          deviceId,
          channel: 'push',
        }).catch(() => null);
        if (existing && String((existing as any).status) === 'sent') {
          pushResult.deduped += 1;
          continue;
        }
        const defaultRule = getDefaultEventStyleRule(event, audience);
        const resolvedPushConfig =
          (input.data as any)?.pushConfig ?? getDefaultRichPushConfig(event, audience);
        const richData =
          process.env.PUSH_RICH_ENABLED === 'true'
            ? buildFcmRichMessage({
                eventKey: event,
                title,
                body: body ?? '',
                deepLink,
                platform,
                pushConfig: resolvedPushConfig,
                clientPushEngine: 'notifee_v2',
                meta: {
                  ...(defaultRule?.meta ?? {}),
                  ...(input.data ?? {}),
                },
                richEnabled: true,
              }).data
            : input.data;
        const result = await this.firebase.sendToDevice({
          token,
          platform,
          notificationId: pushNotificationId,
          event,
          title,
          body,
          deepLink,
          data: richData,
          priority,
          silentUpdate: def?.silentUpdate === true || priority === 'silent',
          ttlSec: def?.ttlSec ?? 3600,
          collapseKey,
          interruptionLevel:
            priority === 'critical' || priority === 'high' ? 'time-sensitive' : 'active',
        });
        const nextStatus: 'sent' | 'skipped' | 'failed' | 'dead' = result.ok
          ? 'sent'
          : result.skipped
            ? 'skipped'
            : result.invalidToken
              ? 'dead'
              : 'failed';
        await this.recordDelivery({
          notificationId: pushNotificationId,
          channel: 'push',
          event,
          companyId,
          audience,
          principalId,
          deviceId,
          platform,
          status: nextStatus,
          provider:
            result.skipped && result.errorCode === 'PROVIDER_UNAVAILABLE'
              ? 'fcm_v1_unavailable'
              : 'fcm_v1',
          providerMessageId: result.messageId,
          errorCode: result.errorCode,
          reason: result.skipped ? 'skipped' : undefined,
          now,
        });
        if (result.ok) {
          pushResult.sent += 1;
        } else if (result.invalidToken) {
          pushResult.failed += 1;
          pushResult.prunedTokens += 1;
          await this.pushDevices
            .markInvalid(String(device?._id ?? ''), result.errorCode || 'INVALID_TOKEN', now)
            .catch(() => undefined);
        } else if (result.skipped) {
          if (!pushResult.skipped) pushResult.skipped = 'provider_unavailable';
        } else {
          pushResult.failed += 1;
        }
      }
    }
    if (!pushResult.sent && !pushResult.failed && !pushResult.deduped && !pushResult.skipped && pushResult.devices > 0) {
      pushResult.skipped = 'no_active_device';
    }

    const ok = inboxOk || pushResult.sent > 0 || pushResult.deduped > 0;
    const skipped = !ok
      ? pushResult.skipped ?? (inboxRequested ? 'inbox_failed' : 'not_dispatched')
      : undefined;

    const result: NotificationDispatchResult = {
      ok,
      event,
      notificationId: pushNotificationId,
      inboxNotificationId: inboxId,
      inboxCreated,
      inboxOk,
      ...(skipped ? { skipped } : {}),
      push: pushResult,
      sent: pushResult.sent,
      failed: pushResult.failed,
      devices: pushResult.devices,
      prunedTokens: pushResult.prunedTokens,
    };

    await this.writeAudit({
      companyId,
      actorId: 'notification_dispatch',
      action: 'notifications.dispatch',
      entity: 'notifications.dispatch',
      entityId: pushNotificationId,
      after: {
        eventId: notificationEventKey(audience, event),
        audience,
        principalId,
        inboxCreated,
        inboxOk,
        pushSent: pushResult.sent,
        pushFailed: pushResult.failed,
        pushDeduped: pushResult.deduped,
        prunedTokens: pushResult.prunedTokens,
        ...(skipped ? { skipped } : {}),
      },
    });

    return result;
  }
}
