export type SmartSkipReason =
  | 'opted_out'
  | 'active_ride'
  | 'quiet_hours'
  | 'daily_cap'
  | 'cooldown'
  | 'fatigue_backoff';

export interface SmartEligibilityInput {
  now: Date;
  /** Hour:Minute in user local time (e.g. '22:00'). */
  quietStart?: string;
  quietEnd?: string;
  /** Current local hour/minute override for deterministic testing. */
  localMinutesOfDay?: number;
  optedIn: boolean;
  inActiveRide: boolean;
  smartPushesSentToday: number;
  dailyCap?: number;
  lastSmartPushAt?: Date | null;
  cooldownHours?: number;
  consecutiveIgnores: number;
  lastIgnoredAt?: Date | null;
  fatigueIgnoreThreshold?: number;
  fatiguePauseDays?: number;
}

export type SmartEligibilityResult =
  | { allowed: true }
  | { allowed: false; reason: SmartSkipReason };

export const SMART_DEFAULTS = {
  dailyCap: 2,
  cooldownHours: 3,
  fatigueIgnoreThreshold: 3,
  fatiguePauseDays: 7,
  quietStart: '22:00',
  quietEnd: '07:00',
  copyNoRepeatDays: 14,
} as const;

function parseHhMm(value: string, fallbackMinutes: number): number {
  const m = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(String(value || '').trim());
  if (!m) return fallbackMinutes;
  return Number(m[1]) * 60 + Number(m[2]);
}

export function isInsideQuietHours(
  localMinutesOfDay: number,
  quietStart: string = SMART_DEFAULTS.quietStart,
  quietEnd: string = SMART_DEFAULTS.quietEnd,
): boolean {
  const start = parseHhMm(quietStart, 22 * 60);
  const end = parseHhMm(quietEnd, 7 * 60);
  if (start === end) return false;
  if (start < end) {
    return localMinutesOfDay >= start && localMinutesOfDay < end;
  }
  // Overnight window (e.g. 22:00 -> 07:00)
  return localMinutesOfDay >= start || localMinutesOfDay < end;
}

export function evaluateSmartPushEligibility(
  input: SmartEligibilityInput,
): SmartEligibilityResult {
  if (!input.optedIn) {
    return { allowed: false, reason: 'opted_out' };
  }
  if (input.inActiveRide) {
    return { allowed: false, reason: 'active_ride' };
  }

  const localMinutes =
    typeof input.localMinutesOfDay === 'number'
      ? input.localMinutesOfDay
      : input.now.getHours() * 60 + input.now.getMinutes();

  if (isInsideQuietHours(localMinutes, input.quietStart, input.quietEnd)) {
    return { allowed: false, reason: 'quiet_hours' };
  }

  const dailyCap = input.dailyCap ?? SMART_DEFAULTS.dailyCap;
  if (input.smartPushesSentToday >= dailyCap) {
    return { allowed: false, reason: 'daily_cap' };
  }

  const cooldownMs = (input.cooldownHours ?? SMART_DEFAULTS.cooldownHours) * 3600 * 1000;
  if (input.lastSmartPushAt && input.now.getTime() - input.lastSmartPushAt.getTime() < cooldownMs) {
    return { allowed: false, reason: 'cooldown' };
  }

  const ignoreThreshold = input.fatigueIgnoreThreshold ?? SMART_DEFAULTS.fatigueIgnoreThreshold;
  const pauseMs = (input.fatiguePauseDays ?? SMART_DEFAULTS.fatiguePauseDays) * 24 * 3600 * 1000;
  if (
    input.consecutiveIgnores >= ignoreThreshold &&
    input.lastIgnoredAt &&
    input.now.getTime() - input.lastIgnoredAt.getTime() < pauseMs
  ) {
    return { allowed: false, reason: 'fatigue_backoff' };
  }

  return { allowed: true };
}
