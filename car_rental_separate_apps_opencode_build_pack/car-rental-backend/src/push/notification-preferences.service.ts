import { Injectable, Optional } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { AuditLogService } from '../common/audit/audit-log.service';
import { findOneAndUpdateLean, findOneLean, normalizeNow } from '../rides/rides/ride-store.utils';
import {
  isPrivacyConsentPurpose,
  type PrivacyConsentPurpose,
} from '../captain-kyc/captain-kyc.constants';
import {
  NotificationPreference,
  type NotificationPreferenceDocument,
} from './schemas/notification-preference.schema';
import {
  coerceNotificationPreferences,
  defaultNotificationPreferences,
  evaluateNotificationDelivery,
  normalizeNotificationPreferencesPatch,
  PRIVACY_PURPOSE_ENGAGEMENT_TOPICS,
  notificationCategoriesForPrivacyPurpose,
  sanitizeNotificationPurposeConsents,
  type NotificationDeliveryDecision,
  type NotificationPreferences,
} from './notification-preferences.rules';

/**
 * Per-user notification preferences service (P1.4). Defaults are returned
 * (not persisted) until the user saves a patch; delivery evaluation fails
 * open on storage errors so critical alerts are never lost to a prefs read.
 */

export const NOTIFICATION_PREFERENCES_AUDIT_ACTION = 'notification.preferences_changed';

export type NotificationAudience = 'captain' | 'customer';

@Injectable()
export class NotificationPreferencesService {
  constructor(
    @InjectModel(NotificationPreference.name)
    private readonly preferences: Model<NotificationPreferenceDocument>,
    @Optional() private readonly audit?: AuditLogService,
  ) {}

  private async writeAudit(entry: any): Promise<void> {
    if (!this.audit) return;
    try {
      await this.audit.write(entry);
    } catch {
      /* audit best-effort */
    }
  }

  private toDto(
    row: any,
    audience: NotificationAudience,
    principalId: string,
  ): NotificationPreferences & { audience: NotificationAudience; principalId: string } {
    const prefs = row
      ? coerceNotificationPreferences({
          categories: row.categories,
          quietHours: row.quietHours,
          commuteReminders: row.commuteReminders,
          offersAndSavings: row.offersAndSavings,
          milestoneAlerts: row.milestoneAlerts,
          purposeConsents: row.purposeConsents,
        })
      : defaultNotificationPreferences();
    return { ...prefs, audience, principalId };
  }

  async getMine(
    companyId: string,
    audience: NotificationAudience,
    principalId: string,
  ): Promise<NotificationPreferences & { audience: NotificationAudience; principalId: string }> {
    const row = await findOneLean(this.preferences, { companyId, audience, principalId });
    return this.toDto(row, audience, principalId);
  }

  async patchMine(
    companyId: string,
    audience: NotificationAudience,
    principalId: string,
    patch: Record<string, any>,
    options: { now?: Date; actorId?: string } = {},
  ): Promise<NotificationPreferences & { audience: NotificationAudience; principalId: string }> {
    const now = normalizeNow(options.now);
    const existing = await findOneLean(this.preferences, { companyId, audience, principalId });
    const current = existing
      ? coerceNotificationPreferences({
          categories: existing.categories,
          quietHours: existing.quietHours,
          commuteReminders: existing.commuteReminders,
          offersAndSavings: existing.offersAndSavings,
          milestoneAlerts: existing.milestoneAlerts,
          purposeConsents: existing.purposeConsents,
        })
      : defaultNotificationPreferences();
    const next = normalizeNotificationPreferencesPatch(patch ?? {}, current);
    const row =
      (await findOneAndUpdateLean(
        this.preferences,
        { companyId, audience, principalId },
        {
          $set: {
            categories: next.categories,
            quietHours: next.quietHours,
            commuteReminders: next.commuteReminders,
            offersAndSavings: next.offersAndSavings,
            milestoneAlerts: next.milestoneAlerts,
            purposeConsents: next.purposeConsents ?? {},
            updatedAt: now,
          },
          $setOnInsert: { createdAt: now, version: 0 },
          $inc: { version: 1 },
        },
        { upsert: true, new: true },
      )) ?? existing;
    await this.writeAudit({
      companyId,
      actorId: options.actorId || principalId,
      action: NOTIFICATION_PREFERENCES_AUDIT_ACTION,
      entity: 'push.notificationPreference',
      entityId: principalId,
      before: existing ? current : null,
      after: next,
    });
    return this.toDto(
      row ?? {
        categories: next.categories,
        quietHours: next.quietHours,
        commuteReminders: next.commuteReminders,
        offersAndSavings: next.offersAndSavings,
        milestoneAlerts: next.milestoneAlerts,
        purposeConsents: next.purposeConsents,
      },
      audience,
      principalId,
    );
  }

  /**
   * Withdraw forward-looking consent for privacy purposes: stores per-purpose
   * withdrawn timestamps and mutes mapped notification categories + topics immediately.
   */
  async withdrawPurposes(
    companyId: string,
    audience: NotificationAudience,
    principalId: string,
    purposes: PrivacyConsentPurpose[],
    options: { now?: Date; actorId?: string } = {},
  ): Promise<NotificationPreferences & { audience: NotificationAudience; principalId: string }> {
    const now = normalizeNow(options.now);
    const existing = await findOneLean(this.preferences, { companyId, audience, principalId });
    const current = existing
      ? coerceNotificationPreferences({
          categories: existing.categories,
          quietHours: existing.quietHours,
          commuteReminders: existing.commuteReminders,
          offersAndSavings: existing.offersAndSavings,
          milestoneAlerts: existing.milestoneAlerts,
          purposeConsents: existing.purposeConsents,
        })
      : defaultNotificationPreferences();
    const nextCategories = JSON.parse(JSON.stringify(current.categories));
    const nextTopics = {
      commuteReminders: current.commuteReminders !== false,
      offersAndSavings: current.offersAndSavings !== false,
      milestoneAlerts: current.milestoneAlerts !== false,
    };
    const nextPurposes = { ...(current.purposeConsents ?? {}) };
    const withdrawn: PrivacyConsentPurpose[] = [];
    for (const raw of Array.isArray(purposes) ? purposes : []) {
      if (!isPrivacyConsentPurpose(raw) || withdrawn.includes(raw)) continue;
      withdrawn.push(raw);
      nextPurposes[raw] = { granted: false, withdrawnAt: now.toISOString() };
      for (const category of notificationCategoriesForPrivacyPurpose(raw)) {
        nextCategories[category] = {
          ...(nextCategories[category] ?? { push: false, inApp: false }),
          push: false,
          inApp: false,
        };
      }
      const topic = PRIVACY_PURPOSE_ENGAGEMENT_TOPICS[raw];
      if (topic) nextTopics[topic] = false;
    }
    const next: NotificationPreferences = {
      categories: nextCategories,
      quietHours: current.quietHours,
      commuteReminders: nextTopics.commuteReminders,
      offersAndSavings: nextTopics.offersAndSavings,
      milestoneAlerts: nextTopics.milestoneAlerts,
      purposeConsents: nextPurposes,
    };
    const row =
      (await findOneAndUpdateLean(
        this.preferences,
        { companyId, audience, principalId },
        {
          $set: {
            categories: next.categories,
            quietHours: next.quietHours,
            commuteReminders: next.commuteReminders,
            offersAndSavings: next.offersAndSavings,
            milestoneAlerts: next.milestoneAlerts,
            purposeConsents: next.purposeConsents ?? {},
            updatedAt: now,
          },
          $setOnInsert: { createdAt: now, version: 0 },
          $inc: { version: 1 },
        },
        { upsert: true, new: true },
      )) ?? existing;
    await this.writeAudit({
      companyId,
      actorId: options.actorId || principalId,
      action: NOTIFICATION_PREFERENCES_AUDIT_ACTION,
      entity: 'push.notificationPreference',
      entityId: principalId,
      before: {
        categories: current.categories,
        quietHours: current.quietHours,
        commuteReminders: current.commuteReminders,
        offersAndSavings: current.offersAndSavings,
        milestoneAlerts: current.milestoneAlerts,
        purposeConsents: current.purposeConsents ?? {},
      },
      after: {
        categories: next.categories,
        quietHours: next.quietHours,
        commuteReminders: next.commuteReminders,
        offersAndSavings: next.offersAndSavings,
        milestoneAlerts: next.milestoneAlerts,
        purposeConsents: next.purposeConsents ?? {},
        withdrawnPurposes: withdrawn,
      },
    });
    return this.toDto(
      row ?? {
        categories: next.categories,
        quietHours: next.quietHours,
        commuteReminders: next.commuteReminders,
        offersAndSavings: next.offersAndSavings,
        milestoneAlerts: next.milestoneAlerts,
        purposeConsents: next.purposeConsents,
      },
      audience,
      principalId,
    );
  }

  /** Record fresh affirmative consent for a purpose (e.g. re-consent after withdrawal). */
  async grantPurpose(
    companyId: string,
    audience: NotificationAudience,
    principalId: string,
    purpose: PrivacyConsentPurpose,
    options: { now?: Date; actorId?: string } = {},
  ): Promise<NotificationPreferences & { audience: NotificationAudience; principalId: string }> {
    const now = normalizeNow(options.now);
    const existing = await findOneLean(this.preferences, { companyId, audience, principalId });
    const current = existing
      ? coerceNotificationPreferences({
          categories: existing.categories,
          quietHours: existing.quietHours,
          commuteReminders: existing.commuteReminders,
          offersAndSavings: existing.offersAndSavings,
          milestoneAlerts: existing.milestoneAlerts,
          purposeConsents: existing.purposeConsents,
        })
      : defaultNotificationPreferences();
    const nextPurposes = {
      ...(current.purposeConsents ?? {}),
      [purpose]: { granted: true },
    };
    const next: NotificationPreferences = {
      categories: current.categories,
      quietHours: current.quietHours,
      commuteReminders: current.commuteReminders,
      offersAndSavings: current.offersAndSavings,
      milestoneAlerts: current.milestoneAlerts,
      purposeConsents: nextPurposes,
    };
    const row =
      (await findOneAndUpdateLean(
        this.preferences,
        { companyId, audience, principalId },
        {
          $set: {
            purposeConsents: nextPurposes,
            updatedAt: now,
          },
          $setOnInsert: {
            createdAt: now,
            version: 0,
            categories: next.categories,
            quietHours: next.quietHours,
            commuteReminders: next.commuteReminders,
            offersAndSavings: next.offersAndSavings,
            milestoneAlerts: next.milestoneAlerts,
          },
          $inc: { version: 1 },
        },
        { upsert: true, new: true },
      )) ?? existing;
    await this.writeAudit({
      companyId,
      actorId: options.actorId || principalId,
      action: NOTIFICATION_PREFERENCES_AUDIT_ACTION,
      entity: 'push.notificationPreference',
      entityId: principalId,
      after: { purposeConsents: nextPurposes, grantedPurpose: purpose },
    });
    return this.toDto(
      row ?? {
        categories: next.categories,
        quietHours: next.quietHours,
        commuteReminders: next.commuteReminders,
        offersAndSavings: next.offersAndSavings,
        milestoneAlerts: next.milestoneAlerts,
        purposeConsents: nextPurposes,
      },
      audience,
      principalId,
    );
  }

  /** Erase stored engagement/notification preferences for a deletion request. */
  async eraseMine(
    companyId: string,
    audience: NotificationAudience,
    principalId: string,
  ): Promise<{ erased: number }> {
    const result: any = await this.preferences.deleteOne({ companyId, audience, principalId });
    const erased = Number(result?.deletedCount ?? 0);
    await this.writeAudit({
      companyId,
      actorId: principalId,
      action: NOTIFICATION_PREFERENCES_AUDIT_ACTION,
      entity: 'push.notificationPreference',
      entityId: principalId,
      after: { erased: erased > 0, purposeConsents: sanitizeNotificationPurposeConsents({}) },
    });
    return { erased };
  }

  /** Delivery gate used by push senders; fails open on any read error. */
  async evaluateDelivery(input: {
    companyId: string;
    audience: NotificationAudience;
    principalId: string;
    event: unknown;
    now?: Date;
  }): Promise<NotificationDeliveryDecision> {
    try {
      const prefs = await this.getMine(input.companyId, input.audience, input.principalId);
      return evaluateNotificationDelivery({
        preferences: prefs,
        event: input.event,
        now: input.now,
      });
    } catch {
      return { allowed: true, category: null } as const;
    }
  }
}
