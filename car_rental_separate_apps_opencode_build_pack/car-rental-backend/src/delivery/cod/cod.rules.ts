import { BadRequestException } from '@nestjs/common';

export const DELIVERY_COD_DISCLOSURE =
  'Cash on Delivery (COD): pay the full amount at delivery by cash or UPI QR fallback; the platform records collection and remittance reconciliation.';

export const COD_COLLECTION_STATUSES = ['pending', 'collected', 'remitted'] as const;
export type CodCollectionStatus = (typeof COD_COLLECTION_STATUSES)[number];
export const COD_COLLECTION_METHODS = ['cash', 'upi_qr'] as const;
export type CodCollectionMethod = (typeof COD_COLLECTION_METHODS)[number];
export const COD_REMITTANCE_STATUSES = ['matched', 'variance'] as const;
export const COD_REMITTANCE_METHODS = ['cash', 'upi', 'bank'] as const;

export const DELIVERY_COD_QR_TTL_DEFAULT_SEC = 900;
export const DELIVERY_COD_QR_TTL_MIN_SEC = 60;
export const DELIVERY_COD_QR_TTL_MAX_SEC = 3600;

function fail(code: string, message: string, extra: Record<string, any> = {}): never {
  throw new BadRequestException({ code, message, ...extra });
}

function clampInt(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, Math.trunc(value)));
}

export function isDeliveryCodEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  const raw = String(env?.DELIVERY_COD_ENABLED ?? '').trim().toLowerCase();
  return raw === 'true' || raw === '1' || raw === 'yes';
}

export function resolveCodQrTtlSec(env: NodeJS.ProcessEnv = process.env): number {
  const raw = env?.DELIVERY_COD_QR_TTL_SEC;
  if (raw === undefined || raw === null || String(raw).trim() === '') {
    return DELIVERY_COD_QR_TTL_DEFAULT_SEC;
  }
  const parsed = Number.parseInt(String(raw), 10);
  return clampInt(
    Number.isFinite(parsed) ? parsed : DELIVERY_COD_QR_TTL_DEFAULT_SEC,
    DELIVERY_COD_QR_TTL_MIN_SEC,
    DELIVERY_COD_QR_TTL_MAX_SEC,
  );
}

export function round2(value: number): number {
  return Math.round((Number(value) + Number.EPSILON) * 100) / 100;
}

export function toPaise(amount: number): number {
  return Math.round(Number(amount) * 100);
}

export function normalizeCodAmount(
  value: unknown,
  field: string,
  options: { min?: number; max?: number } = {},
): number {
  const min = options.min ?? 1;
  const max = options.max ?? 1_000_000;
  const parsed = Number(value);
  if (
    value === undefined ||
    value === null ||
    String(value).trim() === '' ||
    !Number.isFinite(parsed) ||
    parsed < min ||
    parsed > max
  ) {
    fail('COD_AMOUNT_INVALID', `${field} must be a number between ${min} and ${max}`, {
      field,
    });
  }
  return round2(parsed);
}

export function computeCollectionVariance(amountDue: number, amountCollected: number) {
  const due = round2(Number(amountDue) || 0);
  const collected = round2(Number(amountCollected) || 0);
  const variance = round2(collected - due);
  return {
    amountDue: due,
    amountCollected: collected,
    variance,
    mismatch: Math.abs(variance) >= 0.005,
  };
}

export function normalizeRemittancePeriod(
  periodFrom: unknown,
  periodTo: unknown,
): { from: Date; to: Date } {
  const from = new Date(String(periodFrom ?? ''));
  const to = new Date(String(periodTo ?? ''));
  if (!Number.isFinite(from.getTime()) || !Number.isFinite(to.getTime())) {
    fail('COD_REMITTANCE_PERIOD_INVALID', 'periodFrom and periodTo must be valid dates');
  }
  if (from.getTime() > to.getTime()) {
    fail('COD_REMITTANCE_PERIOD_INVALID', 'periodFrom cannot be after periodTo');
  }
  return { from, to };
}

function num(value: any): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

/**
 * Reconciles the COD collection ledger against recorded remittance batches.
 * Pure and deterministic so variance reports can be asserted against ledger sums.
 */
export function buildCodVarianceReport(input: {
  companyId: string;
  collections: any[];
  remittances: any[];
  generatedAt?: Date;
  currency?: string;
}) {
  const collections = Array.isArray(input.collections) ? input.collections : [];
  const remittances = Array.isArray(input.remittances) ? input.remittances : [];
  const totals = {
    collectionsCount: collections.length,
    pendingCount: 0,
    collectedCount: 0,
    remittedCount: 0,
    mismatchCount: 0,
    amountDue: 0,
    amountCollected: 0,
    collectionVariance: 0,
    remittancesCount: remittances.length,
    remittedAmount: 0,
    remittanceExpectedAmount: 0,
    remittanceVariance: 0,
    unremittedAmount: 0,
  };
  const riderMap = new Map<string, any>();
  const riderRow = (riderId: string) => {
    if (!riderMap.has(riderId)) {
      riderMap.set(riderId, {
        riderId,
        collectionsCount: 0,
        pendingCount: 0,
        collectedCount: 0,
        remittedCount: 0,
        mismatchCount: 0,
        amountDue: 0,
        amountCollected: 0,
        collectionVariance: 0,
        unremittedAmount: 0,
        remittancesCount: 0,
        remittedAmount: 0,
        remittanceExpectedAmount: 0,
        remittanceVariance: 0,
      });
    }
    return riderMap.get(riderId);
  };

  for (const collection of collections) {
    const status = String(collection.status || 'pending');
    const amountDue = round2(num(collection.amountDue));
    const amountCollected = round2(num(collection.amountCollected));
    const variance = round2(num(collection.variance));
    const mismatch = collection.mismatch === true || Math.abs(variance) >= 0.005;
    const riderId = String(collection.riderId || 'unassigned');
    const row = riderRow(riderId);
    totals.amountDue = round2(totals.amountDue + amountDue);
    totals.amountCollected = round2(totals.amountCollected + amountCollected);
    totals.collectionVariance = round2(totals.collectionVariance + variance);
    row.collectionsCount += 1;
    row.amountDue = round2(row.amountDue + amountDue);
    row.amountCollected = round2(row.amountCollected + amountCollected);
    row.collectionVariance = round2(row.collectionVariance + variance);
    if (status === 'pending') {
      totals.pendingCount += 1;
      row.pendingCount += 1;
    } else if (status === 'remitted') {
      totals.remittedCount += 1;
      row.remittedCount += 1;
    } else {
      totals.collectedCount += 1;
      row.collectedCount += 1;
      totals.unremittedAmount = round2(totals.unremittedAmount + amountCollected);
      row.unremittedAmount = round2(row.unremittedAmount + amountCollected);
    }
    if (mismatch) {
      totals.mismatchCount += 1;
      row.mismatchCount += 1;
    }
  }

  for (const remittance of remittances) {
    const riderId = String(remittance.riderId || 'unassigned');
    const row = riderRow(riderId);
    const amount = round2(num(remittance.amount));
    const expected = round2(num(remittance.expectedAmount));
    const variance = round2(num(remittance.variance));
    totals.remittedAmount = round2(totals.remittedAmount + amount);
    totals.remittanceExpectedAmount = round2(totals.remittanceExpectedAmount + expected);
    totals.remittanceVariance = round2(totals.remittanceVariance + variance);
    row.remittancesCount += 1;
    row.remittedAmount = round2(row.remittedAmount + amount);
    row.remittanceExpectedAmount = round2(row.remittanceExpectedAmount + expected);
    row.remittanceVariance = round2(row.remittanceVariance + variance);
  }

  const generatedAt =
    input.generatedAt instanceof Date && Number.isFinite(input.generatedAt.getTime())
      ? input.generatedAt
      : new Date();
  return {
    generatedAt: generatedAt.toISOString(),
    companyId: input.companyId,
    currency: String(input.currency || 'INR'),
    totals,
    riders: [...riderMap.values()].sort((a, b) => a.riderId.localeCompare(b.riderId)),
  };
}
