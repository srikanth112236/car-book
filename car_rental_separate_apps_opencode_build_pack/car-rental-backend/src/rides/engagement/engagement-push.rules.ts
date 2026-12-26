/**
 * Pure engagement push rules (Phase 1).
 *
 * Covers the deterministic safety + content rules shared by the scheduler,
 * API and tests:
 * - IST calendar helpers and hard quiet hours (22:00-07:00 IST)
 * - strict daily frequency cap (never more than 2 engagement pushes/user/day)
 * - dedupe keys ({subjectId}:{templateId}:{istDate})
 * - opt-in / auto-mute / template guard evaluation
 * - two-consecutive-skip 7-day auto-mute state machine
 * - template catalog + interpolation with safe fallbacks
 * - SMS fallback guardrails (critical-only, hard block for promos/milestones)
 *
 * No I/O, Nest or Mongoose imports here. All times are evaluated in
 * Asia/Kolkata (UTC+05:30, no DST).
 */

export const ENGAGEMENT_SUBJECT_TYPES = ['customer', 'captain'] as const;
export type EngagementSubjectType = (typeof ENGAGEMENT_SUBJECT_TYPES)[number];

export const ENGAGEMENT_TOPIC_KEYS = [
  'commuteReminders',
  'offersAndSavings',
  'milestoneAlerts',
] as const;
export type EngagementTopicKey = (typeof ENGAGEMENT_TOPIC_KEYS)[number];

export const ENGAGEMENT_ACTIONS = [
  'opened',
  'booked',
  'snoozed_15m',
  'skipped',
  'dismissed',
] as const;
export type EngagementAction = (typeof ENGAGEMENT_ACTIONS)[number];

export const ENGAGEMENT_FEEDBACK_ACTIONS = [
  'opened',
  'booked',
  'snoozed_15m',
  'skipped',
] as const;
export type EngagementFeedbackAction = (typeof ENGAGEMENT_FEEDBACK_ACTIONS)[number];

export const ENGAGEMENT_PUSH_CHANNELS = ['in_app', 'fcm', 'sms'] as const;
export type EngagementPushChannel = (typeof ENGAGEMENT_PUSH_CHANNELS)[number];

export const ENGAGEMENT_PUSH_STATUSES = ['pending', 'sent', 'failed', 'skipped'] as const;
export type EngagementPushStatus = (typeof ENGAGEMENT_PUSH_STATUSES)[number];

export const ENGAGEMENT_CHANNEL_POLICIES = [
  'in_app_fcm',
  'fcm_only',
  'sms_fallback_allowed',
] as const;
export type EngagementChannelPolicy = (typeof ENGAGEMENT_CHANNEL_POLICIES)[number];

export const ENGAGEMENT_DAILY_PUSH_CAP = 2;
export const ENGAGEMENT_QUIET_START_MINUTES = 22 * 60;
export const ENGAGEMENT_QUIET_END_MINUTES = 7 * 60;
export const ENGAGEMENT_SKIP_MUTE_THRESHOLD = 2;
export const ENGAGEMENT_MUTE_DURATION_DAYS = 7;
export const SMS_FALLBACK_DAILY_CAP_DEFAULT = 2;
export const DEFAULT_SMS_FALLBACK_COST_PAISE = 25;
export const IST_OFFSET_MS = 330 * 60_000;

export interface EngagementPushConfig {
  dailyCap: number;
  quietStartMinutes: number;
  quietEndMinutes: number;
  skipMuteThreshold: number;
  muteDurationDays: number;
}

/**
 * Runtime engagement config. Quiet hours (22:00-07:00 IST) and the hard cap
 * of 2 are safety constraints: env can lower the cap but never raise it.
 */
export function resolveEngagementPushConfig(
  env: NodeJS.ProcessEnv = process.env,
): EngagementPushConfig {
  const rawCap = Number(env?.ENGAGEMENT_DAILY_PUSH_CAP);
  const dailyCap = Number.isFinite(rawCap)
    ? Math.min(ENGAGEMENT_DAILY_PUSH_CAP, Math.max(1, Math.trunc(rawCap)))
    : ENGAGEMENT_DAILY_PUSH_CAP;
  return {
    dailyCap,
    quietStartMinutes: ENGAGEMENT_QUIET_START_MINUTES,
    quietEndMinutes: ENGAGEMENT_QUIET_END_MINUTES,
    skipMuteThreshold: ENGAGEMENT_SKIP_MUTE_THRESHOLD,
    muteDurationDays: ENGAGEMENT_MUTE_DURATION_DAYS,
  };
}

export const ENGAGEMENT_FEATURE_FLAGS = {
  pushesEnabled: 'ENGAGEMENT_PUSHES_ENABLED',
  smsFallbackEnabled: 'ENGAGEMENT_SMS_FALLBACK_ENABLED',
} as const;

export const ENGAGEMENT_RUNTIME_DEFAULTS = {
  schedulerTickIntervalMs: 60_000,
  schedulerWindowMinutes: 5,
  smsDailyCap: 2,
  smsMonthlyBudgetCapPaise: 50_000,
  smsCostPaise: 25,
} as const;

function parseBoolFlag(value: unknown): boolean {
  if (typeof value === 'boolean') return value;
  const text = String(value ?? '').trim().toLowerCase();
  return ['1', 'true', 'yes', 'on'].includes(text);
}

function clampEnvInt(
  value: unknown,
  fallback: number,
  min: number,
  max: number,
): number {
  if (value === undefined || value === null || String(value).trim() === '') return fallback;
  const parsed = Number.parseInt(String(value), 10);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(max, Math.max(min, Math.trunc(parsed)));
}

/** Engagement push feature flags (default OFF in production/example env). */
export function resolveEngagementFeatureFlags(env: NodeJS.ProcessEnv = process.env): {
  pushesEnabled: boolean;
  smsFallbackEnabled: boolean;
} {
  return {
    pushesEnabled: parseBoolFlag(env?.[ENGAGEMENT_FEATURE_FLAGS.pushesEnabled]),
    smsFallbackEnabled: parseBoolFlag(env?.[ENGAGEMENT_FEATURE_FLAGS.smsFallbackEnabled]),
  };
}

export interface EngagementRuntimeConfig {
  schedulerTickIntervalMs: number;
  schedulerWindowMinutes: number;
  smsDailyCap: number;
  smsMonthlyBudgetCapPaise: number;
  smsCostPaise: number;
}

export function resolveEngagementRuntimeConfig(
  env: NodeJS.ProcessEnv = process.env,
): EngagementRuntimeConfig {
  return {
    schedulerTickIntervalMs: clampEnvInt(
      env?.ENGAGEMENT_SCHEDULER_TICK_INTERVAL_MS,
      ENGAGEMENT_RUNTIME_DEFAULTS.schedulerTickIntervalMs,
      10_000,
      600_000,
    ),
    schedulerWindowMinutes: clampEnvInt(
      env?.ENGAGEMENT_SCHEDULER_WINDOW_MINUTES,
      ENGAGEMENT_RUNTIME_DEFAULTS.schedulerWindowMinutes,
      1,
      30,
    ),
    smsDailyCap: clampEnvInt(
      env?.ENGAGEMENT_SMS_DAILY_CAP,
      ENGAGEMENT_RUNTIME_DEFAULTS.smsDailyCap,
      0,
      20,
    ),
    smsMonthlyBudgetCapPaise: clampEnvInt(
      env?.ENGAGEMENT_SMS_MONTHLY_BUDGET_CAP_PAISE,
      ENGAGEMENT_RUNTIME_DEFAULTS.smsMonthlyBudgetCapPaise,
      0,
      10_000_000,
    ),
    smsCostPaise: clampEnvInt(
      env?.ENGAGEMENT_SMS_COST_PAISE,
      ENGAGEMENT_RUNTIME_DEFAULTS.smsCostPaise,
      0,
      10_000,
    ),
  };
}

function clean(value: unknown): string {
  return String(value ?? '').trim();
}

function asDate(value: Date | string | number): Date {
  const date = value instanceof Date ? value : new Date(value);
  if (!Number.isFinite(date.getTime())) throw new Error('Invalid date');
  return date;
}

function optionalDate(value: Date | string | number | null | undefined): Date | undefined {
  if (value === undefined || value === null || value === '') return undefined;
  try {
    return asDate(value);
  } catch {
    return undefined;
  }
}

function istShifted(date: Date): Date {
  return new Date(date.getTime() + IST_OFFSET_MS);
}

/** IST calendar day key `YYYY-MM-DD`. */
export function engagementIstDayKey(input: Date | string | number): string {
  const shifted = istShifted(asDate(input));
  const year = shifted.getUTCFullYear();
  const month = String(shifted.getUTCMonth() + 1).padStart(2, '0');
  const day = String(shifted.getUTCDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

/** IST calendar month key `YYYY-MM`. */
export function engagementIstMonthKey(input: Date | string | number): string {
  const shifted = istShifted(asDate(input));
  return `${shifted.getUTCFullYear()}-${String(shifted.getUTCMonth() + 1).padStart(2, '0')}`;
}

/** Minutes since IST midnight (0..1439). */
export function engagementIstMinutesOfDay(input: Date | string | number): number {
  const shifted = istShifted(asDate(input));
  return shifted.getUTCHours() * 60 + shifted.getUTCMinutes();
}

/** IST weekday short code, 0=Sunday .. 6=Saturday. */
export function engagementIstWeekday(input: Date | string | number): number {
  return istShifted(asDate(input)).getUTCDay();
}

/** True between 22:00 IST and 07:00 IST (start inclusive, end exclusive). */
export function isEngagementQuietHours(input: Date | string | number): boolean {
  const minutes = engagementIstMinutesOfDay(input);
  return (
    minutes >= ENGAGEMENT_QUIET_START_MINUTES ||
    minutes < ENGAGEMENT_QUIET_END_MINUTES
  );
}

/** Previous IST calendar day key for `YYYY-MM-DD` (UTC-safe date arithmetic). */
export function previousEngagementIstDayKey(dayKey: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(clean(dayKey));
  if (!match) return '';
  const date = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
  date.setUTCDate(date.getUTCDate() - 1);
  const year = date.getUTCFullYear();
  const month = String(date.getUTCMonth() + 1).padStart(2, '0');
  const day = String(date.getUTCDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

/** Deterministic engagement dedupe key `{subjectId}:{templateId}:{istDate}`. */
export function engagementDedupeKey(input: {
  subjectId: string;
  templateId: string;
  istDate?: string;
  now?: Date | string | number;
}): string {
  const subjectId = clean(input?.subjectId);
  const templateId = clean(input?.templateId);
  const istDate = clean(input?.istDate) || (input?.now !== undefined ? engagementIstDayKey(input.now) : '');
  if (!subjectId || !templateId || !istDate) {
    throw new Error('subjectId, templateId and istDate/now are required for dedupe key');
  }
  return `${subjectId}:${templateId}:${istDate}`;
}

export type EngagementPushBlockReason =
  | 'template_disabled'
  | 'topic_disabled'
  | 'auto_muted'
  | 'daily_cap'
  | 'quiet_hours'
  | 'duplicate';

export interface EngagementPushGuardInput {
  now: Date | string | number;
  sentToday?: number;
  templateId?: string;
  templateEnabled?: boolean;
  topicEnabled?: boolean;
  mutedUntil?: Date | string | number | null;
  dedupeExists?: boolean;
  config?: Partial<EngagementPushConfig>;
}

export interface EngagementPushGuardResult {
  allowed: boolean;
  reason?: EngagementPushBlockReason;
}

/** Evaluate every non-transactional push safety guard before sending. */
export function evaluateEngagementPushGuard(
  input: EngagementPushGuardInput,
): EngagementPushGuardResult {
  const config = {
    ...resolveEngagementPushConfig({}),
    ...(input?.config ?? {}),
  };
  if (input?.templateEnabled === false) {
    return { allowed: false, reason: 'template_disabled' };
  }
  if (input?.topicEnabled === false) {
    return { allowed: false, reason: 'topic_disabled' };
  }
  const now = asDate(input?.now ?? new Date());
  const mutedUntil = optionalDate(input?.mutedUntil);
  if (mutedUntil && mutedUntil.getTime() > now.getTime()) {
    return { allowed: false, reason: 'auto_muted' };
  }
  const sentToday = Math.max(0, Math.floor(Number(input?.sentToday) || 0));
  if (sentToday >= Math.min(ENGAGEMENT_DAILY_PUSH_CAP, Math.max(1, config.dailyCap))) {
    return { allowed: false, reason: 'daily_cap' };
  }
  if (isEngagementQuietHours(now)) {
    return { allowed: false, reason: 'quiet_hours' };
  }
  if (input?.dedupeExists === true) {
    return { allowed: false, reason: 'duplicate' };
  }
  return { allowed: true };
}

export interface EngagementMuteState {
  lastSkipIstDate?: string | null;
  consecutiveSkipDays?: number | null;
  mutedUntil?: Date | string | number | null;
}

export interface EngagementMuteTransition {
  consecutiveSkipDays: number;
  lastSkipIstDate?: string;
  mutedUntil?: Date;
  muted: boolean;
  autoMutedNow: boolean;
}

/**
 * Apply feedback to the skip/auto-mute state for one template:
 * - skipping on two consecutive IST days mutes the template for 7 days
 * - repeated skips on the same IST day are idempotent
 * - any non-skip action resets the consecutive-skip counter
 * - existing active mutes continue until mutedUntil
 */
export function applyEngagementFeedbackMuteState(input: {
  action: EngagementAction;
  now: Date | string | number;
  state?: EngagementMuteState | null;
}): EngagementMuteTransition {
  const now = asDate(input?.now ?? new Date());
  const today = engagementIstDayKey(now);
  const state = input?.state ?? {};
  const existingMutedUntil = optionalDate(state.mutedUntil);
  const existingActive = Boolean(existingMutedUntil && existingMutedUntil.getTime() > now.getTime());

  if (input.action !== 'skipped') {
    return {
      consecutiveSkipDays: 0,
      ...(existingMutedUntil ? { mutedUntil: existingMutedUntil } : {}),
      muted: existingActive,
      autoMutedNow: false,
    };
  }

  const previousDay = previousEngagementIstDayKey(today);
  const previousConsecutive = Math.max(0, Math.floor(Number(state.consecutiveSkipDays) || 0));
  const previousSkipDate = clean(state.lastSkipIstDate);

  // Same-day duplicate skip: no extra count / no mute extension.
  if (previousSkipDate === today) {
    return {
      consecutiveSkipDays: Math.max(1, previousConsecutive),
      lastSkipIstDate: today,
      ...(existingMutedUntil ? { mutedUntil: existingMutedUntil } : {}),
      muted: existingActive,
      autoMutedNow: false,
    };
  }

  const consecutive =
    previousSkipDate && previousSkipDate === previousDay ? previousConsecutive + 1 : 1;
  let mutedUntil = existingMutedUntil;
  let autoMutedNow = false;
  if (consecutive >= ENGAGEMENT_SKIP_MUTE_THRESHOLD) {
    const candidate = new Date(now.getTime() + ENGAGEMENT_MUTE_DURATION_DAYS * 86_400_000);
    mutedUntil = !existingMutedUntil || candidate.getTime() > existingMutedUntil.getTime()
      ? candidate
      : existingMutedUntil;
    autoMutedNow = !existingActive;
  }
  return {
    consecutiveSkipDays: consecutive,
    lastSkipIstDate: today,
    ...(mutedUntil ? { mutedUntil } : {}),
    muted: Boolean(mutedUntil && mutedUntil.getTime() > now.getTime()),
    autoMutedNow,
  };
}

export function isEngagementTemplateMuted(
  state: EngagementMuteState | null | undefined,
  now: Date | string | number = new Date(),
): boolean {
  const mutedUntil = optionalDate(state?.mutedUntil);
  if (!mutedUntil) return false;
  const current = optionalDate(now);
  return Boolean(current && mutedUntil.getTime() > current.getTime());
}

export function isEngagementTopicEnabled(
  preferences: Partial<Record<EngagementTopicKey, boolean>> | null | undefined,
  topic: EngagementTopicKey,
): boolean {
  if (!preferences || typeof preferences !== 'object') return true;
  return preferences[topic] !== false;
}

// ---------------------------------------------------------------------------
// Template catalog + safe interpolation
// ---------------------------------------------------------------------------

export const ENGAGEMENT_NOTIFICATION_CATEGORIES = {
  COMMUTE_SUGGESTION: {
    categoryId: 'COMMUTE_SUGGESTION',
    actions: [
      { identifier: 'BOOK_NOW', title: 'Book Now' },
      { identifier: 'IN_15_MINS', title: 'In 15 mins' },
      { identifier: 'SKIP_TODAY', title: 'Skip Today' },
    ],
  },
  FAVORITE_CAPTAIN: {
    categoryId: 'FAVORITE_CAPTAIN',
    actions: [
      { identifier: 'REQUEST_RIDE', title: 'Request Ride' },
      { identifier: 'LATER', title: 'Later' },
    ],
  },
  CAPTAIN_SLAB_NUDGE: {
    categoryId: 'CAPTAIN_SLAB_NUDGE',
    actions: [
      { identifier: 'GO_ONLINE', title: 'Go Online' },
      { identifier: 'VIEW_PROGRESS', title: 'View Progress' },
    ],
  },
} as const;

export type EngagementNotificationCategoryId =
  keyof typeof ENGAGEMENT_NOTIFICATION_CATEGORIES;

export interface EngagementNotificationAction {
  identifier: string;
  title: string;
}

export interface EngagementTemplateDefinition {
  templateId: EngagementTemplateId;
  audience: EngagementSubjectType;
  topic: EngagementTopicKey;
  category: string;
  notificationCategory?: EngagementNotificationCategoryId;
  titleTemplate: string;
  bodyTemplate: string;
  deepLinkTemplate: string;
  deepLinkFallback?: string;
  channelPolicy: EngagementChannelPolicy;
  smsFallbackEligible: boolean;
}

export const ENGAGEMENT_TEMPLATE_IDS = [
  'commute.morning',
  'commute.evening',
  'discount.reminder',
  'ride.scheduled_reminder',
  'pass.upsell',
  'favorite_captain.nearby',
  'captain.morning_kickoff',
  'captain.afternoon_parcels',
  'captain.slab_nudge',
  'captain.milestone_nudge',
  'captain.free_day_expiry',
] as const;
export type EngagementTemplateId = (typeof ENGAGEMENT_TEMPLATE_IDS)[number];

export const ENGAGEMENT_TEMPLATES: Record<EngagementTemplateId, EngagementTemplateDefinition> = {
  'commute.morning': {
    templateId: 'commute.morning',
    audience: 'customer',
    topic: 'commuteReminders',
    category: 'COMMUTE_SUGGESTION',
    notificationCategory: 'COMMUTE_SUGGESTION',
    titleTemplate: 'Heading to {frequentDestination}?',
    bodyTemplate:
      'Morning {firstName}! Heading to {frequentDestination}? A {vehicleType} is ~{nearestEtaMins} mins away (~₹{estimatedFare}).',
    deepLinkTemplate: 'wheelhouse://book?repeat=last',
    channelPolicy: 'in_app_fcm',
    smsFallbackEligible: false,
  },
  'commute.evening': {
    templateId: 'commute.evening',
    audience: 'customer',
    topic: 'commuteReminders',
    category: 'COMMUTE_SUGGESTION',
    notificationCategory: 'COMMUTE_SUGGESTION',
    titleTemplate: 'Heading back?',
    bodyTemplate:
      'Wrapped up for the day? Quick ride back to {frequentDestination} is ₹{estimatedFare} right now — no surge.',
    deepLinkTemplate: 'wheelhouse://book?repeat=reverse',
    channelPolicy: 'in_app_fcm',
    smsFallbackEligible: false,
  },
  'discount.reminder': {
    templateId: 'discount.reminder',
    audience: 'customer',
    topic: 'offersAndSavings',
    category: 'DISCOUNT_REMINDER',
    titleTemplate: 'Your ride discount is ready',
    bodyTemplate:
      "You're on Ride #{stampNumber} this month — your {discountPct}% off is ready automatically at checkout.",
    deepLinkTemplate: 'wheelhouse://rewards',
    channelPolicy: 'in_app_fcm',
    smsFallbackEligible: false,
  },
  'ride.scheduled_reminder': {
    templateId: 'ride.scheduled_reminder',
    audience: 'customer',
    topic: 'commuteReminders',
    category: 'SCHEDULED_RIDE_REMINDER',
    titleTemplate: 'Scheduled ride reminder',
    bodyTemplate:
      "Your scheduled ride for {scheduledTime} is confirmed. We're matching your pilot now.",
    deepLinkTemplate: 'wheelhouse://ride/scheduled',
    channelPolicy: 'in_app_fcm',
    smsFallbackEligible: false,
  },
  'pass.upsell': {
    templateId: 'pass.upsell',
    audience: 'customer',
    topic: 'offersAndSavings',
    category: 'PASS_UPSELL',
    titleTemplate: 'Your first 3 rides saved you',
    bodyTemplate:
      'You saved ₹{savedThisMonth} on your first 3 rides. Upgrade to ₹99 Pass for 10% off up to ₹500/mo + zero platform fee.',
    deepLinkTemplate: 'wheelhouse://pass',
    channelPolicy: 'in_app_fcm',
    smsFallbackEligible: false,
  },
  'favorite_captain.nearby': {
    templateId: 'favorite_captain.nearby',
    audience: 'customer',
    topic: 'commuteReminders',
    category: 'FAVORITE_CAPTAIN',
    notificationCategory: 'FAVORITE_CAPTAIN',
    titleTemplate: 'Your favourite pilot is nearby',
    bodyTemplate:
      'Your 5-star pilot {favoriteCaptainName} is free {nearestEtaMins} mins away. Want him for your trip?',
    deepLinkTemplate: 'wheelhouse://book?captainId={captainId}',
    deepLinkFallback: 'wheelhouse://book?repeat=last',
    channelPolicy: 'in_app_fcm',
    smsFallbackEligible: false,
  },
  'captain.morning_kickoff': {
    templateId: 'captain.morning_kickoff',
    audience: 'captain',
    topic: 'commuteReminders',
    category: 'CAPTAIN_SLAB_NUDGE',
    notificationCategory: 'CAPTAIN_SLAB_NUDGE',
    titleTemplate: 'Morning kickoff',
    bodyTemplate:
      'Morning {firstName}! {zoneName} is busy right now. 10 rides today drops your commission to 12%.',
    deepLinkTemplate: 'wheelhouse-captain://home',
    channelPolicy: 'in_app_fcm',
    smsFallbackEligible: false,
  },
  'captain.afternoon_parcels': {
    templateId: 'captain.afternoon_parcels',
    audience: 'captain',
    topic: 'commuteReminders',
    category: 'CAPTAIN_PARCELS_NUDGE',
    titleTemplate: 'Parcel jobs nearby',
    bodyTemplate:
      'Passenger rides slow? ₹100+ parcel jobs are live nearby — they count toward your 400/mo Free Day.',
    deepLinkTemplate: 'wheelhouse-captain://jobs',
    channelPolicy: 'in_app_fcm',
    smsFallbackEligible: false,
  },
  'captain.slab_nudge': {
    templateId: 'captain.slab_nudge',
    audience: 'captain',
    topic: 'milestoneAlerts',
    category: 'CAPTAIN_SLAB_NUDGE',
    notificationCategory: 'CAPTAIN_SLAB_NUDGE',
    titleTemplate: 'Slab progress',
    bodyTemplate:
      'Nice pace — {tripsToNextSlab} more trip(s) today unlocks 12% commission on every ride after.',
    deepLinkTemplate: 'wheelhouse-captain://home',
    channelPolicy: 'in_app_fcm',
    smsFallbackEligible: false,
  },
  'captain.milestone_nudge': {
    templateId: 'captain.milestone_nudge',
    audience: 'captain',
    topic: 'milestoneAlerts',
    category: 'CAPTAIN_MILESTONE_NUDGE',
    titleTemplate: 'Almost there',
    bodyTemplate: 'So close — {tripsRemaining} more trip(s) to unlock {rewardLabel}!',
    deepLinkTemplate: 'wheelhouse-captain://rewards',
    channelPolicy: 'in_app_fcm',
    smsFallbackEligible: false,
  },
  'captain.free_day_expiry': {
    templateId: 'captain.free_day_expiry',
    audience: 'captain',
    topic: 'milestoneAlerts',
    category: 'CAPTAIN_FREE_DAY_EXPIRY',
    titleTemplate: 'Free Day credit expiring',
    bodyTemplate:
      "You've got {creditsExpiringSoon} Free Day credit(s) waiting (expires in 7 days). Tap to ride at 0% commission.",
    deepLinkTemplate: 'wheelhouse-captain://rewards/free-day',
    channelPolicy: 'in_app_fcm',
    smsFallbackEligible: false,
  },
};

/** Safe fallbacks used whenever a template variable is missing or unusable. */
export const ENGAGEMENT_VARIABLE_FALLBACKS: Record<string, string> = {
  firstName: 'there',
  frequentDestination: 'your usual stop',
  estimatedFare: '—',
  nearestEtaMins: 'a few',
  vehicleType: 'ride',
  stampNumber: '1',
  discountPct: '5',
  scheduledTime: 'your scheduled time',
  savedThisMonth: '0',
  favoriteCaptainName: 'your favourite pilot',
  zoneName: 'your zone',
  tripsToNextSlab: '1',
  rewardLabel: 'your next reward',
  creditsExpiringSoon: '1',
  tripsRemaining: '1',
  captainId: '',
};

function isMissingValue(value: unknown): boolean {
  if (value === undefined || value === null) return true;
  const text = clean(value);
  if (!text) return true;
  const lower = text.toLowerCase();
  return (
    lower === 'undefined' ||
    lower === 'null' ||
    lower === 'nan' ||
    text.includes('{{') ||
    text.includes('}}')
  );
}

function cleanRenderedString(text: string): string {
  return String(text ?? '')
    .replace(/\{\{+[^{}]*\}+/g, '')
    .replace(/\{+[^{}]*\}+/g, '')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/\s+([,.;!?])/g, '$1')
    .trim();
}

function cleanupDeepLink(url: string): string {
  let out = cleanRenderedString(url);
  // Remove empty query params such as `?captainId=` or `&captainId=`.
  for (let i = 0; i < 4; i += 1) {
    const next = out
      .replace(/([?&])[^=&]+=(?=&|$)/g, '$1')
      .replace(/[?&]$/, '');
    if (next === out) break;
    out = next;
  }
  return out;
}

export function interpolateEngagementText(
  template: string,
  variables: Record<string, unknown> = {},
  options: { audience?: EngagementSubjectType; fallbackOverrides?: Record<string, string> } = {},
): string {
  const audience = options.audience ?? 'customer';
  const fallbackOverrides = options.fallbackOverrides ?? {};
  const defaults: Record<string, string> = {
    ...ENGAGEMENT_VARIABLE_FALLBACKS,
    firstName: audience === 'captain' ? 'Captain' : 'there',
    ...fallbackOverrides,
  };
  const replaced = String(template ?? '').replace(/\{([a-zA-Z0-9_]+)\}/g, (_match, key: string) => {
    const raw = variables?.[key];
    const fallback = defaults[key] ?? '';
    if (isMissingValue(raw)) return fallback;
    const text = clean(raw);
    if (text.length > 300) return text.slice(0, 300);
    return text;
  });
  return cleanRenderedString(replaced);
}

export type RenderedEngagementTemplate = EngagementTemplateDefinition & {
  title: string;
  body: string;
  deepLink: string;
  actions: EngagementNotificationAction[];
};

export function getEngagementTemplateDefinition(
  templateId: unknown,
): EngagementTemplateDefinition | null {
  const id = clean(templateId) as EngagementTemplateId;
  return (ENGAGEMENT_TEMPLATES as Record<string, EngagementTemplateDefinition | undefined>)[id] ?? null;
}

/**
 * Render one engagement template with placeholder fallbacks. Unknown template
 * ids return null; rendered text never contains `undefined`, `null`, `NaN` or
 * `{{...}}` placeholders.
 */
export function renderEngagementTemplate(
  templateId: unknown,
  variables: Record<string, unknown> = {},
  options: { audience?: EngagementSubjectType } = {},
): RenderedEngagementTemplate | null {
  const definition = getEngagementTemplateDefinition(templateId);
  if (!definition) return null;
  const audience = options.audience ?? definition.audience;
  const title = interpolateEngagementText(definition.titleTemplate, variables, { audience });
  const body = interpolateEngagementText(definition.bodyTemplate, variables, { audience });
  let deepLink = interpolateEngagementText(definition.deepLinkTemplate, variables, {
    audience,
    fallbackOverrides: { captainId: '' },
  });
  deepLink = cleanupDeepLink(deepLink);
  const templateHasQuery = definition.deepLinkTemplate.includes('?');
  if (
    definition.deepLinkFallback &&
    (!deepLink ||
      /\{[^}]+\}/.test(deepLink) ||
      (templateHasQuery && !deepLink.includes('?')) ||
      /captainId=\s*$/.test(deepLink))
  ) {
    deepLink = definition.deepLinkFallback;
  }
  const categoryDef = definition.notificationCategory
    ? ENGAGEMENT_NOTIFICATION_CATEGORIES[definition.notificationCategory]
    : null;
  return {
    ...definition,
    title,
    body,
    deepLink,
    actions: categoryDef ? categoryDef.actions.map((action) => ({ ...action })) : [],
  };
}

// ---------------------------------------------------------------------------
// SMS fallback guardrails (critical-only; promos/milestones hard-blocked)
// ---------------------------------------------------------------------------

export type SmsCriticalKind = 'safety' | 'active_ride' | 'otp' | 'scheduled_pickup' | 'other';
export const SMS_CRITICAL_KINDS: readonly SmsCriticalKind[] = [
  'safety',
  'active_ride',
  'otp',
  'scheduled_pickup',
  'other',
];

const HARD_BLOCKED_SMS_TOKENS = [
  'commute',
  'favorite_captain',
  'discount',
  'pass.',
  'promo',
  'marketing',
  'milestone',
  'free_day',
  'streak',
  'reward',
  'savings',
  'slab_nudge',
  'upsell',
] as const;

/** Promotional / engagement / milestone templates must never use SMS. */
export function isHardBlockedSmsTemplate(templateId?: string | null): boolean {
  const value = clean(templateId).toLowerCase();
  if (!value) return false;
  if ((ENGAGEMENT_TEMPLATE_IDS as readonly string[]).includes(value)) return true;
  return HARD_BLOCKED_SMS_TOKENS.some((token) => value.includes(token));
}

export type SmsFallbackBlockReason =
  | 'hard_blocked'
  | 'channel_policy'
  | 'sms_fallback_disabled'
  | 'not_critical'
  | 'scheduled_too_early'
  | 'fcm_available'
  | 'daily_cap'
  | 'monthly_budget'
  | 'budget_unavailable';

export interface SmsFallbackPolicyInput {
  templateId?: string | null;
  eventType?: string | null;
  channelPolicy?: EngagementChannelPolicy | string | null;
  smsFallbackEnabled?: boolean;
  criticalKind?: SmsCriticalKind | null;
  minutesToScheduledPickup?: number | null;
  hasValidPushToken?: boolean;
  fcmFailed?: boolean;
  dailySmsCount?: number;
  dailySmsCap?: number;
  monthlySpendPaise?: number;
  monthlyBudgetCapPaise?: number;
  estimatedCostPaise?: number;
}

export interface SmsFallbackDecision {
  allowed: boolean;
  reason: 'allowed' | SmsFallbackBlockReason;
  estimatedCostPaise: number;
}

/**
 * Strict SMS fallback gate for critical events only. Callers must treat any
 * non-allowed decision as "do not send SMS".
 */
export function evaluateSmsFallbackPolicy(
  input: SmsFallbackPolicyInput,
): SmsFallbackDecision {
  const estimatedCostPaise = Math.max(
    0,
    Math.floor(Number(input?.estimatedCostPaise ?? DEFAULT_SMS_FALLBACK_COST_PAISE) || DEFAULT_SMS_FALLBACK_COST_PAISE),
  );
  const templateId = clean(input?.templateId);
  const eventType = clean(input?.eventType).toLowerCase();
  if (
    isHardBlockedSmsTemplate(templateId) ||
    (eventType && isHardBlockedSmsTemplate(eventType))
  ) {
    return { allowed: false, reason: 'hard_blocked', estimatedCostPaise };
  }
  if (clean(input?.channelPolicy) !== 'sms_fallback_allowed') {
    return { allowed: false, reason: 'channel_policy', estimatedCostPaise };
  }
  if (input?.smsFallbackEnabled !== true) {
    return { allowed: false, reason: 'sms_fallback_disabled', estimatedCostPaise };
  }
  const kind = input?.criticalKind ?? 'other';
  if (kind === 'scheduled_pickup') {
    const minutes = Number(input?.minutesToScheduledPickup);
    if (!Number.isFinite(minutes) || minutes < 0 || minutes > 15) {
      return { allowed: false, reason: 'scheduled_too_early', estimatedCostPaise };
    }
  } else if (kind !== 'safety' && kind !== 'active_ride' && kind !== 'otp') {
    return { allowed: false, reason: 'not_critical', estimatedCostPaise };
  }
  if (input?.hasValidPushToken === true && input?.fcmFailed !== true) {
    return { allowed: false, reason: 'fcm_available', estimatedCostPaise };
  }
  const dailyCapRaw = Number(input?.dailySmsCap ?? SMS_FALLBACK_DAILY_CAP_DEFAULT);
  const dailyCap = Number.isFinite(dailyCapRaw)
    ? Math.max(0, Math.floor(dailyCapRaw))
    : SMS_FALLBACK_DAILY_CAP_DEFAULT;
  const dailyCount = Math.max(0, Math.floor(Number(input?.dailySmsCount) || 0));
  if (dailyCount >= dailyCap) {
    return { allowed: false, reason: 'daily_cap', estimatedCostPaise };
  }
  const budgetRaw = Number(input?.monthlyBudgetCapPaise);
  if (!Number.isFinite(budgetRaw) || budgetRaw <= 0) {
    return { allowed: false, reason: 'budget_unavailable', estimatedCostPaise };
  }
  const spend = Math.max(0, Math.floor(Number(input?.monthlySpendPaise) || 0));
  if (spend + estimatedCostPaise > Math.floor(budgetRaw)) {
    return { allowed: false, reason: 'monthly_budget', estimatedCostPaise };
  }
  return { allowed: true, reason: 'allowed', estimatedCostPaise };
}

/** Convenience: only these critical kinds are eligible for SMS fallback. */
export function isCriticalSmsKind(kind: unknown): kind is SmsCriticalKind {
  return kind === 'safety' || kind === 'active_ride' || kind === 'otp' || kind === 'scheduled_pickup';
}
