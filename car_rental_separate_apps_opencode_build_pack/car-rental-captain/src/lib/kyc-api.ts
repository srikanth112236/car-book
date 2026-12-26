import { api } from '../api/client';

export type KycStatus = 'unverified' | 'identity_verified' | 'needs_review' | 'rejected';
export type KycConsentPurpose = 'identity_vehicle_check' | 'payout_bank_check';
export type PrivacyPurpose =
  | 'commute_reminders'
  | 'offers_and_savings'
  | 'milestone_alerts'
  | 'identity_vehicle_check'
  | 'payout_bank_check';

export type KycDocCards = {
  dl?: {
    dlNumber?: string | null;
    name?: string | null;
    fatherOrHusbandName?: string | null;
    dob?: string | null;
    status?: string | null;
    bloodGroup?: string | null;
    state?: string | null;
    address?: string | null;
    dateOfIssue?: string | null;
    nonTransportValidTo?: string | null;
    transportValidTo?: string | null;
  };
  rc?: {
    regNo?: string | null;
    ownerName?: string | null;
    ownerFatherName?: string | null;
    ownerCount?: string | number | null;
    maker?: string | null;
    model?: string | null;
    status?: string | null;
    statusAsOn?: string | null;
    fuelType?: string | null;
    vehicleCategory?: string | null;
    vehicleClass?: string | null;
    vehicleColour?: string | null;
    normsType?: string | null;
    seatCapacity?: string | number | null;
    cubicCapacity?: string | number | null;
    manufacturingMonthYear?: string | null;
    isCommercial?: boolean | null;
    rtoCode?: string | null;
    regAuthority?: string | null;
    regDate?: string | null;
    chassis?: string | null;
    engine?: string | null;
    fitnessUpto?: string | null;
    rcExpiryDate?: string | null;
    insuranceUpto?: string | null;
    insuranceCompany?: string | null;
    insurancePolicyNumber?: string | null;
    puccUpto?: string | null;
    puccNumber?: string | null;
    taxUpto?: string | null;
    financed?: boolean | null;
    financer?: string | null;
    permitType?: string | null;
    permitNumber?: string | null;
    permitValidUpto?: string | null;
    permitRegion?: string | null;
    nationalPermitNumber?: string | null;
    nationalPermitUpto?: string | null;
    presentAddress?: string | null;
  };
  aadhaar?: {
    name?: string | null;
    dob?: string | null;
    gender?: string | null;
    maskedAadhaar?: string | null;
    address?: Record<string, any> | string | null;
    status?: string | null;
  };
  bank?: {
    accountHolderName?: string | null;
    ifscCode?: string | null;
    accountMasked?: string | null;
    verified?: boolean;
  };
};

export type CaptainKycStatus = {
  kycStatus: KycStatus;
  identityVerified: boolean;
  bankVerified: boolean;
  nameMatchScore: number | null;
  consentGivenAt: string | null;
  canClaimPayouts: boolean;
  dlMasked?: string;
  rcMasked?: string;
  bankOrUpiMasked?: string;
  consentVersion?: string;
  consentPurposes?: KycConsentPurpose[];
  consentWithdrawnAt?: string | null;
  lastVerifiedAt?: string | null;
  expiresAt?: string | null;
  docCards?: KycDocCards;
};

export type DigiLockerStartResponse = {
  action: 'start';
  sessionId: string;
  redirectUrl: string;
  expiresAt?: string;
  consentGivenAt: string | null;
  consentVersion: string;
  consentPurposes: KycConsentPurpose[];
};

export type DigiLockerCompleteResponse = CaptainKycStatus & { action: 'complete' };

export type ConsentWithdrawResponse = {
  withdrawnPurposes: PrivacyPurpose[];
  withdrawnAt: string;
  activeRestrictions: string[];
};

export type PrivacyDeletionCategory =
  | 'profile'
  | 'contact'
  | 'notification_preferences'
  | 'push_devices'
  | 'unverified_kyc'
  | 'verified_kyc'
  | 'financial_settlement'
  | 'trip_records'
  | 'payout_records'
  | 'tax_invoice_records'
  | 'dispute_records'
  | 'fraud_audit_logs';

export type PrivacyDeletionReason =
  | 'retained_for_legal_or_settlement'
  | 'statutory_financial_retention'
  | 'active_dispute_or_fraud_investigation'
  | 'tax_accounting_retention';

export type PrivacyDeletionRequest = {
  requestId: string;
  subjectType: 'captain' | 'customer' | 'user';
  subjectId: string;
  status: 'received' | 'processing' | 'completed' | 'partially_retained';
  requestedAt: string;
  completedAt: string | null;
  retainedCategories: PrivacyDeletionCategory[];
  erasedCategories: PrivacyDeletionCategory[];
  reasonCodes: PrivacyDeletionReason[];
};

export type PrivacyPurposeConsent = {
  granted: boolean;
  withdrawnAt?: string;
};

export type NotificationPurposePrefsResponse = {
  purposeConsents?: Partial<Record<PrivacyPurpose, PrivacyPurposeConsent>>;
};

export function getCaptainKycStatus(): Promise<CaptainKycStatus> {
  return api<CaptainKycStatus>('/captain/kyc/status');
}

export function verifyVehicleDl(input: {
  dlNumber: string;
  rcNumber: string;
  dlHolderName: string;
  rcHolderName: string;
  dlDob?: string;
  consentGiven: boolean;
  consentPurposes: KycConsentPurpose[];
}): Promise<CaptainKycStatus> {
  return api<CaptainKycStatus>('/captain/kyc/verify-vehicle-dl', {
    method: 'POST',
    body: input,
  });
}

export type VerifyFaceResponse = {
  verified: boolean;
  provider: string;
  live: boolean | null;
  livenessScore: number | null;
  match: boolean | null;
  matchScore: number | null;
  confidence: string | null;
  reasonCode?: string;
};

export function verifyFace(input: {
  selfieBase64?: string;
  selfieUrl?: string;
  referenceImageBase64?: string;
  referenceImageUrl?: string;
  checkLiveness?: boolean;
  threshold?: number;
  consentGiven: boolean;
  consentPurposes: KycConsentPurpose[];
}): Promise<VerifyFaceResponse> {
  return api<VerifyFaceResponse>('/captain/kyc/verify-face', {
    method: 'POST',
    body: input,
  });
}

export function startDigiLockerSession(input: {
  consentGiven: boolean;
  consentPurposes: KycConsentPurpose[];
}): Promise<DigiLockerStartResponse> {
  return api<DigiLockerStartResponse>('/captain/kyc/digilocker/session', {
    method: 'POST',
    body: { action: 'start', ...input },
  });
}

export function completeDigiLockerSession(input: {
  sessionId: string;
  code?: string;
  consentGiven: boolean;
  consentPurposes: KycConsentPurpose[];
}): Promise<DigiLockerCompleteResponse> {
  return api<DigiLockerCompleteResponse>('/captain/kyc/digilocker/session', {
    method: 'POST',
    body: { action: 'complete', ...input },
  });
}

export function verifyBank(input: {
  method: 'bank' | 'upi';
  accountHolderName: string;
  accountNumber?: string;
  ifscCode?: string;
  upiId?: string;
  consentGiven: boolean;
  consentPurposes: KycConsentPurpose[];
}): Promise<CaptainKycStatus> {
  return api<CaptainKycStatus>('/captain/kyc/verify-bank', {
    method: 'POST',
    body: input,
  });
}

export function withdrawConsent(purposes: PrivacyPurpose[]): Promise<ConsentWithdrawResponse> {
  return api<ConsentWithdrawResponse>('/privacy/consent/withdraw', {
    method: 'POST',
    body: { purposes },
  });
}

export function requestDeletion(): Promise<PrivacyDeletionRequest> {
  return api<PrivacyDeletionRequest>('/privacy/deletion-request', {
    method: 'POST',
    body: {},
  });
}

export function getDeletionStatus(): Promise<PrivacyDeletionRequest | { status: 'none' }> {
  return api<PrivacyDeletionRequest | { status: 'none' }>('/privacy/deletion-request/status');
}

export function getNotificationPurposePrefs(): Promise<NotificationPurposePrefsResponse> {
  return api<NotificationPurposePrefsResponse>('/notifications/preferences');
}
