/**
 * Pure scheduled-ride helpers (Phase 1).
 *
 * - repeatDays validation/order (`mon..sun`)
 * - Mon-Fri repeat expansion anchored to an IST time-of-day
 * - 1-tap `In 15 mins` quick-schedule payload
 * - future scheduledAt validation helpers
 *
 * No I/O; uses IST (UTC+05:30) calendar arithmetic only.
 */

export const REPEAT_DAYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'] as const;
export type RepeatDay = (typeof REPEAT_DAYS)[number];

export const WEEKDAY_REPEAT_DAYS: readonly RepeatDay[] = ['mon', 'tue', 'wed', 'thu', 'fri'];
export const IN_15_MINUTES_OFFSET_MINUTES = 15;
export const MAX_REPEAT_OCCURRENCES = 60;

const IST_OFFSET_MS = 330 * 60_000;
const DAY_MS = 86_400_000;
const WEEKDAY_INDEX: Record<RepeatDay, number> = {
  sun: 0,
  mon: 1,
  tue: 2,
  wed: 3,
  thu: 4,
  fri: 5,
  sat: 6,
};
const INDEX_WEEKDAY: RepeatDay[] = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];

function clean(value: unknown): string {
  return String(value ?? '').trim().toLowerCase();
}

export function isValidRepeatDay(value: unknown): value is RepeatDay {
  return (REPEAT_DAYS as readonly string[]).includes(clean(value));
}

/**
 * Normalize an untrusted repeatDays list: lowercase, dedupe, sort Mon..Sun.
 * Returns null for non-array or any invalid entry (strict DTO behavior);
 * returns [] for a valid empty list.
 */
export function normalizeRepeatDays(input: unknown): RepeatDay[] | null {
  if (!Array.isArray(input)) return null;
  const seen = new Set<RepeatDay>();
  for (const raw of input) {
    const day = clean(raw);
    if (!(REPEAT_DAYS as readonly string[]).includes(day)) return null;
    seen.add(day as RepeatDay);
  }
  return [...seen].sort((a, b) => WEEKDAY_INDEX[a] - WEEKDAY_INDEX[b]);
}

function parseDate(value: Date | string | number, label: string): Date {
  const date = value instanceof Date ? value : new Date(value);
  if (!Number.isFinite(date.getTime())) throw new Error(`Invalid ${label}`);
  return date;
}

/**
 * Expand a recurring schedule into the next UTC ISO occurrences at the same
 * IST time-of-day as `scheduledAt`, matching `repeatDays`. `from` defaults to
 * `scheduledAt`; occurrences before max(scheduledAt, from) are skipped.
 */
export function expandRepeatSchedule(input: {
  scheduledAt: Date | string | number;
  repeatDays: readonly RepeatDay[] | readonly string[];
  from?: Date | string | number;
  count?: number;
}): string[] {
  const normalized = normalizeRepeatDays(input?.repeatDays);
  if (!normalized || normalized.length === 0) return [];
  const anchor = parseDate(input.scheduledAt, 'scheduledAt');
  const from = input.from !== undefined ? parseDate(input.from, 'from') : anchor;
  const thresholdMs = Math.max(anchor.getTime(), from.getTime());
  const count = Math.max(
    1,
    Math.min(MAX_REPEAT_OCCURRENCES, Math.floor(Number(input.count) || 10)),
  );
  const allowed = new Set(normalized.map((day) => WEEKDAY_INDEX[day]));

  // Anchor IST time-of-day.
  const shiftedAnchor = new Date(anchor.getTime() + IST_OFFSET_MS);
  const timeOfDayMs =
    ((shiftedAnchor.getUTCHours() * 60 + shiftedAnchor.getUTCMinutes()) * 60 +
      shiftedAnchor.getUTCSeconds()) *
      1000 +
    shiftedAnchor.getUTCMilliseconds();

  // Start from the IST calendar date of the threshold.
  const shiftedStart = new Date(thresholdMs + IST_OFFSET_MS);
  const startDayUtcMs = Date.UTC(
    shiftedStart.getUTCFullYear(),
    shiftedStart.getUTCMonth(),
    shiftedStart.getUTCDate(),
  );
  const occurrences: string[] = [];
  const maxDays = count * 7 + 14;
  for (let offset = 0; offset <= maxDays && occurrences.length < count; offset += 1) {
    const istDayUtcMs = startDayUtcMs + offset * DAY_MS;
    const istDay = new Date(istDayUtcMs);
    const weekday = istDay.getUTCDay();
    if (!allowed.has(weekday)) continue;
    const candidateMs = istDayUtcMs - IST_OFFSET_MS + timeOfDayMs;
    if (candidateMs < thresholdMs) continue;
    occurrences.push(new Date(candidateMs).toISOString());
  }
  return occurrences;
}

/** Next occurrence of a repeat schedule at or after `from` (or null). */
export function nextRepeatOccurrence(input: {
  scheduledAt: Date | string | number;
  repeatDays: readonly RepeatDay[] | readonly string[];
  from?: Date | string | number;
}): string | null {
  const [first] = expandRepeatSchedule({ ...input, count: 1 });
  return first ?? null;
}

/** Compute `now + 15 minutes` ISO timestamp for the `In 15 mins` action. */
export function quickScheduleAt(
  now: Date | string | number = new Date(),
  minutes: number = IN_15_MINUTES_OFFSET_MINUTES,
): string {
  const base = parseDate(now, 'now');
  const offset = Math.max(1, Math.min(120, Math.floor(Number(minutes) || IN_15_MINUTES_OFFSET_MINUTES)));
  return new Date(base.getTime() + offset * 60_000).toISOString();
}

export interface QuickSchedulePayload {
  pickup: { lat: number; lng: number; label?: string };
  drop: { lat: number; lng: number; label?: string };
  vehicleType: string;
  scheduledAt: string;
}

/** Build the `POST /rides/schedule` payload for the `In 15 mins` action. */
export function buildIn15MinSchedulePayload(input: {
  now?: Date | string | number;
  pickup: { lat: number; lng: number; label?: string };
  drop: { lat: number; lng: number; label?: string };
  vehicleType: string;
  minutes?: number;
}): QuickSchedulePayload {
  const minutes = Math.max(
    1,
    Math.min(120, Math.floor(Number(input?.minutes) || IN_15_MINUTES_OFFSET_MINUTES)),
  );
  return {
    pickup: {
      lat: Number(input.pickup?.lat),
      lng: Number(input.pickup?.lng),
      ...(input.pickup?.label ? { label: String(input.pickup.label) } : {}),
    },
    drop: {
      lat: Number(input.drop?.lat),
      lng: Number(input.drop?.lng),
      ...(input.drop?.label ? { label: String(input.drop.label) } : {}),
    },
    vehicleType: String(input.vehicleType ?? '').trim(),
    scheduledAt: quickScheduleAt(input.now ?? new Date(), minutes),
  };
}

/** True when scheduledAt is strictly in the future relative to now. */
export function isFutureScheduledAt(
  scheduledAt: Date | string | number,
  now: Date | string | number = new Date(),
): boolean {
  const target = parseDate(scheduledAt, 'scheduledAt');
  const base = parseDate(now, 'now');
  return target.getTime() > base.getTime();
}

export function weekdayLabelForIst(input: Date | string | number): RepeatDay {
  const shifted = new Date(parseDate(input, 'date').getTime() + IST_OFFSET_MS);
  return INDEX_WEEKDAY[shifted.getUTCDay()];
}
