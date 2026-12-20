/**
 * Delivery load/chaos reconciliation pure rules (Chunk 7.6).
 *
 * Deterministic summarize/parse helpers shared by the scheduled reconciliation
 * jobs, the local synthetic load/soak harness and unit tests. No I/O, no raw
 * PII: callers pass already tenant-scoped reports/rows.
 */

export const OUTBOX_REPLAY_DEFAULT_COOLDOWN_MINUTES = 30;
export const OUTBOX_REPLAY_MIN_COOLDOWN_MINUTES = 5;
export const OUTBOX_REPLAY_MAX_COOLDOWN_MINUTES = 1440;
export const OUTBOX_REPLAY_DEFAULT_LIMIT = 25;
export const OUTBOX_REPLAY_MAX_LIMIT = 100;

export interface OutboxReplayPolicy {
  cooldownMinutes: number;
  limit: number;
}

function clampInt(value: unknown, min: number, max: number, fallback: number): number {
  const parsed = Number.parseInt(String(value ?? ''), 10);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(max, Math.max(min, parsed));
}

export function resolveOutboxReplayPolicy(env: NodeJS.ProcessEnv = process.env): OutboxReplayPolicy {
  return {
    cooldownMinutes: clampInt(
      env?.DELIVERY_OUTBOX_REPLAY_COOLDOWN_MINUTES,
      OUTBOX_REPLAY_MIN_COOLDOWN_MINUTES,
      OUTBOX_REPLAY_MAX_COOLDOWN_MINUTES,
      OUTBOX_REPLAY_DEFAULT_COOLDOWN_MINUTES,
    ),
    limit: clampInt(
      env?.DELIVERY_OUTBOX_REPLAY_LIMIT,
      1,
      OUTBOX_REPLAY_MAX_LIMIT,
      OUTBOX_REPLAY_DEFAULT_LIMIT,
    ),
  };
}

export function outboxReplayCutoff(now: Date, policy: OutboxReplayPolicy): Date {
  const base = now instanceof Date && Number.isFinite(now.getTime()) ? now : new Date();
  return new Date(base.getTime() - policy.cooldownMinutes * 60_000);
}

export interface OutboxReplaySummary {
  job: 'delivery-outbox-replay';
  cutoff: string;
  cooldownMinutes: number;
  limitPerCompany: number;
  companies: number;
  replayed: number;
  errors: number;
  checkedAt: string;
}

export interface PayoutReconciliationSummary {
  job: 'delivery-payout-reconcile';
  companies: number;
  batches: number;
  mismatchBatches: number;
  matchedBatches: number;
  mismatchCount: number;
  errors: number;
  checkedAt: string;
}

export interface CodReconciliationSummary {
  job: 'delivery-cod-reconcile';
  enabled: boolean;
  skipped: boolean;
  companies: number;
  collectionsChecked: number;
  remittancesChecked: number;
  collectionMismatches: number;
  remittanceMismatches: number;
  mismatchCount: number;
  amountCollected: number;
  remittedAmount: number;
  unremittedAmount: number;
  errors: number;
  checkedAt: string;
}

export interface PayoutReconciliationRow {
  batchId?: string;
  payoutId?: string;
  balanced?: boolean;
  mismatchCount?: number;
  matchedCount?: number;
}

/**
 * Aggregate tenant-scoped payout reconciliation rows. A row is considered
 * mismatched when `balanced === false` or it reports any mismatch line.
 */
export function summarizePayoutReconciliations(
  rows: PayoutReconciliationRow[],
  checkedAt: Date = new Date(),
): Omit<PayoutReconciliationSummary, 'job' | 'companies' | 'errors'> {
  const list = Array.isArray(rows) ? rows : [];
  let mismatchBatches = 0;
  let mismatchCount = 0;
  for (const row of list) {
    const count = Math.max(0, Math.trunc(Number(row?.mismatchCount) || 0));
    mismatchCount += count;
    if (row?.balanced === false || count > 0) mismatchBatches += 1;
  }
  const checked = checkedAt instanceof Date && Number.isFinite(checkedAt.getTime()) ? checkedAt : new Date();
  return {
    batches: list.length,
    mismatchBatches,
    matchedBatches: list.length - mismatchBatches,
    mismatchCount,
    checkedAt: checked.toISOString(),
  };
}

function round2(value: number): number {
  return Math.round((Number(value) || 0) * 100) / 100;
}

function countRemittanceMismatches(remittances: any[]): number {
  return (Array.isArray(remittances) ? remittances : []).filter((row) => {
    const variance = Math.abs(round2(Number(row?.variance) || 0));
    return String(row?.status ?? '') === 'variance' || variance >= 0.005;
  }).length;
}

/**
 * Summarize one tenant COD variance report (`buildCodVarianceReport` output,
 * optionally carrying `remittances`). Collection mismatches come from the
 * report totals; remittance mismatches are counted per remittance row.
 */
export function summarizeCodVarianceReport(
  report: any,
  checkedAt: Date = new Date(),
): Omit<CodReconciliationSummary, 'job' | 'enabled' | 'skipped' | 'companies' | 'errors'> {
  const totals = report?.totals ?? {};
  const collectionMismatches = Math.max(0, Math.trunc(Number(totals.mismatchCount) || 0));
  const remittanceMismatches = countRemittanceMismatches(report?.remittances);
  const checked = checkedAt instanceof Date && Number.isFinite(checkedAt.getTime()) ? checkedAt : new Date();
  return {
    collectionsChecked: Math.max(0, Math.trunc(Number(totals.collectionsCount) || 0)),
    remittancesChecked: Math.max(0, Math.trunc(Number(totals.remittancesCount) || 0)),
    collectionMismatches,
    remittanceMismatches,
    mismatchCount: collectionMismatches + remittanceMismatches,
    amountCollected: round2(Number(totals.amountCollected) || 0),
    remittedAmount: round2(Number(totals.remittedAmount) || 0),
    unremittedAmount: round2(Number(totals.unremittedAmount) || 0),
    checkedAt: checked.toISOString(),
  };
}
