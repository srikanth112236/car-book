import type {
  CaptainKycStatus,
  PrivacyDeletionCategory,
  PrivacyDeletionReason,
  PrivacyPurpose,
  PrivacyPurposeConsent,
} from './kyc-api';

export type PrivacyTone = 'emerald' | 'amber' | 'neutral' | 'danger';

export type PrivacyPurposeOption = {
  purpose: PrivacyPurpose;
  title: string;
  description: string;
  kyc: boolean;
};

export const PRIVACY_PURPOSE_OPTIONS: readonly PrivacyPurposeOption[] = [
  {
    purpose: 'identity_vehicle_check',
    title: 'Identity & vehicle verification',
    description: 'Checks your DL, RC and consent-based DigiLocker share for eligibility, safety and duplicate-account prevention.',
    kyc: true,
  },
  {
    purpose: 'payout_bank_check',
    title: 'Payout bank/UPI verification',
    description: 'Verifies your bank/UPI account when you set up payouts or claim milestone / Free-Day rewards.',
    kyc: true,
  },
  {
    purpose: 'commute_reminders',
    title: 'Commute reminders',
    description: 'Ride reminders and trip status updates.',
    kyc: false,
  },
  {
    purpose: 'milestone_alerts',
    title: 'Milestone & reward alerts',
    description: 'Milestone progress, bonus and Free-Day reminders.',
    kyc: false,
  },
  {
    purpose: 'offers_and_savings',
    title: 'Offers & savings',
    description: 'Promotional offers, partner benefits and savings tips.',
    kyc: false,
  },
] as const;

export function privacyPurposeLabel(purpose: unknown): string {
  const found = PRIVACY_PURPOSE_OPTIONS.find((option) => option.purpose === purpose);
  return found?.title ?? String(purpose ?? '').replace(/_/g, ' ');
}

export function requiresStrongWithdrawalWarning(purpose: PrivacyPurpose): boolean {
  return purpose === 'identity_vehicle_check' || purpose === 'payout_bank_check';
}

export function withdrawalWarning(purpose: PrivacyPurpose): string {
  switch (purpose) {
    case 'identity_vehicle_check':
      return 'Withdrawing this consent blocks new payout, bonus and Free-Day claims until you give fresh consent and complete identity verification again. Past lawful processing is not undone.';
    case 'payout_bank_check':
      return 'Withdrawing this consent blocks new payout, bonus and Free-Day claims until you give fresh consent and verify your bank/UPI again. Past lawful processing is not undone.';
    case 'commute_reminders':
      return 'Commute reminders and ride update notifications will stop.';
    case 'milestone_alerts':
      return 'Milestone, bonus and Free-Day alert notifications will stop.';
    case 'offers_and_savings':
      return 'Promotional offer and savings notifications will stop.';
    default:
      return 'This purpose will stop processing future notifications.';
  }
}

export function restrictionLabel(code: unknown): string {
  switch (String(code ?? '')) {
    case 'payout_claims_blocked':
      return 'New bonus and Free-Day payouts are blocked until fresh consent and verification.';
    case 'identity_verification_required':
      return 'Identity & vehicle verification consent is required.';
    case 'payout_verification_required':
      return 'Payout bank/UPI verification is required.';
    case 'commute_reminders_disabled':
      return 'Commute reminders are off.';
    case 'offers_and_savings_disabled':
      return 'Offers & savings notifications are off.';
    case 'milestone_alerts_disabled':
      return 'Milestone & reward alerts are off.';
    default:
      return String(code ?? '').replace(/_/g, ' ');
  }
}

export function deletionStatusLabel(status: unknown): string {
  switch (String(status ?? '')) {
    case 'received':
      return 'Request received';
    case 'processing':
      return 'Processing';
    case 'completed':
      return 'Completed';
    case 'partially_retained':
      return 'Completed — some records retained by law';
    case 'none':
    default:
      return 'No deletion request';
  }
}

export function deletionStatusTone(status: unknown): PrivacyTone {
  switch (String(status ?? '')) {
    case 'completed':
      return 'emerald';
    case 'partially_retained':
      return 'amber';
    case 'received':
    case 'processing':
      return 'amber';
    case 'none':
    default:
      return 'neutral';
  }
}

const DELETION_CATEGORY_LABELS: Record<PrivacyDeletionCategory, string> = {
  profile: 'Profile details',
  contact: 'Contact details',
  notification_preferences: 'Notification preferences',
  push_devices: 'Push device tokens',
  unverified_kyc: 'Unverified KYC records',
  verified_kyc: 'Verified KYC status (minimal, retained for payout/fraud legal window)',
  financial_settlement: 'Financial settlement records',
  trip_records: 'Trip records',
  payout_records: 'Payout records',
  tax_invoice_records: 'Tax / invoice records',
  dispute_records: 'Dispute records',
  fraud_audit_logs: 'Fraud & audit logs',
};

export function deletionCategoryLabel(category: unknown): string {
  return DELETION_CATEGORY_LABELS[category as PrivacyDeletionCategory] ?? String(category ?? '').replace(/_/g, ' ');
}

const DELETION_REASON_LABELS: Record<PrivacyDeletionReason, string> = {
  retained_for_legal_or_settlement: 'Retained for legal or settlement obligations',
  statutory_financial_retention: 'Statutory financial retention',
  active_dispute_or_fraud_investigation: 'Active dispute or fraud investigation',
  tax_accounting_retention: 'Tax and accounting retention',
};

export function deletionReasonLabel(reason: unknown): string {
  return DELETION_REASON_LABELS[reason as PrivacyDeletionReason] ?? String(reason ?? '').replace(/_/g, ' ');
}

export function purposeConsentDisplay(input: {
  purpose: PrivacyPurpose;
  kycStatus?: CaptainKycStatus | null;
  notificationPurposeConsents?: Partial<Record<PrivacyPurpose, PrivacyPurposeConsent>> | null;
}): { label: string; tone: PrivacyTone; withdrawnAt?: string | null } {
  const { purpose, kycStatus, notificationPurposeConsents } = input;
  if (purpose === 'identity_vehicle_check' || purpose === 'payout_bank_check') {
    if (!kycStatus) return { label: 'Not given', tone: 'neutral' };
    if (Array.isArray(kycStatus.consentPurposes) && kycStatus.consentPurposes.includes(purpose)) {
      return { label: 'Granted', tone: 'emerald' };
    }
    if (kycStatus.consentWithdrawnAt) {
      return { label: 'Withdrawn', tone: 'amber', withdrawnAt: kycStatus.consentWithdrawnAt };
    }
    return { label: 'Not given', tone: 'neutral' };
  }
  const entry = notificationPurposeConsents?.[purpose];
  if (entry && entry.granted === false) {
    return { label: 'Withdrawn', tone: 'amber', withdrawnAt: entry.withdrawnAt ?? null };
  }
  return { label: 'Active', tone: 'emerald' };
}
