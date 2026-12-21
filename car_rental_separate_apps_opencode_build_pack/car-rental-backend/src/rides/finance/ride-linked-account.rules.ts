import { BadRequestException } from '@nestjs/common';
import { createHash } from 'crypto';
import {
  RIDE_KYC_STATUSES,
  RIDE_LINKED_ACCOUNT_METHODS,
  RIDE_LINKED_ACCOUNT_STATUSES,
  type RideKycStatus,
  type RideLinkedAccountMethod,
  type RideLinkedAccountStatus,
} from '../contracts/ride-domain';

/**
 * Local Rides rider linked-account rules (Phase 5.1).
 *
 * Pure validation, masking, KYC status normalization and fail-closed payout
 * readiness. Raw bank account numbers, IFSC, UPI ids and account holder names
 * are never returned by APIs or written to audits; only masked destinations
 * are exposed. Encryption at rest happens in the service/schema layer.
 */

export const RIDE_LINKED_ACCOUNT_BLOCKERS = {
  linkedAccountMissing: 'LINKED_ACCOUNT_MISSING',
  kycNotVerified: 'KYC_NOT_VERIFIED',
  kycRejected: 'KYC_REJECTED',
  providerNotLive: 'PROVIDER_NOT_LIVE',
  providerNotConfigured: 'PROVIDER_NOT_CONFIGURED',
} as const;

export type RideLinkedAccountKycViewStatus = 'not_submitted' | RideKycStatus;

export interface ParsedRideLinkedAccountInput {
  method: RideLinkedAccountMethod;
  accountHolderName: string;
  accountHolderNameMasked: string;
  bankAccountNumber?: string;
  ifscCode?: string;
  upiId?: string;
  destinationMasked: string;
  fingerprint: string;
}

export interface RideLinkedAccountReadiness {
  ready: boolean;
  kycStatus: RideLinkedAccountKycViewStatus;
  status: RideLinkedAccountStatus;
  blockers: string[];
}

export interface RideLinkedAccountRowLike {
  kycStatus?: string;
  status?: string;
  live?: boolean;
  devMode?: boolean;
}

export interface RideLinkedAccountProviderState {
  ok: boolean;
  live?: boolean;
  devMode?: boolean;
  reasonCode?: string;
}

function clean(value: unknown): string {
  return typeof value === 'string' ? value.trim() : String(value ?? '').trim();
}

function invalid(message: string): BadRequestException {
  return new BadRequestException({
    code: 'RIDE_LINKED_ACCOUNT_INVALID',
    message,
  });
}

export function maskRideBankAccountNumber(value: unknown): string {
  const digits = clean(value).replace(/\s+/g, '');
  if (!digits) return '********';
  return digits.length <= 4 ? '*'.repeat(digits.length) : `******${digits.slice(-4)}`;
}

export function maskRideUpiId(value: unknown): string {
  const upi = clean(value);
  const at = upi.indexOf('@');
  if (at <= 0) return '***';
  const local = upi.slice(0, at);
  const domain = upi.slice(at + 1);
  return `${local.slice(0, Math.min(2, local.length))}***@${domain}`;
}

export function maskRideAccountHolderName(value: unknown): string {
  const name = clean(value).replace(/\s+/g, ' ');
  if (!name) return '***';
  if (name.length <= 2) return '*'.repeat(name.length);
  return `${name.slice(0, 1)}***${name.slice(-1)}`;
}

export function buildRideLinkedAccountFingerprint(input: {
  method: string;
  accountHolderName: string;
  bankAccountNumber?: string;
  ifscCode?: string;
  upiId?: string;
}): string {
  const holder = clean(input.accountHolderName).replace(/\s+/g, ' ').toLowerCase();
  const method = clean(input.method).toLowerCase();
  const payload =
    method === 'bank'
      ? `bank|${holder}|${clean(input.bankAccountNumber).replace(/\s+/g, '')}|${clean(input.ifscCode).toUpperCase()}`
      : `upi|${holder}|${clean(input.upiId).toLowerCase()}`;
  return createHash('sha256').update(payload).digest('hex');
}

export function parseRideLinkedAccountInput(raw: unknown): ParsedRideLinkedAccountInput {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw invalid('Linked account details are required');
  }
  const source = raw as Record<string, unknown>;
  const method = clean(source.method).toLowerCase() as RideLinkedAccountMethod;
  if (!(RIDE_LINKED_ACCOUNT_METHODS as readonly string[]).includes(method)) {
    throw invalid('method must be bank or upi');
  }
  const accountHolderName = clean(source.accountHolderName).replace(/\s+/g, ' ');
  if (accountHolderName.length < 2 || accountHolderName.length > 120) {
    throw invalid('accountHolderName must be 2-120 characters');
  }
  const accountHolderNameMasked = maskRideAccountHolderName(accountHolderName);

  if (method === 'bank') {
    if (clean(source.upiId)) {
      throw invalid('upiId is not allowed for bank linked accounts');
    }
    const bankAccountNumber = clean(source.accountNumber).replace(/\s+/g, '');
    if (!/^[0-9]{6,18}$/.test(bankAccountNumber)) {
      throw invalid('accountNumber must be 6-18 digits for bank linked accounts');
    }
    const ifscCode = clean(source.ifscCode).toUpperCase();
    if (!/^[A-Z]{4}0[A-Z0-9]{6}$/.test(ifscCode)) {
      throw invalid('ifscCode must be a valid 11-character IFSC code');
    }
    const destinationMasked = maskRideBankAccountNumber(bankAccountNumber);
    return {
      method,
      accountHolderName,
      accountHolderNameMasked,
      bankAccountNumber,
      ifscCode,
      destinationMasked,
      fingerprint: buildRideLinkedAccountFingerprint({
        method,
        accountHolderName,
        bankAccountNumber,
        ifscCode,
      }),
    };
  }

  if (clean(source.accountNumber) || clean(source.ifscCode)) {
    throw invalid('accountNumber and ifscCode are not allowed for UPI linked accounts');
  }
  const upiId = clean(source.upiId);
  if (!/^[A-Za-z0-9._-]{2,80}@[A-Za-z0-9.-]{2,80}$/.test(upiId)) {
    throw invalid('upiId must be a valid UPI id for UPI linked accounts');
  }
  return {
    method: 'upi',
    accountHolderName,
    accountHolderNameMasked,
    upiId,
    destinationMasked: maskRideUpiId(upiId),
    fingerprint: buildRideLinkedAccountFingerprint({ method: 'upi', accountHolderName, upiId }),
  };
}

const KYC_STATUS_ALIASES: Record<string, RideKycStatus> = {
  pending: 'pending',
  created: 'pending',
  initiated: 'pending',
  not_started: 'pending',
  submitted: 'submitted',
  in_review: 'submitted',
  under_review: 'submitted',
  review: 'submitted',
  processing: 'submitted',
  verified: 'verified',
  approved: 'verified',
  active: 'verified',
  completed: 'verified',
  success: 'verified',
  kyc_verified: 'verified',
  rejected: 'rejected',
  failed: 'rejected',
  declined: 'rejected',
  denied: 'rejected',
  kyc_rejected: 'rejected',
};

/** Normalize a provider KYC status into the locked lowercase enum; unknown -> null (fail closed). */
export function normalizeRideKycStatus(raw: unknown): RideKycStatus | null {
  const key = clean(raw)
    .toLowerCase()
    .replace(/[\s-]+/g, '_');
  if (!key) return null;
  if ((RIDE_KYC_STATUSES as readonly string[]).includes(key)) return key as RideKycStatus;
  return KYC_STATUS_ALIASES[key] ?? null;
}

export function deriveRideLinkedAccountStatus(
  kycStatus: RideKycStatus | string | null | undefined,
): RideLinkedAccountStatus {
  const normalized = normalizeRideKycStatus(kycStatus);
  if (normalized === 'verified') return 'active';
  if (normalized === 'rejected') return 'rejected';
  return 'pending_kyc';
}

/**
 * Fail-closed payout readiness. Ready only when a linked account exists, KYC
 * is verified, the account was created with a live (non-dev) provider and the
 * currently selected provider is also live/configured. Dev adapters can never
 * make a rider payout-ready.
 */
export function evaluateRideLinkedAccountReadiness(
  account: RideLinkedAccountRowLike | null | undefined,
  provider?: RideLinkedAccountProviderState | null,
): RideLinkedAccountReadiness {
  const blockers: string[] = [];
  const push = (blocker: string) => {
    if (blocker && !blockers.includes(blocker)) blockers.push(blocker);
  };

  if (!account) {
    push(RIDE_LINKED_ACCOUNT_BLOCKERS.linkedAccountMissing);
    if (provider && !provider.ok) {
      push(provider.reasonCode || RIDE_LINKED_ACCOUNT_BLOCKERS.providerNotConfigured);
    }
    return {
      ready: false,
      kycStatus: 'not_submitted',
      status: 'not_onboarded',
      blockers,
    };
  }

  const normalizedKyc = normalizeRideKycStatus(account.kycStatus) ?? 'pending';
  if (normalizedKyc === 'rejected') push(RIDE_LINKED_ACCOUNT_BLOCKERS.kycRejected);
  else if (normalizedKyc !== 'verified') push(RIDE_LINKED_ACCOUNT_BLOCKERS.kycNotVerified);

  if (account.live !== true || account.devMode === true) {
    push(RIDE_LINKED_ACCOUNT_BLOCKERS.providerNotLive);
  }
  if (provider) {
    if (!provider.ok) {
      push(provider.reasonCode || RIDE_LINKED_ACCOUNT_BLOCKERS.providerNotConfigured);
    } else if (provider.live !== true || provider.devMode === true) {
      push(RIDE_LINKED_ACCOUNT_BLOCKERS.providerNotLive);
    }
  }

  const status = deriveRideLinkedAccountStatus(normalizedKyc);
  const ready =
    blockers.length === 0 &&
    normalizedKyc === 'verified' &&
    account.live === true &&
    account.devMode !== true &&
    (RIDE_LINKED_ACCOUNT_STATUSES as readonly string[]).includes(status);
  return {
    ready,
    kycStatus: normalizedKyc,
    status,
    blockers,
  };
}
