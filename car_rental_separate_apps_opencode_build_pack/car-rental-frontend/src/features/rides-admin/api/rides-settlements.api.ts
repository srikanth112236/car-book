import { api } from '@/lib/api-client';

export interface RideSettlementVariance {
  code: string;
  label: string;
  expectedPaise: number;
  actualPaise: number;
  variancePaise: number;
  severity: 'low' | 'medium' | 'high';
}

export interface RideSettlementException {
  exceptionId: string;
  type: string;
  severity?: 'low' | 'medium' | 'high';
  date?: string;
  rideId?: string;
  transferId?: string;
  expectedPaise?: number;
  actualPaise?: number;
  message: string;
  createdAt?: string;
}

export interface RideSettlementDailyRow {
  date: string;
  rowType: 'transfer' | 'provider_entry' | 'bank_credit';
  providerReference?: string;
  providerEntryIds: string[];
  transferId?: string;
  rideId?: string;
  riderId?: string;
  providerGrossPaise: number;
  providerFeePaise: number;
  providerNetPaise: number;
  riderTransferPaise: number;
  duesOffsetPaise: number;
  platformSharePaise: number;
  grossChargePaise: number;
  commissionPaise: number;
  platformFeeChargePaise: number;
  netPayoutPaise: number;
  payoutFeePaise: number;
  ledgerSettlementPayoutPaise: number;
  ledgerPayoutFeePaise: number;
  bankCreditPaise: number;
  bankReference?: string;
  providerStatus?: string;
  transferStatus?: string;
  exceptionTypes: string[];
}

export interface RideSettlementDailyReport {
  date: string;
  currency: 'INR';
  generatedAt?: string;
  providerReport: {
    rowCount: number;
    settledCount: number;
    pendingCount: number;
    failedCount: number;
    reversedCount: number;
    grossPaise: number;
    feePaise: number;
    netPaise: number;
  };
  rideFinancials: {
    rideCount: number;
    grossChargePaise: number;
    commissionPaise: number;
    platformFeeChargePaise: number;
    riderSharePaise: number;
  };
  transfers: {
    count: number;
    paidCount: number;
    reversedCount: number;
    grossChargePaise: number;
    commissionPaise: number;
    platformFeeChargePaise: number;
    riderTransferPaise: number;
    duesOffsetPaise: number;
    platformSharePaise: number;
    netPayoutPaise: number;
    payoutFeePaise: number;
  };
  ledger: {
    entryCount: number;
    settlementPayoutPaise: number;
    payoutFeePaise: number;
    totalPayoutDebitsPaise: number;
  };
  bankCredits: { count: number; totalPaise: number };
  variances: RideSettlementVariance[];
  rows: RideSettlementDailyRow[];
  exceptions: RideSettlementException[];
  exceptionCount: number;
  unexplainedVariancePaise: number;
  matched: boolean;
}

export interface RideSettlementDailyCsv {
  filename: string;
  contentType: string;
  date: string;
  rowCount: number;
  csv: string;
  totals: Record<string, number>;
}

export interface RideProviderSettlementReportEntryInput {
  providerEntryId: string;
  providerReference: string;
  transferId?: string;
  rideId?: string;
  riderId?: string;
  grossPaise: number;
  feePaise?: number;
  netPaise?: number;
  currency?: string;
  status?: string;
  utr?: string;
  settledAt?: string;
}

export interface RideProviderSettlementReportImportPayload {
  provider?: string;
  statementId?: string;
  reportDate: string;
  entries: RideProviderSettlementReportEntryInput[];
}

export interface RideProviderSettlementReportImportResult {
  provider: string;
  statementId?: string;
  reportDate: string;
  receivedCount: number;
  importedCount: number;
  duplicateCount: number;
  totalGrossPaise: number;
  totalFeePaise: number;
  totalNetPaise: number;
}

export interface RideBankCreditEntryInput {
  bankReference: string;
  amountPaise: number;
  providerReference?: string;
  narration?: string;
  currency?: string;
  creditedAt?: string;
}

export interface RideBankCreditImportPayload {
  statementId?: string;
  creditDate: string;
  entries: RideBankCreditEntryInput[];
}

export interface RideBankCreditImportResult {
  statementId?: string;
  creditDate: string;
  receivedCount: number;
  importedCount: number;
  duplicateCount: number;
  totalAmountPaise: number;
}

export interface RideSettlementTransfer {
  transferId: string;
  rideId: string;
  riderId: string;
  paymentMode?: string;
  grossChargePaise?: number;
  commissionPaise?: number;
  platformFeePaise?: number;
  duesOffsetPaise?: number;
  platformSharePaise?: number;
  riderTransferPaise?: number;
  settlementMode?: string;
  payoutSpeed?: string;
  payoutFeePaise?: number;
  netPayoutPaise?: number;
  status: string;
  providerReference?: string;
  createdAt?: string;
}

export interface RideSettlementTransferQuery {
  status?: string;
  riderId?: string;
  from?: string;
  to?: string;
  page?: number;
  limit?: number;
}

export interface RideSettlementExceptionQuery {
  date?: string;
  from?: string;
  to?: string;
}

export function currentIstReportDate(now: Date = new Date()): string {
  const safe = now instanceof Date && Number.isFinite(now.getTime()) ? now : new Date();
  return new Date(safe.getTime() + 330 * 60_000).toISOString().slice(0, 10);
}

export function newRidesSettlementIdempotencyKey(prefix = 'rides-settlement'): string {
  const random =
    typeof globalThis.crypto?.randomUUID === 'function'
      ? globalThis.crypto.randomUUID()
      : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  return `${prefix}-${random}`.slice(0, 128);
}

function parseObjectArrayText(text: string, label: string): { ok: true; value: any[] } | { ok: false; error: string } {
  const raw = String(text ?? '').trim();
  if (!raw) return { ok: false, error: `${label} JSON is required` };
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { ok: false, error: `${label} must be valid JSON` };
  }
  if (!Array.isArray(parsed)) {
    return { ok: false, error: `${label} must be a JSON array of objects` };
  }
  if (parsed.some((entry) => !entry || typeof entry !== 'object' || Array.isArray(entry))) {
    return { ok: false, error: `${label} must contain only JSON objects` };
  }
  return { ok: true, value: parsed as any[] };
}

export function parseRideProviderReportEntriesJson(
  text: string,
): { ok: true; entries: RideProviderSettlementReportEntryInput[] } | { ok: false; error: string } {
  const parsed = parseObjectArrayText(text, 'Provider report entries');
  if (!parsed.ok) return parsed;
  return { ok: true, entries: parsed.value as RideProviderSettlementReportEntryInput[] };
}

export function parseRideBankCreditEntriesJson(
  text: string,
): { ok: true; entries: RideBankCreditEntryInput[] } | { ok: false; error: string } {
  const parsed = parseObjectArrayText(text, 'Bank credit entries');
  if (!parsed.ok) return parsed;
  return { ok: true, entries: parsed.value as RideBankCreditEntryInput[] };
}

function withQuery(path: string, params: Record<string, string | undefined>): string {
  const query = Object.entries(params)
    .filter(([, value]) => value !== undefined && String(value).trim() !== '')
    .map(([key, value]) => `${encodeURIComponent(key)}=${encodeURIComponent(String(value))}`)
    .join('&');
  return query ? `${path}?${query}` : path;
}

/** Trigger a browser download for the already-fetched CSV (no client-side regeneration). */
export function downloadRideSettlementCsv(
  result: RideSettlementDailyCsv,
  doc: Document | undefined = typeof document !== 'undefined' ? document : undefined,
): string {
  const filename = String(result?.filename || 'rides-settlement-reconciliation.csv');
  if (!doc) return filename;
  const blob = new Blob([String(result?.csv ?? '')], {
    type: result?.contentType || 'text/csv; charset=utf-8',
  });
  const url = typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function'
    ? URL.createObjectURL(blob)
    : null;
  if (!url) return filename;
  const anchor = doc.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  anchor.style.display = 'none';
  doc.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  if (typeof URL.revokeObjectURL === 'function') URL.revokeObjectURL(url);
  return filename;
}

export const ridesSettlementsApi = {
  transfers: (query: RideSettlementTransferQuery = {}) =>
    api<RideSettlementTransfer[]>(
      withQuery('/admin/rides/settlements', {
        status: query.status,
        riderId: query.riderId,
        from: query.from,
        to: query.to,
        page: query.page !== undefined ? String(query.page) : undefined,
        limit: query.limit !== undefined ? String(query.limit) : undefined,
      }),
    ),
  transferExceptions: () =>
    api<RideSettlementException[]>('/admin/rides/settlements/exceptions'),
  daily: (date?: string) =>
    api<RideSettlementDailyReport>(
      withQuery('/admin/rides/settlements/daily', { date }),
    ),
  exceptions: (query: RideSettlementExceptionQuery = {}) =>
    api<RideSettlementException[]>(
      withQuery('/admin/rides/settlements/daily/exceptions', {
        date: query.date,
        from: query.from,
        to: query.to,
      }),
    ),
  csv: (date?: string) =>
    api<RideSettlementDailyCsv>(
      withQuery('/admin/rides/settlements/daily/csv', { date }),
    ),
  importProviderReport: (
    payload: RideProviderSettlementReportImportPayload,
    idempotencyKey: string,
  ) =>
    api<RideProviderSettlementReportImportResult>('/admin/rides/settlements/provider-report', {
      method: 'POST',
      headers: { 'Idempotency-Key': idempotencyKey },
      body: payload,
    }),
  importBankCredits: (payload: RideBankCreditImportPayload, idempotencyKey: string) =>
    api<RideBankCreditImportResult>('/admin/rides/settlements/bank-credits', {
      method: 'POST',
      headers: { 'Idempotency-Key': idempotencyKey },
      body: payload,
    }),
};
