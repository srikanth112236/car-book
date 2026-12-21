import { BadRequestException } from '@nestjs/common';
import { createHash } from 'crypto';
import { istDayKey } from '../contracts/ride-money.rules';
import { resolveRideProviderTransferPaise } from './ride-payout-policy.rules';
import {
  deriveRideSettlementExceptions,
  type RideSettlementExceptionShape,
  type RideSettlementLedgerEntryLike,
  type RideSettlementTransferLike,
} from './ride-settlement-transfer.rules';

/**
 * Pure Local Rides daily settlement reconciliation rules (Phase 5.5).
 *
 * Reconciles one IST calendar day across four sources:
 *  1. provider settlement report rows (imported normalized rows),
 *  2. internal settlement transfers + immutable ride financials,
 *  3. append-only mobility ledger settlement postings
 *     (`settlement_payout` + `payout_fee`),
 *  4. bank credit statement rows (UTR / bank reference + credited amount).
 *
 * The daily set is the union of provider report rows for the date and
 * internal paid/reversed transfers paid on that IST day. Provider report rows
 * are matched by provider reference, internal transfer id or ride id; bank
 * credits are matched by bank reference (UTR) or provider reference. Every
 * source comparison emits deterministic variance rows and exception queue
 * entries; CSV rows are line-level so column sums equal the report totals.
 *
 * No I/O happens here.
 */

export const RIDE_SETTLEMENT_RECONCILIATION_INVALID = 'RIDE_SETTLEMENT_RECONCILIATION_INVALID';

export const RIDE_PROVIDER_REPORT_STATUSES = [
  'settled',
  'pending',
  'failed',
  'reversed',
] as const;
export type RideProviderReportStatus = (typeof RIDE_PROVIDER_REPORT_STATUSES)[number];

export const RIDE_SETTLEMENT_DAILY_MAX_RANGE_DAYS = 31;
export const RIDE_PROVIDER_REPORT_ENTRY_PREFIX = 'sre_';
export const RIDE_BANK_CREDIT_ID_PREFIX = 'sbc_';

const DATE_ONLY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const PROVIDER_PATTERN = /^[a-z0-9_.:-]{1,40}$/;
const SAFE_REF_PATTERN = /^[A-Za-z0-9_.:/@-]{1,160}$/;
const SAFE_ID_PATTERN = /^[A-Za-z0-9_.:-]{1,120}$/;

export const RIDE_PROVIDER_REPORT_STATUS_ALIASES: Record<string, RideProviderReportStatus> = {
  settled: 'settled',
  settle: 'settled',
  processed: 'settled',
  paid: 'settled',
  success: 'settled',
  succeeded: 'settled',
  credited: 'settled',
  completed: 'settled',
  pending: 'pending',
  created: 'pending',
  processing: 'pending',
  initiated: 'pending',
  in_transit: 'pending',
  on_hold: 'pending',
  failed: 'failed',
  failure: 'failed',
  rejected: 'failed',
  declined: 'failed',
  reversed: 'reversed',
  reversal: 'reversed',
  refunded: 'reversed',
  refund: 'reversed',
};

export const RIDE_SETTLEMENT_DAILY_CSV_COLUMNS = [
  'date',
  'rowType',
  'providerReference',
  'providerEntryIds',
  'transferId',
  'rideId',
  'riderId',
  'providerGrossPaise',
  'providerFeePaise',
  'providerNetPaise',
  'riderTransferPaise',
  'duesOffsetPaise',
  'platformSharePaise',
  'grossChargePaise',
  'commissionPaise',
  'platformFeeChargePaise',
  'netPayoutPaise',
  'payoutFeePaise',
  'ledgerSettlementPayoutPaise',
  'ledgerPayoutFeePaise',
  'bankCreditPaise',
  'bankReference',
  'providerStatus',
  'transferStatus',
  'exceptionTypes',
] as const;

export interface NormalizedProviderReportEntry {
  reportEntryId: string;
  companyId: string;
  provider: string;
  statementId?: string;
  reportDate: string;
  providerEntryId: string;
  providerReference: string;
  transferId?: string;
  rideId?: string;
  riderId?: string;
  grossPaise: number;
  feePaise: number;
  netPaise: number;
  currency: 'INR';
  status: RideProviderReportStatus;
  utr?: string;
  settledAt?: Date;
}

export interface NormalizedBankCreditEntry {
  bankCreditId: string;
  companyId: string;
  statementId?: string;
  creditDate: string;
  bankReference: string;
  providerReference?: string;
  amountPaise: number;
  currency: 'INR';
  narration?: string;
  creditedAt?: Date;
}

export interface RideProviderReportEntryLike {
  reportEntryId?: string;
  provider?: string;
  statementId?: string;
  reportDate: string;
  providerEntryId?: string;
  providerReference: string;
  transferId?: string;
  rideId?: string;
  riderId?: string;
  grossPaise: number;
  feePaise?: number;
  netPaise: number;
  currency?: string;
  status: string;
  utr?: string;
  settledAt?: Date | string;
}

export interface RideBankCreditLike {
  bankCreditId?: string;
  statementId?: string;
  creditDate: string;
  bankReference: string;
  providerReference?: string;
  amountPaise: number;
  currency?: string;
  narration?: string;
  creditedAt?: Date | string;
}

export interface RideSettlementVarianceShape {
  code: string;
  label: string;
  expectedPaise: number;
  actualPaise: number;
  variancePaise: number;
  severity: 'low' | 'medium' | 'high';
}

export interface RideSettlementDailyRowShape {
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

export interface RideSettlementDailyReconciliationShape {
  date: string;
  currency: 'INR';
  generatedAt: string;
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
  bankCredits: {
    count: number;
    totalPaise: number;
  };
  variances: RideSettlementVarianceShape[];
  rows: RideSettlementDailyRowShape[];
  exceptions: RideSettlementExceptionShape[];
  exceptionCount: number;
  unexplainedVariancePaise: number;
  matched: boolean;
}

export interface RideSettlementDailyCsvShape {
  filename: string;
  contentType: 'text/csv; charset=utf-8';
  date: string;
  rowCount: number;
  csv: string;
  totals: {
    providerGrossPaise: number;
    providerFeePaise: number;
    providerNetPaise: number;
    riderTransferPaise: number;
    netPayoutPaise: number;
    payoutFeePaise: number;
    ledgerSettlementPayoutPaise: number;
    ledgerPayoutFeePaise: number;
    bankCreditPaise: number;
  };
}

function clean(value: unknown): string {
  return String(value ?? '').trim();
}

function invalid(message: string, reasonCode?: string): BadRequestException {
  return new BadRequestException({
    code: RIDE_SETTLEMENT_RECONCILIATION_INVALID,
    ...(reasonCode ? { reasonCode } : {}),
    message,
  });
}

function sha256Hex(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

function isValidDateOnly(value: string): boolean {
  if (!DATE_ONLY_PATTERN.test(value)) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

export function normalizeRideSettlementReportDate(
  value: unknown,
  fallback?: string,
): string {
  if (value === undefined || value === null || clean(value) === '') {
    if (fallback) {
      const resolved = normalizeRideSettlementReportDate(fallback);
      if (resolved) return resolved;
    }
    throw invalid('reportDate is required (YYYY-MM-DD)', 'INVALID_REPORT_DATE');
  }
  const text = clean(value);
  if (DATE_ONLY_PATTERN.test(text)) {
    if (!isValidDateOnly(text)) {
      throw invalid('reportDate must be a valid calendar date (YYYY-MM-DD)', 'INVALID_REPORT_DATE');
    }
    return text;
  }
  const parsed = new Date(text);
  if (!Number.isFinite(parsed.getTime())) {
    throw invalid('reportDate must be YYYY-MM-DD or a valid ISO date', 'INVALID_REPORT_DATE');
  }
  return istDayKey(parsed);
}

export function resolveRideSettlementReportDate(
  value: unknown,
  now: Date | string = new Date(),
): string {
  if (value === undefined || value === null || clean(value) === '') {
    const date = now instanceof Date ? now : new Date(String(now));
    return istDayKey(Number.isFinite(date.getTime()) ? date : new Date());
  }
  return normalizeRideSettlementReportDate(value);
}

/** IST calendar-day bounds for a YYYY-MM-DD report date. */
export function resolveRideSettlementDayBounds(dateInput: unknown): {
  date: string;
  start: Date;
  end: Date;
} {
  const date = normalizeRideSettlementReportDate(dateInput);
  const [year, month, day] = date.split('-').map(Number);
  const start = new Date(Date.UTC(year, month - 1, day) - 330 * 60_000);
  return { date, start, end: new Date(start.getTime() + 86_400_000) };
}

/** Resolve single date or inclusive from/to range for daily exceptions. */
export function resolveRideSettlementDateRange(
  input: { date?: string; from?: string; to?: string },
  now: Date | string = new Date(),
): { dates: string[]; from: string; to: string } {
  const date = clean(input?.date);
  const fromRaw = clean(input?.from);
  const toRaw = clean(input?.to);
  if (date) {
    const single = resolveRideSettlementReportDate(date, now);
    return { dates: [single], from: single, to: single };
  }
  if (!fromRaw && !toRaw) {
    const single = resolveRideSettlementReportDate(undefined, now);
    return { dates: [single], from: single, to: single };
  }
  if (!fromRaw || !toRaw) {
    throw invalid('Both from and to are required when a date range is used', 'INVALID_DATE_RANGE');
  }
  const from = normalizeRideSettlementReportDate(fromRaw);
  const to = normalizeRideSettlementReportDate(toRaw);
  if (from > to) {
    throw invalid('from must be before or equal to to', 'INVALID_DATE_RANGE');
  }
  const dates: string[] = [];
  const cursor = new Date(`${from}T00:00:00.000Z`);
  const end = new Date(`${to}T00:00:00.000Z`);
  while (cursor.getTime() <= end.getTime()) {
    dates.push(cursor.toISOString().slice(0, 10));
    if (dates.length > RIDE_SETTLEMENT_DAILY_MAX_RANGE_DAYS) {
      throw invalid(
        `date range cannot exceed ${RIDE_SETTLEMENT_DAILY_MAX_RANGE_DAYS} days`,
        'DATE_RANGE_TOO_LARGE',
      );
    }
    cursor.setUTCDate(cursor.getUTCDate() + 1);
  }
  return { dates, from, to };
}

export function normalizeRideProviderReportStatus(
  value: unknown,
): RideProviderReportStatus | undefined {
  const key = clean(value).toLowerCase();
  if (!key) return undefined;
  return RIDE_PROVIDER_REPORT_STATUS_ALIASES[key];
}

export function deterministicRideProviderReportEntryId(input: {
  companyId: string;
  provider: string;
  providerEntryId: string;
}): string {
  const digest = sha256Hex(
    JSON.stringify([
      'ride_settlement_provider_entry_v1',
      clean(input.companyId),
      clean(input.provider).toLowerCase(),
      clean(input.providerEntryId),
    ]),
  );
  return `${RIDE_PROVIDER_REPORT_ENTRY_PREFIX}${digest.slice(0, 24)}`;
}

export function deterministicRideBankCreditId(input: {
  companyId: string;
  bankReference: string;
}): string {
  const digest = sha256Hex(
    JSON.stringify([
      'ride_settlement_bank_credit_v1',
      clean(input.companyId),
      clean(input.bankReference),
    ]),
  );
  return `${RIDE_BANK_CREDIT_ID_PREFIX}${digest.slice(0, 24)}`;
}

function safeRef(value: unknown, label: string, pattern = SAFE_REF_PATTERN, max = 160): string {
  const text = clean(value);
  if (!text) throw invalid(`${label} is required`, 'MISSING_REFERENCE');
  if (text.length > max || !pattern.test(text)) {
    throw invalid(`${label} is invalid`, 'INVALID_REFERENCE');
  }
  return text;
}

function optionalSafeRef(
  value: unknown,
  label: string,
  pattern = SAFE_REF_PATTERN,
  max = 160,
): string | undefined {
  if (value === undefined || value === null || clean(value) === '') return undefined;
  return safeRef(value, label, pattern, max);
}

function paiseValue(value: unknown, label: string, options: { min?: number } = {}): number {
  const num = Number(value);
  const min = options.min ?? 0;
  if (!Number.isSafeInteger(num) || num < min) {
    throw invalid(`${label} must be a ${min > 0 ? 'positive' : 'non-negative'} safe integer paise amount`, 'INVALID_AMOUNT');
  }
  return num;
}

function optionalDate(value: unknown, label: string): Date | undefined {
  if (value === undefined || value === null || clean(value) === '') return undefined;
  const date = value instanceof Date ? value : new Date(String(value));
  if (!Number.isFinite(date.getTime())) {
    throw invalid(`${label} must be a valid date`, 'INVALID_DATE');
  }
  return date;
}

function normalizeCurrency(value: unknown): 'INR' {
  const currency = clean(value || 'INR').toUpperCase();
  if (currency !== 'INR') throw invalid('currency must be INR', 'UNSUPPORTED_CURRENCY');
  return 'INR';
}

export function normalizeRideProviderSettlementReportImportInput(input: {
  companyId: string;
  provider?: string;
  statementId?: string;
  reportDate?: string;
  entries: Array<Record<string, any>>;
  now?: Date | string;
}): {
  companyId: string;
  provider: string;
  statementId?: string;
  reportDate: string;
  entries: NormalizedProviderReportEntry[];
} {
  if (!input || typeof input !== 'object') {
    throw invalid('provider settlement report import input is required', 'INVALID_INPUT');
  }
  const companyId = clean(input.companyId);
  if (!companyId) throw invalid('companyId is required', 'MISSING_IDENTITY');
  const provider = (clean(input.provider) || 'razorpay_route').toLowerCase();
  if (!PROVIDER_PATTERN.test(provider)) {
    throw invalid('provider is invalid', 'INVALID_PROVIDER');
  }
  const statementId = optionalSafeRef(input.statementId, 'statementId', SAFE_ID_PATTERN, 120);
  const reportDate = resolveRideSettlementReportDate(input.reportDate, input.now ?? new Date());
  if (!Array.isArray(input.entries) || input.entries.length === 0) {
    throw invalid('entries must contain at least one provider settlement row', 'ENTRIES_REQUIRED');
  }
  const seen = new Set<string>();
  const entries = input.entries.map((raw, index) => {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      throw invalid(`entries[${index}] must be an object`, 'INVALID_ENTRY');
    }
    const providerEntryId = safeRef(
      raw.providerEntryId,
      `entries[${index}].providerEntryId`,
      SAFE_ID_PATTERN,
      120,
    );
    if (seen.has(providerEntryId)) {
      throw invalid(`Duplicate providerEntryId ${providerEntryId} in import`, 'DUPLICATE_PROVIDER_ENTRY_ID');
    }
    seen.add(providerEntryId);
    const providerReference = safeRef(
      raw.providerReference,
      `entries[${index}].providerReference`,
    );
    const transferId = optionalSafeRef(raw.transferId, `entries[${index}].transferId`, SAFE_ID_PATTERN, 120);
    const rideId = optionalSafeRef(raw.rideId, `entries[${index}].rideId`, SAFE_ID_PATTERN, 120);
    const riderId = optionalSafeRef(raw.riderId, `entries[${index}].riderId`, SAFE_ID_PATTERN, 120);
    const grossPaise = paiseValue(raw.grossPaise, `entries[${index}].grossPaise`);
    const feePaise =
      raw.feePaise === undefined || raw.feePaise === null || raw.feePaise === ''
        ? 0
        : paiseValue(raw.feePaise, `entries[${index}].feePaise`);
    if (feePaise > grossPaise) {
      throw invalid(`entries[${index}].feePaise cannot exceed grossPaise`, 'PROVIDER_NET_MISMATCH');
    }
    const netPaise =
      raw.netPaise === undefined || raw.netPaise === null || raw.netPaise === ''
        ? grossPaise - feePaise
        : paiseValue(raw.netPaise, `entries[${index}].netPaise`);
    if (netPaise !== grossPaise - feePaise) {
      throw invalid(
        `entries[${index}].netPaise (${netPaise}) must equal grossPaise - feePaise (${grossPaise - feePaise})`,
        'PROVIDER_NET_MISMATCH',
      );
    }
    const statusRaw = raw.status === undefined || raw.status === null || clean(raw.status) === '' ? 'settled' : raw.status;
    const status = normalizeRideProviderReportStatus(statusRaw);
    if (!status) {
      throw invalid(`entries[${index}].status is invalid`, 'INVALID_PROVIDER_STATUS');
    }
    const utr = optionalSafeRef(raw.utr, `entries[${index}].utr`, SAFE_REF_PATTERN, 120);
    const settledAt = optionalDate(raw.settledAt, `entries[${index}].settledAt`);
    const entry: NormalizedProviderReportEntry = {
      reportEntryId: deterministicRideProviderReportEntryId({
        companyId,
        provider,
        providerEntryId,
      }),
      companyId,
      provider,
      ...(statementId ? { statementId } : {}),
      reportDate,
      providerEntryId,
      providerReference,
      ...(transferId ? { transferId } : {}),
      ...(rideId ? { rideId } : {}),
      ...(riderId ? { riderId } : {}),
      grossPaise,
      feePaise,
      netPaise,
      currency: normalizeCurrency(raw.currency),
      status,
      ...(utr ? { utr } : {}),
      ...(settledAt ? { settledAt } : {}),
    };
    return entry;
  });
  return { companyId, provider, ...(statementId ? { statementId } : {}), reportDate, entries };
}

export function normalizeRideBankCreditImportInput(input: {
  companyId: string;
  statementId?: string;
  creditDate?: string;
  entries: Array<Record<string, any>>;
  now?: Date | string;
}): {
  companyId: string;
  statementId?: string;
  creditDate: string;
  entries: NormalizedBankCreditEntry[];
} {
  if (!input || typeof input !== 'object') {
    throw invalid('bank credit import input is required', 'INVALID_INPUT');
  }
  const companyId = clean(input.companyId);
  if (!companyId) throw invalid('companyId is required', 'MISSING_IDENTITY');
  const statementId = optionalSafeRef(input.statementId, 'statementId', SAFE_ID_PATTERN, 120);
  const creditDate = resolveRideSettlementReportDate(input.creditDate, input.now ?? new Date());
  if (!Array.isArray(input.entries) || input.entries.length === 0) {
    throw invalid('entries must contain at least one bank credit row', 'ENTRIES_REQUIRED');
  }
  const seen = new Set<string>();
  const entries = input.entries.map((raw, index) => {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      throw invalid(`entries[${index}] must be an object`, 'INVALID_ENTRY');
    }
    const bankReference = safeRef(raw.bankReference, `entries[${index}].bankReference`);
    if (seen.has(bankReference)) {
      throw invalid(`Duplicate bankReference ${bankReference} in import`, 'DUPLICATE_BANK_REFERENCE');
    }
    seen.add(bankReference);
    const providerReference = optionalSafeRef(
      raw.providerReference,
      `entries[${index}].providerReference`,
    );
    const amountPaise = paiseValue(raw.amountPaise, `entries[${index}].amountPaise`, { min: 1 });
    const narrationRaw = clean(raw.narration);
    if (narrationRaw.length > 200) {
      throw invalid(`entries[${index}].narration must be 200 characters or fewer`, 'INVALID_NARRATION');
    }
    const creditedAt = optionalDate(raw.creditedAt, `entries[${index}].creditedAt`);
    return {
      bankCreditId: deterministicRideBankCreditId({ companyId, bankReference }),
      companyId,
      ...(statementId ? { statementId } : {}),
      creditDate,
      bankReference,
      ...(providerReference ? { providerReference } : {}),
      amountPaise,
      currency: normalizeCurrency(raw.currency),
      ...(narrationRaw ? { narration: narrationRaw } : {}),
      ...(creditedAt ? { creditedAt } : {}),
    };
  });
  return { companyId, ...(statementId ? { statementId } : {}), creditDate, entries };
}

function severityRank(value: unknown): number {
  return value === 'high' ? 0 : value === 'medium' ? 1 : 2;
}

function deterministicDailyExceptionId(input: {
  companyId: string;
  date: string;
  type: string;
  key: string;
}): string {
  const digest = sha256Hex(
    JSON.stringify([
      'ride_settlement_daily_exception_v1',
      input.companyId,
      input.date,
      input.type,
      input.key,
    ]),
  );
  return `sex_${digest.slice(0, 20)}`;
}

function asDateIso(value: unknown): string | undefined {
  if (!value) return undefined;
  const date = value instanceof Date ? value : new Date(String(value));
  return Number.isFinite(date.getTime()) ? date.toISOString() : undefined;
}

function paiseOf(value: unknown): number {
  const num = Number(value);
  return Number.isSafeInteger(num) && num >= 0 ? num : 0;
}

interface ObligationRowInternal {
  key: string;
  rowType: 'transfer' | 'provider_entry' | 'bank_credit';
  providerReference?: string;
  providerReferences: string[];
  providerEntryIds: string[];
  transferId?: string;
  rideId?: string;
  riderId?: string;
  providerGrossPaise: number;
  providerFeePaise: number;
  providerNetPaise: number;
  providerStatuses: RideProviderReportStatus[];
  utrs: string[];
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
  bankReferences: string[];
  transferStatus?: string;
}

function providerStatusForTransferStatus(status: unknown): RideProviderReportStatus {
  const value = clean(status).toLowerCase();
  if (value === 'paid') return 'settled';
  if (value === 'reversed') return 'reversed';
  if (value === 'failed' || value === 'cancelled') return 'failed';
  return 'pending';
}

export function buildRideSettlementDailyReport(input: {
  companyId: string;
  date: string;
  providerEntries: RideProviderReportEntryLike[];
  transfers: RideSettlementTransferLike[];
  bankCredits?: RideBankCreditLike[];
  financialByRide?: Map<string, Record<string, any>> | Record<string, Record<string, any>>;
  ledgerEntries?: RideSettlementLedgerEntryLike[];
  now?: Date;
}): RideSettlementDailyReconciliationShape {
  if (!input || typeof input !== 'object') {
    throw invalid('daily reconciliation input is required', 'INVALID_INPUT');
  }
  const companyId = clean(input.companyId);
  if (!companyId) throw invalid('companyId is required', 'MISSING_IDENTITY');
  const date = normalizeRideSettlementReportDate(input.date);
  const now = input.now instanceof Date && Number.isFinite(input.now.getTime()) ? input.now : new Date();
  const providerEntries = (input.providerEntries ?? []).filter((entry) => {
    if (!entry) return false;
    return !entry.reportDate || clean(entry.reportDate) === date;
  });
  const transfers = (input.transfers ?? []).filter(Boolean) as RideSettlementTransferLike[];
  const bankCredits = (input.bankCredits ?? []).filter((credit) => {
    if (!credit) return false;
    return !credit.creditDate || clean(credit.creditDate) === date;
  });
  const ledgerEntries = input.ledgerEntries;
  const financialFor = (rideId: string): Record<string, any> | undefined => {
    const source = input.financialByRide;
    if (!source) return undefined;
    if (source instanceof Map) return source.get(rideId);
    return (source as Record<string, Record<string, any>>)[rideId];
  };

  const rows: ObligationRowInternal[] = [];
  const rowByTransferId = new Map<string, ObligationRowInternal>();
  const rowByProviderReference = new Map<string, ObligationRowInternal>();
  const rowByUtr = new Map<string, ObligationRowInternal>();
  const dailyExceptions: Array<RideSettlementExceptionShape & { rowKey?: string }> = [];
  const addDailyException = (
    rowKey: string | undefined,
    type: string,
    severity: 'low' | 'medium' | 'high',
    message: string,
    extra: { expectedPaise?: number; actualPaise?: number; rideId?: string; transferId?: string; key?: string } = {},
  ) => {
    dailyExceptions.push({
      exceptionId: deterministicDailyExceptionId({
        companyId,
        date,
        type,
        key: extra.key ?? `${rowKey ?? ''}:${extra.transferId ?? extra.rideId ?? ''}`,
      }),
      type,
      severity,
      date,
      ...(extra.rideId ? { rideId: extra.rideId } : {}),
      ...(extra.transferId ? { transferId: extra.transferId } : {}),
      ...(extra.expectedPaise !== undefined ? { expectedPaise: extra.expectedPaise } : {}),
      ...(extra.actualPaise !== undefined ? { actualPaise: extra.actualPaise } : {}),
      message: message.slice(0, 500),
      createdAt: now.toISOString(),
      ...(rowKey ? { rowKey } : {}),
    } as any);
  };

  const transferByProviderRef = new Map<string, RideSettlementTransferLike>();
  const transferById = new Map<string, RideSettlementTransferLike>();
  const transferByRideId = new Map<string, RideSettlementTransferLike>();
  for (const transfer of transfers) {
    const transferId = clean(transfer.transferId);
    if (transferId) transferById.set(transferId, transfer);
    const providerRef = clean((transfer as any).providerReference);
    if (providerRef) transferByProviderRef.set(providerRef, transfer);
    const rideId = clean(transfer.rideId);
    if (rideId && !transferByRideId.has(rideId)) transferByRideId.set(rideId, transfer);
  }

  const createTransferRow = (transfer: RideSettlementTransferLike): ObligationRowInternal => {
    const transferId = clean(transfer.transferId);
    const existing = rowByTransferId.get(transferId);
    if (existing) return existing;
    const providerReference = clean((transfer as any).providerReference) || undefined;
    const row: ObligationRowInternal = {
      key: transferId,
      rowType: 'transfer',
      ...(providerReference ? { providerReference } : {}),
      providerReferences: [],
      providerEntryIds: [],
      transferId,
      ...(clean(transfer.rideId) ? { rideId: clean(transfer.rideId) } : {}),
      ...(clean(transfer.riderId) ? { riderId: clean(transfer.riderId) } : {}),
      providerGrossPaise: 0,
      providerFeePaise: 0,
      providerNetPaise: 0,
      providerStatuses: [],
      utrs: [],
      riderTransferPaise: paiseOf(transfer.riderTransferPaise),
      duesOffsetPaise: paiseOf(transfer.duesOffsetPaise),
      platformSharePaise: paiseOf(transfer.platformSharePaise),
      grossChargePaise: paiseOf(transfer.grossChargePaise),
      commissionPaise: paiseOf(transfer.commissionPaise),
      platformFeeChargePaise: paiseOf(transfer.platformFeeChargePaise),
      netPayoutPaise: resolveRideProviderTransferPaise(transfer as any),
      payoutFeePaise: paiseOf(transfer.payoutFeePaise),
      ledgerSettlementPayoutPaise: 0,
      ledgerPayoutFeePaise: 0,
      bankCreditPaise: 0,
      bankReferences: [],
      transferStatus: clean(transfer.status).toLowerCase(),
    };
    rows.push(row);
    rowByTransferId.set(transferId, row);
    return row;
  };

  const matchedTransferIds = new Set<string>();
  for (const entry of providerEntries) {
    const providerRef = clean(entry.providerReference);
    const entryTransferId = clean(entry.transferId);
    const entryRideId = clean(entry.rideId);
    const transfer =
      (providerRef ? transferByProviderRef.get(providerRef) : undefined) ??
      (providerRef ? transferById.get(providerRef) : undefined) ??
      (entryTransferId ? transferById.get(entryTransferId) : undefined) ??
      (entryRideId ? transferByRideId.get(entryRideId) : undefined) ??
      null;
    const status = normalizeRideProviderReportStatus(entry.status) ?? 'settled';
    const entryId = clean(entry.reportEntryId ?? entry.providerEntryId) || providerRef;
    const gross = paiseOf(entry.grossPaise);
    const fee = paiseOf(entry.feePaise);
    const net =
      entry.netPaise !== undefined && entry.netPaise !== null
        ? paiseOf(entry.netPaise)
        : Math.max(0, gross - fee);
    if (transfer) {
      const row = createTransferRow(transfer);
      matchedTransferIds.add(clean(transfer.transferId));
      row.providerEntryIds.push(entryId);
      if (providerRef) row.providerReferences.push(providerRef);
      row.providerGrossPaise += gross;
      row.providerFeePaise += fee;
      row.providerNetPaise += net;
      row.providerStatuses.push(status);
      if (!row.providerReference && providerRef) row.providerReference = providerRef;
      if (clean(entry.utr)) row.utrs.push(clean(entry.utr));
      if (!row.rideId && clean(entry.rideId)) row.rideId = clean(entry.rideId);
      if (!row.riderId && clean(entry.riderId)) row.riderId = clean(entry.riderId);
      if (providerRef) rowByProviderReference.set(providerRef, row);
      if (clean(entry.utr)) rowByUtr.set(clean(entry.utr), row);
    } else {
      const row: ObligationRowInternal = {
        key: `provider:${entryId}`,
        rowType: 'provider_entry',
        ...(providerRef ? { providerReference: providerRef } : {}),
        providerReferences: providerRef ? [providerRef] : [],
        providerEntryIds: [entryId],
        ...(entryTransferId ? { transferId: entryTransferId } : {}),
        ...(entryRideId ? { rideId: entryRideId } : {}),
        ...(clean(entry.riderId) ? { riderId: clean(entry.riderId) } : {}),
        providerGrossPaise: gross,
        providerFeePaise: fee,
        providerNetPaise: net,
        providerStatuses: [status],
        utrs: clean(entry.utr) ? [clean(entry.utr)] : [],
        riderTransferPaise: 0,
        duesOffsetPaise: 0,
        platformSharePaise: 0,
        grossChargePaise: 0,
        commissionPaise: 0,
        platformFeeChargePaise: 0,
        netPayoutPaise: 0,
        payoutFeePaise: 0,
        ledgerSettlementPayoutPaise: 0,
        ledgerPayoutFeePaise: 0,
        bankCreditPaise: 0,
        bankReferences: [],
        transferStatus: undefined,
      };
      rows.push(row);
      if (providerRef) rowByProviderReference.set(providerRef, row);
      if (clean(entry.utr)) rowByUtr.set(clean(entry.utr), row);
      addDailyException(
        row.key,
        'UNKNOWN_PROVIDER_TRANSFER',
        'high',
        `Provider report entry ${providerRef} has no matching internal settlement transfer`,
        { expectedPaise: 0, actualPaise: net, key: entryId },
      );
    }
  }

  for (const transfer of transfers) {
    const transferId = clean(transfer.transferId);
    if (!transferId) continue;
    if (matchedTransferIds.has(transferId)) {
      createTransferRow(transfer);
      continue;
    }
    const row = createTransferRow(transfer);
    addDailyException(
      transferId,
      'MISSING_PROVIDER_REPORT_ROW',
      'high',
      `Internal ${clean(transfer.status)} settlement transfer ${transferId} has no matching provider report row for ${date}`,
      {
        expectedPaise: row.netPayoutPaise,
        actualPaise: 0,
        rideId: clean(transfer.rideId) || undefined,
        transferId,
        key: `${transferId}:missing_provider`,
      },
    );
  }

  // Ledger entries grouped by transfer id (referenceType settlement).
  const ledgerByTransfer = new Map<string, RideSettlementLedgerEntryLike[]>();
  for (const entry of ledgerEntries ?? []) {
    if (!entry) continue;
    if (entry.type !== 'settlement_payout' && entry.type !== 'payout_fee') continue;
    const referenceId = clean(entry.referenceId);
    if (!referenceId) continue;
    const list = ledgerByTransfer.get(referenceId) ?? [];
    list.push(entry);
    ledgerByTransfer.set(referenceId, list);
  }

  for (const transfer of transfers) {
    const transferId = clean(transfer.transferId);
    const row = rowByTransferId.get(transferId);
    if (!row) continue;
    const ledgerRows = ledgerByTransfer.get(transferId) ?? [];
    for (const entry of ledgerRows) {
      const amount = Math.abs(Number(entry.amountPaise) || 0);
      if (entry.type === 'settlement_payout') row.ledgerSettlementPayoutPaise += amount;
      else if (entry.type === 'payout_fee') row.ledgerPayoutFeePaise += amount;
    }
    if (row.providerStatuses.length > 0) {
      const expectedStatus = providerStatusForTransferStatus(transfer.status);
      const mismatch = row.providerStatuses.find((status) => status !== expectedStatus);
      if (mismatch) {
        addDailyException(
          row.key,
          'PROVIDER_TRANSFER_STATUS_MISMATCH',
          'high',
          `Provider status ${mismatch} does not match internal transfer status ${clean(transfer.status)}`,
          {
            expectedPaise: row.netPayoutPaise,
            actualPaise: row.providerNetPaise,
            rideId: clean(transfer.rideId) || undefined,
            transferId,
            key: `${transferId}:status`,
          },
        );
      }
      const expectedGross = resolveRideProviderTransferPaise(transfer as any);
      if (row.providerGrossPaise !== expectedGross) {
        addDailyException(
          row.key,
          'PROVIDER_AMOUNT_VARIANCE',
          'high',
          `Provider gross ${row.providerGrossPaise} does not match internal net payout ${expectedGross}`,
          {
            expectedPaise: expectedGross,
            actualPaise: row.providerGrossPaise,
            rideId: clean(transfer.rideId) || undefined,
            transferId,
            key: `${transferId}:amount`,
          },
        );
      }
    }
    // Missing immutable ride financial snapshot for a daily transfer.
    const rideId = clean(transfer.rideId);
    if (input.financialByRide !== undefined && rideId && !financialFor(rideId)) {
      addDailyException(
        row.key,
        'MISSING_RIDE_FINANCIAL',
        'medium',
        `No immutable ride financial snapshot found for settled transfer ride ${rideId}`,
        {
          expectedPaise: row.grossChargePaise,
          actualPaise: 0,
          rideId,
          transferId,
          key: `${transferId}:financial`,
        },
      );
    }
  }

  // P5.3 transfer-level exceptions (financial mismatch, ledger postings, stale held, etc).
  // Non-paid transfers (e.g. reversed rows on a later provider report date) keep
  // their original settlement ledger entries + reversal entries; only paid
  // transfers are checked for missing/unexpected payout ledger postings here.
  let transferExceptions: Array<RideSettlementExceptionShape & { rowKey?: string }> = [];
  if (input.financialByRide !== undefined || ledgerEntries !== undefined) {
    const paidTransferIds = new Set(
      transfers
        .filter((transfer) => clean(transfer.status).toLowerCase() === 'paid')
        .map((transfer) => clean(transfer.transferId)),
    );
    const ledgerForDerive =
      ledgerEntries !== undefined
        ? ledgerEntries.filter((entry) => paidTransferIds.has(clean(entry?.referenceId)))
        : undefined;
    transferExceptions = deriveRideSettlementExceptions({
      companyId,
      transfers,
      ...(input.financialByRide !== undefined ? { financialByRide: input.financialByRide } : {}),
      ...(ledgerForDerive !== undefined ? { ledgerEntries: ledgerForDerive } : {}),
      now,
    }).map((exception) => ({
      ...exception,
      date,
      ...(exception.transferId && rowByTransferId.has(String(exception.transferId))
        ? { rowKey: String(exception.transferId) }
        : {}),
    }));
  }

  // Bank credits matching by UTR/bank reference first, then provider reference.
  const usedBankCreditIds = new Set<string>();
  for (const credit of bankCredits) {
    const bankReference = clean(credit.bankReference);
    const providerReference = clean(credit.providerReference);
    const creditKey = credit.bankCreditId ? String(credit.bankCreditId) : bankReference;
    const row =
      (bankReference ? rowByUtr.get(bankReference) : undefined) ??
      (providerReference
        ? rowByProviderReference.get(providerReference) ??
          rowByTransferId.get(providerReference) ??
          rowByUtr.get(providerReference)
        : undefined) ??
      null;
    if (row) {
      row.bankCreditPaise += paiseOf(credit.amountPaise);
      if (bankReference) row.bankReferences.push(bankReference);
      usedBankCreditIds.add(creditKey);
    } else {
      const unmatchedKey = `bank:${creditKey}`;
      const row: ObligationRowInternal = {
        key: unmatchedKey,
        rowType: 'bank_credit',
        providerReferences: [],
        providerEntryIds: [],
        providerGrossPaise: 0,
        providerFeePaise: 0,
        providerNetPaise: 0,
        providerStatuses: [],
        utrs: [],
        riderTransferPaise: 0,
        duesOffsetPaise: 0,
        platformSharePaise: 0,
        grossChargePaise: 0,
        commissionPaise: 0,
        platformFeeChargePaise: 0,
        netPayoutPaise: 0,
        payoutFeePaise: 0,
        ledgerSettlementPayoutPaise: 0,
        ledgerPayoutFeePaise: 0,
        bankCreditPaise: paiseOf(credit.amountPaise),
        bankReferences: bankReference ? [bankReference] : [],
        transferStatus: undefined,
      };
      rows.push(row);
      usedBankCreditIds.add(creditKey);
      addDailyException(
        unmatchedKey,
        'UNMATCHED_BANK_CREDIT',
        'high',
        `Bank credit ${bankReference || creditKey} has no matching provider settlement row`,
        { expectedPaise: 0, actualPaise: paiseOf(credit.amountPaise), key: creditKey },
      );
    }
  }

  for (const row of rows) {
    if (row.providerStatuses.length === 0) continue;
    const allSettled = row.providerStatuses.every((status) => status === 'settled');
    const expectedBank = allSettled ? row.providerNetPaise : 0;
    if (allSettled && row.providerNetPaise > 0) {
      if (row.bankCreditPaise === 0) {
        addDailyException(
          row.key,
          'BANK_CREDIT_MISSING',
          'high',
          `No bank credit found for settled provider transfer ${row.providerReference ?? row.providerReferences[0] ?? row.transferId ?? row.key}`,
          {
            expectedPaise: row.providerNetPaise,
            actualPaise: 0,
            rideId: row.rideId,
            transferId: row.transferId,
            key: `${row.key}:bank_missing`,
          },
        );
      } else if (row.bankCreditPaise !== row.providerNetPaise) {
        addDailyException(
          row.key,
          'BANK_CREDIT_AMOUNT_MISMATCH',
          'high',
          `Bank credit ${row.bankCreditPaise} does not match provider net settlement ${row.providerNetPaise}`,
          {
            expectedPaise: row.providerNetPaise,
            actualPaise: row.bankCreditPaise,
            rideId: row.rideId,
            transferId: row.transferId,
            key: `${row.key}:bank_amount`,
          },
        );
      }
    } else if (!allSettled && row.bankCreditPaise > 0) {
      addDailyException(
        row.key,
        'BANK_CREDIT_UNEXPECTED',
        'medium',
        `Bank credit found for non-settled provider transfer (${row.providerStatuses.join(', ')})`,
        {
          expectedPaise: expectedBank,
          actualPaise: row.bankCreditPaise,
          rideId: row.rideId,
          transferId: row.transferId,
          key: `${row.key}:bank_unexpected`,
        },
      );
    }
  }

  // Merge exception lists deterministically (dedupe by exceptionId; high first).
  const exceptionById = new Map<string, RideSettlementExceptionShape & { rowKey?: string }>();
  for (const exception of [...dailyExceptions, ...transferExceptions]) {
    if (!exceptionById.has(exception.exceptionId)) exceptionById.set(exception.exceptionId, exception);
  }
  const exceptionsInternal = [...exceptionById.values()];
  for (const exception of exceptionsInternal) {
    if (!exception.date) exception.date = date;
  }
  exceptionsInternal.sort((a, b) => {
    const sev = severityRank(a.severity) - severityRank(b.severity);
    if (sev !== 0) return sev;
    const type = String(a.type).localeCompare(String(b.type));
    if (type !== 0) return type;
    return String(a.exceptionId).localeCompare(String(b.exceptionId));
  });

  // Totals directly from source rows so CSV row sums always match report totals.
  let providerGross = 0;
  let providerFee = 0;
  let providerNet = 0;
  let providerSettled = 0;
  let providerPending = 0;
  let providerFailed = 0;
  let providerReversed = 0;
  for (const entry of providerEntries) {
    const status = normalizeRideProviderReportStatus(entry.status) ?? 'settled';
    const gross = paiseOf(entry.grossPaise);
    const fee = paiseOf(entry.feePaise);
    const net =
      entry.netPaise !== undefined && entry.netPaise !== null
        ? paiseOf(entry.netPaise)
        : Math.max(0, gross - fee);
    providerGross += gross;
    providerFee += fee;
    providerNet += net;
    if (status === 'settled') providerSettled += 1;
    else if (status === 'pending') providerPending += 1;
    else if (status === 'failed') providerFailed += 1;
    else providerReversed += 1;
  }

  let transferPaidCount = 0;
  let transferReversedCount = 0;
  let transferGrossCharge = 0;
  let transferCommission = 0;
  let transferPlatformFee = 0;
  let transferRiderTransfer = 0;
  let transferDuesOffset = 0;
  let transferPlatformShare = 0;
  let transferNetPayout = 0;
  let transferPayoutFee = 0;
  for (const transfer of transfers) {
    const status = clean(transfer.status).toLowerCase();
    if (status === 'paid') transferPaidCount += 1;
    else if (status === 'reversed') transferReversedCount += 1;
    transferGrossCharge += paiseOf(transfer.grossChargePaise);
    transferCommission += paiseOf(transfer.commissionPaise);
    transferPlatformFee += paiseOf(transfer.platformFeeChargePaise);
    transferRiderTransfer += paiseOf(transfer.riderTransferPaise);
    transferDuesOffset += paiseOf(transfer.duesOffsetPaise);
    transferPlatformShare += paiseOf(transfer.platformSharePaise);
    transferNetPayout += resolveRideProviderTransferPaise(transfer as any);
    transferPayoutFee += paiseOf(transfer.payoutFeePaise);
  }

  let ledgerEntryCount = 0;
  let ledgerSettlementPayout = 0;
  let ledgerPayoutFee = 0;
  for (const entry of ledgerEntries ?? []) {
    if (!entry) continue;
    if (entry.type !== 'settlement_payout' && entry.type !== 'payout_fee') continue;
    ledgerEntryCount += 1;
    const amount = Math.abs(Number(entry.amountPaise) || 0);
    if (entry.type === 'settlement_payout') ledgerSettlementPayout += amount;
    else ledgerPayoutFee += amount;
  }

  let bankCreditCount = 0;
  let bankCreditTotal = 0;
  for (const credit of bankCredits) {
    bankCreditCount += 1;
    bankCreditTotal += paiseOf(credit.amountPaise);
  }

  const dailyRideIds = new Set(
    transfers.map((transfer) => clean(transfer.rideId)).filter(Boolean),
  );
  let financialRideCount = 0;
  let financialGrossCharge = 0;
  let financialCommission = 0;
  let financialPlatformFee = 0;
  let financialRiderShare = 0;
  const financialRows: Record<string, any>[] = [];
  if (input.financialByRide instanceof Map) {
    for (const [rideId, row] of input.financialByRide.entries()) {
      if (!row || (dailyRideIds.size > 0 && !dailyRideIds.has(clean(rideId)))) continue;
      financialRows.push(row);
    }
  } else if (input.financialByRide && typeof input.financialByRide === 'object') {
    for (const [rideId, row] of Object.entries(input.financialByRide)) {
      if (!row || (dailyRideIds.size > 0 && !dailyRideIds.has(clean(rideId)))) continue;
      financialRows.push(row);
    }
  }
  for (const row of financialRows) {
    financialRideCount += 1;
    financialGrossCharge += paiseOf(row.totalChargePaise);
    financialCommission += paiseOf(row.commissionPaise);
    financialPlatformFee += paiseOf(row.platformFeeChargePaise);
    financialRiderShare += paiseOf(row.riderFareNetPaise);
  }

  const variance = (
    code: string,
    label: string,
    expectedPaise: number,
    actualPaise: number,
    severity: 'low' | 'medium' | 'high',
  ): RideSettlementVarianceShape => ({
    code,
    label,
    expectedPaise,
    actualPaise,
    variancePaise: actualPaise - expectedPaise,
    severity,
  });
  const variances: RideSettlementVarianceShape[] = [
    variance(
      'PROVIDER_GROSS_VS_TRANSFER_NET',
      'Provider report gross vs internal transfer net payout',
      transferNetPayout,
      providerGross,
      'high',
    ),
    variance(
      'PROVIDER_NET_VS_BANK_CREDITS',
      'Provider report net settlement vs bank credits',
      providerNet,
      bankCreditTotal,
      'high',
    ),
    variance(
      'LEDGER_PAYOUT_VS_TRANSFERS',
      'Ledger settlement_payout debits vs internal net payouts',
      transferNetPayout,
      ledgerSettlementPayout,
      'high',
    ),
    variance(
      'LEDGER_FEE_VS_TRANSFERS',
      'Ledger payout_fee debits vs internal payout fees',
      transferPayoutFee,
      ledgerPayoutFee,
      'medium',
    ),
    variance(
      'FINANCIAL_GROSS_VS_TRANSFERS',
      'Ride financial gross charge vs transfers gross charge',
      transferGrossCharge,
      financialGrossCharge,
      'high',
    ),
    variance(
      'FINANCIAL_COMMISSION_VS_TRANSFERS',
      'Ride financial commission vs transfers commission',
      transferCommission,
      financialCommission,
      'medium',
    ),
    variance(
      'FINANCIAL_PLATFORM_FEE_VS_TRANSFERS',
      'Ride financial platform fee charge vs transfers platform fee',
      transferPlatformFee,
      financialPlatformFee,
      'medium',
    ),
    variance(
      'FINANCIAL_RIDER_SHARE_VS_TRANSFERS',
      'Ride financial rider share vs transfers rider transfer + dues offset',
      transferRiderTransfer + transferDuesOffset,
      financialRiderShare,
      'high',
    ),
  ];
  const unexplainedVariancePaise = variances.reduce(
    (sum, item) => sum + Math.abs(item.variancePaise),
    0,
  );

  const rowExceptionTypes = new Map<string, Set<string>>();
  for (const exception of exceptionsInternal) {
    const rowKey = (exception as any).rowKey as string | undefined;
    if (!rowKey) continue;
    const set = rowExceptionTypes.get(rowKey) ?? new Set<string>();
    set.add(String(exception.type));
    rowExceptionTypes.set(rowKey, set);
  }
  const outputRows: RideSettlementDailyRowShape[] = rows
    .map((row) => ({
      date,
      rowType: row.rowType,
      ...(row.providerReference ? { providerReference: row.providerReference } : {}),
      providerEntryIds: [...row.providerEntryIds],
      ...(row.transferId ? { transferId: row.transferId } : {}),
      ...(row.rideId ? { rideId: row.rideId } : {}),
      ...(row.riderId ? { riderId: row.riderId } : {}),
      providerGrossPaise: row.providerGrossPaise,
      providerFeePaise: row.providerFeePaise,
      providerNetPaise: row.providerNetPaise,
      riderTransferPaise: row.riderTransferPaise,
      duesOffsetPaise: row.duesOffsetPaise,
      platformSharePaise: row.platformSharePaise,
      grossChargePaise: row.grossChargePaise,
      commissionPaise: row.commissionPaise,
      platformFeeChargePaise: row.platformFeeChargePaise,
      netPayoutPaise: row.netPayoutPaise,
      payoutFeePaise: row.payoutFeePaise,
      ledgerSettlementPayoutPaise: row.ledgerSettlementPayoutPaise,
      ledgerPayoutFeePaise: row.ledgerPayoutFeePaise,
      bankCreditPaise: row.bankCreditPaise,
      ...(row.bankReferences.length ? { bankReference: row.bankReferences.join(';') } : {}),
      ...(row.providerStatuses.length ? { providerStatus: row.providerStatuses.join(';') } : {}),
      ...(row.transferStatus ? { transferStatus: row.transferStatus } : {}),
      exceptionTypes: [...(rowExceptionTypes.get(row.key) ?? new Set<string>())].sort(),
    }))
    .sort((a, b) => {
      const left = a.transferId ?? a.providerReference ?? a.bankReference ?? '';
      const right = b.transferId ?? b.providerReference ?? b.bankReference ?? '';
      const cmp = left.localeCompare(right);
      if (cmp !== 0) return cmp;
      return a.rowType.localeCompare(b.rowType);
    });

  const exceptions: RideSettlementExceptionShape[] = exceptionsInternal.map((exception) => {
    const copy: any = { ...exception };
    delete copy.rowKey;
    return copy as RideSettlementExceptionShape;
  });

  return {
    date,
    currency: 'INR',
    generatedAt: now.toISOString(),
    providerReport: {
      rowCount: providerEntries.length,
      settledCount: providerSettled,
      pendingCount: providerPending,
      failedCount: providerFailed,
      reversedCount: providerReversed,
      grossPaise: providerGross,
      feePaise: providerFee,
      netPaise: providerNet,
    },
    rideFinancials: {
      rideCount: financialRideCount,
      grossChargePaise: financialGrossCharge,
      commissionPaise: financialCommission,
      platformFeeChargePaise: financialPlatformFee,
      riderSharePaise: financialRiderShare,
    },
    transfers: {
      count: transfers.length,
      paidCount: transferPaidCount,
      reversedCount: transferReversedCount,
      grossChargePaise: transferGrossCharge,
      commissionPaise: transferCommission,
      platformFeeChargePaise: transferPlatformFee,
      riderTransferPaise: transferRiderTransfer,
      duesOffsetPaise: transferDuesOffset,
      platformSharePaise: transferPlatformShare,
      netPayoutPaise: transferNetPayout,
      payoutFeePaise: transferPayoutFee,
    },
    ledger: {
      entryCount: ledgerEntryCount,
      settlementPayoutPaise: ledgerSettlementPayout,
      payoutFeePaise: ledgerPayoutFee,
      totalPayoutDebitsPaise: ledgerSettlementPayout + ledgerPayoutFee,
    },
    bankCredits: {
      count: bankCreditCount,
      totalPaise: bankCreditTotal,
    },
    variances,
    rows: outputRows,
    exceptions,
    exceptionCount: exceptions.length,
    unexplainedVariancePaise,
    matched: exceptions.length === 0 && unexplainedVariancePaise === 0,
  };
}

export function mergeRideSettlementDailyExceptionQueue(
  reports: Array<{ exceptions?: RideSettlementExceptionShape[] }>,
): RideSettlementExceptionShape[] {
  const byId = new Map<string, RideSettlementExceptionShape>();
  for (const report of reports) {
    for (const exception of report?.exceptions ?? []) {
      if (!exception?.exceptionId) continue;
      if (!byId.has(exception.exceptionId)) byId.set(exception.exceptionId, exception);
    }
  }
  return [...byId.values()].sort((a, b) => {
    const sev = severityRank(a.severity) - severityRank(b.severity);
    if (sev !== 0) return sev;
    const date = String(a.date ?? '').localeCompare(String(b.date ?? ''));
    if (date !== 0) return date;
    const type = String(a.type).localeCompare(String(b.type));
    if (type !== 0) return type;
    return String(a.exceptionId).localeCompare(String(b.exceptionId));
  });
}

function csvCell(value: unknown): string {
  const text = value === undefined || value === null ? '' : String(value);
  if (/[",\r\n]/.test(text)) return `"${text.replace(/"/g, '""')}"`;
  return text;
}

export function buildRideSettlementDailyCsv(
  report: RideSettlementDailyReconciliationShape,
): RideSettlementDailyCsvShape {
  if (!report || typeof report !== 'object') {
    throw invalid('daily reconciliation report is required', 'INVALID_INPUT');
  }
  const header = [...RIDE_SETTLEMENT_DAILY_CSV_COLUMNS];
  const lines = [header.join(',')];
  let providerGross = 0;
  let providerFee = 0;
  let providerNet = 0;
  let riderTransferSum = 0;
  let netPayoutSum = 0;
  let payoutFeeSum = 0;
  let ledgerPayoutSum = 0;
  let ledgerFeeSum = 0;
  let bankCreditSum = 0;
  for (const row of report.rows ?? []) {
    const values: Array<unknown> = [
      row.date,
      row.rowType,
      row.providerReference ?? '',
      (row.providerEntryIds ?? []).join(';'),
      row.transferId ?? '',
      row.rideId ?? '',
      row.riderId ?? '',
      row.providerGrossPaise,
      row.providerFeePaise,
      row.providerNetPaise,
      row.riderTransferPaise,
      row.duesOffsetPaise,
      row.platformSharePaise,
      row.grossChargePaise,
      row.commissionPaise,
      row.platformFeeChargePaise,
      row.netPayoutPaise,
      row.payoutFeePaise,
      row.ledgerSettlementPayoutPaise,
      row.ledgerPayoutFeePaise,
      row.bankCreditPaise,
      row.bankReference ?? '',
      row.providerStatus ?? '',
      row.transferStatus ?? '',
      (row.exceptionTypes ?? []).join(';'),
    ];
    lines.push(values.map(csvCell).join(','));
    providerGross += paiseOf(row.providerGrossPaise);
    providerFee += paiseOf(row.providerFeePaise);
    providerNet += paiseOf(row.providerNetPaise);
    riderTransferSum += paiseOf(row.riderTransferPaise);
    netPayoutSum += paiseOf(row.netPayoutPaise);
    payoutFeeSum += paiseOf(row.payoutFeePaise);
    ledgerPayoutSum += paiseOf(row.ledgerSettlementPayoutPaise);
    ledgerFeeSum += paiseOf(row.ledgerPayoutFeePaise);
    bankCreditSum += paiseOf(row.bankCreditPaise);
  }
  return {
    filename: `rides-settlement-reconciliation-${report.date}.csv`,
    contentType: 'text/csv; charset=utf-8',
    date: report.date,
    rowCount: (report.rows ?? []).length,
    csv: `${lines.join('\r\n')}\r\n`,
    totals: {
      providerGrossPaise: providerGross,
      providerFeePaise: providerFee,
      providerNetPaise: providerNet,
      riderTransferPaise: riderTransferSum,
      netPayoutPaise: netPayoutSum,
      payoutFeePaise: payoutFeeSum,
      ledgerSettlementPayoutPaise: ledgerPayoutSum,
      ledgerPayoutFeePaise: ledgerFeeSum,
      bankCreditPaise: bankCreditSum,
    },
  };
}
