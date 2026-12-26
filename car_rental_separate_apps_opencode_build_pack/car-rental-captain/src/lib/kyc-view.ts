import type { CaptainKycStatus, KycConsentPurpose, KycStatus } from './kyc-api';

export type KycBadgeTone = 'emerald' | 'amber' | 'danger' | 'neutral';

export const KYC_CONSENT_PURPOSE_LABELS: Record<KycConsentPurpose, string> = {
  identity_vehicle_check: 'Identity & vehicle check (DL, RC, DigiLocker)',
  payout_bank_check: 'Payout bank/UPI verification',
};

export function kycStatusLabel(status: unknown): string {
  switch (String(status ?? '').trim()) {
    case 'identity_verified':
      return 'Identity verified';
    case 'needs_review':
      return 'Needs review';
    case 'rejected':
      return 'Verification rejected';
    case 'unverified':
    default:
      return 'Not verified yet';
  }
}

export function kycStatusTone(status: unknown): KycBadgeTone {
  switch (String(status ?? '').trim()) {
    case 'identity_verified':
      return 'emerald';
    case 'rejected':
      return 'danger';
    case 'needs_review':
      return 'amber';
    default:
      return 'neutral';
  }
}

export function kycStatusDescription(status: CaptainKycStatus | null | undefined): string {
  if (!status) return 'Checking your verification status…';
  if (status.identityVerified) {
    return status.bankVerified
      ? 'Identity and payout account are verified. You can receive payouts and claim rewards.'
      : 'Identity and vehicle are verified. Bank/UPI is verified only when you set up payouts or claim rewards.';
  }
  switch (status.kycStatus) {
    case 'needs_review':
      return 'The names on your DL and RC differ. Our team will review your documents.';
    case 'rejected':
      return 'Verification was not successful. Check your DL/RC or payout details and try again.';
    case 'unverified':
    default:
      return 'Step 1: verify your driving licence and vehicle RC — no document photos required.';
  }
}

export function identityBadge(status: CaptainKycStatus | null | undefined): {
  label: string;
  tone: KycBadgeTone;
} {
  if (!status) return { label: 'Identity not verified', tone: 'neutral' };
  if (status.identityVerified) return { label: 'Verified Pilot', tone: 'emerald' };
  switch (status.kycStatus) {
    case 'needs_review':
      return { label: 'Name review pending', tone: 'amber' };
    case 'rejected':
      return { label: 'Verification rejected', tone: 'danger' };
    case 'unverified':
    default:
      return { label: 'Identity not verified', tone: 'amber' };
  }
}

export function bankBadge(status: CaptainKycStatus | null | undefined): {
  label: string;
  tone: KycBadgeTone;
} {
  if (!status) return { label: 'Verified at payout', tone: 'neutral' };
  if (status.canClaimPayouts) return { label: 'Payouts enabled', tone: 'emerald' };
  if (status.bankVerified) return { label: 'Bank verified', tone: 'emerald' };
  return { label: 'Verified at payout', tone: 'amber' };
}

export function maskedOrFallback(masked: unknown, fallback: string): string {
  const value = String(masked ?? '').trim();
  return value && value.includes('*') ? value : fallback;
}

export function formatNameMatchScore(score: unknown): string {
  if (score === null || score === undefined || score === '') return '—';
  const numeric = Number(score);
  if (!Number.isFinite(numeric)) return '—';
  const clamped = Math.max(0, Math.min(1, numeric));
  return `${Math.round(clamped * 100)}%`;
}

export function formatKycDate(value: unknown): string {
  if (!value) return 'Not recorded';
  const date = value instanceof Date ? value : new Date(String(value));
  if (!Number.isFinite(date.getTime())) return 'Not recorded';
  return date.toISOString().slice(0, 10);
}

const FORM_ERROR_DETAILS: Record<string, string> = {
  DL_FORMAT_INVALID: 'Enter a valid driving licence number (for example KA0120230001234).',
  RC_FORMAT_INVALID: 'Enter a valid vehicle RC number (for example KA01AB1234).',
  BANK_ACCOUNT_FORMAT_INVALID: 'Enter a valid bank account number (6–18 digits).',
  IFSC_FORMAT_INVALID: 'Enter a valid 11-character IFSC code (for example HDFC0001234).',
  UPI_FORMAT_INVALID: 'Enter a valid UPI ID (for example name@bank).',
  BANK_OR_UPI_FORMAT_INVALID: 'Enter valid bank or UPI payout details.',
  SESSION_ID_REQUIRED: 'Start DigiLocker verification again to continue.',
};

/** Map backend KYC error codes/reason codes to plain-language captain messages. */
export function kycErrorMessage(
  error: unknown,
  fallback = 'Something went wrong. Please try again.',
): string {
  const err = error as any;
  const code = String(err?.code ?? err?.payload?.code ?? '').trim();
  const reasonCode = String(err?.reasonCode ?? err?.payload?.reasonCode ?? '').trim();
  if (code === 'KYC_FORMAT_INVALID') {
    return (
      FORM_ERROR_DETAILS[reasonCode] ??
      'Please check the document or payout details and try again.'
    );
  }
  if (code === 'CONSENT_REQUIRED') {
    return 'Please tick the consent checkbox before continuing.';
  }
  if (code === 'DUPLICATE_IDENTITY') {
    return 'These documents or payout details are already linked to another verified pilot account.';
  }
  if (code === 'KYC_INCOMPLETE') {
    return 'Complete your identity verification first.';
  }
  if (code === 'BANK_VERIFICATION_REQUIRED') {
    return reasonCode === 'PAYOUT_CONSENT_REQUIRED'
      ? 'Allow payout bank/UPI verification consent to continue.'
      : 'Verify your bank/UPI payout account to continue.';
  }
  if (code === 'KYC_PROVIDER_UNAVAILABLE') {
    return 'Verification service is temporarily unavailable. Please try again shortly.';
  }
  if (error instanceof Error && error.message) return error.message;
  return fallback;
}

export function consentPurposesLabel(purposes: unknown): string {
  if (!Array.isArray(purposes) || purposes.length === 0) return 'None recorded';
  return purposes
    .map((purpose) => KYC_CONSENT_PURPOSE_LABELS[purpose as KycConsentPurpose] ?? String(purpose))
    .join(' · ');
}

export function kycStatusKey(status: KycStatus | undefined): KycStatus {
  return status ?? 'unverified';
}
