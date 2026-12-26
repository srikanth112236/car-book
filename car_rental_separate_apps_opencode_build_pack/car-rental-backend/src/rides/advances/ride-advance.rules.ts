import { BadRequestException, UnprocessableEntityException } from '@nestjs/common';
import { createHash } from 'crypto';

/**
 * Pure Local Rides captain earnings-linked advance rules (P2.3).
 *
 * - Eligibility is derived from settled ride earnings in the lookback window
 *   (`ride_fare` + `incentive` ledger credits), capped by config; KYC must be
 *   approved, the captain active, compliance not blocked and no other advance
 *   open (offered/active/overdue).
 * - Offer terms are a flat fee in basis points on principal, repaid in equal
 *   installments (largest-remainder paise allocation) every `intervalDays`.
 * - Acceptance requires explicit consent (`consentGranted === true`) and
 *   records a durable consent/disclosure snapshot.
 * - Repayment rails: `payout_deduction` (ledger payable debit) or
 *   `upi_mandate` (provider collection, earnings-balance neutral). Every
 *   repayment maps to an append-only `advance_repayment` ledger debit keyed
 *   per installment so reconciliation is deterministic.
 */

export const RIDE_ADVANCE_STATUSES = [
  'offered',
  'active',
  'repaid',
  'overdue',
  'declined',
  'expired',
  'cancelled',
] as const;
export type RideAdvanceStatus = (typeof RIDE_ADVANCE_STATUSES)[number];

export const RIDE_ADVANCE_OPEN_STATUSES: RideAdvanceStatus[] = ['offered', 'active', 'overdue'];
export const RIDE_ADVANCE_REPAYABLE_STATUSES: RideAdvanceStatus[] = ['active', 'overdue'];

export const RIDE_ADVANCE_INSTALLMENT_STATUSES = ['pending', 'paid', 'failed', 'overdue'] as const;
export type RideAdvanceInstallmentStatus = (typeof RIDE_ADVANCE_INSTALLMENT_STATUSES)[number];

export const RIDE_ADVANCE_REPAYMENT_METHODS = ['payout_deduction', 'upi_mandate'] as const;
export type RideAdvanceRepaymentMethod = (typeof RIDE_ADVANCE_REPAYMENT_METHODS)[number];

export const RIDE_ADVANCE_EARNINGS_LEDGER_TYPES = ['ride_fare', 'incentive'] as const;

export const RIDE_ADVANCE_DISCLOSURE_VERSION = '2026-12-v1';

export const RIDE_ADVANCE_ENV = {
  minAmountPaise: 'RIDE_ADVANCE_MIN_PAISE',
  maxAmountPaise: 'RIDE_ADVANCE_MAX_PAISE',
  earningsBps: 'RIDE_ADVANCE_EARNINGS_BPS',
  lookbackDays: 'RIDE_ADVANCE_LOOKBACK_DAYS',
  feeBps: 'RIDE_ADVANCE_FEE_BPS',
  installments: 'RIDE_ADVANCE_INSTALLMENTS',
  intervalDays: 'RIDE_ADVANCE_INTERVAL_DAYS',
  offerTtlSeconds: 'RIDE_ADVANCE_OFFER_TTL_SECONDS',
  maxCollectionAttempts: 'RIDE_ADVANCE_COLLECTION_MAX_ATTEMPTS',
  tickIntervalMs: 'RIDE_ADVANCE_TICK_INTERVAL_MS',
} as const;

export const RIDE_ADVANCE_DEFAULTS = {
  minAmountPaise: 50_000, // Rs 500
  maxAmountPaise: 500_000, // Rs 5,000
  earningsBps: 5_000, // 50% of lookback settled earnings
  lookbackDays: 30,
  feeBps: 500, // 5% flat fee
  installments: 4,
  intervalDays: 7,
  offerTtlSeconds: 600,
  maxCollectionAttempts: 3,
  tickIntervalMs: 900_000,
} as const;

export const RIDE_ADVANCE_BOUNDS = {
  minAmountPaise: { min: 1_000, max: 10_000_000 },
  maxAmountPaise: { min: 1_000, max: 50_000_000 },
  earningsBps: { min: 100, max: 10_000 },
  lookbackDays: { min: 1, max: 365 },
  feeBps: { min: 0, max: 5_000 },
  installments: { min: 1, max: 24 },
  intervalDays: { min: 1, max: 30 },
  offerTtlSeconds: { min: 60, max: 3_600 },
  maxCollectionAttempts: { min: 1, max: 10 },
  tickIntervalMs: { min: 60_000, max: 3_600_000 },
} as const;

export interface RideAdvanceConfig {
  minAmountPaise: number;
  maxAmountPaise: number;
  earningsBps: number;
  lookbackDays: number;
  feeBps: number;
  installments: number;
  intervalDays: number;
  offerTtlSeconds: number;
  maxCollectionAttempts: number;
  tickIntervalMs: number;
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
  return Math.min(bounds.max, Math.max(bounds.min, Math.trunc(parsed)));
}

/** Resolve advance limits/terms from env (clamped, deterministic). */
export function resolveRideAdvanceConfig(env: NodeJS.ProcessEnv = process.env): RideAdvanceConfig {
  const minAmountPaise = envInt(
    env,
    RIDE_ADVANCE_ENV.minAmountPaise,
    RIDE_ADVANCE_DEFAULTS.minAmountPaise,
    RIDE_ADVANCE_BOUNDS.minAmountPaise,
  );
  let maxAmountPaise = envInt(
    env,
    RIDE_ADVANCE_ENV.maxAmountPaise,
    RIDE_ADVANCE_DEFAULTS.maxAmountPaise,
    RIDE_ADVANCE_BOUNDS.maxAmountPaise,
  );
  if (maxAmountPaise < minAmountPaise) maxAmountPaise = minAmountPaise;
  return {
    minAmountPaise,
    maxAmountPaise,
    earningsBps: envInt(
      env,
      RIDE_ADVANCE_ENV.earningsBps,
      RIDE_ADVANCE_DEFAULTS.earningsBps,
      RIDE_ADVANCE_BOUNDS.earningsBps,
    ),
    lookbackDays: envInt(
      env,
      RIDE_ADVANCE_ENV.lookbackDays,
      RIDE_ADVANCE_DEFAULTS.lookbackDays,
      RIDE_ADVANCE_BOUNDS.lookbackDays,
    ),
    feeBps: envInt(env, RIDE_ADVANCE_ENV.feeBps, RIDE_ADVANCE_DEFAULTS.feeBps, RIDE_ADVANCE_BOUNDS.feeBps),
    installments: envInt(
      env,
      RIDE_ADVANCE_ENV.installments,
      RIDE_ADVANCE_DEFAULTS.installments,
      RIDE_ADVANCE_BOUNDS.installments,
    ),
    intervalDays: envInt(
      env,
      RIDE_ADVANCE_ENV.intervalDays,
      RIDE_ADVANCE_DEFAULTS.intervalDays,
      RIDE_ADVANCE_BOUNDS.intervalDays,
    ),
    offerTtlSeconds: envInt(
      env,
      RIDE_ADVANCE_ENV.offerTtlSeconds,
      RIDE_ADVANCE_DEFAULTS.offerTtlSeconds,
      RIDE_ADVANCE_BOUNDS.offerTtlSeconds,
    ),
    maxCollectionAttempts: envInt(
      env,
      RIDE_ADVANCE_ENV.maxCollectionAttempts,
      RIDE_ADVANCE_DEFAULTS.maxCollectionAttempts,
      RIDE_ADVANCE_BOUNDS.maxCollectionAttempts,
    ),
    tickIntervalMs: envInt(
      env,
      RIDE_ADVANCE_ENV.tickIntervalMs,
      RIDE_ADVANCE_DEFAULTS.tickIntervalMs,
      RIDE_ADVANCE_BOUNDS.tickIntervalMs,
    ),
  };
}

export interface RideAdvanceDisclosure {
  code: string;
  title: string;
  text: string;
}

export interface RideAdvanceQuote {
  principalPaise: number;
  feeBps: number;
  feePaise: number;
  totalRepayablePaise: number;
  installmentCount: number;
  installmentAmountsPaise: number[];
}

export interface RideAdvanceEligibilityInput {
  rider?: Record<string, any> | null;
  compliance?: Record<string, any> | null;
  hasOtherOpenAdvance?: boolean;
  lookbackEarningsPaise: number;
  config: RideAdvanceConfig;
  now?: Date;
}

export interface RideAdvanceEligibilityResult {
  eligible: boolean;
  blockers: string[];
  maxEligiblePaise: number;
  minAmountPaise: number;
  maxAmountPaise: number;
  lookbackEarningsPaise: number;
  earningsBps: number;
  feeBps: number;
  asOf: string;
}

function clean(value: unknown): string {
  return typeof value === 'string' ? value.trim() : String(value ?? '').trim();
}

function invalid(reasonCode: string, message: string): BadRequestException {
  return new BadRequestException({ code: 'RIDE_ADVANCE_INVALID', reasonCode, message });
}

/** Split an integer paise total across `count` installments (largest remainder, deterministic). */
export function splitAdvanceInstallments(totalPaise: number, count: number): number[] {
  const total = Number(totalPaise);
  const n = Number(count);
  if (!Number.isSafeInteger(total) || total < 0) throw invalid('INVALID_TOTAL', 'totalPaise must be a non-negative integer');
  if (!Number.isSafeInteger(n) || n < 1 || n > 100) throw invalid('INVALID_INSTALLMENTS', 'installment count must be 1-100');
  const base = Math.floor(total / n);
  const remainder = total - base * n;
  return Array.from({ length: n }, (_, index) => base + (index < remainder ? 1 : 0));
}

/** Compute flat-fee quote for a principal amount (integer paise, no client math). */
export function buildRideAdvanceQuote(input: {
  principalPaise: number;
  config: RideAdvanceConfig;
}): RideAdvanceQuote {
  const principalPaise = Number(input?.principalPaise);
  if (!Number.isSafeInteger(principalPaise) || principalPaise <= 0) {
    throw invalid('INVALID_PRINCIPAL', 'principalPaise must be a positive integer paise amount');
  }
  const feeBps = input.config.feeBps;
  const feePaise = Math.floor((principalPaise * feeBps) / 10_000);
  const totalRepayablePaise = principalPaise + feePaise;
  const installmentCount = input.config.installments;
  return {
    principalPaise,
    feeBps,
    feePaise,
    totalRepayablePaise,
    installmentCount,
    installmentAmountsPaise: splitAdvanceInstallments(totalRepayablePaise, installmentCount),
  };
}

/** Transparent compliance + fee/repayment disclosures presented before consent. */
export function buildRideAdvanceDisclosures(input: {
  quote: RideAdvanceQuote;
  config: RideAdvanceConfig;
  repaymentMethod?: RideAdvanceRepaymentMethod;
}): RideAdvanceDisclosure[] {
  const { quote, config } = input;
  const first = quote.installmentAmountsPaise[0] ?? 0;
  const last = quote.installmentAmountsPaise[quote.installmentAmountsPaise.length - 1] ?? 0;
  const installmentSummary =
    first === last
      ? `${quote.installmentCount} installments of INR ${(first / 100).toFixed(2)}`
      : `${quote.installmentCount} installments of INR ${(first / 100).toFixed(2)}-${(last / 100).toFixed(2)}`;
  const rail =
    input.repaymentMethod === 'upi_mandate'
      ? 'You authorize repayment through a UPI AutoPay mandate set up with the lender partner when each installment is due.'
      : 'You authorize each installment to be deducted from your settled Kwiqdo ride earnings balance (payout deduction) when due. If earnings are insufficient, the installment becomes overdue and may be collected via UPI mandate.';
  return [
    {
      code: 'fee_and_repayment',
      title: 'Fee and repayment schedule',
      text: `Principal INR ${(quote.principalPaise / 100).toFixed(2)} with a flat fee of ${(quote.feeBps / 100).toFixed(2)}% (INR ${(quote.feePaise / 100).toFixed(2)}). Total repayable INR ${(quote.totalRepayablePaise / 100).toFixed(2)} across ${installmentSummary}, due every ${config.intervalDays} days starting after acceptance. Early repayment is allowed with no prepayment penalty.`,
    },
    {
      code: 'repayment_authorization',
      title: 'Repayment authorization',
      text: rail,
    },
    {
      code: 'lender_and_kyc',
      title: 'Lending partner and KYC',
      text: 'Advances are originated by our RBI-regulated lending partner through a dedicated provider integration. Your KYC status, ride earnings history and repayment record may be shared with the partner and credit bureaus as required by applicable law. A sanctioned advance is disbursed only after partner confirmation.',
    },
    {
      code: 'consent_and_grievance',
      title: 'Consent and grievance redressal',
      text: 'Acceptance requires your explicit consent to these terms and the recorded disclosure version. You can view all installments, repayments and ledger entries in the app. For disputes, contact Kwiqdo pilot support through the in-app support desk.',
    },
  ];
}

/**
 * Evaluate captain eligibility + maximum eligible advance from lookback
 * settled earnings. Eligible amount = min(maxAmount, floor(earnings * bps / 10000)).
 */
export function evaluateRideAdvanceEligibility(
  input: RideAdvanceEligibilityInput,
): RideAdvanceEligibilityResult {
  const config = input.config;
  const now = input.now instanceof Date && Number.isFinite(input.now.getTime()) ? input.now : new Date();
  const lookbackEarningsPaise = Math.max(0, Math.trunc(Number(input.lookbackEarningsPaise) || 0));
  const blockers: string[] = [];
  if (!input.rider) blockers.push('RIDER_NOT_FOUND');
  else {
    const status = clean(input.rider.status).toLowerCase();
    if (status && status !== 'active') blockers.push('RIDER_NOT_ACTIVE');
    const kyc = clean(input.rider.kycStatus).toLowerCase();
    if (kyc !== 'approved') blockers.push('KYC_NOT_APPROVED');
  }
  if (input.compliance?.blocked === true) blockers.push('COMPLIANCE_BLOCKED');
  if (input.hasOtherOpenAdvance === true) blockers.push('ADVANCE_ALREADY_OPEN');

  const theoretical = Math.floor((lookbackEarningsPaise * config.earningsBps) / 10_000);
  const maxEligiblePaise = Math.min(config.maxAmountPaise, theoretical);
  if (maxEligiblePaise < config.minAmountPaise) blockers.push('BELOW_MIN_ELIGIBILITY');

  const eligible = blockers.length === 0;
  return {
    eligible,
    blockers: [...new Set(blockers)],
    maxEligiblePaise: eligible ? maxEligiblePaise : 0,
    minAmountPaise: config.minAmountPaise,
    maxAmountPaise: config.maxAmountPaise,
    lookbackEarningsPaise,
    earningsBps: config.earningsBps,
    feeBps: config.feeBps,
    asOf: now.toISOString(),
  };
}

/** Deterministic advance id for offer creation keyed by company+rider+Idempotency-Key. */
export function deterministicRideAdvanceId(input: {
  companyId: string;
  riderId: string;
  idempotencyKey: string;
}): string {
  const digest = createHash('sha256')
    .update(`${input.companyId}|${input.riderId}|${input.idempotencyKey}`)
    .digest('hex')
    .slice(0, 24);
  return `adv_${digest}`;
}

export function computeAdvanceRepaymentId(advanceId: string, installmentId: string): string {
  const digest = createHash('sha256').update(`${advanceId}|${installmentId}`).digest('hex').slice(0, 20);
  return `advrep_${digest}`;
}

export function normalizeRideAdvanceRepaymentMethod(
  value: unknown,
  fallback: RideAdvanceRepaymentMethod = 'payout_deduction',
): RideAdvanceRepaymentMethod {
  if (value === undefined || value === null || String(value).trim() === '') return fallback;
  const raw = clean(value).toLowerCase();
  if ((RIDE_ADVANCE_REPAYMENT_METHODS as readonly string[]).includes(raw)) {
    return raw as RideAdvanceRepaymentMethod;
  }
  throw invalid('INVALID_REPAYMENT_METHOD', 'repaymentMethod must be payout_deduction or upi_mandate');
}

export interface NormalizedRideAdvanceConsent {
  granted: true;
  disclosureVersion: string;
  acceptedAt: Date;
}

/**
 * Explicit consent gate. Only a literal boolean `true` is accepted — missing,
 * truthy strings or false values reject with `RIDE_ADVANCE_CONSENT_REQUIRED`
 * before any provider/ledger side effect.
 */
export function normalizeRideAdvanceConsent(
  input: Record<string, any> | null | undefined,
  now: Date = new Date(),
): NormalizedRideAdvanceConsent {
  if (!input || input.consentGranted !== true) {
    throw new BadRequestException({
      code: 'RIDE_ADVANCE_CONSENT_REQUIRED',
      reasonCode: 'CONSENT_NOT_GRANTED',
      message: 'Explicit consent is required before accepting an earnings advance',
    });
  }
  const disclosureVersion = clean(input.disclosureVersion) || RIDE_ADVANCE_DISCLOSURE_VERSION;
  if (disclosureVersion.length > 64) throw invalid('INVALID_DISCLOSURE_VERSION', 'disclosureVersion is too long');
  return {
    granted: true,
    disclosureVersion,
    acceptedAt: now instanceof Date && Number.isFinite(now.getTime()) ? now : new Date(),
  };
}

/** Build the repayment schedule from the accepted offer terms. */
export function buildRideAdvanceSchedule(input: {
  advanceId: string;
  quote: Pick<RideAdvanceQuote, 'totalRepayablePaise' | 'installmentCount'>;
  acceptedAt: Date;
  intervalDays: number;
}): Record<string, any>[] {
  const amounts = splitAdvanceInstallments(input.quote.totalRepayablePaise, input.quote.installmentCount);
  const intervalMs = Math.max(1, Math.trunc(input.intervalDays)) * 86_400_000;
  return amounts.map((amountPaise, index) => {
    const sequence = index + 1;
    return {
      installmentId: `${input.advanceId}:i${sequence}`,
      sequence,
      amountPaise,
      dueAt: new Date(input.acceptedAt.getTime() + intervalMs * sequence),
      status: 'pending',
      attempts: 0,
    };
  });
}

export function nextUnpaidAdvanceInstallment(advance: Record<string, any> | null | undefined): Record<string, any> | null {
  const installments = Array.isArray(advance?.installments) ? advance.installments : [];
  const sorted = [...installments].sort((a: any, b: any) => Number(a.sequence) - Number(b.sequence));
  return sorted.find((row: any) => String(row.status) !== 'paid') ?? null;
}

export function isAdvanceOfferExpired(advance: Record<string, any> | null | undefined, now: Date): boolean {
  if (!advance || advance.status !== 'offered') return false;
  const expiresAt = advance.expiresAt instanceof Date ? advance.expiresAt : new Date(String(advance.expiresAt));
  return Number.isFinite(expiresAt.getTime()) && expiresAt.getTime() <= now.getTime();
}

/**
 * Reconcile an advance with its append-only ledger entries.
 *
 * Contract:
 * - Disbursement: `advance_disbursement` credit (+principal) and `payout`
 *   debit (-principal) referenced to the advance id (net zero to payable).
 * - Repayment: `advance_repayment` debit (-amount) keyed per installment;
 *   UPI mandate repayments also record an equal `adjustment` credit so the
 *   external collection stays neutral to the rider's earnings payable balance.
 */
export function reconcileAdvanceWithLedger(input: {
  advance: Record<string, any>;
  entries: Array<Record<string, any>>;
}): {
  reconciled: boolean;
  ledgerDisbursementPaise: number;
  ledgerRepaymentPaise: number;
  paidInstallmentsPaise: number;
  expectedOutstandingPaise: number;
  issues: string[];
} {
  const advance = input.advance ?? {};
  const advanceId = clean(advance.advanceId);
  const entries = (input.entries ?? []).filter((entry) => {
    if (clean(entry?.referenceType) !== 'advance') return false;
    const referenceId = clean(entry?.referenceId);
    return referenceId === advanceId || referenceId.startsWith(`${advanceId}:`);
  });
  const disbursementEntries = entries.filter((entry) => entry.type === 'advance_disbursement');
  const payoutEntries = entries.filter(
    (entry) => entry.type === 'payout' && entry.metadata?.purpose === 'advance_disbursement',
  );
  const repaymentEntries = entries.filter((entry) => entry.type === 'advance_repayment');
  const ledgerDisbursementPaise = disbursementEntries.reduce(
    (sum, entry) => sum + Math.max(0, Number(entry.amountPaise) || 0),
    0,
  );
  const ledgerPayoutPaise = payoutEntries.reduce(
    (sum, entry) => sum + Math.max(0, -Number(entry.amountPaise) || 0),
    0,
  );
  const ledgerRepaymentPaise = repaymentEntries.reduce(
    (sum, entry) => sum + Math.max(0, -Number(entry.amountPaise) || 0),
    0,
  );
  const installments = Array.isArray(advance.installments) ? advance.installments : [];
  const paidInstallmentsPaise = installments
    .filter((row: any) => String(row.status) === 'paid')
    .reduce((sum: number, row: any) => sum + Math.max(0, Number(row.amountPaise) || 0), 0);
  const totalRepayablePaise = Math.max(0, Number(advance.totalRepayablePaise) || 0);
  const repaidPaise = Math.max(0, Number(advance.repaidPaise) || 0);
  const principalPaise = Math.max(0, Number(advance.principalPaise) || 0);
  const expectedOutstandingPaise = Math.max(0, totalRepayablePaise - repaidPaise);
  const issues: string[] = [];
  const status = clean(advance.status);
  if (['active', 'overdue', 'repaid'].includes(status)) {
    if (ledgerDisbursementPaise !== principalPaise) issues.push('DISBURSEMENT_MISMATCH');
    if (ledgerPayoutPaise !== principalPaise) issues.push('DISBURSEMENT_PAYOUT_MISMATCH');
  }
  if (ledgerRepaymentPaise !== repaidPaise) issues.push('REPAYMENT_MISMATCH');
  if (paidInstallmentsPaise !== repaidPaise) issues.push('INSTALLMENT_MISMATCH');
  if (Number(advance.outstandingPaise ?? expectedOutstandingPaise) !== expectedOutstandingPaise) {
    issues.push('OUTSTANDING_MISMATCH');
  }
  for (const installment of installments) {
    if (String(installment.status) !== 'paid') continue;
    if (!clean(installment.ledgerEntryId)) issues.push(`MISSING_INSTALLMENT_LEDGER:${installment.installmentId}`);
    const entry = repaymentEntries.find(
      (candidate) =>
        clean(candidate.referenceId) === `${advanceId}:${clean(installment.installmentId)}` &&
        Number(candidate.amountPaise) === -Math.abs(Number(installment.amountPaise) || 0),
    );
    if (!entry) issues.push(`MISSING_REPAYMENT_ENTRY:${installment.installmentId}`);
    if (String(installment.rail) === 'upi_mandate') {
      const offset = entries.find(
        (candidate) =>
          candidate.type === 'adjustment' &&
          clean(candidate.referenceId) === `${advanceId}:${clean(installment.installmentId)}` &&
          Number(candidate.amountPaise) === Math.abs(Number(installment.amountPaise) || 0),
      );
      if (!offset) issues.push(`MISSING_UPI_OFFSET:${installment.installmentId}`);
    }
  }
  if (status === 'repaid' && expectedOutstandingPaise !== 0) issues.push('REPAID_WITH_OUTSTANDING');
  return {
    reconciled: issues.length === 0,
    ledgerDisbursementPaise,
    ledgerRepaymentPaise,
    paidInstallmentsPaise,
    expectedOutstandingPaise,
    issues,
  };
}

export function advanceError(options: {
  status?: number;
  code: string;
  reasonCode?: string;
  message: string;
  extra?: Record<string, any>;
}): any {
  const body = {
    code: options.code,
    ...(options.reasonCode ? { reasonCode: options.reasonCode } : {}),
    message: options.message,
    ...(options.extra ?? {}),
  };
  // Keep helper import-light for unit tests; service throws the concrete Nest exception.
  const error: any = new Error(options.message);
  error.status = options.status ?? 400;
  error.body = body;
  return error;
}

export function advanceNotEligible(
  blockers: string[],
  extra: Record<string, any> = {},
): UnprocessableEntityException {
  return new UnprocessableEntityException({
    code: 'RIDE_ADVANCE_NOT_ELIGIBLE',
    reasonCode: blockers[0] ?? 'NOT_ELIGIBLE',
    blockers,
    message: 'Pilot is not eligible for an earnings advance',
    ...extra,
  });
}
