import type { RiderEarningsSummaryDto } from '../contracts/response.dto';

/**
 * Pure rider finance rules (Chunk 5.9): append-only ledger math, IST-safe
 * earnings windows, payout payable/reconciliation calculations, penalty state
 * guards and CSV export formatting. No I/O; services do persistence/audit.
 */

export const RIDER_LEDGER_ENTRY_TYPES = [
  'job_earning',
  'incentive',
  'penalty',
  'reversal',
  'payout',
  'adjustment',
] as const;
export type RiderLedgerEntryType = (typeof RIDER_LEDGER_ENTRY_TYPES)[number];

export const RIDER_LEDGER_DIRECTIONS = ['credit', 'debit'] as const;
export type RiderLedgerDirection = (typeof RIDER_LEDGER_DIRECTIONS)[number];

export const RIDER_PENALTY_TYPES = [
  'post_accept_cancel',
  'no_show',
  'policy_violation',
  'cod_variance',
  'other',
] as const;
export type RiderPenaltyType = (typeof RIDER_PENALTY_TYPES)[number];

export const RIDER_PENALTY_STATUSES = ['applied', 'appealed', 'upheld', 'waived'] as const;
export type RiderPenaltyStatus = (typeof RIDER_PENALTY_STATUSES)[number];

export const RIDER_PAYOUT_STATUSES = ['pending', 'processing', 'paid', 'failed', 'cancelled'] as const;
export type RiderPayoutStatus = (typeof RIDER_PAYOUT_STATUSES)[number];

export const RIDER_PAYOUT_METHODS = ['bank', 'upi'] as const;
export type RiderPayoutMethod = (typeof RIDER_PAYOUT_METHODS)[number];

export const RIDER_INCENTIVE_TYPES = [
  'zone',
  'streak',
  'peak',
  'goodwill',
  'other',
  'milestone_weekly',
  'milestone_rating',
  'milestone_monthly',
  'milestone_streak',
  'milestone_other',
] as const;
export type RiderIncentiveType = (typeof RIDER_INCENTIVE_TYPES)[number];

/** India Standard Time is UTC+05:30 year-round (no DST). */
export const RIDER_FINANCE_IST_OFFSET_MINUTES = 330;
const DAY_MS = 24 * 60 * 60 * 1000;

/** Earning-relevant ledger entry types (payout settlement is excluded). */
const EARNING_ENTRY_TYPES = new Set<string>(['job_earning', 'incentive', 'penalty', 'reversal', 'adjustment']);

export function roundRiderMoney(value: number): number {
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) return 0;
  return Math.round((numeric + Number.EPSILON) * 100) / 100;
}

function finiteNonNegative(value: unknown): number | undefined {
  if (value === undefined || value === null || value === '') return undefined;
  const numeric = Number(value);
  if (!Number.isFinite(numeric) || numeric < 0) return undefined;
  return roundRiderMoney(numeric);
}

function isLedgerType(value: unknown): value is RiderLedgerEntryType {
  return (RIDER_LEDGER_ENTRY_TYPES as readonly string[]).includes(String(value));
}

export function isRiderLedgerEntryType(value: unknown): value is RiderLedgerEntryType {
  return isLedgerType(value);
}

/** Direction derived from the signed amount: positive = credit, negative = debit. */
export function ledgerDirectionForAmount(amount: number): RiderLedgerDirection {
  return Number(amount) < 0 ? 'debit' : 'credit';
}

export interface JobEarningComputation {
  amount: number;
  snapshot: {
    jobId: string | null;
    jobNumber: string | null;
    quoteId: string | null;
    vehicleClass: string | null;
    assignmentId: string | null;
    subtotal: number;
    total: number;
    payoutPreview: number;
    commissionPct: number;
    commissionAmount: number;
    distanceKm: number;
  };
}

/**
 * Earning created on `delivered`: the rider's net payout preview from the
 * immutable job pricing snapshot (after platform commission). The snapshot
 * keeps gross subtotal, commission %/amount and net payout for disputes.
 */
export function computeJobEarning(job: any): JobEarningComputation {
  const pricing = job?.pricingSnapshot && typeof job.pricingSnapshot === 'object' ? job.pricingSnapshot : {};
  const rule =
    pricing.pricingRuleSnapshot && typeof pricing.pricingRuleSnapshot === 'object'
      ? pricing.pricingRuleSnapshot
      : {};
  const subtotal = finiteNonNegative(pricing.subtotal ?? pricing.total) ?? 0;
  const total = finiteNonNegative(pricing.total ?? pricing.subtotal) ?? 0;
  const commissionPct = finiteNonNegative(rule.commissionPct ?? pricing.commissionPct) ?? 0;
  let payout = finiteNonNegative(pricing.payoutPreview ?? pricing.riderPayoutPreview ?? job?.riderEarnings);
  if (payout === undefined) {
    payout = roundRiderMoney(subtotal * (1 - Math.min(100, commissionPct) / 100));
  }
  const payoutPreview = roundRiderMoney(Math.max(0, payout));
  const commissionAmount = roundRiderMoney(Math.max(0, subtotal - payoutPreview));
  return {
    amount: payoutPreview,
    snapshot: {
      jobId: job?.jobId ? String(job.jobId) : null,
      jobNumber: job?.jobNumber ? String(job.jobNumber) : null,
      quoteId: job?.quoteId ? String(job.quoteId) : pricing.quoteId ? String(pricing.quoteId) : null,
      vehicleClass: job?.vehicleClass ? String(job.vehicleClass) : null,
      assignmentId: job?.assignment?.assignmentId ? String(job.assignment.assignmentId) : null,
      subtotal,
      total,
      payoutPreview,
      commissionPct: roundRiderMoney(Math.min(100, commissionPct)),
      commissionAmount,
      distanceKm: finiteNonNegative(pricing.distanceKm) ?? 0,
    },
  };
}

export interface FinancePeriodBoundaries {
  dayStart: Date;
  weekStart: Date;
  monthStart: Date;
}

/**
 * Summary windows: today = IST calendar day start; week = rolling 7 IST days
 * inclusive of today; month = rolling 30 IST days inclusive of today.
 */
export function computeIstPeriodBoundaries(now: Date = new Date()): FinancePeriodBoundaries {
  const ms = now instanceof Date && Number.isFinite(now.getTime()) ? now.getTime() : Date.now();
  const offsetMs = RIDER_FINANCE_IST_OFFSET_MINUTES * 60 * 1000;
  const localMs = ms + offsetMs;
  const localDayStart = Math.floor(localMs / DAY_MS) * DAY_MS;
  const dayStartMs = localDayStart - offsetMs;
  return {
    dayStart: new Date(dayStartMs),
    weekStart: new Date(dayStartMs - 6 * DAY_MS),
    monthStart: new Date(dayStartMs - 29 * DAY_MS),
  };
}

function entryTime(entry: any): number {
  const raw = entry?.createdAt ?? entry?.occurredAt;
  if (raw instanceof Date) return raw.getTime();
  const parsed = new Date(String(raw ?? '')).getTime();
  return Number.isFinite(parsed) ? parsed : NaN;
}

function iso(value: unknown): string | undefined {
  if (!value) return undefined;
  const date = value instanceof Date ? value : new Date(String(value));
  return Number.isFinite(date.getTime()) ? date.toISOString() : undefined;
}

/**
 * Net earnings summary (`job_earning` + `incentive` - `penalty` + `reversal`,
 * excluding payout settlement entries). Balance/lifetime fields come from the
 * rider snapshot maintained transactionally by the ledger service.
 */
export function summarizeRiderEarnings(
  entries: any[],
  rider: any,
  now: Date = new Date(),
): RiderEarningsSummaryDto {
  const bounds = computeIstPeriodBoundaries(now);
  const rows = Array.isArray(entries) ? entries : [];
  const sumSince = (start: Date): number => {
    let sum = 0;
    for (const row of rows) {
      if (!isLedgerType(row?.type) || !EARNING_ENTRY_TYPES.has(String(row.type))) continue;
      const at = entryTime(row);
      if (!Number.isFinite(at) || at < start.getTime()) continue;
      sum += Number(row.amount) || 0;
    }
    return roundRiderMoney(sum);
  };
  const jobEarningCount = rows.filter((row) => String(row?.type) === 'job_earning').length;
  const riderCompleted = Number(rider?.completedJobs);
  const completedJobs = Number.isFinite(riderCompleted) && riderCompleted > 0
    ? Math.trunc(riderCompleted)
    : jobEarningCount;
  const nextRenewalStatuses = new Set([
    'active',
    'renewal_due',
    'grace',
    'past_due',
    'cancelled_at_period_end',
  ]);
  const planStatus = rider?.subscriptionStatus ? String(rider.subscriptionStatus) : undefined;
  const nextRenewalAt =
    planStatus && nextRenewalStatuses.has(planStatus) ? iso(rider?.subscriptionExpiresAt) : undefined;
  const rating = Number(rider?.rating);
  const acceptanceRate = Number(rider?.acceptanceRate);
  const completionRate = Number(rider?.completionRate);
  return {
    today: sumSince(bounds.dayStart),
    week: sumSince(bounds.weekStart),
    month: sumSince(bounds.monthStart),
    completedJobs,
    ...(Number.isFinite(rating) ? { rating } : {}),
    ...(Number.isFinite(acceptanceRate) ? { acceptanceRate } : {}),
    ...(Number.isFinite(completionRate) ? { completionRate } : {}),
    ...(planStatus ? { planStatus } : {}),
    ...(nextRenewalAt ? { nextRenewalAt } : {}),
    currency: 'INR',
    availableBalance: roundRiderMoney(Number(rider?.ledgerBalance ?? 0)),
    lifetimeEarnings: roundRiderMoney(Number(rider?.lifetimeEarnings ?? 0)),
    lifetimePenalties: roundRiderMoney(Number(rider?.lifetimePenalties ?? 0)),
    totalPaidOut: roundRiderMoney(Number(rider?.totalPaidOut ?? 0)),
    ...(rider?.subscriptionPlanCode ? { planCode: String(rider.subscriptionPlanCode) } : {}),
  };
}

/**
 * Payable amount for a payout batch item: the lower of the rider's current
 * unpaid ledger balance and the net ledger activity (excluding prior payouts)
 * in the requested period; never negative.
 */
export function computePayoutItemAmount(input: { ledgerBalance?: number; periodNet?: number }): number {
  const available = Math.max(0, finiteNonNegative(input?.ledgerBalance) ?? 0);
  const period = Math.max(0, finiteNonNegative(input?.periodNet) ?? 0);
  return roundRiderMoney(Math.min(available, period));
}

/** Net ledger activity in a period, excluding payout settlement entries. */
export function computePeriodLedgerNet(entries: any[], periodFrom: Date, periodTo: Date): number {
  const from = periodFrom.getTime();
  const to = periodTo.getTime();
  let sum = 0;
  for (const row of Array.isArray(entries) ? entries : []) {
    if (String(row?.type) === 'payout') continue;
    if (!isLedgerType(row?.type) || !EARNING_ENTRY_TYPES.has(String(row.type))) continue;
    const at = entryTime(row);
    if (!Number.isFinite(at) || at < from || at > to) continue;
    sum += Number(row.amount) || 0;
  }
  return roundRiderMoney(sum);
}

export interface PayoutReconciliationResult {
  batchId: string;
  payoutId: string;
  status: string;
  periodFrom: string;
  periodTo: string;
  totalAmount: number;
  riderCount: number;
  ledgerEntryCount: number;
  matchedCount: number;
  mismatchCount: number;
  mismatches: string[];
  balanced: boolean;
  providerReference?: string;
  generatedAt: string;
}

/**
 * Pure reconciliation: every batch item must have exactly one matching
 * append-only payout ledger entry with the correct amount and balance, the
 * batch total must equal the sum of items, and each rider's ledger sum must
 * match its current balance snapshot when provided.
 */
export function reconcilePayoutBatchData(input: {
  batch: any;
  entries: any[];
  riderBalances?: Record<string, number | undefined | null>;
  now?: Date;
}): PayoutReconciliationResult {
  const batch = input?.batch ?? {};
  const entries = Array.isArray(input?.entries) ? input.entries : [];
  const items: any[] = Array.isArray(batch.items) ? batch.items : [];
  const mismatches: string[] = [];
  let matchedCount = 0;
  let ledgerEntryCount = 0;
  const batchId = String(batch.payoutId ?? batch.batchId ?? '');

  for (const item of items) {
    const riderId = String(item?.riderId ?? '');
    const itemMismatches: string[] = [];
    const riderEntries = entries.filter((entry) => String(entry?.riderId) === riderId);
    const payoutEntries = riderEntries.filter(
      (entry) =>
        String(entry?.type) === 'payout' &&
        String(entry?.referenceType) === 'payout_batch' &&
        String(entry?.referenceId) === batchId,
    );
    ledgerEntryCount += payoutEntries.length;
    if (payoutEntries.length !== 1) {
      itemMismatches.push(
        `Rider ${riderId}: expected 1 payout ledger entry, found ${payoutEntries.length}`,
      );
    } else {
      const entry = payoutEntries[0];
      const expected = -roundRiderMoney(Number(item?.amount) || 0);
      if (roundRiderMoney(Number(entry.amount) || 0) !== expected) {
        itemMismatches.push(
          `Rider ${riderId}: payout ledger amount ${roundRiderMoney(Number(entry.amount) || 0)} does not match item ${roundRiderMoney(Number(item?.amount) || 0)}`,
        );
      }
      if (item?.ledgerEntryId && String(entry.entryId) !== String(item.ledgerEntryId)) {
        itemMismatches.push(`Rider ${riderId}: payout ledger entry id mismatch`);
      }
      if (
        item?.balanceAfter !== undefined &&
        roundRiderMoney(Number(entry.balanceAfter)) !== roundRiderMoney(Number(item.balanceAfter))
      ) {
        itemMismatches.push(`Rider ${riderId}: payout ledger balance mismatch`);
      }
    }
    const riderBalance = input?.riderBalances ? input.riderBalances[riderId] : undefined;
    if (riderBalance !== undefined && riderBalance !== null && Number.isFinite(Number(riderBalance))) {
      const ledgerSum = roundRiderMoney(
        riderEntries.reduce((sum, entry) => sum + (Number(entry?.amount) || 0), 0),
      );
      if (ledgerSum !== roundRiderMoney(Number(riderBalance))) {
        itemMismatches.push(
          `Rider ${riderId}: ledger entries sum ${ledgerSum} does not match rider balance ${roundRiderMoney(Number(riderBalance))}`,
        );
      }
    }
    if (itemMismatches.length) mismatches.push(...itemMismatches);
    else matchedCount += 1;
  }

  const itemsTotal = roundRiderMoney(
    items.reduce((sum, item) => sum + (Number(item?.amount) || 0), 0),
  );
  const batchTotal = roundRiderMoney(Number(batch.totalAmount) || 0);
  if (itemsTotal !== batchTotal) {
    mismatches.push(`Batch total ${batchTotal} does not match items total ${itemsTotal}`);
  }
  const declaredRiderCount = Number(batch.riderCount);
  if (!Number.isFinite(declaredRiderCount) || Math.trunc(declaredRiderCount) !== items.length) {
    mismatches.push(`Batch riderCount ${String(batch.riderCount)} does not match ${items.length} item(s)`);
  }
  if (items.length === 0) {
    mismatches.push('Payout batch has no items');
  }
  const now = input?.now instanceof Date ? input.now : new Date();
  return {
    batchId,
    payoutId: batchId,
    status: String(batch.status ?? 'pending'),
    periodFrom: iso(batch.periodFrom) ?? '',
    periodTo: iso(batch.periodTo) ?? '',
    totalAmount: batchTotal,
    riderCount: items.length,
    ledgerEntryCount,
    matchedCount,
    mismatchCount: mismatches.length,
    mismatches,
    balanced: mismatches.length === 0 && matchedCount === items.length && items.length > 0,
    ...(batch.providerReference ? { providerReference: String(batch.providerReference) } : {}),
    generatedAt: now.toISOString(),
  };
}

function csvCell(value: unknown): string {
  if (value === undefined || value === null) return '';
  let text = value instanceof Date ? value.toISOString() : String(value);
  // Prevent spreadsheet formula injection on string cells.
  if (/^[=+\-@]/.test(text) && !/^-?\d+(\.\d+)?$/.test(text)) {
    text = `'${text}`;
  }
  if (/[",\n\r]/.test(text)) {
    return `"${text.replace(/"/g, '""')}"`;
  }
  return text;
}

/** CSV export for a payout batch (one row per rider item). */
export function formatPayoutBatchCsv(batch: any): { csv: string; rowCount: number } {
  const columns = [
    'batchId',
    'payoutId',
    'itemId',
    'riderId',
    'amount',
    'status',
    'method',
    'provider',
    'providerReference',
    'periodFrom',
    'periodTo',
    'ledgerEntryId',
    'disclosure',
  ];
  const items: any[] = Array.isArray(batch?.items) ? batch.items : [];
  const lines = [columns.join(',')];
  for (const item of items) {
    lines.push(
      [
        batch?.payoutId ?? batch?.batchId,
        item?.payoutId ?? item?.itemId,
        item?.itemId,
        item?.riderId,
        item?.amount,
        item?.status ?? batch?.status,
        item?.method ?? batch?.method,
        batch?.provider,
        item?.reference ?? batch?.providerReference,
        iso(batch?.periodFrom),
        iso(batch?.periodTo),
        item?.ledgerEntryId,
        batch?.disclosure,
      ]
        .map(csvCell)
        .join(','),
    );
  }
  return { csv: `${lines.join('\n')}\n`, rowCount: items.length };
}

export function canFilePenaltyAppeal(status: unknown): boolean {
  return String(status) === 'applied';
}

export function canResolvePenaltyAppeal(status: unknown): boolean {
  return String(status) === 'appealed';
}

export function computePenaltyHoldUntil(now: Date, cooldownMinutes: unknown): Date | undefined {
  const minutes = Number(cooldownMinutes);
  if (!Number.isFinite(minutes) || minutes <= 0) return undefined;
  const clamped = Math.min(10080, Math.max(0, Math.trunc(minutes)));
  if (clamped <= 0) return undefined;
  return new Date(now.getTime() + clamped * 60 * 1000);
}

export function maxDate(a: Date | undefined, b: Date | undefined): Date | undefined {
  if (!a) return b;
  if (!b) return a;
  return a.getTime() >= b.getTime() ? a : b;
}

export function payerPeriodNet(entries: any[], periodFrom: Date, periodTo: Date): number {
  return computePeriodLedgerNet(entries, periodFrom, periodTo);
}
