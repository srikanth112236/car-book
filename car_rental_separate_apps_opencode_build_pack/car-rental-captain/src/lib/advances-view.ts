/**
 * Pure captain earnings-linked advances view helpers (P2.3).
 *
 * Server state only: clients format paise/dates and label statuses/blockers;
 * fee, schedules, outstanding and ledger reconciliation come from the API.
 */

export interface CaptainAdvanceDisclosure {
  code: string;
  title: string;
  text: string;
}

export interface CaptainAdvanceQuote {
  principalPaise: number;
  feeBps: number;
  feePaise: number;
  totalRepayablePaise: number;
  installmentCount: number;
  intervalDays: number;
  installmentAmountsPaise: number[];
}

export interface CaptainAdvanceInstallment {
  installmentId: string;
  sequence: number;
  dueAt: string;
  amountPaise: number;
  status: string;
  attempts: number;
  paidAt?: string;
  rail?: string;
  providerReference?: string;
  ledgerEntryId?: string;
  failureReason?: string;
  lastAttemptAt?: string;
}

export interface CaptainAdvanceRepayment {
  repaymentId: string;
  installmentId: string;
  amountPaise: number;
  rail: string;
  providerReference?: string;
  ledgerEntryId: string;
  ledgerOffsetEntryId?: string;
  paidAt: string;
}

export interface CaptainAdvanceConsent {
  granted: boolean;
  disclosureVersion: string;
  acceptedAt: string;
}

export interface CaptainAdvance {
  advanceId: string;
  riderId: string;
  status: string;
  currency: string;
  principalPaise: number;
  feeBps: number;
  feePaise: number;
  totalRepayablePaise: number;
  repaidPaise: number;
  outstandingPaise: number;
  installmentCount: number;
  intervalDays: number;
  repaymentMethod: string;
  expiresAt: string;
  acceptedAt?: string;
  repaidAt?: string;
  expiredAt?: string;
  nextInstallmentDueAt?: string;
  installments: CaptainAdvanceInstallment[];
  repayments: CaptainAdvanceRepayment[];
  consent?: CaptainAdvanceConsent;
  disclosures: CaptainAdvanceDisclosure[];
  quote?: CaptainAdvanceQuote;
  provider?: string;
  providerReference?: string;
  disbursementStatus?: string;
  mandate?: Record<string, unknown>;
  live?: boolean;
  devMode?: boolean;
  disclosure?: string;
  eligibilitySnapshot?: Record<string, unknown>;
  ledgerEntryIds?: Record<string, unknown>;
  ledgerReconciled: boolean;
  replayed?: boolean;
  createdAt?: string;
  updatedAt?: string;
}

export interface CaptainAdvanceProviderInfo {
  name: string;
  available: boolean;
  live: boolean;
  devMode: boolean;
}

export interface CaptainAdvanceOverview {
  riderId: string;
  currency: string;
  eligible: boolean;
  blockers: string[];
  maxEligiblePaise: number;
  minAmountPaise: number;
  maxAmountPaise: number;
  lookbackEarningsPaise: number;
  lookbackDays: number;
  earningsBps: number;
  feeBps: number;
  installmentCount: number;
  intervalDays: number;
  offerTtlSeconds: number;
  disclosureVersion: string;
  disclosures: CaptainAdvanceDisclosure[];
  previewQuote?: CaptainAdvanceQuote;
  activeAdvance?: CaptainAdvance;
  advances: CaptainAdvance[];
  provider?: CaptainAdvanceProviderInfo;
  asOf: string;
}

export type AdvancePillTone = 'emerald' | 'amber' | 'danger' | 'neutral';

export function advanceStatusLabel(status: string): string {
  switch (String(status ?? '').trim().toLowerCase()) {
    case 'offered':
      return 'Offer ready';
    case 'active':
      return 'Active';
    case 'overdue':
      return 'Overdue';
    case 'repaid':
      return 'Repaid';
    case 'declined':
      return 'Declined';
    case 'expired':
      return 'Expired';
    case 'cancelled':
      return 'Cancelled';
    default:
      return humanizeAdvanceCode(status);
  }
}

export function advanceStatusTone(status: string): AdvancePillTone {
  switch (String(status ?? '').trim().toLowerCase()) {
    case 'active':
    case 'repaid':
      return 'emerald';
    case 'offered':
      return 'amber';
    case 'overdue':
      return 'danger';
    default:
      return 'neutral';
  }
}

export function installmentStatusLabel(status: string): string {
  switch (String(status ?? '').trim().toLowerCase()) {
    case 'pending':
      return 'Upcoming';
    case 'paid':
      return 'Paid';
    case 'overdue':
      return 'Overdue';
    case 'failed':
      return 'Failed';
    default:
      return humanizeAdvanceCode(status);
  }
}

export function installmentStatusTone(status: string): AdvancePillTone {
  switch (String(status ?? '').trim().toLowerCase()) {
    case 'paid':
      return 'emerald';
    case 'overdue':
    case 'failed':
      return 'danger';
    default:
      return 'neutral';
  }
}

export function repaymentRailLabel(rail: string): string {
  switch (String(rail ?? '').trim().toLowerCase()) {
    case 'payout_deduction':
      return 'Payout deduction';
    case 'upi_mandate':
      return 'UPI mandate';
    default:
      return humanizeAdvanceCode(rail);
  }
}

export function advanceBlockerLabel(code: string): string {
  switch (String(code ?? '').trim().toUpperCase()) {
    case 'RIDER_NOT_FOUND':
      return 'Pilot profile not found';
    case 'RIDER_NOT_ACTIVE':
      return 'Pilot account is not active';
    case 'KYC_NOT_APPROVED':
      return 'KYC approval is required to unlock advances';
    case 'COMPLIANCE_BLOCKED':
      return 'Account compliance block is active';
    case 'ADVANCE_ALREADY_OPEN':
      return 'Complete or use your current open advance first';
    case 'BELOW_MIN_ELIGIBILITY':
      return 'Not enough recent settled ride earnings yet';
    default:
      return humanizeAdvanceCode(code);
  }
}

export function humanizeAdvanceCode(value: string): string {
  const raw = String(value ?? '').trim();
  if (!raw) return '';
  return raw
    .replace(/[_-]+/g, ' ')
    .toLowerCase()
    .replace(/^\w/, (char) => char.toUpperCase());
}

export function feePercentLabel(feeBps: number): string {
  const safe = Math.max(0, Number(feeBps) || 0);
  return `${(safe / 100).toFixed(2)}%`;
}

export function isAdvanceOfferLive(advance: CaptainAdvance | undefined | null, nowMs: number): boolean {
  if (!advance || advance.status !== 'offered') return false;
  const expiry = new Date(advance.expiresAt).getTime();
  return Number.isFinite(expiry) && expiry > nowMs;
}

export function unpaidInstallments(advance: CaptainAdvance | undefined | null): CaptainAdvanceInstallment[] {
  const rows = Array.isArray(advance?.installments) ? advance.installments : [];
  return [...rows]
    .filter((row) => row.status !== 'paid')
    .sort((a, b) => Number(a.sequence) - Number(b.sequence));
}

export function nextUnpaidInstallment(
  advance: CaptainAdvance | undefined | null,
): CaptainAdvanceInstallment | undefined {
  return unpaidInstallments(advance)[0];
}

export function repaidProgressLabel(advance: CaptainAdvance): string {
  const rows = Array.isArray(advance.installments) ? advance.installments : [];
  if (rows.length === 0) return `${advance.installmentCount} installments after acceptance`;
  const paid = rows.filter((row) => row.status === 'paid').length;
  return `${paid} of ${rows.length} installments paid`;
}

export function ledgerReconcileLabel(advance: CaptainAdvance): string {
  return advance.ledgerReconciled ? 'Ledger reconciled' : 'Ledger reconciliation pending';
}

export function advanceOfferSchedulePreview(advance: CaptainAdvance): number[] {
  if (Array.isArray(advance.installments) && advance.installments.length > 0) {
    return [...advance.installments]
      .sort((a, b) => Number(a.sequence) - Number(b.sequence))
      .map((row) => Math.max(0, Number(row.amountPaise) || 0));
  }
  const quoted = advance.quote?.installmentAmountsPaise;
  return Array.isArray(quoted) ? quoted.map((amount) => Math.max(0, Number(amount) || 0)) : [];
}

export function formatAdvanceDate(value?: string): string {
  if (!value) return '';
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return '';
  return date.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
}

export function formatAdvanceDateTime(value?: string): string {
  if (!value) return '';
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return '';
  const day = date.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
  const time = date.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' });
  return `${day}, ${time}`;
}
