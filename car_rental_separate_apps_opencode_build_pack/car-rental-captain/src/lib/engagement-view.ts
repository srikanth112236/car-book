/**
 * Pure captain engagement helpers (Phase 6): notification action plans,
 * feedback payload extraction and inbox action parsing. No I/O; server is
 * authoritative for all rewards/money state.
 */

export type EngagementFeedbackAction = 'opened' | 'booked' | 'snoozed_15m' | 'skipped';

export interface NotificationResponsePlan {
  action: EngagementFeedbackAction;
  navigate: 'default' | 'none';
}

export interface InboxAction {
  identifier: string;
  title: string;
}

function clean(value: unknown): string {
  return String(value ?? '').trim();
}

export function planNotificationResponse(actionIdentifier?: string | null): NotificationResponsePlan {
  const id = clean(actionIdentifier).toUpperCase();
  if (!id || id.includes('DEFAULT')) return { action: 'opened', navigate: 'default' };
  if (id === 'GO_ONLINE' || id === 'VIEW_PROGRESS') {
    return { action: 'opened', navigate: 'default' };
  }
  if (id === 'LATER') return { action: 'snoozed_15m', navigate: 'none' };
  if (id === 'SKIP_TODAY') return { action: 'skipped', navigate: 'none' };
  return { action: 'opened', navigate: 'default' };
}

export function inboxActionPlan(identifier?: string | null): NotificationResponsePlan {
  return planNotificationResponse(identifier);
}

export function pushFeedbackTarget(
  data: unknown,
): { templateId: string; dedupeKey: string } | null {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return null;
  const record = data as Record<string, unknown>;
  const templateId = clean(record.templateId ?? record.template_id);
  const dedupeKey = clean(record.dedupeKey ?? record.dedupe_key);
  if (!templateId || templateId.length > 80) return null;
  if (!dedupeKey || dedupeKey.length < 4 || dedupeKey.length > 200) return null;
  return { templateId, dedupeKey };
}

export function inboxItemActions(data: unknown): InboxAction[] {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return [];
  const raw = (data as Record<string, unknown>).actions;
  if (!Array.isArray(raw)) return [];
  return raw
    .map((entry) => {
      if (!entry || typeof entry !== 'object') return null;
      const record = entry as Record<string, unknown>;
      const identifier = clean(record.identifier);
      const title = clean(record.title);
      if (!identifier || !title) return null;
      return { identifier, title };
    })
    .filter((entry): entry is InboxAction => Boolean(entry));
}

export function notificationActionCategory(data: unknown): string | null {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return null;
  const value = clean(
    (data as Record<string, unknown>).actionCategory ??
      (data as Record<string, unknown>).notificationCategory,
  );
  return value && /^[A-Z0-9_]{1,60}$/.test(value) ? value : null;
}

export function captainActionRoute(identifier: string | null | undefined): string | null {
  const id = clean(identifier).toUpperCase();
  if (id === 'GO_ONLINE') return '/(tabs)/home?goOnline=1';
  if (id === 'VIEW_PROGRESS') return '/milestones';
  return null;
}
