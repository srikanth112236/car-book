import { IsBoolean, IsNotEmpty, IsOptional } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';

export const PRIVACY_DELETION_REQUEST_STATUSES = [
  'received',
  'processing',
  'completed',
  'partially_retained',
] as const;
export type PrivacyDeletionRequestStatus = (typeof PRIVACY_DELETION_REQUEST_STATUSES)[number];

export const PRIVACY_SUBJECT_TYPES = ['captain', 'customer', 'user'] as const;
export type PrivacySubjectType = (typeof PRIVACY_SUBJECT_TYPES)[number];

export const PRIVACY_DELETION_REASON_CODES = [
  'retained_for_legal_or_settlement',
  'statutory_financial_retention',
  'active_dispute_or_fraud_investigation',
  'tax_accounting_retention',
] as const;
export type PrivacyDeletionReasonCode = (typeof PRIVACY_DELETION_REASON_CODES)[number];

export const PRIVACY_DATA_CATEGORIES = [
  'profile',
  'contact',
  'notification_preferences',
  'push_devices',
  'unverified_kyc',
  'verified_kyc',
  'financial_settlement',
  'trip_records',
  'payout_records',
  'tax_invoice_records',
  'dispute_records',
  'fraud_audit_logs',
] as const;
export type PrivacyDataCategory = (typeof PRIVACY_DATA_CATEGORIES)[number];

export const PRIVACY_ACTIVE_RESTRICTIONS = [
  'payout_claims_blocked',
  'identity_verification_required',
  'payout_verification_required',
  'commute_reminders_disabled',
  'offers_and_savings_disabled',
  'milestone_alerts_disabled',
] as const;
export type PrivacyActiveRestriction = (typeof PRIVACY_ACTIVE_RESTRICTIONS)[number];

export interface ConsentWithdrawResponseDto {
  withdrawnPurposes: string[];
  withdrawnAt: string;
  activeRestrictions: PrivacyActiveRestriction[];
}

export interface PrivacyDeletionRequestDto {
  requestId: string;
  subjectType: PrivacySubjectType;
  subjectId: string;
  status: PrivacyDeletionRequestStatus;
  requestedAt: string;
  completedAt: string | null;
  retainedCategories: PrivacyDataCategory[];
  erasedCategories: PrivacyDataCategory[];
  reasonCodes: PrivacyDeletionReasonCode[];
}
