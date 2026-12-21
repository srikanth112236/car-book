import { buildRideCompletionLedgerPostings } from './mobility-ledger.rules';

/**
 * Local Rides provider payment vs ride financial vs ledger reconciliation
 * rules (Phase 4.6).
 *
 * Pure, read-only comparison used by the sandbox integration checks and the
 * reconciliation job/CLI. For every ride it answers:
 *  - did the provider (or confirmed cash collection) settle the exact locked
 *    fare recorded on the immutable `ride_financials` snapshot?
 *  - does the ride/payment/intent state agree on mode, paid status and
 *    provider reference?
 *  - do the completion ledger postings (`ride_fare`, `commission`,
 *    `cash_collected`) match the financial snapshot exactly once with the
 *    expected net?
 *
 * Refund/reversal entries (`type: 'reversal'`) are reported separately and do
 * not mutate the expected completion net: a paid ride must still have exactly
 * one completion posting per expected type even after a refund reversal.
 */

export const RIDE_PAYMENT_RECONCILIATION_AUDIT_ACTION = 'rides.payment.reconciliation_completed';

export const RIDE_PAYMENT_RECONCILIATION_SETTLED_STATUSES = [
  'paid',
  'partially_refunded',
  'refunded',
] as const;

const COMPLETION_LEDGER_TYPES = new Set(['ride_fare', 'commission', 'cash_collected']);

export type RidePaymentReconciliationReason =
  | 'PAYMENT_PAID_WITHOUT_FINANCIAL'
  | 'FINANCIAL_INVALID'
  | 'MODE_MISMATCH'
  | 'PROVIDER_AMOUNT_MISSING'
  | 'PROVIDER_AMOUNT_VS_LOCKED_MISMATCH'
  | 'PROVIDER_AMOUNT_VS_FINANCIAL_MISMATCH'
  | 'MISSING_PROVIDER_REFERENCE'
  | 'MISSING_LEDGER_ENTRIES'
  | 'DUPLICATE_LEDGER_ENTRIES'
  | 'LEDGER_NET_MISMATCH'
  | 'LEDGER_WITHOUT_FINANCIAL'
  | 'INTENT_STATUS_MISMATCH';

export interface RidePaymentReconciliationInput {
  ride: Record<string, any> | null | undefined;
  financial?: Record<string, any> | null;
  intents?: Record<string, any>[] | null;
  ledgerEntries?: Record<string, any>[] | null;
}

export interface RidePaymentReconciliationRow {
  companyId: string;
  rideId: string;
  rideStatus: string;
  mode: string | null;
  paymentStatus: string;
  financialStatus: string | null;
  providerOrderId: string | null;
  providerPaymentId: string | null;
  providerStatus: string | null;
  providerAmountPaise: number;
  lockedChargePaise: number;
  financialTotalChargePaise: number | null;
  expectedLedgerNetPaise: number | null;
  completionLedgerNetPaise: number;
  reversalEntryCount: number;
  ledgerEntryCount: number;
  completionEntryTypes: string[];
  driftProviderVsLockedPaise: number;
  driftProviderVsFinancialPaise: number | null;
  driftLedgerVsExpectedPaise: number | null;
  mismatchReasons: RidePaymentReconciliationReason[];
  matches: boolean;
}

export interface RidePaymentReconciliationReport {
  generatedAt: string;
  companyId?: string;
  checkedRides: number;
  matchedCount: number;
  driftCount: number;
  totalDriftProviderVsLockedPaise: number;
  totalDriftProviderVsFinancialPaise: number;
  totalDriftLedgerVsExpectedPaise: number;
  matches: boolean;
  driftRides: RidePaymentReconciliationRow[];
  rides?: RidePaymentReconciliationRow[];
}

function clean(value: unknown): string {
  return String(value ?? '').trim();
}

function intOrNull(value: unknown): number | null {
  if (value === undefined || value === null || value === '') return null;
  const num = Number(value);
  return Number.isSafeInteger(num) ? num : null;
}

function intOrZero(value: unknown): number {
  return intOrNull(value) ?? 0;
}

function resolveRideMode(ride: Record<string, any>, financial: Record<string, any> | null): string | null {
  const raw = clean(financial?.paymentMode ?? ride?.paymentMode ?? ride?.payment?.mode).toLowerCase();
  return raw || null;
}

function resolveLockedChargePaise(ride: Record<string, any>, financial: Record<string, any> | null): number {
  const financialTotal = intOrNull(financial?.totalChargePaise);
  if (financialTotal !== null) return financialTotal;
  const fareTotal = intOrNull(ride?.fareSnapshot?.totalChargePaise);
  if (fareTotal !== null) return fareTotal;
  return intOrZero(ride?.amountDuePaise);
}

/**
 * Build one reconciliation row. Pure and never throws on malformed snapshots;
 * malformed financial snapshots are surfaced as a `FINANCIAL_INVALID` reason.
 */
export function buildRidePaymentReconciliationRow(
  input: RidePaymentReconciliationInput,
): RidePaymentReconciliationRow {
  const ride = input?.ride ?? {};
  const financial = input?.financial ?? null;
  const intents = Array.isArray(input?.intents) ? input!.intents! : [];
  const ledgerEntries = Array.isArray(input?.ledgerEntries) ? input!.ledgerEntries! : [];
  const companyId = clean(ride?.companyId);
  const rideId = clean(ride?.rideId);
  const mode = resolveRideMode(ride, financial);
  const paymentStatus = clean(
    financial?.paymentStatus ?? ride?.paymentStatus ?? ride?.payment?.status ?? 'pending',
  ).toLowerCase();
  const financialStatus = financial ? clean(financial?.paymentStatus).toLowerCase() || null : null;
  const providerStatus = clean(ride?.payment?.status).toLowerCase() || null;
  const matchingIntent =
    intents.find(
      (intent) =>
        clean(intent?.companyId) === companyId &&
        clean(intent?.rideId) === rideId &&
        (!mode || clean(intent?.mode).toLowerCase() === mode),
    ) ??
    intents.find((intent) => clean(intent?.rideId) === rideId) ??
    null;
  const providerOrderId =
    clean(ride?.payment?.providerOrderId) ||
    clean(ride?.payment?.order?.providerOrderId) ||
    clean(matchingIntent?.providerOrderId) ||
    null;
  const providerPaymentId =
    clean(ride?.payment?.providerPaymentId) ||
    clean(ride?.payment?.paymentReference) ||
    clean(financial?.paymentReference) ||
    clean(matchingIntent?.providerPaymentId) ||
    null;
  const providerAmountPaise = intOrZero(
    ride?.payment?.amountPaidPaise ?? ride?.amountPaidPaise ?? financial?.amountPaidPaise,
  );
  const lockedChargePaise = resolveLockedChargePaise(ride, financial);
  const financialTotalChargePaise = financial ? intOrNull(financial?.totalChargePaise) : null;

  const completionEntries = ledgerEntries.filter((entry) =>
    COMPLETION_LEDGER_TYPES.has(clean(entry?.type)),
  );
  const reversalEntries = ledgerEntries.filter((entry) => clean(entry?.type) === 'reversal');
  const completionEntryTypes = completionEntries.map((entry) => clean(entry?.type));
  const completionLedgerNetPaise = completionEntries.reduce(
    (sum, entry) => sum + intOrZero(entry?.amountPaise),
    0,
  );

  let expectedLedgerNetPaise: number | null = null;
  let expectedPostings: ReturnType<typeof buildRideCompletionLedgerPostings> | null = null;
  let financialInvalid = false;
  if (financial) {
    try {
      expectedPostings = buildRideCompletionLedgerPostings(financial);
      expectedLedgerNetPaise = expectedPostings.reduce((sum, posting) => sum + intOrZero(posting.amountPaise), 0);
    } catch {
      financialInvalid = true;
    }
  }

  const reasons: RidePaymentReconciliationReason[] = [];
  const settled = (RIDE_PAYMENT_RECONCILIATION_SETTLED_STATUSES as readonly string[]).includes(paymentStatus);
  const hasCompletionEntries = completionEntries.length > 0;

  if (settled) {
    if (!financial) reasons.push('PAYMENT_PAID_WITHOUT_FINANCIAL');
    if (financialInvalid) reasons.push('FINANCIAL_INVALID');
    if (financial && mode && clean(financial?.paymentMode).toLowerCase() !== mode) {
      reasons.push('MODE_MISMATCH');
    }
    if (providerAmountPaise <= 0) {
      reasons.push('PROVIDER_AMOUNT_MISSING');
    } else if (providerAmountPaise !== lockedChargePaise) {
      reasons.push('PROVIDER_AMOUNT_VS_LOCKED_MISMATCH');
    }
    if (financial && providerAmountPaise !== financialTotalChargePaise) {
      reasons.push('PROVIDER_AMOUNT_VS_FINANCIAL_MISMATCH');
    }
    if ((mode === 'online' || mode === 'company_qr') && !providerPaymentId) {
      reasons.push('MISSING_PROVIDER_REFERENCE');
    }
    if (financial && expectedPostings) {
      const expectedCountByType = new Map<string, number>();
      for (const posting of expectedPostings) {
        expectedCountByType.set(posting.type, (expectedCountByType.get(posting.type) ?? 0) + 1);
      }
      const actualCountByType = new Map<string, number>();
      for (const entry of completionEntries) {
        const type = clean(entry?.type);
        actualCountByType.set(type, (actualCountByType.get(type) ?? 0) + 1);
      }
      let missing = false;
      let duplicate = false;
      for (const [type, expectedCount] of expectedCountByType.entries()) {
        const actual = actualCountByType.get(type) ?? 0;
        if (actual < expectedCount) missing = true;
        if (actual > expectedCount) duplicate = true;
      }
      for (const type of actualCountByType.keys()) {
        if (!expectedCountByType.has(type)) duplicate = true;
      }
      if (missing) reasons.push('MISSING_LEDGER_ENTRIES');
      if (duplicate) reasons.push('DUPLICATE_LEDGER_ENTRIES');
      if (expectedLedgerNetPaise !== null && completionLedgerNetPaise !== expectedLedgerNetPaise) {
        reasons.push('LEDGER_NET_MISMATCH');
      }
    }
    if (
      matchingIntent &&
      clean(matchingIntent.status).toLowerCase() !== paymentStatus &&
      !(paymentStatus === 'partially_refunded' && clean(matchingIntent.status).toLowerCase() === 'refunded')
    ) {
      reasons.push('INTENT_STATUS_MISMATCH');
    }
  } else if (hasCompletionEntries) {
    reasons.push('LEDGER_WITHOUT_FINANCIAL');
  }

  const driftProviderVsLockedPaise = providerAmountPaise - lockedChargePaise;
  const driftProviderVsFinancialPaise =
    financialTotalChargePaise === null ? null : providerAmountPaise - financialTotalChargePaise;
  const driftLedgerVsExpectedPaise =
    expectedLedgerNetPaise === null ? null : completionLedgerNetPaise - expectedLedgerNetPaise;

  return {
    companyId,
    rideId,
    rideStatus: clean(ride?.status),
    mode,
    paymentStatus,
    financialStatus,
    providerOrderId,
    providerPaymentId,
    providerStatus,
    providerAmountPaise,
    lockedChargePaise,
    financialTotalChargePaise,
    expectedLedgerNetPaise,
    completionLedgerNetPaise,
    reversalEntryCount: reversalEntries.length,
    ledgerEntryCount: ledgerEntries.length,
    completionEntryTypes,
    driftProviderVsLockedPaise,
    driftProviderVsFinancialPaise,
    driftLedgerVsExpectedPaise,
    mismatchReasons: reasons,
    matches: reasons.length === 0,
  };
}

export function buildRidePaymentReconciliationReport(
  rows: RidePaymentReconciliationRow[],
  options: { companyId?: string; now?: Date; includeMatched?: boolean } = {},
): RidePaymentReconciliationReport {
  const now = options?.now instanceof Date && Number.isFinite(options.now.getTime()) ? options.now : new Date();
  const companyId = clean(options?.companyId) || undefined;
  const sorted = [...rows].sort((a, b) => {
    if (a.matches !== b.matches) return a.matches ? 1 : -1;
    return a.companyId.localeCompare(b.companyId) || a.rideId.localeCompare(b.rideId);
  });
  const driftRides = sorted.filter((row) => !row.matches);
  const matchedCount = sorted.length - driftRides.length;
  return {
    generatedAt: now.toISOString(),
    ...(companyId ? { companyId } : {}),
    checkedRides: sorted.length,
    matchedCount,
    driftCount: driftRides.length,
    totalDriftProviderVsLockedPaise: driftRides.reduce(
      (sum, row) => sum + row.driftProviderVsLockedPaise,
      0,
    ),
    totalDriftProviderVsFinancialPaise: driftRides.reduce(
      (sum, row) => sum + (row.driftProviderVsFinancialPaise ?? 0),
      0,
    ),
    totalDriftLedgerVsExpectedPaise: driftRides.reduce(
      (sum, row) => sum + (row.driftLedgerVsExpectedPaise ?? 0),
      0,
    ),
    matches: driftRides.length === 0,
    driftRides,
    ...(options?.includeMatched === true ? { rides: sorted } : {}),
  };
}
