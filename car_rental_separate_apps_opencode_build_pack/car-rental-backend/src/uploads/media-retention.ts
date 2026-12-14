/**
 * Data-retention policy per media category (S16 / DPDP).
 * Legal/owner sign-off is still required on the numbers; the code makes the
 * policy explicit and testable instead of one hardcoded 7-year window.
 */
export const RETENTION_YEARS: Record<string, number> = {
  kyc: 7,
  contract: 8,
  signature: 7,
  handover: 3,
  invoice: 8,
  vehicle: 5,
  export: 1,
  general: 1,
};

export const DEFAULT_RETENTION_CATEGORY = 'general';

export function retentionYearsFor(category?: string): number {
  return RETENTION_YEARS[String(category || DEFAULT_RETENTION_CATEGORY)] ?? RETENTION_YEARS[DEFAULT_RETENTION_CATEGORY];
}

/** End of the retention window for a category, from `now`. */
export function retentionUntilFor(category?: string, now: Date = new Date()): Date {
  const until = new Date(now.getTime());
  until.setFullYear(until.getFullYear() + retentionYearsFor(category));
  return until;
}

export function retentionPolicy(): { category: string; years: number }[] {
  return Object.entries(RETENTION_YEARS).map(([category, years]) => ({ category, years }));
}
