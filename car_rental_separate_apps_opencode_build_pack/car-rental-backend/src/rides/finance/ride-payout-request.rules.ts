import { createHash } from 'crypto';
import { istDayKey } from '../contracts/ride-money.rules';

/**
 * Pure Local Rides instant payout + earnings statement rules (P1.1).
 *
 * - Instant payout withdraws the rider's settled ledger payable balance
 *   (materialized `payablePaise`) minus amounts already reserved by
 *   requested/processing payout requests. The fee/free-instant policy is the
 *   locked Phase 5.4 policy (`evaluateRidePayoutSpeedQuote`); this module only
 *   adds min/max, per-day velocity and staleness config.
 * - Statement totals are derived from the append-only mobility ledger +
 *   immutable ride financials, so `closing = opening + sum(entries)` always
 *   reconciles to the ledger. No client-computed money.
 */

export const RIDE_PAYOUT_REQUEST_STATUSES = [
  'requested',
  'processing',
  'paid',
  'failed',
  'cancelled',
] as const;
export type RidePayoutRequestStatus = (typeof RIDE_PAYOUT_REQUEST_STATUSES)[number];

export const RIDE_PAYOUT_SCHEDULE_TYPES = ['manual', 'daily', 'weekly'] as const;
export type RidePayoutScheduleType = (typeof RIDE_PAYOUT_SCHEDULE_TYPES)[number];

export const RIDE_PAYOUT_RESERVED_STATUSES: RidePayoutRequestStatus[] = ['requested', 'processing'];
export const RIDE_PAYOUT_CONSUMED_STATUSES: RidePayoutRequestStatus[] = [
  'requested',
  'processing',
  'paid',
];

export const RIDE_INSTANT_PAYOUT_ENV = {
  minAmountPaise: 'RIDE_PAYOUT_MIN_AMOUNT_PAISE',
  maxAmountPaise: 'RIDE_PAYOUT_MAX_AMOUNT_PAISE',
  maxPerDay: 'RIDE_PAYOUT_MAX_PER_DAY',
  staleMinutes: 'RIDE_PAYOUT_STALE_MINUTES',
  reconcilerIntervalMs: 'RIDE_PAYOUT_RECONCILER_INTERVAL_MS',
} as const;

export const RIDE_INSTANT_PAYOUT_DEFAULTS = {
  minAmountPaise: 10_000, // Rs 100
  maxAmountPaise: 10_000_000, // Rs 1,00,000 per payout
  /** 1 payout request per IST calendar day (product rule). */
  maxPerDay: 1,
  staleMinutes: 30,
  reconcilerIntervalMs: 300_000,
} as const;

export const RIDE_INSTANT_PAYOUT_BOUNDS = {
  minAmountPaise: { min: 0, max: 1_000_000 },
  maxAmountPaise: { min: 1, max: 100_000_000 },
  maxPerDay: { min: 1, max: 20 },
  staleMinutes: { min: 5, max: 1440 },
  reconcilerIntervalMs: { min: 60_000, max: 3_600_000 },
} as const;

export interface RideInstantPayoutConfig {
  minAmountPaise: number;
  maxAmountPaise: number;
  maxPerDay: number;
  staleMinutes: number;
  reconcilerIntervalMs: number;
}

function clampInt(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, Math.trunc(value)));
}

function envInt(
  env: NodeJS.ProcessEnv | undefined,
  key: string,
  fallback: number,
  bounds: { min: number; max: number },
): number {
  const raw = env?.[key];
  if (raw === undefined || raw === null || String(raw).trim() === '') return fallback;
  const parsed = Number(raw);
  if (!Number.isFinite(parsed)) return fallback;
  return clampInt(parsed, bounds.min, bounds.max);
}

/** Resolve instant-payout limits/velocity/staleness from env (clamped). */
export function resolveRideInstantPayoutConfig(
  env: NodeJS.ProcessEnv = process.env,
): RideInstantPayoutConfig {
  const minAmountPaise = envInt(
    env,
    RIDE_INSTANT_PAYOUT_ENV.minAmountPaise,
    RIDE_INSTANT_PAYOUT_DEFAULTS.minAmountPaise,
    RIDE_INSTANT_PAYOUT_BOUNDS.minAmountPaise,
  );
  let maxAmountPaise = envInt(
    env,
    RIDE_INSTANT_PAYOUT_ENV.maxAmountPaise,
    RIDE_INSTANT_PAYOUT_DEFAULTS.maxAmountPaise,
    RIDE_INSTANT_PAYOUT_BOUNDS.maxAmountPaise,
  );
  if (maxAmountPaise < minAmountPaise) maxAmountPaise = minAmountPaise;
  return {
    minAmountPaise,
    maxAmountPaise,
    maxPerDay: envInt(
      env,
      RIDE_INSTANT_PAYOUT_ENV.maxPerDay,
      RIDE_INSTANT_PAYOUT_DEFAULTS.maxPerDay,
      RIDE_INSTANT_PAYOUT_BOUNDS.maxPerDay,
    ),
    staleMinutes: envInt(
      env,
      RIDE_INSTANT_PAYOUT_ENV.staleMinutes,
      RIDE_INSTANT_PAYOUT_DEFAULTS.staleMinutes,
      RIDE_INSTANT_PAYOUT_BOUNDS.staleMinutes,
    ),
    reconcilerIntervalMs: envInt(
      env,
      RIDE_INSTANT_PAYOUT_ENV.reconcilerIntervalMs,
      RIDE_INSTANT_PAYOUT_DEFAULTS.reconcilerIntervalMs,
      RIDE_INSTANT_PAYOUT_BOUNDS.reconcilerIntervalMs,
    ),
  };
}

/** Deterministic payout id from company+rider+client idempotency key. */
export function deterministicRidePayoutId(input: {
  companyId: string;
  riderId: string;
  idempotencyKey: string;
}): string {
  const digest = createHash('sha256')
    .update(`${input.companyId}|${input.riderId}|${input.idempotencyKey}`)
    .digest('hex')
    .slice(0, 24);
  return `rpo_${digest}`;
}

export function isRidePayoutRequestStatus(
  value: unknown,
): value is RidePayoutRequestStatus {
  return (RIDE_PAYOUT_REQUEST_STATUSES as readonly string[]).includes(
    String(value ?? '').trim().toLowerCase(),
  );
}

export function normalizeRidePayoutScheduleType(
  value: unknown,
): RidePayoutScheduleType {
  const raw = String(value ?? '').trim().toLowerCase();
  if ((RIDE_PAYOUT_SCHEDULE_TYPES as readonly string[]).includes(raw)) {
    return raw as RidePayoutScheduleType;
  }
  throw new Error('schedule must be one of manual, daily, weekly');
}

/** IST wall-clock shifted date (UTC fields read as IST). */
function istShifted(date: Date): Date {
  return new Date(date.getTime() + 330 * 60_000);
}

/** Next daily/weekly schedule run strictly after `from` (00:05 IST). Null for manual/disabled. */
export function computeNextPayoutScheduleRun(input: {
  schedule: RidePayoutScheduleType | string;
  enabled?: boolean;
  weeklyDay?: number | null;
  from: Date;
}): Date | null {
  if (input.enabled === false) return null;
  const schedule = String(input.schedule ?? 'manual').trim().toLowerCase();
  if (schedule === 'manual') return null;
  const from = input.from instanceof Date && Number.isFinite(input.from.getTime()) ? input.from : new Date();
  const shifted = istShifted(from);
  const runHourUtc = 0; // 00:05 IST == 18:35 UTC previous day; construct via IST fields below.
  void runHourUtc;
  const baseIst = Date.UTC(
    shifted.getUTCFullYear(),
    shifted.getUTCMonth(),
    shifted.getUTCDate(),
    0,
    5,
    0,
    0,
  );
  let candidateIstMs = baseIst;
  if (schedule === 'weekly') {
    const targetDay = clampInt(Number(input.weeklyDay ?? 1), 0, 6); // 0=Sunday (IST weekday)
    const currentDay = shifted.getUTCDay();
    let delta = (targetDay - currentDay + 7) % 7;
    candidateIstMs = baseIst + delta * 86_400_000;
  }
  let candidate = new Date(candidateIstMs - 330 * 60_000);
  if (candidate.getTime() <= from.getTime()) {
    candidate = new Date(candidate.getTime() + (schedule === 'weekly' ? 7 : 1) * 86_400_000);
  }
  return candidate;
}

/** IST period key used for deterministic scheduled-payout idempotency. */
export function payoutSchedulePeriodKey(input: {
  schedule: RidePayoutScheduleType | string;
  runAt: Date;
}): string {
  const day = istDayKey(input.runAt);
  const schedule = String(input.schedule ?? 'daily').trim().toLowerCase();
  if (schedule === 'weekly') return `w-${day}`;
  return `d-${day}`;
}

// ---------------------------------------------------------------------------
// Earnings statement (pure builder over ledger + financial rows)
// ---------------------------------------------------------------------------

export const RIDE_LEDGER_ENTRY_LABELS: Record<string, string> = {
  ride_fare: 'Ride fare',
  commission: 'Commission',
  cash_collected: 'Cash collected (dues created)',
  settlement_payout: 'Settlement payout',
  payout: 'Payout to bank/UPI',
  payout_fee: 'Payout fee',
  incentive: 'Bonus / incentive',
  penalty: 'Penalty',
  reversal: 'Reversal',
  adjustment: 'Adjustment',
  platform_fee: 'Platform fee',
  tax: 'Tax / GST',
  cash_dues: 'Cash dues',
  settlement: 'Settlement',
  pass_fee_waiver: 'Pass platform-fee waiver',
};

export function rideLedgerEntryLabel(type: unknown): string {
  const key = String(type ?? '').trim().toLowerCase();
  return RIDE_LEDGER_ENTRY_LABELS[key] ?? (key ? key.replace(/_/g, ' ') : 'Ledger entry');
}

export interface RideStatementLineInput {
  entryId: string;
  type: string;
  amountPaise: number;
  rideId?: string;
  description?: string;
  occurredAt: Date | string;
}

export interface RideStatementFinancialInput {
  commissionBasePaise?: number | null;
  commissionPaise?: number | null;
  riderFareNetPaise?: number | null;
  rateBps?: number | null;
  commissionFreeDayApplied?: boolean | null;
  commissionSlab?: Record<string, any> | null;
}

export interface RideStatementTotals {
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

export interface RideStatementEntryLine extends RideStatementLineInput {
  label: string;
  balanceAfterPaise: number;
}

export interface RideStatementShape {
  openingBalancePaise: number;
  closingBalancePaise: number;
  ledgerNetChangePaise: number;
  totals: RideStatementTotals;
  entries: RideStatementEntryLine[];
}

function safeInt(value: unknown): number {
  const num = Number(value);
  return Number.isSafeInteger(num) ? num : 0;
}

export function buildRideStatement(input: {
  openingBalancePaise: number;
  entries: RideStatementLineInput[];
  financials: RideStatementFinancialInput[];
}): RideStatementShape {
  const openingBalancePaise = safeInt(input.openingBalancePaise);
  let running = openingBalancePaise;
  let bonuses = 0;
  let penaltiesDebit = 0;
  let adjustments = 0;
  let payoutFeesDebit = 0;
  let payoutsDebit = 0;
  const entries: RideStatementEntryLine[] = (input.entries ?? []).map((entry) => {
    const amountPaise = safeInt(entry.amountPaise);
    running += amountPaise;
    const type = String(entry.type ?? '').trim().toLowerCase();
    if (type === 'incentive') bonuses += amountPaise;
    else if (type === 'penalty') penaltiesDebit += -amountPaise;
    else if (type === 'adjustment') adjustments += amountPaise;
    else if (type === 'payout_fee') payoutFeesDebit += -amountPaise;
    else if (type === 'payout' || type === 'settlement_payout') payoutsDebit += -amountPaise;
    return {
      ...entry,
      amountPaise,
      label: rideLedgerEntryLabel(type),
      balanceAfterPaise: running,
    };
  });

  let grossFarePaise = 0;
  let commissionPaise = 0;
  let netRideEarningsPaise = 0;
  let freeDayCommissionSavedPaise = 0;
  let slabSavingsVs15Paise = 0;
  for (const fin of input.financials ?? []) {
    const base = Math.max(0, safeInt(fin.commissionBasePaise));
    const commission = safeInt(fin.commissionPaise);
    const net =
      fin.riderFareNetPaise !== undefined && fin.riderFareNetPaise !== null
        ? safeInt(fin.riderFareNetPaise)
        : base - commission;
    grossFarePaise += base;
    commissionPaise += commission;
    netRideEarningsPaise += net;
    slabSavingsVs15Paise += Math.round((base * 1500) / 10000) - commission;
    const slab: Record<string, any> = fin.commissionSlab && typeof fin.commissionSlab === 'object' ? fin.commissionSlab : {};
    const freeDayApplied = fin.commissionFreeDayApplied === true || slab.freeDayActive === true;
    if (freeDayApplied) {
      const baseBpsRaw = Number(slab.baseRateBps ?? fin.rateBps ?? 0);
      const baseBps = Number.isFinite(baseBpsRaw) ? Math.trunc(baseBpsRaw) : 0;
      const expected = Math.round((base * baseBps) / 10000);
      freeDayCommissionSavedPaise += Math.max(0, expected - commission);
    }
  }

  return {
    openingBalancePaise,
    closingBalancePaise: running,
    ledgerNetChangePaise: running - openingBalancePaise,
    totals: {
      grossFarePaise,
      commissionPaise,
      netRideEarningsPaise,
      bonusesPaise: bonuses,
      freeDayCommissionSavedPaise,
      slabSavingsVs15Paise,
      penaltiesPaise: penaltiesDebit,
      adjustmentsPaise: adjustments,
      payoutFeesPaise: payoutFeesDebit,
      payoutsPaise: payoutsDebit,
      rideCount: (input.financials ?? []).length,
    },
    entries,
  };
}

const STATEMENT_CSV_COLUMNS = [
  'entryId',
  'occurredAt',
  'type',
  'label',
  'amountPaise',
  'balanceAfterPaise',
  'rideId',
  'description',
] as const;

function csvCell(value: unknown): string {
  const text = value === undefined || value === null ? '' : String(value);
  if (/[",\r\n]/.test(text)) return `"${text.replace(/"/g, '""')}"`;
  return text;
}

export interface RideStatementCsvShape {
  filename: string;
  contentType: 'text/csv; charset=utf-8';
  rowCount: number;
  csv: string;
}

export function buildRideStatementCsv(input: {
  from: Date;
  to: Date;
  entries: RideStatementEntryLine[];
}): RideStatementCsvShape {
  const lines = [[...STATEMENT_CSV_COLUMNS].join(',')];
  let total = 0;
  for (const entry of input.entries) {
    total += entry.amountPaise;
    lines.push(
      [
        entry.entryId,
        entry.occurredAt instanceof Date ? entry.occurredAt.toISOString() : String(entry.occurredAt ?? ''),
        entry.type,
        entry.label,
        entry.amountPaise,
        entry.balanceAfterPaise,
        entry.rideId ?? '',
        entry.description ?? '',
      ]
        .map(csvCell)
        .join(','),
    );
  }
  lines.push(['', '', 'TOTAL', 'Net ledger change', total, '', '', ''].map(csvCell).join(','));
  const fromKey = istDayKey(input.from);
  const toKey = istDayKey(new Date(input.to.getTime() - 1));
  return {
    filename: `wheelhouse-earnings-statement-${fromKey}-to-${toKey}.csv`,
    contentType: 'text/csv; charset=utf-8',
    rowCount: input.entries.length,
    csv: `${lines.join('\r\n')}\r\n`,
  };
}
