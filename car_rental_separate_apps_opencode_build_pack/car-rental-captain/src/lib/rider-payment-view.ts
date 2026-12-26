export type CaptainPaymentMode = 'online' | 'company_qr' | 'cash';

export interface CommissionSlabItem {
  slab: number;
  fromRide: number;
  toRide: number | null;
  rateBps: number;
  ratePercent: number;
  label?: string;
  current?: boolean;
}

export interface CaptainFinanceSummary {
  currency?: string;
  payablePaise: number;
  duesPaise: number;
  todayEarningsPaise: number;
  todayNetEarningsPaise?: number;
  todayGrossFarePaise?: number;
  todayRideCount: number;
  todayCommissionPaise: number;
  slabNumber: number;
  rateBps: number;
  nextSlabRidesRemaining: number;
  onlineSharePct: number;
  rollingWindowRides: number;
  paymentPolicy: 'standard' | 'online_only' | string;
  paymentPolicyLabel?: string;
  duesCaps?: Record<string, { softCapPaise?: number; hardCapPaise?: number }>;
  commissionSlabs?: CommissionSlabItem[];
  onlinePolicy?: {
    minOnlineSharePct?: number;
    recoveryHysteresisPct?: number;
    minSampleRides?: number;
    rollingWindowRides?: number;
    onlineSharePct?: number;
    enforced?: boolean;
    policy?: string;
    label?: string;
  };
  instantPayout?: {
    eligible?: boolean;
    reason?: string;
    freeInstantUsedToday?: number;
    freeInstantDailyCap?: number;
  };
}

/**
 * Clamps server-requested poll interval to a safe range (500ms..10000ms).
 * Default: 2000ms.
 */
export function clampPollIntervalMs(raw: unknown): number {
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) return 2000;
  return Math.max(500, Math.min(10000, Math.round(n)));
}

/**
 * Voice chime fires EXACTLY ONCE when the server reports verified `paid` for `company_qr`.
 * Cash rides NEVER chime. Pending/failed states NEVER chime.
 */
export function shouldPlayRiderPaymentChime(input: {
  status?: string | null;
  paymentMode?: string | null;
  alreadyPlayed?: boolean;
}): boolean {
  if (input.alreadyPlayed) return false;
  return (
    String(input.status ?? '').toLowerCase() === 'paid' &&
    String(input.paymentMode ?? '').toLowerCase() === 'company_qr'
  );
}

/**
 * Determines whether cash collection is blocked using server finance summary only.
 * Server always remains the final authority.
 */
export function evaluateCashBlock(
  summary: CaptainFinanceSummary | null | undefined,
  vehicleClass?: string,
): { disabled: boolean; reasons: string[] } {
  if (!summary) return { disabled: false, reasons: [] };
  const reasons: string[] = [];
  const policy = String(summary.paymentPolicy ?? summary.onlinePolicy?.policy ?? '').toLowerCase();
  if (policy === 'online_only') {
    reasons.push('ONLINE_ONLY policy active: online or company QR only.');
  }
  const caps =
    summary.duesCaps?.override ??
    (vehicleClass ? summary.duesCaps?.[vehicleClass] : undefined) ??
    summary.duesCaps?.default;
  if (caps?.hardCapPaise !== undefined && summary.duesPaise >= caps.hardCapPaise) {
    reasons.push('Cash dues hard cap reached. Complete online/QR rides to auto-offset dues.');
  } else if (caps?.softCapPaise !== undefined && summary.duesPaise >= caps.softCapPaise) {
    reasons.push('Approaching cash dues cap. Prefer online or company QR.');
  }
  const hardBlocked =
    policy === 'online_only' ||
    (caps?.hardCapPaise !== undefined && summary.duesPaise >= caps.hardCapPaise);
  return { disabled: hardBlocked, reasons };
}

export function formatCountdown(expiresAt?: string | null, nowMs: number = Date.now()): string {
  if (!expiresAt) return '';
  const target = new Date(expiresAt).getTime();
  if (!Number.isFinite(target)) return '';
  const sec = Math.max(0, Math.floor((target - nowMs) / 1000));
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

export function isQrExpired(expiresAt?: string | null, nowMs: number = Date.now()): boolean {
  if (!expiresAt) return false;
  const target = new Date(expiresAt).getTime();
  return Number.isFinite(target) && target <= nowMs;
}

export function getSlabProgressPct(summary: CaptainFinanceSummary | null | undefined): number {
  if (!summary) return 0;
  const current = summary.commissionSlabs?.find((s) => s.current || s.slab === summary.slabNumber);
  if (!current || current.toRide === null) return 100;
  const span = Math.max(1, current.toRide - current.fromRide + 1);
  const completedInSlab = Math.max(0, summary.todayRideCount - (current.fromRide - 1));
  return Math.max(0, Math.min(100, Math.round((completedInSlab / span) * 100)));
}
