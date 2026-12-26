import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { createHash } from 'node:crypto';
import { Model } from 'mongoose';
import { AuditLogService } from '../../common/audit/audit-log.service';
import {
  DELIVERY_MESSAGING_TRANSPORT,
  type DeliveryMessagingTransport,
} from '../../delivery/notifications/delivery-messaging.transport';
import { DeliveryMetricsService } from '../../delivery/observability/delivery-metrics.service';
import { RewardsPushService, type RewardsPushResult } from '../../delivery/rewards/rewards-push.service';
import { RewardsRealtimePublisherService } from '../../delivery/rewards/rewards-realtime-publisher.service';
import { NotificationPreferencesService } from '../../push/notification-preferences.service';
import {
  NotificationDispatchService,
  type NotificationDispatchResult,
} from '../../push/notification-dispatch.service';
import {
  createDoc,
  findManyLean,
  findOneLean,
  normalizeNow,
  updateOneModel,
} from '../rides/ride-store.utils';
import {
  ENGAGEMENT_CHANNEL_POLICIES,
  engagementDedupeKey,
  engagementIstDayKey,
  engagementIstMonthKey,
  evaluateEngagementPushGuard,
  evaluateSmsFallbackPolicy,
  getEngagementTemplateDefinition,
  isEngagementTopicEnabled,
  renderEngagementTemplate,
  resolveEngagementFeatureFlags,
  resolveEngagementPushConfig,
  resolveEngagementRuntimeConfig,
  type EngagementChannelPolicy,
  type EngagementSubjectType,
  type SmsCriticalKind,
} from './engagement-push.rules';
import {
  EngagementPushLog,
  type EngagementPushLogDocument,
} from './schemas/engagement-push-log.schema';
import {
  EngagementMuteRule,
  type EngagementMuteRuleDocument,
} from './schemas/engagement-mute-rule.schema';
import {
  EngagementTemplateConfig,
  type EngagementTemplateConfigDocument,
} from './schemas/engagement-template-config.schema';
import {
  InAppNotification,
  type InAppNotificationDocument,
} from './schemas/in-app-notification.schema';
import {
  SmsFallbackLog,
  type SmsFallbackLogDocument,
} from './schemas/sms-fallback-log.schema';

function clean(value: unknown): string {
  return String(value ?? '').trim();
}

function isDuplicateKey(error: any): boolean {
  return error?.code === 11000 || Boolean(error?.keyPattern);
}

function sha24(value: string): string {
  return createHash('sha256').update(value).digest('hex').slice(0, 24);
}

function hashPhone(phone: string): string {
  const digits = phone.replace(/\D/g, '');
  return createHash('sha256').update(`sms:${digits.slice(-10)}`).digest('hex').slice(0, 40);
}

export interface EngagementDispatchInput {
  companyId: string;
  subjectType: EngagementSubjectType;
  subjectId: string;
  templateId: string;
  variables?: Record<string, unknown>;
  /** Optional raw phone for critical SMS fallback (never persisted). */
  phone?: string;
  now?: Date;
  env?: NodeJS.ProcessEnv;
  istDate?: string;
}

export interface EngagementPushResult {
  dispatched: boolean;
  skipped?: string;
  templateId?: string;
  title?: string;
  body?: string;
  deepLink?: string;
  dedupeKey?: string;
  istDate?: string;
  channel?: 'in_app' | 'fcm' | 'sms';
  inboxCreated?: boolean;
  fcmSent?: number;
  fcmFailed?: number;
  devices?: number;
  prunedTokens?: number;
  smsUsed?: boolean;
  smsBlockedReason?: string;
  mutedUntil?: string;
  actionCategory?: string | null;
}

export interface CriticalNotificationInput {
  companyId: string;
  subjectType: EngagementSubjectType;
  subjectId: string;
  event: string;
  title: string;
  body?: string;
  deepLink?: string;
  data?: Record<string, any>;
  /** Optional raw phone for SMS fallback; never stored in logs. */
  phone?: string;
  criticalKind: SmsCriticalKind;
  minutesToScheduledPickup?: number;
  templateId?: string;
  channelPolicy?: EngagementChannelPolicy;
  smsFallbackEnabled?: boolean;
  persistInbox?: boolean;
  dedupeKey?: string;
  now?: Date;
  env?: NodeJS.ProcessEnv;
}

/**
 * Engagement channel router (Phase 3).
 *
 * Order of delivery: unified in-app inbox (free, always primary) + realtime
 * hint -> shared FCM provider dispatch (with invalid-token pruning) -> strict
 * SMS fallback policy (critical-only; engagement/promo templates hard-blocked).
 * Every attempt is guarded by template/topic opt-in, active auto-mute, hard
 * 22:00-07:00 IST quiet hours, max 2 pushes/user/IST day, and deterministic
 * dedupe key claims in `engagement_push_logs`.
 */
@Injectable()
export class EngagementPushService {
  private readonly logger = new Logger(EngagementPushService.name);

  constructor(
    @InjectModel(EngagementPushLog.name)
    private readonly pushLogs: Model<EngagementPushLogDocument>,
    @InjectModel(EngagementMuteRule.name)
    private readonly muteRules: Model<EngagementMuteRuleDocument>,
    @InjectModel(EngagementTemplateConfig.name)
    private readonly templateConfigs: Model<EngagementTemplateConfigDocument>,
    @InjectModel(InAppNotification.name)
    private readonly inbox: Model<InAppNotificationDocument>,
    @InjectModel(SmsFallbackLog.name)
    private readonly smsLogs: Model<SmsFallbackLogDocument>,
    @Optional() private readonly notificationPreferences?: NotificationPreferencesService,
    @Optional() private readonly rewardsPush?: RewardsPushService,
    @Optional() private readonly realtime?: RewardsRealtimePublisherService,
    @Optional()
    @Inject(DELIVERY_MESSAGING_TRANSPORT)
    private readonly messaging?: DeliveryMessagingTransport,
    @Optional() private readonly metrics?: DeliveryMetricsService,
    @Optional() private readonly audit?: AuditLogService,
    /** Phase 1 unified pipeline (preferences + inbox + FCM v1 + delivery log). */
    @Optional() private readonly dispatcher?: NotificationDispatchService,
  ) {}

  private pushResultFromDispatch(dispatch: NotificationDispatchResult): RewardsPushResult {
    return {
      sent: dispatch.push.sent,
      failed: dispatch.push.failed,
      devices: dispatch.push.devices,
      ...(dispatch.push.prunedTokens > 0 ? { prunedTokens: dispatch.push.prunedTokens } : {}),
      ...(dispatch.push.skipped ? { skipped: dispatch.push.skipped } : {}),
    };
  }

  private async countRows(model: any, filter: Record<string, any>): Promise<number> {
    if (model && typeof model.countDocuments === 'function') {
      try {
        const count = Number(await model.countDocuments(filter));
        if (Number.isFinite(count) && count >= 0) return Math.floor(count);
      } catch {
        /* fall back to lean scan */
      }
    }
    const rows = await findManyLean(model, filter);
    return rows.length;
  }

  private async writeAudit(entry: Record<string, any>): Promise<void> {
    if (!this.audit) return;
    try {
      await this.audit.write(entry as any);
    } catch {
      /* audit best-effort */
    }
  }

  private safeInboxVariables(variables: Record<string, unknown> | undefined): Record<string, any> {
    const out: Record<string, any> = {};
    for (const [key, value] of Object.entries(variables ?? {})) {
      if (/(phone|otp|token|secret|password)/i.test(key)) continue;
      if (value === undefined || value === null) continue;
      if (typeof value === 'object') continue;
      out[key] = typeof value === 'string' ? value.slice(0, 300) : value;
    }
    return out;
  }

  private async writeSmsLog(input: {
    companyId: string;
    subjectType: EngagementSubjectType;
    subjectId: string;
    templateId?: string;
    eventType: string;
    dedupeKey: string;
    channelPolicy?: string;
    status: 'sent' | 'failed' | 'blocked' | 'skipped';
    reason?: string;
    criticalKind?: string;
    costPaise?: number;
    phone?: string;
    provider?: string;
    providerMessageId?: string;
    now: Date;
    metadata?: Record<string, any>;
  }): Promise<any> {
    const smsKey = `${input.dedupeKey}:sms`;
    const doc: Record<string, any> = {
      companyId: input.companyId,
      subjectType: input.subjectType,
      subjectId: input.subjectId,
      ...(input.templateId ? { templateId: input.templateId } : {}),
      eventType: input.eventType,
      dedupeKey: smsKey,
      channel: 'sms',
      status: input.status,
      ...(input.reason ? { reason: input.reason } : {}),
      ...(input.criticalKind ? { criticalKind: input.criticalKind } : {}),
      ...(input.channelPolicy ? { channelPolicy: input.channelPolicy } : {}),
      ...(input.phone ? { phoneHash: hashPhone(input.phone) } : {}),
      ...(input.provider ? { provider: input.provider } : {}),
      ...(input.providerMessageId ? { providerMessageId: input.providerMessageId } : {}),
      costPaise: Math.max(0, Math.trunc(Number(input.costPaise) || 0)),
      istDate: engagementIstDayKey(input.now),
      istMonthKey: engagementIstMonthKey(input.now),
      ...(input.status === 'sent' || input.status === 'failed' ? { sentAt: input.now } : {}),
      metadata: input.metadata ?? {},
      createdAt: input.now,
      updatedAt: input.now,
    };
    try {
      return await createDoc(this.smsLogs, doc);
    } catch (error) {
      if (!isDuplicateKey(error)) throw error;
      return findOneLean(this.smsLogs, { dedupeKey: smsKey });
    }
  }

  private async attemptSmsSend(input: {
    companyId: string;
    subjectType: EngagementSubjectType;
    subjectId: string;
    templateId?: string;
    eventType: string;
    dedupeKey: string;
    channelPolicy: string;
    criticalKind: SmsCriticalKind;
    phone: string;
    title: string;
    body?: string;
    data?: Record<string, any>;
    costPaise: number;
    now: Date;
  }): Promise<{ sent: boolean; reason?: string; messageId?: string; provider?: string }> {
    if (!this.messaging) {
      await this.writeSmsLog({
        ...input,
        status: 'blocked',
        reason: 'provider_unavailable',
        criticalKind: input.criticalKind,
        now: input.now,
      });
      return { sent: false, reason: 'provider_unavailable' };
    }
    let result: any = null;
    try {
      result = await this.messaging.send({
        channel: 'sms',
        to: input.phone,
        title: input.title,
        body: input.body,
        notificationId: `${input.dedupeKey}:sms`,
        eventSeq: 0,
        data: input.data,
      });
    } catch (error: any) {
      await this.writeSmsLog({
        ...input,
        status: 'failed',
        reason: String(error?.message ?? error ?? 'send_failed').slice(0, 200),
        criticalKind: input.criticalKind,
        now: input.now,
      });
      return { sent: false, reason: 'delivery_failed' };
    }
    const sent = result?.delivered === true;
    await this.writeSmsLog({
      ...input,
      status: sent ? 'sent' : 'failed',
      reason: sent ? undefined : 'not_delivered',
      criticalKind: input.criticalKind,
      costPaise: sent ? input.costPaise : 0,
      provider: result?.provider ? String(result.provider) : undefined,
      providerMessageId: result?.messageId ? String(result.messageId) : undefined,
      now: input.now,
    });
    return {
      sent,
      ...(sent ? {} : { reason: 'not_delivered' }),
      ...(result?.messageId ? { messageId: String(result.messageId) } : {}),
      ...(result?.provider ? { provider: String(result.provider) } : {}),
    };
  }

  private async fcmDispatch(input: {
    companyId: string;
    subjectType: EngagementSubjectType;
    subjectId: string;
    event: string;
    title: string;
    body?: string;
    deepLink?: string;
    data?: Record<string, any>;
    notificationId: string;
  }): Promise<RewardsPushResult> {
    if (!this.rewardsPush) {
      return { sent: 0, failed: 0, devices: 0, skipped: 'push_unavailable' };
    }
    try {
      return await this.rewardsPush.sendToPrincipal(
        {
          companyId: input.companyId,
          audience: input.subjectType,
          principalId: input.subjectId,
          event: input.event,
          title: input.title,
          body: input.body,
          deepLink: input.deepLink,
          data: input.data,
          notificationId: input.notificationId,
        },
        { skipPreferenceCheck: true },
      );
    } catch (error: any) {
      this.logger.warn(`engagement FCM dispatch failed: ${error?.message ?? error}`);
      return { sent: 0, failed: 1, devices: 0, skipped: 'send_failed' };
    }
  }

  private async persistInbox(input: {
    companyId: string;
    subjectType: EngagementSubjectType;
    subjectId: string;
    templateId: string;
    category?: string;
    title: string;
    body?: string;
    deepLink?: string;
    data?: Record<string, any>;
    dedupeKey: string;
    now: Date;
    istDate: string;
    metadata?: Record<string, any>;
  }): Promise<{ notificationId: string; created: boolean; ok: boolean }> {
    const notificationId = `inapp_${sha24(
      [input.companyId, input.subjectType, input.subjectId, input.templateId, input.istDate].join('|'),
    )}`;
    try {
      await createDoc(this.inbox, {
        notificationId,
        companyId: input.companyId,
        subjectType: input.subjectType,
        subjectId: input.subjectId,
        templateId: input.templateId,
        eventType: input.templateId,
        ...(input.category ? { category: input.category } : {}),
        title: input.title.slice(0, 200) || 'Kwiqdo update',
        ...(input.body ? { body: input.body.slice(0, 2000) } : {}),
        ...(input.deepLink ? { deepLink: input.deepLink.slice(0, 1024) } : {}),
        data: input.data ?? {},
        read: false,
        deliveredAt: input.now,
        metadata: { dedupeKey: input.dedupeKey, ...(input.metadata ?? {}) },
        createdAt: input.now,
        updatedAt: input.now,
      });
      return { notificationId, created: true, ok: true };
    } catch (error) {
      if (isDuplicateKey(error)) {
        const existing = await findOneLean(this.inbox, { notificationId });
        return { notificationId: String(existing?.notificationId ?? notificationId), created: false, ok: true };
      }
      this.logger.warn(`engagement inbox persist failed: ${(error as any)?.message ?? error}`);
      return { notificationId, created: false, ok: false };
    }
  }

  private async publishInboxHint(input: {
    companyId: string;
    subjectType: EngagementSubjectType;
    subjectId: string;
    notificationId: string;
    templateId: string;
    category?: string;
    dedupeKey: string;
    now: Date;
  }): Promise<void> {
    if (!this.realtime) return;
    try {
      const payload = {
        notificationId: input.notificationId,
        templateId: input.templateId,
        category: input.category ?? null,
        dedupeKey: input.dedupeKey,
        asOf: input.now.toISOString(),
      };
      if (input.subjectType === 'captain') {
        await this.realtime.publishCaptain(input.companyId, input.subjectId, 'inbox.updated', payload, input.now);
      } else {
        await this.realtime.publishCustomer(input.companyId, input.subjectId, 'inbox.updated', payload, input.now);
      }
    } catch {
      /* realtime hints are best-effort */
    }
  }

  private async writeSkippedPushLog(input: {
    companyId: string;
    subjectType: EngagementSubjectType;
    subjectId: string;
    templateId: string;
    dedupeKey: string;
    istDate: string;
    reason: string;
    now: Date;
    metadata?: Record<string, any>;
  }): Promise<boolean> {
    try {
      await createDoc(this.pushLogs, {
        companyId: input.companyId,
        subjectType: input.subjectType,
        subjectId: input.subjectId,
        templateId: input.templateId,
        dedupeKey: input.dedupeKey,
        istDate: input.istDate,
        channel: 'in_app',
        status: 'skipped',
        reason: input.reason,
        deviceCount: 0,
        metadata: input.metadata ?? {},
        version: 1,
        createdAt: input.now,
        updatedAt: input.now,
      });
      return true;
    } catch (error) {
      if (isDuplicateKey(error)) return false;
      throw error;
    }
  }

  /** Dispatch one engagement template through inbox -> FCM -> SMS policy. */
  async dispatchEngagement(
    input: EngagementDispatchInput,
  ): Promise<EngagementPushResult> {
    const env = input?.env ?? process.env;
    const flags = resolveEngagementFeatureFlags(env);
    const templateId = clean(input?.templateId);
    if (!flags.pushesEnabled) {
      return { dispatched: false, skipped: 'feature_disabled', templateId };
    }
    const companyId = clean(input?.companyId);
    const subjectType = input?.subjectType;
    const subjectId = clean(input?.subjectId);
    if (
      !companyId ||
      !subjectId ||
      (subjectType !== 'customer' && subjectType !== 'captain')
    ) {
      return { dispatched: false, skipped: 'invalid_input', templateId };
    }
    const def = getEngagementTemplateDefinition(templateId);
    if (!def) {
      return { dispatched: false, skipped: 'unknown_template', templateId };
    }
    const now = normalizeNow(input?.now ?? new Date());
    const istDate = clean(input?.istDate) || engagementIstDayKey(now);
    let dedupeKey: string;
    try {
      dedupeKey = engagementDedupeKey({ subjectId, templateId, istDate });
    } catch {
      return { dispatched: false, skipped: 'invalid_input', templateId };
    }

    const [existingLog, configRow, muteRow] = await Promise.all([
      findOneLean(this.pushLogs, { companyId, subjectType, subjectId, dedupeKey }),
      findOneLean(this.templateConfigs, { companyId, templateId }),
      findOneLean(this.muteRules, { companyId, subjectType, subjectId, templateId }),
    ]);
    if (existingLog) {
      return {
        dispatched: false,
        skipped: 'duplicate',
        templateId,
        dedupeKey,
        istDate,
      };
    }
    const prefs = this.notificationPreferences
      ? await this.notificationPreferences
          .getMine(companyId, subjectType, subjectId)
          .catch(() => null)
      : null;
    const topicEnabled = prefs ? isEngagementTopicEnabled(prefs as any, def.topic) : true;
    const sentToday = await this.countRows(this.pushLogs, {
      companyId,
      subjectType,
      subjectId,
      istDate,
      status: { $in: ['pending', 'sent'] },
    });
    const pushConfig = resolveEngagementPushConfig(env);
    const guard = evaluateEngagementPushGuard({
      now,
      sentToday,
      templateId,
      templateEnabled: configRow ? configRow.enabled !== false : true,
      topicEnabled,
      mutedUntil: muteRow?.mutedUntil,
      dedupeExists: false,
      config: { dailyCap: pushConfig.dailyCap },
    });
    if (!guard.allowed) {
      const reason = guard.reason ?? 'blocked';
      const logged = await this.writeSkippedPushLog({
        companyId,
        subjectType,
        subjectId,
        templateId,
        dedupeKey,
        istDate,
        reason,
        now,
      });
      this.metrics?.inc('engagement_push_total', {
        audience: subjectType,
        templateId,
        result: 'blocked',
        reason,
      });
      return {
        dispatched: false,
        skipped: logged ? reason : 'duplicate',
        templateId,
        dedupeKey,
        istDate,
        ...(muteRow?.mutedUntil ? { mutedUntil: new Date(muteRow.mutedUntil).toISOString() } : {}),
      };
    }

    // Claim the deterministic dedupe key before any I/O side effects.
    try {
      await createDoc(this.pushLogs, {
        companyId,
        subjectType,
        subjectId,
        templateId,
        dedupeKey,
        istDate,
        channel: 'in_app',
        status: 'pending',
        deviceCount: 0,
        metadata: {},
        version: 1,
        createdAt: now,
        updatedAt: now,
      });
    } catch (error) {
      if (isDuplicateKey(error)) {
        return { dispatched: false, skipped: 'duplicate', templateId, dedupeKey, istDate };
      }
      throw error;
    }

    const rendered = renderEngagementTemplate(templateId, input?.variables ?? {}, {
      audience: subjectType,
    });
    if (!rendered) {
      await updateOneModel(this.pushLogs, { dedupeKey }, {
        $set: { status: 'failed', reason: 'render_failed', updatedAt: now },
      });
      return { dispatched: false, skipped: 'render_failed', templateId, dedupeKey, istDate };
    }
    const inboxData = {
      ...this.safeInboxVariables(input?.variables),
      templateId,
      dedupeKey,
      ...(rendered.notificationCategory
        ? { actionCategory: rendered.notificationCategory }
        : {}),
      ...(rendered.actions.length
        ? { actions: rendered.actions.map((action) => ({ ...action })) }
        : {}),
    };
    let inboxResult: { notificationId: string; created: boolean; ok: boolean };
    let pushResult: RewardsPushResult;
    if (this.dispatcher) {
      const inboxNotificationId = `inapp_${sha24(
        [companyId, subjectType, subjectId, templateId, istDate].join('|'),
      )}`;
      const dispatch = await this.dispatcher.dispatch({
        companyId,
        audience: subjectType,
        principalId: subjectId,
        event: templateId,
        title: rendered.title,
        body: rendered.body,
        deepLink: rendered.deepLink,
        data: inboxData,
        dedupeKey,
        notificationId: inboxNotificationId,
        inboxNotificationId,
        templateId,
        inboxCategory: rendered.category,
        inboxMetadata: { notificationCategory: rendered.notificationCategory ?? null },
        skipPreferenceCheck: true,
        forceInbox: true,
        now,
        env,
      });
      inboxResult = {
        notificationId: dispatch.inboxNotificationId || inboxNotificationId,
        created: dispatch.inboxCreated,
        ok: dispatch.inboxOk,
      };
      pushResult = this.pushResultFromDispatch(dispatch);
    } else {
      inboxResult = await this.persistInbox({
        companyId,
        subjectType,
        subjectId,
        templateId,
        category: rendered.category,
        title: rendered.title,
        body: rendered.body,
        deepLink: rendered.deepLink,
        data: inboxData,
        dedupeKey,
        now,
        istDate,
        metadata: { notificationCategory: rendered.notificationCategory ?? null },
      });
      if (inboxResult.created) {
        await this.publishInboxHint({
          companyId,
          subjectType,
          subjectId,
          notificationId: inboxResult.notificationId,
          templateId,
          category: rendered.category,
          dedupeKey,
          now,
        });
      }
      pushResult = await this.fcmDispatch({
        companyId,
        subjectType,
        subjectId,
        event: templateId,
        title: rendered.title,
        body: rendered.body,
        deepLink: rendered.deepLink,
        data: inboxData,
        notificationId: inboxResult.notificationId,
      });
    }
    const fcmDelivered = Number(pushResult.sent ?? 0) > 0;
    const prunedTokens = Number(pushResult.prunedTokens ?? 0) || 0;

    let smsUsed = false;
    let smsBlockedReason: string | undefined;
    const channelPolicy: string =
      configRow?.channelPolicy &&
      (ENGAGEMENT_CHANNEL_POLICIES as readonly string[]).includes(String(configRow.channelPolicy))
        ? String(configRow.channelPolicy)
        : rendered.channelPolicy;
    const smsRequested =
      configRow?.smsFallbackEnabled === true ||
      channelPolicy === 'sms_fallback_allowed';
    if (!fcmDelivered && smsRequested) {
      const runtime = resolveEngagementRuntimeConfig(env);
      const [dailySmsCount, monthlySpendPaise] = await Promise.all([
        this.countRows(this.smsLogs, {
          companyId,
          subjectType,
          subjectId,
          istDate,
          status: 'sent',
        }),
        this.smsMonthlySpend(companyId, engagementIstMonthKey(now)),
      ]);
      const decision = evaluateSmsFallbackPolicy({
        templateId,
        eventType: templateId,
        channelPolicy,
        smsFallbackEnabled: flags.smsFallbackEnabled && configRow?.smsFallbackEnabled === true,
        criticalKind: 'other',
        hasValidPushToken: Number(pushResult.devices ?? 0) > 0,
        fcmFailed: !fcmDelivered,
        dailySmsCount,
        dailySmsCap: runtime.smsDailyCap,
        monthlySpendPaise,
        monthlyBudgetCapPaise: runtime.smsMonthlyBudgetCapPaise,
        estimatedCostPaise: runtime.smsCostPaise,
      });
      if (decision.allowed && clean(input?.phone)) {
        const sent = await this.attemptSmsSend({
          companyId,
          subjectType,
          subjectId,
          templateId,
          eventType: templateId,
          dedupeKey,
          channelPolicy,
          criticalKind: 'other',
          phone: clean(input.phone),
          title: rendered.title,
          body: rendered.body,
          data: inboxData,
          costPaise: decision.estimatedCostPaise,
          now,
        });
        smsUsed = sent.sent;
        if (!smsUsed) smsBlockedReason = sent.reason ?? 'delivery_failed';
      } else {
        smsBlockedReason = decision.allowed ? 'no_phone' : decision.reason;
        await this.writeSmsLog({
          companyId,
          subjectType,
          subjectId,
          templateId,
          eventType: templateId,
          dedupeKey,
          channelPolicy,
          status: 'blocked',
          reason: smsBlockedReason,
          criticalKind: 'other',
          phone: clean(input?.phone) || undefined,
          now,
        });
      }
    }

    const delivered = inboxResult.ok || fcmDelivered || smsUsed;
    const channel: 'in_app' | 'fcm' | 'sms' = fcmDelivered ? 'fcm' : smsUsed ? 'sms' : 'in_app';
    const finalStatus = delivered ? 'sent' : 'failed';
    const metadata = {
      fcmSent: Number(pushResult.sent ?? 0) || 0,
      fcmFailed: Number(pushResult.failed ?? 0) || 0,
      prunedTokens,
      inboxOk: inboxResult.ok,
      smsUsed,
      ...(smsBlockedReason ? { smsBlockedReason } : {}),
      actionCategory: rendered.notificationCategory ?? null,
      ...(pushResult.skipped ? { fcmSkipped: String(pushResult.skipped) } : {}),
    };
    await updateOneModel(this.pushLogs, { dedupeKey }, {
      $set: {
        channel,
        status: finalStatus,
        ...(delivered ? { sentAt: now } : {}),
        deviceCount: Math.max(0, Math.floor(Number(pushResult.devices ?? 0) || 0)),
        ...(inboxResult.ok ? { inAppNotificationId: inboxResult.notificationId } : {}),
        metadata,
        updatedAt: now,
      },
    });
    this.metrics?.inc('engagement_push_total', {
      audience: subjectType,
      templateId,
      result: finalStatus,
      channel,
      ...(smsBlockedReason ? { smsBlockedReason } : {}),
    });
    if (prunedTokens > 0) {
      this.metrics?.inc('engagement_push_pruned_tokens_total', { audience: subjectType }, prunedTokens);
    }
    await this.writeAudit({
      companyId,
      actorId: 'engagement_engine',
      action: 'rides.engagement.push_dispatched',
      entity: 'rides.engagementPushLog',
      entityId: dedupeKey,
      after: {
        templateId,
        channel,
        status: finalStatus,
        inboxCreated: inboxResult.created,
        maskedFcmSent: Number(pushResult.sent ?? 0) > 0,
        smsUsed,
        prunedTokens,
      },
    });
    return {
      dispatched: delivered,
      templateId,
      title: rendered.title,
      body: rendered.body,
      deepLink: rendered.deepLink,
      dedupeKey,
      istDate,
      channel,
      inboxCreated: inboxResult.created,
      fcmSent: Number(pushResult.sent ?? 0) || 0,
      fcmFailed: Number(pushResult.failed ?? 0) || 0,
      devices: Number(pushResult.devices ?? 0) || 0,
      prunedTokens,
      smsUsed,
      ...(smsBlockedReason ? { smsBlockedReason } : {}),
      ...(muteRow?.mutedUntil ? { mutedUntil: new Date(muteRow.mutedUntil).toISOString() } : {}),
      actionCategory: rendered.notificationCategory ?? null,
    };
  }

  private async smsMonthlySpend(companyId: string, istMonthKey: string): Promise<number> {
    const rows = await findManyLean(this.smsLogs, {
      companyId,
      istMonthKey,
      status: 'sent',
    });
    let total = 0;
    for (const row of rows) {
      const cost = Number(row?.costPaise ?? 0);
      if (Number.isFinite(cost) && cost > 0) total += Math.floor(cost);
    }
    return total;
  }

  /**
   * Critical/transactional notification path (OTP, active-ride, urgent pickup
   * or scheduled pickup <=15m). Never applies engagement topic/cap guards, but
   * enforces the strict SMS fallback policy and dedupes through sms log keys.
   */
  async dispatchCriticalNotification(
    input: CriticalNotificationInput,
  ): Promise<EngagementPushResult> {
    const env = input?.env ?? process.env;
    const flags = resolveEngagementFeatureFlags(env);
    const companyId = clean(input?.companyId);
    const subjectType = input?.subjectType;
    const subjectId = clean(input?.subjectId);
    const event = clean(input?.event);
    if (!flags.pushesEnabled) {
      return { dispatched: false, skipped: 'feature_disabled', templateId: clean(input?.templateId ?? event) };
    }
    if (
      !companyId ||
      !subjectId ||
      (subjectType !== 'customer' && subjectType !== 'captain') ||
      !event ||
      !clean(input?.title)
    ) {
      return { dispatched: false, skipped: 'invalid_input', templateId: clean(input?.templateId ?? event) };
    }
    const now = normalizeNow(input?.now ?? new Date());
    const istDate = engagementIstDayKey(now);
    const istMonthKey = engagementIstMonthKey(now);
    const templateId = clean(input?.templateId) || event;
    const baseDedupeKey =
      clean(input?.dedupeKey) || engagementDedupeKey({ subjectId, templateId, now });
    const smsKey = `${baseDedupeKey}:sms`;
    const existingSms = await findOneLean(this.smsLogs, { dedupeKey: smsKey });
    if (existingSms && String(existingSms.status) === 'sent') {
      return {
        dispatched: false,
        skipped: 'duplicate',
        templateId,
        dedupeKey: baseDedupeKey,
        istDate,
      };
    }

    let inboxResult: { notificationId: string; created: boolean; ok: boolean } | null = null;
    let pushResult: RewardsPushResult;
    if (this.dispatcher) {
      const persistInbox = input?.persistInbox === true;
      const inboxNotificationId = `inapp_${sha24(
        [companyId, subjectType, subjectId, templateId, istDate].join('|'),
      )}`;
      const pushNotificationId = persistInbox
        ? inboxNotificationId
        : `${baseDedupeKey}:push`;
      const dispatch = await this.dispatcher.dispatch({
        companyId,
        audience: subjectType,
        principalId: subjectId,
        event,
        title: clean(input.title),
        ...(input.body ? { body: String(input.body) } : {}),
        ...(input.deepLink ? { deepLink: String(input.deepLink) } : {}),
        data: input.data ?? {},
        dedupeKey: baseDedupeKey,
        notificationId: pushNotificationId,
        templateId,
        skipPreferenceCheck: true,
        ...(persistInbox
          ? { inboxNotificationId, forceInbox: true }
          : { disableInbox: true }),
        now,
        env,
      });
      if (persistInbox) {
        inboxResult = {
          notificationId: dispatch.inboxNotificationId || inboxNotificationId,
          created: dispatch.inboxCreated,
          ok: dispatch.inboxOk,
        };
      }
      pushResult = this.pushResultFromDispatch(dispatch);
    } else {
      if (input?.persistInbox === true) {
        const data = this.safeInboxVariables(input.data as any);
        inboxResult = await this.persistInbox({
          companyId,
          subjectType,
          subjectId,
          templateId,
          title: clean(input.title),
          body: input.body ? String(input.body) : undefined,
          deepLink: input.deepLink ? String(input.deepLink) : undefined,
          data,
          dedupeKey: baseDedupeKey,
          now,
          istDate,
        });
        if (inboxResult.created) {
          await this.publishInboxHint({
            companyId,
            subjectType,
            subjectId,
            notificationId: inboxResult.notificationId,
            templateId,
            dedupeKey: baseDedupeKey,
            now,
          });
        }
      }

      pushResult = await this.fcmDispatch({
        companyId,
        subjectType,
        subjectId,
        event,
        title: clean(input.title),
        body: input.body ? String(input.body) : undefined,
        deepLink: input.deepLink ? String(input.deepLink) : undefined,
        data: input.data ?? {},
        notificationId: inboxResult?.notificationId ?? `${baseDedupeKey}:push`,
      });
    }
    const fcmDelivered = Number(pushResult.sent ?? 0) > 0;
    const prunedTokens = Number(pushResult.prunedTokens ?? 0) || 0;

    let smsUsed = false;
    let smsBlockedReason: string | undefined;
    const smsFallbackEnabled =
      flags.smsFallbackEnabled && input?.smsFallbackEnabled !== false;
    if (!fcmDelivered) {
      const runtime = resolveEngagementRuntimeConfig(env);
      const [dailySmsCount, monthlySpendPaise] = await Promise.all([
        this.countRows(this.smsLogs, {
          companyId,
          subjectType,
          subjectId,
          istDate,
          status: 'sent',
        }),
        this.smsMonthlySpend(companyId, istMonthKey),
      ]);
      const channelPolicy = input?.channelPolicy ?? 'sms_fallback_allowed';
      const decision = evaluateSmsFallbackPolicy({
        templateId,
        eventType: event,
        channelPolicy,
        smsFallbackEnabled,
        criticalKind: input.criticalKind,
        minutesToScheduledPickup: input.minutesToScheduledPickup,
        hasValidPushToken: Number(pushResult.devices ?? 0) > 0,
        fcmFailed: !fcmDelivered,
        dailySmsCount,
        dailySmsCap: runtime.smsDailyCap,
        monthlySpendPaise,
        monthlyBudgetCapPaise: runtime.smsMonthlyBudgetCapPaise,
        estimatedCostPaise: runtime.smsCostPaise,
      });
      if (decision.allowed && clean(input?.phone)) {
        const sent = await this.attemptSmsSend({
          companyId,
          subjectType,
          subjectId,
          templateId,
          eventType: event,
          dedupeKey: baseDedupeKey,
          channelPolicy,
          criticalKind: input.criticalKind,
          phone: clean(input.phone),
          title: clean(input.title),
          body: input.body ? String(input.body) : undefined,
          data: input.data ?? {},
          costPaise: decision.estimatedCostPaise,
          now,
        });
        smsUsed = sent.sent;
        if (!smsUsed) smsBlockedReason = sent.reason ?? 'delivery_failed';
      } else {
        smsBlockedReason = decision.allowed ? 'no_phone' : decision.reason;
        await this.writeSmsLog({
          companyId,
          subjectType,
          subjectId,
          templateId,
          eventType: event,
          dedupeKey: baseDedupeKey,
          channelPolicy,
          status: 'blocked',
          reason: smsBlockedReason,
          criticalKind: input.criticalKind,
          phone: clean(input?.phone) || undefined,
          now,
        });
      }
    }

    const dispatched = Boolean(inboxResult?.ok || fcmDelivered || smsUsed);
    const channel: 'in_app' | 'fcm' | 'sms' = fcmDelivered ? 'fcm' : smsUsed ? 'sms' : 'in_app';
    if (prunedTokens > 0) {
      this.metrics?.inc('engagement_push_pruned_tokens_total', { audience: subjectType }, prunedTokens);
    }
    this.metrics?.inc('critical_notification_total', {
      audience: subjectType,
      event,
      result: dispatched ? 'dispatched' : 'skipped',
      channel,
      ...(smsBlockedReason ? { smsBlockedReason } : {}),
    });
    return {
      dispatched,
      templateId,
      title: clean(input.title),
      body: input.body ? String(input.body) : undefined,
      deepLink: input.deepLink ? String(input.deepLink) : undefined,
      dedupeKey: baseDedupeKey,
      istDate,
      channel,
      inboxCreated: Boolean(inboxResult?.created),
      fcmSent: Number(pushResult.sent ?? 0) || 0,
      fcmFailed: Number(pushResult.failed ?? 0) || 0,
      devices: Number(pushResult.devices ?? 0) || 0,
      prunedTokens,
      smsUsed,
      ...(smsBlockedReason ? { smsBlockedReason } : {}),
    };
  }
}
