/**
 * Pure captain shift-planner view helpers (P1.3).
 * Server owns suggestions/plan persistence; clients only format windows.
 */

export interface CaptainShiftWindow {
  dayOfWeek: number; // 0=Sunday .. 6=Saturday (IST)
  startHour: number; // 0..23 IST
  endHour: number; // 1..24 IST
  zoneId?: string;
}

export interface CaptainShiftSuggestion {
  dayOfWeek: number;
  hourIst: number;
  windowLabel: string;
  demandCount: number;
  completedCount: number;
  avgNetEarningsPaise: number;
  expectedEarningsPaise: number;
  score: number;
}

export interface CaptainShiftSuggestions {
  generatedAt: string;
  windowDays: number;
  suggestions: CaptainShiftSuggestion[];
}

export interface CaptainShiftPlan {
  riderId: string;
  windows: CaptainShiftWindow[];
  remindersEnabled: boolean;
  lastReminderAt?: string;
  updatedAt?: string;
}

export const SHIFT_DAY_LABELS: Record<number, string> = {
  0: 'Sunday',
  1: 'Monday',
  2: 'Tuesday',
  3: 'Wednesday',
  4: 'Thursday',
  5: 'Friday',
  6: 'Saturday',
};

/** Display order Monday-first with server dow values. */
export const SHIFT_DAY_ORDER = [1, 2, 3, 4, 5, 6, 0] as const;

export function shiftDayLabel(dayOfWeek: number): string {
  return SHIFT_DAY_LABELS[dayOfWeek] ?? `Day ${dayOfWeek}`;
}

export function shiftWindowLabel(window: CaptainShiftWindow): string {
  const fmt = (hour: number) => `${String(hour).padStart(2, '0')}:00`;
  return `${shiftDayLabel(window.dayOfWeek)} ${fmt(window.startHour)}–${fmt(window.endHour)}`;
}

export function suggestionWindowLabel(suggestion: CaptainShiftSuggestion): string {
  return `${shiftDayLabel(suggestion.dayOfWeek)} · ${suggestion.windowLabel} IST`;
}

export function isValidShiftWindow(window: CaptainShiftWindow): boolean {
  return (
    Number.isInteger(window.dayOfWeek) &&
    window.dayOfWeek >= 0 &&
    window.dayOfWeek <= 6 &&
    Number.isInteger(window.startHour) &&
    window.startHour >= 0 &&
    window.startHour <= 23 &&
    Number.isInteger(window.endHour) &&
    window.endHour >= 1 &&
    window.endHour <= 24 &&
    window.endHour > window.startHour
  );
}

/** Dedupe identical windows (server dedupes too; this keeps the editor honest). */
export function dedupeShiftWindows(windows: CaptainShiftWindow[]): CaptainShiftWindow[] {
  const seen = new Set<string>();
  const out: CaptainShiftWindow[] = [];
  for (const window of windows) {
    const key = `${window.dayOfWeek}:${window.startHour}:${window.endHour}:${window.zoneId ?? ''}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(window);
  }
  return out;
}

export function suggestionToWindow(suggestion: CaptainShiftSuggestion): CaptainShiftWindow {
  return {
    dayOfWeek: suggestion.dayOfWeek,
    startHour: suggestion.hourIst,
    endHour: Math.min(24, suggestion.hourIst + 3),
  };
}
