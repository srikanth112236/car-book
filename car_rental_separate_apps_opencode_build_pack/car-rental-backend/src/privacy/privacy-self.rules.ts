import {
  PRIVACY_ACTIVE_RESTRICTIONS,
  type PrivacyActiveRestriction,
  type PrivacyDataCategory,
  type PrivacyDeletionReasonCode,
  type PrivacyDeletionRequestStatus,
} from './privacy-self.constants';
import {
  isPrivacyConsentPurpose,
  type PrivacyConsentPurpose,
} from '../captain-kyc/captain-kyc.constants';

export const KYC_PRIVACY_PURPOSES: readonly PrivacyConsentPurpose[] = [
  'identity_vehicle_check',
  'payout_bank_check',
];

export function isKycPrivacyPurpose(purpose: unknown): purpose is PrivacyConsentPurpose {
  return purpose === 'identity_vehicle_check' || purpose === 'payout_bank_check';
}

/** Deduplicate + validate withdrawal purposes in stable enum order. */
export function normalizeWithdrawPurposes(raw: unknown): PrivacyConsentPurpose[] {
  const requested = new Set<string>(
    Array.isArray(raw) ? raw.map((entry) => String(entry ?? '').trim()) : [],
  );
  const out: PrivacyConsentPurpose[] = [];
  for (const purpose of [
    'commute_reminders',
    'offers_and_savings',
    'milestone_alerts',
    'identity_vehicle_check',
    'payout_bank_check',
  ] as PrivacyConsentPurpose[]) {
    if (requested.has(purpose) && isPrivacyConsentPurpose(purpose)) out.push(purpose);
  }
  return out;
}

export function activeRestrictionsForWithdrawnPurposes(
  purposes: PrivacyConsentPurpose[],
): PrivacyActiveRestriction[] {
  const set = new Set<PrivacyActiveRestriction>();
  if (purposes.includes('identity_vehicle_check')) {
    set.add('payout_claims_blocked');
    set.add('identity_verification_required');
    set.add('payout_verification_required');
  }
  if (purposes.includes('payout_bank_check')) {
    set.add('payout_claims_blocked');
    set.add('payout_verification_required');
  }
  if (purposes.includes('commute_reminders')) set.add('commute_reminders_disabled');
  if (purposes.includes('offers_and_savings')) set.add('offers_and_savings_disabled');
  if (purposes.includes('milestone_alerts')) set.add('milestone_alerts_disabled');
  return PRIVACY_ACTIVE_RESTRICTIONS.filter((restriction) => set.has(restriction));
}

export interface DeletionErasureClassificationInput {
  hasUnverifiedKyc: boolean;
  hasVerifiedKyc: boolean;
}

export interface DeletionErasureClassification {
  erasedCategories: PrivacyDataCategory[];
  retainedCategories: PrivacyDataCategory[];
  reasonCodes: PrivacyDeletionReasonCode[];
  status: PrivacyDeletionRequestStatus;
}

/**
 * Retention-aware deletion classification: optional profile/preferences/
 * unverified-KYC data is erased, while financial/tax/trip/dispute/fraud records
 * required for statutory retention or legal claims are kept and reported.
 */
export function classifyDeletionErasure(
  input: DeletionErasureClassificationInput,
): DeletionErasureClassification {
  const erasedCategories: PrivacyDataCategory[] = [
    'profile',
    'contact',
    'notification_preferences',
    'push_devices',
  ];
  if (input?.hasUnverifiedKyc) erasedCategories.push('unverified_kyc');

  const retainedCategories: PrivacyDataCategory[] = [];
  if (input?.hasVerifiedKyc) retainedCategories.push('verified_kyc');
  retainedCategories.push(
    'financial_settlement',
    'trip_records',
    'payout_records',
    'tax_invoice_records',
    'dispute_records',
    'fraud_audit_logs',
  );

  const reasonCodes: PrivacyDeletionReasonCode[] = [
    'retained_for_legal_or_settlement',
    'statutory_financial_retention',
    'active_dispute_or_fraud_investigation',
    'tax_accounting_retention',
  ];
  return {
    erasedCategories,
    retainedCategories,
    reasonCodes,
    status: retainedCategories.length > 0 ? 'partially_retained' : 'completed',
  };
}
