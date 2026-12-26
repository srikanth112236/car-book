import { BadRequestException } from '@nestjs/common';
import { createHash } from 'crypto';
import { RIDE_LEDGER_ENTRY_TYPES, type RideLedgerEntryType } from '../contracts/ride-domain';

/**
 * Pure Local Rides mobility ledger rules (Phase 3.2).
 *
 * Sign convention (ADR-0005): positive amountPaise = credit / platform owes
 * rider (payable); negative = debit / rider dues. Entry types keep the locked
 * `RIDE_LEDGER_ENTRY_TYPES` vocabulary and additionally accept the roadmap
 * aliases/memo types `platform_fee`, `cash_dues`, `settlement` and
 * `pass_fee_waiver` (zero-amount memo allowed).
 */

export const RIDE_MOBILITY_LEDGER_TYPES = [
  ...RIDE_LEDGER_ENTRY_TYPES,
  'platform_fee',
  'cash_dues',
  'settlement',
  'pass_fee_waiver',
  'advance_disbursement',
  'advance_repayment',
  'tax',
] as const;
export type RideMobilityLedgerEntryType = (typeof RIDE_MOBILITY_LEDGER_TYPES)[number];

export const RIDE_LEDGER_MEMO_TYPES = ['pass_fee_waiver'] as const;
export const RIDE_LEDGER_REFERENCE_TYPES = {
  ride: 'ride',
  payout: 'payout',
  adjustment: 'adjustment',
  reversal: 'reversal',
  pass: 'pass',
  settlement: 'settlement',
  advance: 'advance',
} as const;
export const RIDE_LEDGER_ENTRY_ID_PREFIX = 'mle_';
export const RIDE_LEDGER_MAX_REFERENCE_LENGTH = 120;
export const RIDE_LEDGER_MAX_DESCRIPTION_LENGTH = 500;

export interface RideLedgerBalanceSnapshot {
  payablePaise: number;
  duesPaise: number;
  signedBalancePaise: number;
}

function invalid(message: string): BadRequestException {
  return new BadRequestException({ code: 'RIDE_LEDGER_INVALID_ENTRY', message });
}

function cleanText(value: unknown, label: string, maxLength = RIDE_LEDGER_MAX_REFERENCE_LENGTH): string {
  const text = typeof value === 'string' ? value.trim() : '';
  if (!text) throw invalid(`${label} is required`);
  if (text.length > maxLength) throw invalid(`${label} must be ${maxLength} characters or fewer`);
  return text;
}

export function isKnownMobilityLedgerType(value: unknown): value is RideMobilityLedgerEntryType {
  return typeof value === 'string' && (RIDE_MOBILITY_LEDGER_TYPES as readonly string[]).includes(value);
}

export function normalizeMobilityLedgerType(value: unknown): RideMobilityLedgerEntryType {
  const type = String(value ?? '').trim();
  if (!isKnownMobilityLedgerType(type)) {
    throw invalid(`type must be one of ${RIDE_MOBILITY_LEDGER_TYPES.join(', ')}`);
  }
  return type;
}

export function isMemoLedgerType(type: unknown): boolean {
  return (RIDE_LEDGER_MEMO_TYPES as readonly string[]).includes(String(type ?? ''));
}

/** Signed integer paise; non-zero unless a memo entry (e.g. pass_fee_waiver). */
export function validateMobilityLedgerAmountPaise(
  amountPaise: unknown,
  type?: RideMobilityLedgerEntryType | string,
): number {
  const value = Number(amountPaise);
  if (!Number.isSafeInteger(value)) {
    throw invalid('amountPaise must be a safe integer paise amount');
  }
  if (value === 0 && !isMemoLedgerType(type) && type !== 'reversal') {
    throw invalid('amountPaise must be non-zero (zero is only allowed for memo entry types)');
  }
  return value === 0 ? 0 : value;
}

export function ledgerDirectionForAmount(amountPaise: number): 'credit' | 'debit' | 'memo' {
  if (amountPaise > 0) return 'credit';
  if (amountPaise < 0) return 'debit';
  return 'memo';
}

export function normalizeLedgerReference(value: unknown, label: string): string {
  return cleanText(value, label, RIDE_LEDGER_MAX_REFERENCE_LENGTH);
}

export function normalizeLedgerDescription(value: unknown): string | undefined {
  if (value === undefined || value === null) return undefined;
  const text = String(value).trim();
  if (!text) return undefined;
  if (text.length > RIDE_LEDGER_MAX_DESCRIPTION_LENGTH) {
    throw invalid(`description must be ${RIDE_LEDGER_MAX_DESCRIPTION_LENGTH} characters or fewer`);
  }
  return text;
}

export function normalizeLedgerDate(value: unknown, label: string, fallback: Date): Date {
  if (value === undefined || value === null || value === '') return fallback;
  const date = value instanceof Date ? value : new Date(String(value));
  if (!Number.isFinite(date.getTime())) throw invalid(`${label} must be a valid date`);
  return date;
}

/** Deterministic entry id from the unique idempotency key (mirrors delivery ledger). */
export function computeMobilityLedgerEntryId(input: {
  companyId: string;
  riderId: string;
  referenceType: string;
  referenceId: string;
  type: string;
}): string {
  const digest = createHash('sha256')
    .update(
      `${input.companyId}|${input.riderId}|${input.referenceType}|${input.referenceId}|${input.type}`,
    )
    .digest('hex')
    .slice(0, 24);
  return `${RIDE_LEDGER_ENTRY_ID_PREFIX}${digest}`;
}

export interface NormalizedMobilityLedgerEntryInput {
  companyId: string;
  riderId: string;
  type: RideMobilityLedgerEntryType;
  amountPaise: number;
  referenceType: string;
  referenceId: string;
  rideId?: string;
  description?: string;
  occurredAt: Date;
  createdBy?: string;
  reversalOfEntryId?: string;
  metadata: Record<string, any>;
}

export function normalizeMobilityLedgerEntryInput(
  input: Record<string, any>,
  options: { now?: Date } = {},
): NormalizedMobilityLedgerEntryInput {
  if (!input || typeof input !== 'object') throw invalid('ledger entry input is required');
  const companyId = cleanText(input.companyId, 'companyId');
  const riderId = cleanText(input.riderId, 'riderId');
  const type = normalizeMobilityLedgerType(input.type);
  const amountPaise = validateMobilityLedgerAmountPaise(input.amountPaise, type);
  const referenceType = normalizeLedgerReference(input.referenceType, 'referenceType');
  const referenceId = normalizeLedgerReference(input.referenceId, 'referenceId');
  const rideId =
    input.rideId !== undefined && input.rideId !== null && String(input.rideId).trim()
      ? cleanText(input.rideId, 'rideId')
      : undefined;
  const description = normalizeLedgerDescription(input.description);
  const now = options.now instanceof Date && Number.isFinite(options.now.getTime()) ? options.now : new Date();
  const occurredAt = normalizeLedgerDate(input.occurredAt, 'occurredAt', now);
  const createdBy =
    input.createdBy !== undefined && input.createdBy !== null && String(input.createdBy).trim()
      ? cleanText(input.createdBy, 'createdBy')
      : undefined;
  const reversalOfEntryId =
    input.reversalOfEntryId !== undefined && input.reversalOfEntryId !== null && String(input.reversalOfEntryId).trim()
      ? cleanText(input.reversalOfEntryId, 'reversalOfEntryId')
      : undefined;
  if (type === 'reversal' && !reversalOfEntryId) {
    throw invalid('reversal entries require reversalOfEntryId');
  }
  const metadata =
    input.metadata && typeof input.metadata === 'object' && !Array.isArray(input.metadata)
      ? { ...input.metadata }
      : {};
  return {
    companyId,
    riderId,
    type,
    amountPaise,
    referenceType,
    referenceId,
    ...(rideId ? { rideId } : {}),
    ...(description ? { description } : {}),
    occurredAt,
    ...(createdBy ? { createdBy } : {}),
    ...(reversalOfEntryId ? { reversalOfEntryId } : {}),
    metadata,
  };
}

export function validateLedgerBalanceSnapshot(snapshot: Partial<RideLedgerBalanceSnapshot>): RideLedgerBalanceSnapshot {
  const payablePaise = Number(snapshot.payablePaise ?? 0);
  const duesPaise = Number(snapshot.duesPaise ?? 0);
  if (!Number.isSafeInteger(payablePaise) || payablePaise < 0) {
    throw invalid('payablePaise must be a non-negative integer paise amount');
  }
  if (!Number.isSafeInteger(duesPaise) || duesPaise < 0) {
    throw invalid('duesPaise must be a non-negative integer paise amount');
  }
  return {
    payablePaise,
    duesPaise,
    signedBalancePaise: payablePaise - duesPaise,
  };
}

/**
 * Apply a signed ledger delta to materialized payable/dues buckets with
 * automatic offset: credits first clear dues then add payable; debits first
 * consume payable then add dues. payable and dues are never both positive.
 */
export function applyLedgerDeltaToBalances(
  current: Partial<RideLedgerBalanceSnapshot> | null | undefined,
  amountPaise: number,
): RideLedgerBalanceSnapshot {
  const before = validateLedgerBalanceSnapshot(current ?? {});
  if (!Number.isSafeInteger(Number(amountPaise))) {
    throw invalid('amountPaise must be a safe integer paise amount');
  }
  const signedAfter = before.signedBalancePaise + Number(amountPaise);
  if (!Number.isSafeInteger(signedAfter)) {
    throw invalid('balance overflow');
  }
  return {
    payablePaise: signedAfter > 0 ? signedAfter : 0,
    duesPaise: signedAfter < 0 ? -signedAfter : 0,
    signedBalancePaise: signedAfter,
  };
}

export interface RideLedgerTotals {
  entryCount: number;
  totalCreditsPaise: number;
  totalDebitsPaise: number;
  netSignedPaise: number;
  payablePaise: number;
  duesPaise: number;
}

export function summarizeLedgerEntries(entries: Array<{ amountPaise?: number | null }>): RideLedgerTotals {
  let credits = 0;
  let debits = 0;
  for (const entry of entries ?? []) {
    const amount = Number(entry?.amountPaise ?? 0);
    if (!Number.isSafeInteger(amount)) throw invalid('ledger entry amountPaise must be a safe integer');
    if (amount > 0) credits += amount;
    else if (amount < 0) debits += -amount;
  }
  const netSignedPaise = credits - debits;
  return {
    entryCount: (entries ?? []).length,
    totalCreditsPaise: credits,
    totalDebitsPaise: debits,
    netSignedPaise,
    payablePaise: netSignedPaise > 0 ? netSignedPaise : 0,
    duesPaise: netSignedPaise < 0 ? -netSignedPaise : 0,
  };
}

export interface RideCompletionLedgerPosting {
  type: RideMobilityLedgerEntryType;
  amountPaise: number;
  referenceType: string;
  referenceId: string;
  rideId: string;
  description: string;
}

/**
 * Locked ADR-0005 completion postings from an immutable financial snapshot:
 * - online / company_qr: credit ride_fare (F = commission base) and debit
 *   commission (-C) -> payable F - C;
 * - cash: also debit cash_collected (-T total customer charge collected in
 *   cash) -> signed balance -(C + platform fee + tax + pass-through) = dues.
 * Zero-amount postings are omitted.
 */
export function buildRideCompletionLedgerPostings(financial: Record<string, any>): RideCompletionLedgerPosting[] {
  if (!financial || typeof financial !== 'object') throw invalid('financial snapshot is required');
  const rideId = cleanText(financial.rideId, 'financial.rideId');
  const fareBase = Number(financial.commissionBasePaise ?? financial.fareSubtotalPaise);
  const commission = Number(financial.commissionPaise);
  const totalCharge = Number(financial.totalChargePaise);
  const mode = String(financial.paymentMode ?? '').trim().toLowerCase();
  if (!Number.isSafeInteger(fareBase) || fareBase < 0) throw invalid('financial.commissionBasePaise is invalid');
  if (!Number.isSafeInteger(commission) || commission < 0) throw invalid('financial.commissionPaise is invalid');
  if (!Number.isSafeInteger(totalCharge) || totalCharge < 0) throw invalid('financial.totalChargePaise is invalid');
  const postings: RideCompletionLedgerPosting[] = [];
  const bookingPaymentMode = String(financial.bookingPaymentMode ?? '').trim().toLowerCase();
  if (
    (bookingPaymentMode === 'split_70_30' || bookingPaymentMode === 'online_100') &&
    mode !== 'cash'
  ) {
    // Split-aware completion postings (same `ride` referenceType + deterministic
    // entry ids as legacy postings, so webhook/retry replays can never
    // double-credit the pilot wallet). The company retains commission,
    // platform fee and tax out of its online share; only the excess is credited
    // to the pilot's Kwiqdo Wallet:
    //  - split_70_30: ride_fare +companyCollect, debits commission/platform_fee/tax
    //  - online_100:  ride_fare +totalCharge, debits commission/platform_fee/tax
    // Debits are capped by the credited amount so the net can never go negative.
    const platformFeeRaw = Number(financial.platformFeeChargePaise);
    const platformFeeChargePaise =
      Number.isSafeInteger(platformFeeRaw) && platformFeeRaw >= 0 ? platformFeeRaw : 0;
    const taxRaw = Number(financial.taxPaise);
    const taxPaise = Number.isSafeInteger(taxRaw) && taxRaw >= 0 ? taxRaw : 0;
    const referenceType = RIDE_LEDGER_REFERENCE_TYPES.ride;
    let creditPaise: number;
    let creditDescription: string;
    if (bookingPaymentMode === 'online_100') {
      creditPaise = totalCharge;
      creditDescription = 'Ride fare credited to Kwiqdo Wallet (100% online)';
    } else {
      const companyCollectRaw = Number(financial.companyCollectPaise);
      creditPaise =
        Number.isSafeInteger(companyCollectRaw) && companyCollectRaw >= 0
          ? Math.min(totalCharge, companyCollectRaw)
          : Math.min(totalCharge, commission + platformFeeChargePaise + taxPaise);
      creditDescription = 'Company online share credited to Kwiqdo Wallet (70/30 split)';
    }
    if (creditPaise > 0) {
      postings.push({
        type: 'ride_fare',
        amountPaise: creditPaise,
        referenceType,
        referenceId: rideId,
        rideId,
        description: creditDescription,
      });
    }
    let remaining = creditPaise;
    const pushDebit = (
      type: 'commission' | 'platform_fee' | 'tax',
      amountPaise: number,
      description: string,
    ) => {
      const debit = Math.min(Math.max(0, amountPaise), remaining);
      if (debit <= 0) return;
      remaining -= debit;
      postings.push({
        type,
        amountPaise: -debit,
        referenceType,
        referenceId: rideId,
        rideId,
        description,
      });
    };
    pushDebit('commission', commission, 'Ride commission debit');
    pushDebit(
      'platform_fee',
      platformFeeChargePaise,
      'Platform fee debit (covered by company share)',
    );
    pushDebit('tax', taxPaise, 'Tax / GST debit (company liability)');
    return postings;
  }

  if (fareBase > 0) {
    postings.push({
      type: 'ride_fare',
      amountPaise: fareBase,
      referenceType: RIDE_LEDGER_REFERENCE_TYPES.ride,
      referenceId: rideId,
      rideId,
      description: 'Ride fare credit',
    });
  }
  if (commission > 0) {
    postings.push({
      type: 'commission',
      amountPaise: -commission,
      referenceType: RIDE_LEDGER_REFERENCE_TYPES.ride,
      referenceId: rideId,
      rideId,
      description: 'Ride commission debit',
    });
  }
  if (mode === 'cash' && totalCharge > 0) {
    postings.push({
      type: 'cash_collected',
      amountPaise: -totalCharge,
      referenceType: RIDE_LEDGER_REFERENCE_TYPES.ride,
      referenceId: rideId,
      rideId,
      description: 'Cash / personal QR collected by rider (creates dues)',
    });
  } else if (mode !== 'online' && mode !== 'company_qr' && mode !== 'cash') {
    throw invalid(`financial.paymentMode '${mode}' is not supported for completion postings`);
  }
  return postings;
}

export type { RideLedgerEntryType };
