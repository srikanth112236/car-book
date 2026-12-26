import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { AuditLogService } from '../../common/audit/audit-log.service';
import type { PushDevicePrincipal } from '../../push/push-devices.service';
import {
  applyEngagementFeedbackMuteState,
  ENGAGEMENT_CHANNEL_POLICIES,
  ENGAGEMENT_FEEDBACK_ACTIONS,
  ENGAGEMENT_TEMPLATES,
  ENGAGEMENT_TEMPLATE_IDS,
  engagementIstDayKey,
  getEngagementTemplateDefinition,
  type EngagementAction,
  type EngagementFeedbackAction,
  type EngagementTemplateId,
} from './engagement-push.rules';
import {
  createDoc,
  findManyLean,
  findOneAndUpdateLean,
  findOneLean,
  normalizeNow,
  updateManyModel,
  updateOneModel,
} from '../rides/ride-store.utils';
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

export const RIDE_ENGAGEMENT_AUDIT_ACTIONS = {
  feedbackRecorded: 'rides.engagement.feedback_recorded',
  templateUpdated: 'rides.engagement.template_updated',
} as const;

function clean(value: unknown): string {
  return String(value ?? '').trim();
}

function iso(value: unknown): string | undefined {
  if (!value) return undefined;
  const date = value instanceof Date ? value : new Date(String(value));
  return Number.isFinite(date.getTime()) ? date.toISOString() : undefined;
}

function isDuplicateKey(error: any): boolean {
  return error?.code === 11000 || Boolean(error?.keyPattern);
}

function clampInt(value: unknown, fallback: number, min: number, max: number): number {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(max, Math.max(min, Math.trunc(parsed)));
}

function pct(numerator: number, denominator: number): number {
  if (!Number.isFinite(numerator) || !Number.isFinite(denominator) || denominator <= 0) return 0;
  return Math.round((Math.max(0, numerator) / denominator) * 1000) / 10;
}

export interface InAppInboxOptions {
  now?: Date;
}

export interface RideEngagementFeedbackOptions {
  now?: Date;
}

@Injectable()
export class RideEngagementService {
  constructor(
    @InjectModel(EngagementPushLog.name)
    private readonly pushLogs: Model<EngagementPushLogDocument>,
    @InjectModel(EngagementMuteRule.name)
    private readonly muteRules: Model<EngagementMuteRuleDocument>,
    @InjectModel(InAppNotification.name)
    private readonly inbox: Model<InAppNotificationDocument>,
    @InjectModel(EngagementTemplateConfig.name)
    private readonly templateConfigs: Model<EngagementTemplateConfigDocument>,
    @InjectModel(SmsFallbackLog.name)
    private readonly smsLogs: Model<SmsFallbackLogDocument>,
    @Optional() private readonly audit?: AuditLogService,
  ) {}

  private identity(principal: PushDevicePrincipal): {
    companyId: string;
    subjectType: 'customer' | 'captain';
    subjectId: string;
  } {
    const companyId = clean(principal?.companyId);
    const subjectId = clean(principal?.principalId);
    const subjectType = principal?.principalType;
    if (!companyId || !subjectId || (subjectType !== 'customer' && subjectType !== 'captain')) {
      throw new ForbiddenException({
        code: 'RIDE_FORBIDDEN',
        message: 'Push principal identity is incomplete',
      });
    }
    return { companyId, subjectType, subjectId };
  }

  private async writeAudit(entry: Record<string, any>): Promise<void> {
    if (!this.audit) return;
    try {
      await this.audit.write(entry as any);
    } catch {
      /* audit is best-effort */
    }
  }

  // -------------------------------------------------------------------------
  // Engagement feedback + 2-consecutive-skip 7-day auto-mute
  // -------------------------------------------------------------------------

  async recordFeedback(
    principal: PushDevicePrincipal,
    input: Record<string, any>,
    options: RideEngagementFeedbackOptions = {},
  ): Promise<Record<string, any>> {
    const { companyId, subjectType, subjectId } = this.identity(principal);
    const now = normalizeNow(options.now ?? new Date());
    const templateId = clean(input?.templateId);
    const dedupeKey = clean(input?.dedupeKey);
    const action = clean(input?.action) as EngagementFeedbackAction;
    if (!templateId || templateId.length > 80) {
      throw new BadRequestException({ code: 'RIDE_ENGAGEMENT_INVALID', message: 'templateId is required' });
    }
    if (!dedupeKey || dedupeKey.length < 4 || dedupeKey.length > 200) {
      throw new BadRequestException({ code: 'RIDE_ENGAGEMENT_INVALID', message: 'dedupeKey is required' });
    }
    if (!(ENGAGEMENT_FEEDBACK_ACTIONS as readonly string[]).includes(action)) {
      throw new BadRequestException({
        code: 'RIDE_ENGAGEMENT_INVALID',
        message: `action must be one of ${ENGAGEMENT_FEEDBACK_ACTIONS.join(', ')}`,
      });
    }

    const istDate = engagementIstDayKey(now);
    const logFilter = { companyId, subjectType, subjectId, dedupeKey };
    let log = await findOneLean(this.pushLogs, logFilter);
    const replayed = Boolean(log?.actionTaken === action);
    if (!log) {
      try {
        log = await createDoc(this.pushLogs, {
          companyId,
          subjectType,
          subjectId,
          templateId,
          dedupeKey,
          istDate,
          channel: 'in_app',
          status: action === 'skipped' ? 'skipped' : 'sent',
          ...(action !== 'skipped' ? { sentAt: now } : {}),
          actionTaken: action,
          actionAt: now,
          deviceCount: 0,
          metadata: { feedbackWithoutPushLog: true },
          version: 1,
          createdAt: now,
          updatedAt: now,
        });
      } catch (error) {
        if (!isDuplicateKey(error)) throw error;
        log = await findOneLean(this.pushLogs, logFilter);
      }
    } else if (log.actionTaken !== action) {
      await updateOneModel(this.pushLogs, logFilter, {
        $set: { actionTaken: action, actionAt: now, updatedAt: now },
      });
      log = { ...log, actionTaken: action, actionAt: now };
    }

    const muteFilter = { companyId, subjectType, subjectId, templateId };
    const currentRule = await findOneLean(this.muteRules, muteFilter);
    const transition = applyEngagementFeedbackMuteState({
      action: action as EngagementAction,
      now,
      state: currentRule,
    });

    if (action === 'skipped') {
      const setFields: Record<string, any> = {
        consecutiveSkipDays: transition.consecutiveSkipDays,
        lastSkipIstDate: transition.lastSkipIstDate,
        updatedAt: now,
      };
      if (transition.mutedUntil) setFields.mutedUntil = transition.mutedUntil;
      if (transition.autoMutedNow) {
        setFields.mutedAt = now;
        setFields.reason = 'two_consecutive_skips';
      }
      await findOneAndUpdateLean(
        this.muteRules,
        muteFilter,
        {
          $set: setFields,
          $setOnInsert: { createdAt: now },
          $inc: { version: 1 },
        },
        { upsert: true, new: true },
      );
    } else if (currentRule) {
      await updateOneModel(this.muteRules, muteFilter, {
        $set: { consecutiveSkipDays: 0, updatedAt: now },
        $unset: { lastSkipIstDate: 1 },
      });
    }

    await this.writeAudit({
      companyId,
      actorId: subjectId,
      action: RIDE_ENGAGEMENT_AUDIT_ACTIONS.feedbackRecorded,
      entity: 'rides.engagementPushLog',
      entityId: dedupeKey,
      after: {
        templateId,
        dedupeKey,
        action,
        replayed,
        muted: transition.muted,
        mutedNow: transition.autoMutedNow,
        ...(transition.muted && transition.mutedUntil
          ? { mutedUntil: transition.mutedUntil.toISOString() }
          : {}),
      },
    });

    return {
      ok: true,
      templateId,
      dedupeKey,
      action,
      logged: true,
      replayed,
      muted: transition.muted,
      mutedNow: transition.autoMutedNow,
      ...(transition.muted && transition.mutedUntil
        ? { mutedUntil: transition.mutedUntil.toISOString() }
        : {}),
    };
  }

  // -------------------------------------------------------------------------
  // Unified in-app inbox (customer + captain)
  // -------------------------------------------------------------------------

  private inboxFilter(
    companyId: string,
    subjectType: 'customer' | 'captain',
    subjectId: string,
    now: Date,
    extra: Record<string, any> = {},
  ): Record<string, any> {
    return {
      companyId,
      subjectType,
      subjectId,
      $or: [{ expiresAt: { $exists: false } }, { expiresAt: { $gt: now } }],
      ...extra,
    };
  }

  private async countRows(model: any, filter: Record<string, any>): Promise<number> {
    if (model && typeof model.countDocuments === 'function') {
      try {
        const count = Number(await model.countDocuments(filter));
        if (Number.isFinite(count) && count >= 0) return Math.floor(count);
      } catch {
        /* fall back to lean scan (test/in-memory models) */
      }
    }
    const rows = await findManyLean(model, filter);
    return rows.length;
  }

  private toInboxItem(row: any): Record<string, any> {
    return {
      notificationId: String(row?.notificationId ?? ''),
      ...(row?.templateId ? { templateId: String(row.templateId) } : {}),
      ...(row?.eventType ? { eventType: String(row.eventType) } : {}),
      ...(row?.category ? { category: String(row.category) } : {}),
      title: String(row?.title ?? ''),
      ...(row?.body ? { body: String(row.body) } : {}),
      ...(row?.deepLink ? { deepLink: String(row.deepLink) } : {}),
      data: row?.data && typeof row.data === 'object' ? { ...row.data } : {},
      read: row?.read === true,
      ...(iso(row?.readAt) ? { readAt: iso(row.readAt) } : {}),
      ...(iso(row?.deliveredAt) ? { deliveredAt: iso(row.deliveredAt) } : {}),
      ...(iso(row?.createdAt) ? { createdAt: iso(row.createdAt) } : {}),
      ...(iso(row?.expiresAt) ? { expiresAt: iso(row.expiresAt) } : {}),
    };
  }

  async listInbox(
    principal: PushDevicePrincipal,
    query: { page?: number; limit?: number } = {},
    options: InAppInboxOptions = {},
  ): Promise<Record<string, any>> {
    const { companyId, subjectType, subjectId } = this.identity(principal);
    const now = normalizeNow(options.now ?? new Date());
    const page = clampInt(query?.page, 1, 1, 100_000);
    const limit = clampInt(query?.limit, 20, 1, 100);
    const filter = this.inboxFilter(companyId, subjectType, subjectId, now);
    const [total, unreadCount, rows] = await Promise.all([
      this.countRows(this.inbox, filter),
      this.countRows(this.inbox, { ...filter, read: false }),
      findManyLean(this.inbox, filter, undefined, {
        sort: { createdAt: -1 },
        skip: (page - 1) * limit,
        limit,
      }),
    ]);
    return {
      items: rows.map((row) => this.toInboxItem(row)),
      total,
      page,
      limit,
      unreadCount,
      hasMore: page * limit < total,
    };
  }

  async markInboxRead(
    principal: PushDevicePrincipal,
    notificationId: string,
    options: InAppInboxOptions = {},
  ): Promise<Record<string, any>> {
    const { companyId, subjectType, subjectId } = this.identity(principal);
    const now = normalizeNow(options.now ?? new Date());
    const id = clean(notificationId);
    if (!id) throw new BadRequestException({ code: 'RIDE_ENGAGEMENT_INVALID', message: 'notificationId is required' });
    const filter = this.inboxFilter(companyId, subjectType, subjectId, now, { notificationId: id });
    const row = await findOneLean(this.inbox, filter);
    if (!row) {
      throw new NotFoundException({
        code: 'RIDE_NOTIFICATION_NOT_FOUND',
        message: 'Notification not found in inbox',
        notificationId: id,
      });
    }
    const readAt = row.readAt ? new Date(String(row.readAt)) : now;
    const effectiveReadAt = Number.isFinite(readAt.getTime()) ? readAt : now;
    if (row.read !== true) {
      await updateOneModel(this.inbox, { companyId, subjectType, subjectId, notificationId: id }, {
        $set: { read: true, readAt: effectiveReadAt, updatedAt: now },
      });
    }
    const unreadCount = await this.countRows(this.inbox, {
      ...this.inboxFilter(companyId, subjectType, subjectId, now),
      read: false,
    });
    return {
      ok: true,
      notificationId: id,
      read: true,
      readAt: effectiveReadAt.toISOString(),
      unreadCount,
    };
  }

  async markAllInboxRead(
    principal: PushDevicePrincipal,
    options: InAppInboxOptions = {},
  ): Promise<Record<string, any>> {
    const { companyId, subjectType, subjectId } = this.identity(principal);
    const now = normalizeNow(options.now ?? new Date());
    const filter = this.inboxFilter(companyId, subjectType, subjectId, now, { read: false });
    const updated = await updateManyModel(this.inbox, filter, {
      $set: { read: true, readAt: now, updatedAt: now },
    });
    return { ok: true, updated, unreadCount: 0 };
  }

  // -------------------------------------------------------------------------
  // Admin: engagement template enable/disable + channel-split metrics
  // -------------------------------------------------------------------------

  private toTemplateConfigView(def: (typeof ENGAGEMENT_TEMPLATES)[EngagementTemplateId], row?: any) {
    return {
      templateId: def.templateId,
      audience: def.audience,
      topic: def.topic,
      category: def.category,
      ...(def.notificationCategory ? { notificationCategory: def.notificationCategory } : {}),
      enabled: row?.enabled !== undefined ? row.enabled === true : true,
      smsFallbackEnabled: row?.smsFallbackEnabled === true,
      channelPolicy:
        row?.channelPolicy && (ENGAGEMENT_CHANNEL_POLICIES as readonly string[]).includes(String(row.channelPolicy))
          ? String(row.channelPolicy)
          : def.channelPolicy,
    };
  }

  async listTemplateConfigs(companyIdInput: string): Promise<Record<string, any>[]> {
    const companyId = clean(companyIdInput);
    if (!companyId) throw new ForbiddenException({ code: 'RIDE_FORBIDDEN', message: 'Tenant is required' });
    const rows = await findManyLean(this.templateConfigs, { companyId });
    const byId = new Map<string, any>();
    for (const row of rows) byId.set(String(row?.templateId ?? ''), row);
    return ENGAGEMENT_TEMPLATE_IDS.map((templateId) => {
      const def = ENGAGEMENT_TEMPLATES[templateId];
      return this.toTemplateConfigView(def, byId.get(templateId));
    });
  }

  async updateTemplateConfig(
    companyIdInput: string,
    templateIdInput: string,
    patch: Record<string, any>,
    options: { now?: Date; actorId?: string } = {},
  ): Promise<Record<string, any>> {
    const companyId = clean(companyIdInput);
    const templateId = clean(templateIdInput);
    if (!companyId) throw new ForbiddenException({ code: 'RIDE_FORBIDDEN', message: 'Tenant is required' });
    const def = getEngagementTemplateDefinition(templateId);
    if (!def) {
      throw new BadRequestException({
        code: 'RIDE_ENGAGEMENT_TEMPLATE_INVALID',
        message: `Unknown engagement template: ${templateId}`,
      });
    }
    if (
      patch?.channelPolicy !== undefined &&
      !(ENGAGEMENT_CHANNEL_POLICIES as readonly string[]).includes(String(patch.channelPolicy))
    ) {
      throw new BadRequestException({
        code: 'RIDE_ENGAGEMENT_INVALID',
        message: `channelPolicy must be one of ${ENGAGEMENT_CHANNEL_POLICIES.join(', ')}`,
      });
    }
    for (const key of ['enabled', 'smsFallbackEnabled'] as const) {
      if (patch?.[key] !== undefined && typeof patch[key] !== 'boolean') {
        throw new BadRequestException({
          code: 'RIDE_ENGAGEMENT_INVALID',
          message: `${key} must be a boolean`,
        });
      }
    }
    const now = normalizeNow(options.now ?? new Date());
    const existing = await findOneLean(this.templateConfigs, { companyId, templateId });
    const updatedFields: Record<string, any> = {};
    if (patch?.enabled !== undefined) updatedFields.enabled = patch.enabled;
    if (patch?.smsFallbackEnabled !== undefined) updatedFields.smsFallbackEnabled = patch.smsFallbackEnabled;
    if (patch?.channelPolicy !== undefined) updatedFields.channelPolicy = patch.channelPolicy;
    let row: any;
    if (existing) {
      row =
        (await findOneAndUpdateLean(
          this.templateConfigs,
          { companyId, templateId },
          {
            $set: {
              ...updatedFields,
              updatedBy: options.actorId,
              updatedAt: now,
            },
            $inc: { version: 1 },
          },
          { new: true },
        )) ?? { ...existing, ...updatedFields };
    } else {
      row = await createDoc(this.templateConfigs, {
        companyId,
        templateId,
        topic: def.topic,
        enabled: patch?.enabled !== undefined ? patch.enabled === true : true,
        smsFallbackEnabled: patch?.smsFallbackEnabled === true,
        channelPolicy: patch?.channelPolicy !== undefined ? String(patch.channelPolicy) : def.channelPolicy,
        ...(options.actorId ? { updatedBy: options.actorId } : {}),
        version: 1,
        createdAt: now,
        updatedAt: now,
      });
    }
    await this.writeAudit({
      companyId,
      actorId: options.actorId || 'admin',
      action: RIDE_ENGAGEMENT_AUDIT_ACTIONS.templateUpdated,
      entity: 'rides.engagementTemplateConfig',
      entityId: templateId,
      before: existing ? this.toTemplateConfigView(def, existing) : null,
      after: this.toTemplateConfigView(def, row),
    });
    return this.toTemplateConfigView(def, row);
  }

  async getEngagementMetrics(
    options: { companyId?: string; now?: Date } = {},
  ): Promise<Record<string, any>> {
    const companyId = clean(options.companyId);
    const now = normalizeNow(options.now ?? new Date());
    const filter = companyId ? { companyId } : {};
    const [logs, inboxRows, smsRows] = await Promise.all([
      findManyLean(this.pushLogs, filter),
      findManyLean(this.inbox, filter),
      findManyLean(this.smsLogs, filter),
    ]);

    const inboxRowsForCompany = inboxRows;
    const logRows = logs;
    const smsLogRows = smsRows;
    const sentLogs = logRows.filter((row: any) => String(row?.status ?? '') === 'sent');
    const fcmCount = sentLogs.filter((row: any) => String(row?.channel ?? '') === 'fcm').length;
    const smsSentLogs = sentLogs.filter((row: any) => String(row?.channel ?? '') === 'sms').length;
    const smsSentFallbackLogs = smsLogRows.filter((row: any) => String(row?.status ?? '') === 'sent').length;
    const smsCount = smsSentFallbackLogs > 0 ? smsSentFallbackLogs : smsSentLogs;
    const smsBlockedByPolicyCount = smsLogRows.filter(
      (row: any) => String(row?.status ?? '') === 'blocked',
    ).length;

    let prunedTokensCount = 0;
    for (const row of logRows) {
      const raw = Number(row?.metadata?.prunedTokensCount ?? row?.metadata?.pruned ?? 0);
      if (Number.isFinite(raw) && raw > 0) prunedTokensCount += Math.floor(raw);
    }
    const capHits = logRows.filter((row: any) => clean(row?.reason) === 'daily_cap').length;
    const quietHoursBlocks = logRows.filter((row: any) => clean(row?.reason) === 'quiet_hours').length;
    const mutedBlocks = logRows.filter((row: any) => clean(row?.reason) === 'auto_muted').length;

    const templateIds = new Set<string>([
      ...ENGAGEMENT_TEMPLATE_IDS,
      ...logRows.map((row: any) => clean(row?.templateId)).filter(Boolean),
      ...inboxRowsForCompany.map((row: any) => clean(row?.templateId)).filter(Boolean),
      ...smsLogRows.map((row: any) => clean(row?.templateId)).filter(Boolean),
    ]);
    const byTemplate = [...templateIds].sort().map((templateId) => {
      const logsFor = logRows.filter((row: any) => clean(row?.templateId) === templateId);
      const inboxFor = inboxRowsForCompany.filter((row: any) => clean(row?.templateId) === templateId);
      const smsFor = smsLogRows.filter((row: any) => clean(row?.templateId) === templateId);
      const sentFor = logsFor.filter((row: any) => String(row?.status ?? '') === 'sent');
      const inApp = inboxFor.length;
      const fcm = sentFor.filter((row: any) => String(row?.channel ?? '') === 'fcm').length;
      const sms =
        smsFor.filter((row: any) => String(row?.status ?? '') === 'sent').length ||
        sentFor.filter((row: any) => String(row?.channel ?? '') === 'sms').length;
      const sends = Math.max(sentFor.length, inApp);
      const actions = { opened: 0, booked: 0, snoozed15m: 0, skipped: 0, dismissed: 0 };
      for (const row of logsFor) {
        const action = clean(row?.actionTaken);
        if (action === 'opened') actions.opened += 1;
        else if (action === 'booked') actions.booked += 1;
        else if (action === 'snoozed_15m') actions.snoozed15m += 1;
        else if (action === 'skipped') actions.skipped += 1;
        else if (action === 'dismissed') actions.dismissed += 1;
      }
      return {
        templateId,
        sends,
        inApp,
        fcm,
        sms,
        opened: actions.opened,
        booked: actions.booked,
        snoozed15m: actions.snoozed15m,
        skipped: actions.skipped,
        dismissed: actions.dismissed,
        openRatePct: pct(actions.opened, sends),
        bookingRatePct: pct(actions.booked, sends),
      };
    });

    const dailyMap = new Map<
      string,
      { istDate: string; sends: number; inApp: number; fcm: number; sms: number; logSends: number }
    >();
    const ensureDay = (istDate: string) => {
      let entry = dailyMap.get(istDate);
      if (!entry) {
        entry = { istDate, sends: 0, inApp: 0, fcm: 0, sms: 0, logSends: 0 };
        dailyMap.set(istDate, entry);
      }
      return entry;
    };
    for (const row of sentLogs) {
      const istDate = clean(row?.istDate) || iso(row?.sentAt)?.slice(0, 10) || engagementIstDayKey(now);
      const entry = ensureDay(istDate);
      entry.logSends += 1;
      if (String(row?.channel ?? '') === 'fcm') entry.fcm += 1;
      if (String(row?.channel ?? '') === 'sms') entry.sms += 1;
    }
    for (const row of smsLogRows) {
      if (String(row?.status ?? '') !== 'sent') continue;
      const istDate = clean(row?.istDate) || iso(row?.sentAt)?.slice(0, 10) || engagementIstDayKey(now);
      const entry = ensureDay(istDate);
      if (entry.sms === 0) entry.sms = 1;
      else if (sentLogs.some((l: any) => clean(l?.channel) === 'sms')) entry.sms += 1;
    }
    for (const row of inboxRowsForCompany) {
      const at = iso(row?.createdAt) ?? iso(row?.deliveredAt);
      const istDate = at ? engagementIstDayKey(at) : engagementIstDayKey(now);
      ensureDay(istDate).inApp += 1;
    }
    const daily = [...dailyMap.values()]
      .map((entry) => ({
        istDate: entry.istDate,
        sends: Math.max(entry.logSends, entry.inApp),
        inApp: entry.inApp,
        fcm: entry.fcm,
        sms: entry.sms,
      }))
      .sort((a, b) => a.istDate.localeCompare(b.istDate));
    const todayKey = engagementIstDayKey(now);
    const dailySendCount = daily.find((entry) => entry.istDate === todayKey)?.sends ?? 0;

    return {
      inAppCount: inboxRowsForCompany.length,
      fcmCount,
      smsCount,
      smsBlockedByPolicyCount,
      prunedTokensCount,
      capHits,
      quietHoursBlocks,
      mutedBlocks,
      dailySendCount,
      byTemplate,
      daily,
    };
  }
}
