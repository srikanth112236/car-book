/**
 * Pure IST calendar period helpers for the Kwiqdo rewards program.
 *
 * All boundaries are half-open UTC intervals [start, end) that correspond to
 * calendar periods in Asia/Kolkata (UTC+05:30, no DST):
 * - day: 00:00 -> next 00:00 IST
 * - week: Monday 00:00 -> next Monday 00:00 IST (ISO week key)
 * - month / quarter / half_year / year: calendar boundaries in IST
 */

export const REWARD_IST_OFFSET_MINUTES = 330;
const IST_OFFSET_MS = REWARD_IST_OFFSET_MINUTES * 60_000;
const DAY_MS = 24 * 60 * 60 * 1000;

export const REWARD_PERIOD_TYPES = [
  'day',
  'week',
  'month',
  'quarter',
  'half_year',
  'year',
] as const;
export type RewardPeriodType = (typeof REWARD_PERIOD_TYPES)[number];

export interface RewardPeriodBounds {
  periodType: RewardPeriodType;
  periodKey: string;
  start: Date;
  end: Date;
}

function validNow(input: Date | string | number | undefined): Date {
  const date =
    input === undefined
      ? new Date()
      : input instanceof Date
        ? new Date(input.getTime())
        : new Date(input);
  if (!Number.isFinite(date.getTime())) {
    throw new Error('now must be a valid date');
  }
  return date;
}

function istMidnightUtc(year: number, monthIndex: number, day: number): Date {
  return new Date(Date.UTC(year, monthIndex, day) - IST_OFFSET_MS);
}

function pad2(value: number): string {
  return String(value).padStart(2, '0');
}

function isoWeekKey(shifted: Date): string {
  const date = new Date(
    Date.UTC(shifted.getUTCFullYear(), shifted.getUTCMonth(), shifted.getUTCDate()),
  );
  const dayNumber = date.getUTCDay() || 7;
  date.setUTCDate(date.getUTCDate() + 4 - dayNumber);
  const yearStart = new Date(Date.UTC(date.getUTCFullYear(), 0, 1));
  const weekNumber = Math.ceil(((date.getTime() - yearStart.getTime()) / DAY_MS + 1) / 7);
  return `${date.getUTCFullYear()}-W${pad2(weekNumber)}`;
}

export function resolveRewardPeriodBounds(
  periodType: RewardPeriodType,
  nowInput?: Date | string | number,
): RewardPeriodBounds {
  if (!(REWARD_PERIOD_TYPES as readonly string[]).includes(periodType)) {
    throw new Error(`Unknown reward period type '${String(periodType)}'`);
  }
  const now = validNow(nowInput);
  const shifted = new Date(now.getTime() + IST_OFFSET_MS);
  const year = shifted.getUTCFullYear();
  const month = shifted.getUTCMonth();
  const day = shifted.getUTCDate();

  switch (periodType) {
    case 'day': {
      const start = istMidnightUtc(year, month, day);
      return {
        periodType,
        periodKey: `${year}-${pad2(month + 1)}-${pad2(day)}`,
        start,
        end: new Date(start.getTime() + DAY_MS),
      };
    }
    case 'week': {
      const dow = shifted.getUTCDay();
      const daysSinceMonday = (dow + 6) % 7;
      const start = new Date(
        istMidnightUtc(year, month, day).getTime() - daysSinceMonday * DAY_MS,
      );
      return {
        periodType,
        periodKey: isoWeekKey(shifted),
        start,
        end: new Date(start.getTime() + 7 * DAY_MS),
      };
    }
    case 'month': {
      const start = istMidnightUtc(year, month, 1);
      return {
        periodType,
        periodKey: `${year}-${pad2(month + 1)}`,
        start,
        end: istMidnightUtc(year, month + 1, 1),
      };
    }
    case 'quarter': {
      const startMonth = Math.floor(month / 3) * 3;
      const start = istMidnightUtc(year, startMonth, 1);
      return {
        periodType,
        periodKey: `${year}-Q${Math.floor(month / 3) + 1}`,
        start,
        end: istMidnightUtc(year, startMonth + 3, 1),
      };
    }
    case 'half_year': {
      const startMonth = month < 6 ? 0 : 6;
      const start = istMidnightUtc(year, startMonth, 1);
      return {
        periodType,
        periodKey: `${year}-H${month < 6 ? 1 : 2}`,
        start,
        end: istMidnightUtc(year, startMonth + 6, 1),
      };
    }
    case 'year': {
      const start = istMidnightUtc(year, 0, 1);
      return {
        periodType,
        periodKey: `${year}`,
        start,
        end: istMidnightUtc(year + 1, 0, 1),
      };
    }
  }
}

export function rewardPeriodKey(
  periodType: RewardPeriodType,
  nowInput?: Date | string | number,
): string {
  return resolveRewardPeriodBounds(periodType, nowInput).periodKey;
}

export function isWithinRewardPeriod(
  periodType: RewardPeriodType,
  dateInput: Date | string | number,
  nowInput?: Date | string | number,
): boolean {
  const bounds = resolveRewardPeriodBounds(periodType, nowInput);
  const date = validNow(dateInput);
  return date.getTime() >= bounds.start.getTime() && date.getTime() < bounds.end.getTime();
}

export function resolveAllRewardPeriodBounds(
  nowInput?: Date | string | number,
): Record<RewardPeriodType, RewardPeriodBounds> {
  const out = {} as Record<RewardPeriodType, RewardPeriodBounds>;
  for (const periodType of REWARD_PERIOD_TYPES) {
    out[periodType] = resolveRewardPeriodBounds(periodType, nowInput);
  }
  return out;
}

export function formatRewardPeriodLabel(
  periodType: RewardPeriodType,
  nowInput?: Date | string | number,
): string {
  const bounds = resolveRewardPeriodBounds(periodType, nowInput);
  switch (periodType) {
    case 'day':
      return `Today (${bounds.periodKey})`;
    case 'week':
      return `Week ${bounds.periodKey}`;
    case 'month':
      return `Month ${bounds.periodKey}`;
    case 'quarter':
      return `Quarter ${bounds.periodKey}`;
    case 'half_year':
      return `Half-year ${bounds.periodKey}`;
    case 'year':
      return `Year ${bounds.periodKey}`;
  }
}
