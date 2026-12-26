/**
 * Pure captain instant-payout + earnings-statement view helpers (P1.1).
 *
 * All money stays integer paise from the server; clients only convert the
 * typed rupee input to paise and label server blockers/statuses.
 */

export type EarningsTab = 'today' | 'week' | 'month' | 'statement';

export interface CaptainPayoutItem {
  payoutId: string;
  amountPaise: number;
  feePaise: number;
  netPayoutPaise: number;
  status: string;
  payoutSpeed?: string;
  speedSlab?: PayoutSpeedSlab | string;
  eligibleAt?: string;
  freeInstantApplied?: boolean;
  providerReference?: string;
  failureReason?: string;
  requestedAt: string;
  settledAt?: string;
}

export type PayoutSpeedSlab = 'instant_15m' | 't_plus_1' | 't_plus_2';

export interface CaptainPayoutSlabOption {
  speedSlab: PayoutSpeedSlab | string;
  label: string;
  arrivalLabel: string;
  feePaise: number;
  available: boolean;
  providerSpeed?: string;
  disclosure?: string;
}

export interface CaptainPayoutDailyQuota {
  used: number;
  max: number;
  remaining: number;
  label: string;
  resetsAt: string;
  resetsAtLabel: string;
  limitReached: boolean;
}

export interface CaptainPayoutSchedule {
  schedule: string;
  enabled: boolean;
  weeklyDay?: number;
  minAmountPaise: number;
  nextRunAt?: string;
  lastRunAt?: string;
  lastPayoutId?: string;
}

export interface CaptainPayoutsSnapshot {
  items: CaptainPayoutItem[];
  schedule: CaptainPayoutSchedule;
  availablePaise: number;
  pendingPaise: number;
  payablePaise: number;
  minAmountPaise: number;
  maxAmountPaise: number;
  maxPerDay: number;
  payoutsToday: number;
  estimatedFeePaise: number;
  estNetPayoutPaise: number;
  freeInstantApplied: boolean;
  instantPayoutEnabled: boolean;
  blockers: string[];
  /** Payout slab additions (server additive fields; optional for older snapshots). */
  remainingToday?: number;
  nextAllowedAt?: string;
  dailyQuota?: Partial<CaptainPayoutDailyQuota>;
  defaultSlab?: PayoutSpeedSlab;
  speedSlabs?: CaptainPayoutSlabOption[];
  instantPayoutFeePaise?: number;
  disclosure?: string;
}

export interface CaptainStatementTotals {
  grossFarePaise: number;
  commissionPaise: number;
  netRideEarningsPaise: number;
  bonusesPaise: number;
  freeDayCommissionSavedPaise: number;
  slabSavingsVs15Paise: number;
  penaltiesPaise: number;
  adjustmentsPaise: number;
  payoutFeesPaise: number;
  payoutsPaise: number;
  rideCount: number;
}

export interface CaptainStatementEntry {
  entryId: string;
  type: string;
  label: string;
  amountPaise: number;
  balanceAfterPaise: number;
  rideId?: string;
  description?: string;
  occurredAt: string;
}

export interface CaptainStatement {
  riderId: string;
  currency: string;
  from: string;
  to: string;
  generatedAt: string;
  openingBalancePaise: number;
  closingBalancePaise: number;
  ledgerNetChangePaise: number;
  totals: CaptainStatementTotals;
  entries: CaptainStatementEntry[];
  filename?: string;
  contentType?: string;
  rowCount?: number;
  csv?: string;
}

const IST_OFFSET_MS = 330 * 60_000;
const DAY_MS = 86_400_000;

function istMidnightMs(nowMs: number): number {
  const shifted = new Date(nowMs + IST_OFFSET_MS);
  const midnightShifted = Date.UTC(
    shifted.getUTCFullYear(),
    shifted.getUTCMonth(),
    shifted.getUTCDate(),
  );
  return midnightShifted - IST_OFFSET_MS;
}

/** Statement [from,to) range for an earnings tab, in IST. Week starts Monday. */
export function statementRangeForTab(
  tab: EarningsTab,
  now: Date = new Date(),
): { from: string; to: string } {
  const nowMs = Number.isFinite(now.getTime()) ? now.getTime() : Date.now();
  const todayStart = istMidnightMs(nowMs);
  const to = todayStart + DAY_MS;
  let from = todayStart;
  if (tab === 'week') {
    const shifted = new Date(nowMs + IST_OFFSET_MS);
    const daysSinceMonday = (shifted.getUTCDay() + 6) % 7;
    from = todayStart - daysSinceMonday * DAY_MS;
  } else if (tab === 'month' || tab === 'statement') {
    const shifted = new Date(nowMs + IST_OFFSET_MS);
    from = Date.UTC(shifted.getUTCFullYear(), shifted.getUTCMonth(), 1) - IST_OFFSET_MS;
  }
  return { from: new Date(from).toISOString(), to: new Date(to).toISOString() };
}

/** Parse a rupee text input to integer paise. Returns null when invalid/empty. */
export function parseRupeesToPaise(input: string): number | null {
  const text = String(input ?? '')
    .replace(/[₹,]/g, '')
    .trim();
  if (!/^\d+(\.\d{1,2})?$/.test(text)) return null;
  const [whole, fraction = ''] = text.split('.');
  const paise = Number(whole) * 100 + Number(fraction.padEnd(2, '0') || '0');
  return Number.isSafeInteger(paise) && paise > 0 ? paise : null;
}

const BLOCKER_LABELS: Record<string, string> = {
  INSTANT_PAYOUT_FLAG_DISABLED: 'Instant payout is not enabled yet. Standard settlement continues automatically.',
  INSTANT_SETTLEMENT_MODE_REQUIRED: 'Instant payout needs the instant settlement mode.',
  SPLIT_SETTLEMENT_FLAG_DISABLED: 'Split settlement is not enabled for instant payout.',
  ROUTE_ELIGIBILITY_REF_REQUIRED: 'Instant payout route eligibility is pending.',
  FINANCE_SIGNOFF_REF_REQUIRED: 'Instant payout finance sign-off is pending.',
  LINKED_ACCOUNT_MISSING: 'Add and verify your payout account first.',
  KYC_NOT_VERIFIED: 'Your payout account KYC is not verified yet.',
  KYC_REJECTED: 'Your payout account KYC was rejected. Please update it.',
  PROVIDER_NOT_LIVE: 'Live payout provider is not active yet.',
  PROVIDER_NOT_CONFIGURED: 'Payout provider is not configured yet.',
  BELOW_MINIMUM_AMOUNT: 'Balance is below the minimum payout amount.',
  ABOVE_MAXIMUM_AMOUNT: 'Amount exceeds the per-payout maximum.',
  INSUFFICIENT_AVAILABLE_BALANCE: 'Amount exceeds your available balance.',
  VELOCITY_LIMIT_PER_DAY: 'Daily payout limit reached (1 request per IST day). Next request allowed after 12:00 AM IST.',
  PAYOUT_DAILY_LIMIT_REACHED: 'Daily payout limit reached (1 request per IST day). Next request allowed after 12:00 AM IST.',
  DAILY_REQUEST_LIMIT: 'Daily payout limit reached (1 request per IST day). Next request allowed after 12:00 AM IST.',
  INSTANT_PAYOUT_DISABLED: 'Priority payout is not enabled yet. Next-Day (T+1) and Standard (T+2) are free when available.',
  INVALID_SPEED_SLAB: 'Select a valid payout speed option.',
  INVALID_PAYOUT_SLAB: 'Select a valid payout speed option.',
  PAYOUT_FEE_EXCEEDS_AMOUNT: 'Fee exceeds the payout amount.',
  RIDES_DISABLED: 'Local rides payouts are currently disabled.',
  KYC_INCOMPLETE: 'Complete your identity verification before taking a payout or claiming rewards.',
  BANK_VERIFICATION_REQUIRED: 'Verify your bank/UPI payout account before taking a payout or claiming rewards.',
  CONSENT_REQUIRED: 'Allow KYC and payout verification consent to continue.',
  DUPLICATE_IDENTITY: 'These documents or payout details are linked to another pilot account. Contact support.',
  KYC_PROVIDER_UNAVAILABLE: 'Verification service is temporarily unavailable. Please try again shortly.',
};

export function payoutBlockerLabel(code: string): string {
  const key = String(code ?? '').trim().toUpperCase();
  return BLOCKER_LABELS[key] ?? key.replace(/_/g, ' ').toLowerCase();
}

export function payoutStatusLabel(status: string): string {
  switch (String(status ?? '').trim().toLowerCase()) {
    case 'requested':
      return 'Requested';
    case 'processing':
      return 'Processing';
    case 'paid':
      return 'Paid';
    case 'failed':
      return 'Failed';
    case 'cancelled':
      return 'Cancelled';
    default:
      return String(status ?? '').replace(/_/g, ' ');
  }
}

export function payoutStatusTone(status: string): 'emerald' | 'amber' | 'neutral' {
  const key = String(status ?? '').trim().toLowerCase();
  if (key === 'paid') return 'emerald';
  if (key === 'processing' || key === 'requested') return 'amber';
  return 'neutral';
}

export interface StatementBreakdownRow {
  key: string;
  label: string;
  amountPaise: number;
  /** How to render the sign: credit adds, debit subtracts, signed as-is. */
  kind: 'credit' | 'debit' | 'signed';
}

/** Plain-language breakdown rows for the statement tab (amounts may be signed). */
export function buildStatementBreakdownRows(
  totals: CaptainStatementTotals,
): StatementBreakdownRow[] {
  return [
    { key: 'gross', label: 'Gross fare', amountPaise: totals.grossFarePaise, kind: 'credit' },
    { key: 'commission', label: 'Commission', amountPaise: -totals.commissionPaise, kind: 'signed' },
    { key: 'bonuses', label: 'Bonuses & incentives', amountPaise: totals.bonusesPaise, kind: 'signed' },
    { key: 'freeDay', label: 'Free-day commission saved', amountPaise: totals.freeDayCommissionSavedPaise, kind: 'credit' },
    { key: 'slab', label: 'Slab savings vs flat 15%', amountPaise: totals.slabSavingsVs15Paise, kind: 'signed' },
    { key: 'penalties', label: 'Penalties', amountPaise: -totals.penaltiesPaise, kind: 'signed' },
    { key: 'adjustments', label: 'Adjustments', amountPaise: totals.adjustmentsPaise, kind: 'signed' },
    { key: 'fees', label: 'Payout fees', amountPaise: -totals.payoutFeesPaise, kind: 'signed' },
    { key: 'payouts', label: 'Payouts received', amountPaise: -totals.payoutsPaise, kind: 'signed' },
  ];
}

export const WEEKDAY_LABELS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;

// ---------------------------------------------------------------------------
// Payout speed slabs + 1 request per IST day quota (Kwiqdo payout hubs)
// ---------------------------------------------------------------------------

export const PAYOUT_SPEED_SLAB_ORDER: readonly PayoutSpeedSlab[] = [
  'instant_15m',
  't_plus_1',
  't_plus_2',
];

export const PAYOUT_SLAB_META: Record<
  PayoutSpeedSlab,
  { label: string; arrivalLabel: string; title: string; feeNote: string }
> = {
  instant_15m: {
    label: '15-Minute Priority',
    arrivalLabel: 'Within ~15 minutes',
    title: '15-Minute Priority',
    feeNote: 'Fastest release',
  },
  t_plus_1: {
    label: 'Next-Day (T+1)',
    arrivalLabel: 'By next day',
    title: 'Next-Day (T+1 — ₹0 Fee)',
    feeNote: 'Free',
  },
  t_plus_2: {
    label: 'Standard (T+2)',
    arrivalLabel: 'Up to 2 business days',
    title: 'Standard (T+2 — ₹0 Fee)',
    feeNote: 'Free',
  },
};

export function isPayoutSpeedSlab(value: unknown): value is PayoutSpeedSlab {
  return (
    typeof value === 'string' &&
    (PAYOUT_SPEED_SLAB_ORDER as readonly string[]).includes(value.trim().toLowerCase())
  );
}

export function normalizePayoutSpeedSlab(value: unknown): PayoutSpeedSlab {
  const raw = String(value ?? '').trim().toLowerCase();
  if (isPayoutSpeedSlab(raw)) return raw;
  if (raw === 'instant' || raw === 'same_day') return 'instant_15m';
  if (raw === 'standard') return 't_plus_1';
  return 'instant_15m';
}

export function payoutSlabLabel(slab: unknown): string {
  return PAYOUT_SLAB_META[normalizePayoutSpeedSlab(slab)].label;
}

/** Short rupee label for the configured flat instant fee ('₹0 fee' / '₹5 fee' / '₹2.50 fee'). */
export function formatPayoutFeeLabel(feePaise: number): string {
  const n = Math.max(0, Math.trunc(Number(feePaise) || 0));
  if (n === 0) return '₹0 fee';
  const rupees = n % 100 === 0 ? String(n / 100) : (n / 100).toFixed(2);
  return `₹${rupees} fee`;
}

/** IST wall-clock (`12:00 AM IST`) for a UTC ISO instant. Empty when invalid. */
export function formatIstClock(iso: unknown): string {
  const ms = new Date(String(iso ?? '')).getTime();
  if (!Number.isFinite(ms)) return '';
  const shifted = new Date(ms + 330 * 60_000);
  const hh24 = shifted.getUTCHours();
  const mm = String(shifted.getUTCMinutes()).padStart(2, '0');
  const suffix = hh24 >= 12 ? 'PM' : 'AM';
  const hh12 = hh24 % 12 === 0 ? 12 : hh24 % 12;
  return `${hh12}:${mm} ${suffix} IST`;
}

/** Daily request quota (default 1 per IST calendar day; resets 12:00 AM IST). */
export function resolvePayoutQuota(
  snapshot?: Partial<CaptainPayoutsSnapshot> | null,
  now: Date = new Date(),
): CaptainPayoutDailyQuota {
  const max = Math.max(
    1,
    Math.trunc(Number(snapshot?.maxPerDay ?? snapshot?.dailyQuota?.max ?? 1) || 1),
  );
  const usedRaw = Math.trunc(
    Number(snapshot?.payoutsToday ?? snapshot?.dailyQuota?.used ?? 0) || 0,
  );
  const used = Math.max(0, Math.min(max, usedRaw));
  const nowMs = Number.isFinite(now.getTime()) ? now.getTime() : Date.now();
  const fallbackReset = new Date(istMidnightMs(nowMs) + DAY_MS).toISOString();
  const resetsAt =
    typeof snapshot?.nextAllowedAt === 'string' && snapshot.nextAllowedAt
      ? snapshot.nextAllowedAt
      : typeof snapshot?.dailyQuota?.resetsAt === 'string' && snapshot.dailyQuota.resetsAt
        ? snapshot.dailyQuota.resetsAt
        : fallbackReset;
  const remaining = Math.max(0, max - used);
  return {
    used,
    max,
    remaining,
    label: `${used}/${max}`,
    resetsAt,
    resetsAtLabel: snapshot?.dailyQuota?.resetsAtLabel ?? '12:00 AM IST',
    limitReached: used >= max || snapshot?.dailyQuota?.limitReached === true,
  };
}

/** Quota reset / next-request copy used beside Today's Request Quota. */
export function payoutQuotaResetCopy(quota: CaptainPayoutDailyQuota): string {
  const clock = formatIstClock(quota.resetsAt) || quota.resetsAtLabel;
  return quota.limitReached
    ? `Quota used · next request allowed after ${clock}`
    : `Resets ${clock}`;
}

export interface PayoutSlabCard {
  key: PayoutSpeedSlab;
  title: string;
  label: string;
  arrival: string;
  feePaise: number;
  feeLabel: string;
  available: boolean;
  selected: boolean;
}

/** Selectable speed-slab cards for the payout hub (server options with safe fallbacks). */
export function buildPayoutSlabCards(
  snapshot: Partial<CaptainPayoutsSnapshot> | null | undefined,
  selectedSlab?: PayoutSpeedSlab | string | null,
): PayoutSlabCard[] {
  const selected = normalizePayoutSpeedSlab(
    selectedSlab ?? snapshot?.defaultSlab ?? 'instant_15m',
  );
  const serverOptions = Array.isArray(snapshot?.speedSlabs) ? snapshot!.speedSlabs! : [];
  const byKey = new Map<string, CaptainPayoutSlabOption>();
  for (const option of serverOptions) {
    if (!option || typeof option !== 'object') continue;
    byKey.set(normalizePayoutSpeedSlab(option.speedSlab), option);
  }
  const fallbackInstantFee = Math.max(
    0,
    Math.trunc(Number(snapshot?.instantPayoutFeePaise ?? snapshot?.estimatedFeePaise ?? 500) || 0),
  );
  return PAYOUT_SPEED_SLAB_ORDER.map((key) => {
    const meta = PAYOUT_SLAB_META[key];
    const option = byKey.get(key);
    const feePaise =
      key === 'instant_15m'
        ? Math.max(0, Math.trunc(Number(option?.feePaise ?? fallbackInstantFee) || 0))
        : 0;
    const feeLabel = formatPayoutFeeLabel(feePaise);
    const label = option?.label || meta.label;
    const title =
      key === 'instant_15m'
        ? feePaise > 0
          ? `${label} · ${feeLabel}`
          : `${label} · Free`
        : meta.title;
    return {
      key,
      title,
      label,
      arrival: option?.arrivalLabel || meta.arrivalLabel,
      feePaise,
      feeLabel,
      available: option?.available !== false,
      selected: key === selected,
    };
  });
}

export interface PayoutErrorLike {
  status?: number;
  code?: string;
  reasonCode?: string;
  payload?: any;
  message?: string;
  response?: any;
}

/** Plain-language payout error mapping incl. 429 PAYOUT_DAILY_LIMIT_REACHED + nextAllowedAt. */
export function payoutErrorMessage(error: PayoutErrorLike | null | undefined): string {
  if (!error) return 'Payout could not be processed. Please try again.';
  const payload = error.payload ?? error.response ?? {};
  const code = String(error.code ?? payload?.code ?? '').trim().toUpperCase();
  const reasonCode = String(error.reasonCode ?? payload?.reasonCode ?? '').trim().toUpperCase();
  if (code === 'PAYOUT_DAILY_LIMIT_REACHED' || reasonCode === 'DAILY_REQUEST_LIMIT') {
    const nextAllowedAt = payload?.nextAllowedAt;
    const clock = formatIstClock(nextAllowedAt) || '12:00 AM IST';
    return `Daily payout limit reached (1 request per IST day). Next request allowed after ${clock}.`;
  }
  if (reasonCode && BLOCKER_LABELS[reasonCode]) return BLOCKER_LABELS[reasonCode];
  if (reasonCode) return payoutBlockerLabel(reasonCode);
  const message = String(error.message ?? payload?.message ?? '').trim();
  return message || 'Payout could not be processed. Please try again.';
}

/** Recent payout row subline: speed slab + eligibility timing for T+1/T+2. */
export function payoutItemTimingLabel(item: CaptainPayoutItem): string {
  const slab = normalizePayoutSpeedSlab(item?.speedSlab ?? item?.payoutSpeed);
  const label = PAYOUT_SLAB_META[slab].label;
  if (
    (item?.status === 'requested' || item?.status === 'processing') &&
    item?.eligibleAt &&
    slab !== 'instant_15m'
  ) {
    const when = formatIstClock(item.eligibleAt);
    return when ? `${label} · eligible ${when}` : label;
  }
  return label;
}
