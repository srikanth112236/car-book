import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';
import {
  DELIVERY_PHONE_PATTERN,
  RIDER_VEHICLE_CLASSES,
} from '../../contracts/common.dto';

export type RiderDocument = HydratedDocument<Rider>;

export const RIDER_STATUSES = ['pending_kyc', 'active', 'suspended', 'inactive', 'blocked'] as const;
export type RiderStatus = (typeof RIDER_STATUSES)[number];

export const RIDER_ONBOARDING_STATUSES = [
  'registered',
  'pending_kyc',
  'active',
  'suspended',
] as const;
export type RiderOnboardingStatus = (typeof RIDER_ONBOARDING_STATUSES)[number];

export const RIDER_KYC_STATUSES = ['pending', 'under_review', 'approved', 'rejected', 'expired'] as const;
export type RiderKycStatus = (typeof RIDER_KYC_STATUSES)[number];

/**
 * Denormalised subscription snapshot used by the dispatch eligibility gate
 * (the authoritative subscription rows live in `ridersubscriptions`, Track 5).
 */
export const RIDER_SUBSCRIPTION_SNAPSHOT_STATUSES = [
  'none',
  'scheduled',
  'active',
  'renewal_due',
  'grace',
  'past_due',
  'expired',
  'cancelled_at_period_end',
  'admin_suspended',
] as const;
export type RiderSubscriptionSnapshotStatus =
  (typeof RIDER_SUBSCRIPTION_SNAPSHOT_STATUSES)[number];

/**
 * Rider profile + dispatch-eligibility fields (Chunk 3.1, collection `riders`).
 *
 * PII: raw phone is stored for identity/lookup; APIs must mask it. Indexes
 * match `delivery-index-manifest.ts` (`ux_riders_company_phone` unique
 * per tenant, status and KYC queues).
 */
@Schema({ timestamps: true, collection: 'riders' })
export class Rider {
  @Prop({ required: true }) riderId: string;
  @Prop({ required: true }) companyId: string;
  @Prop({ required: true, match: DELIVERY_PHONE_PATTERN }) phone: string;
  @Prop({ type: Date }) phoneVerifiedAt?: Date;
  @Prop() fullName?: string;
  @Prop() email?: string;
  @Prop({ select: false }) passwordHash?: string;
  @Prop({ select: false }) passwordResetTokenHash?: string;
  @Prop({ type: Date }) passwordResetExpiresAt?: Date;
  @Prop() city?: string;
  @Prop({ enum: ['en', 'hi', 'te', 'kn', 'ta'], default: 'en' }) preferredLanguage?: string;
  @Prop({ type: Object, default: {} }) emergencyContact: Record<string, any>;

  @Prop({ required: true, enum: RIDER_STATUSES, default: 'pending_kyc' }) status: string;
  @Prop({ required: true, enum: RIDER_ONBOARDING_STATUSES, default: 'pending_kyc' }) onboardingStatus: string;
  @Prop({ required: true, enum: RIDER_KYC_STATUSES, default: 'pending' }) kycStatus: string;
  @Prop({ type: Date }) kycVerifiedAt?: Date;
  @Prop() kycRejectionReason?: string;
  /** Chunk 7.2 admin KYC review metadata (no raw PII). */
  @Prop() kycReviewNote?: string;
  @Prop({ type: Date }) kycReviewedAt?: Date;
  @Prop() kycReviewedBy?: string;

  /** Eligibility snapshots (authoritative docs/vehicles/subscriptions link by id). */
  @Prop({ default: false }) documentsVerified: boolean;
  /** Safe boolean synced from staged captain KYC (never exposes KYC/PII fields). */
  @Prop({ default: false }) identityVerified: boolean;
  @Prop({ type: Date }) documentsExpireAt?: Date;
  @Prop() activeVehicleId?: string;
  @Prop({ type: [String], enum: RIDER_VEHICLE_CLASSES, default: [] }) vehicleClasses: string[];
  @Prop({ type: [String], default: [] }) zoneIds: string[];

  /** Suspension / cooldown / penalty gates (Chunk 3.2 hard eligibility checks). */
  @Prop({ default: false }) suspended: boolean;
  @Prop({ type: Date }) suspendedAt?: Date;
  @Prop({ type: Date }) suspendedUntil?: Date;
  @Prop() suspensionReason?: string;
  @Prop({ type: Date }) cooldownUntil?: Date;
  @Prop({ type: Date }) penaltyHoldUntil?: Date;
  @Prop({ default: false }) supportBlocked: boolean;

  /** Subscription eligibility snapshot (D4/D5; rolling daily/weekly/monthly). */
  @Prop({ required: true, enum: RIDER_SUBSCRIPTION_SNAPSHOT_STATUSES, default: 'none' })
  subscriptionStatus: string;
  @Prop() subscriptionPlanCode?: string;
  @Prop({ type: Date }) subscriptionExpiresAt?: Date;
  @Prop({ type: Date }) subscriptionGraceEndsAt?: Date;
  @Prop({ min: 0 }) jobQuotaFairUse?: number;
  @Prop({ default: 0, min: 0 }) jobsUsedInPeriod: number;
  /** Chunk 5.7 usage idempotency marker for snapshot-only riders (no subscription row). */
  @Prop({ type: [String], default: [] }) usageCountedJobIds: string[];
  @Prop({ type: Date }) lastJobCompletedAt?: Date;
  /** Matching priority snapshot from the plan (clamped 5-10 by score engine). */
  @Prop({ default: 5, min: 0, max: 10 }) priorityDispatchWeight: number;

  /** Performance signals used by matching/penalties (Chunk 3.3). */
  @Prop({ default: 0, min: 0, max: 5 }) rating: number;
  @Prop({ default: 0, min: 0 }) ratingCount: number;
  @Prop({ default: 0, min: 0, max: 100 }) acceptanceRate: number;
  @Prop({ default: 0, min: 0, max: 100 }) completionRate: number;
  @Prop({ default: 0, min: 0 }) completedJobs: number;
  @Prop({ default: 0, min: 0 }) cancelledJobs: number;
  /** Recent-window cancellation / warning counters + per-zone completion counts for scoring. */
  @Prop({ default: 0, min: 0 }) recentCancellations: number;
  @Prop({ default: 0, min: 0 }) activeWarnings: number;
  @Prop({ type: Object, default: {} }) zoneJobCounts: Record<string, number>;

  /** Chunk 5.9 append-only ledger snapshot: signed available balance + lifetime totals. */
  @Prop({ default: 0 }) ledgerBalance: number;
  @Prop({ default: 0, min: 0 }) lifetimeEarnings: number;
  @Prop({ default: 0, min: 0 }) lifetimePenalties: number;
  @Prop({ default: 0, min: 0 }) totalPaidOut: number;
  @Prop({ type: Date }) lastPayoutAt?: Date;
  /** Masked payout destination snapshot only; full bank/UPI details are never returned by APIs. */
  @Prop() payoutMethod?: string;
  @Prop() payoutDestinationMasked?: string;
  /**
   * Chunk 8.1 encrypted payout destination details for live payout providers
   * (bankAccountNumber/ifscCode/upiId encrypted with FIELD_ENCRYPTION_KEY;
   * never serialized in API responses or audits).
   */
  @Prop({ type: Object, default: {} }) payoutDetails: Record<string, any>;

  @Prop({ type: Date }) lastLoginAt?: Date;
  @Prop({ type: Date }) lastActiveAt?: Date;

  /** Rider OTP login state (Chunk 5.1): keyed hash only, never the raw OTP. */
  @Prop() authOtpRequestId?: string;
  @Prop() authOtpHash?: string;
  @Prop({ type: Date }) authOtpExpiresAt?: Date;
  @Prop({ default: 0, min: 0 }) authOtpAttempts: number;
  @Prop() authOtpDeviceId?: string;
  @Prop() authOtpChannel?: string;
  @Prop({ type: Date }) authOtpSentAt?: Date;
  @Prop({ type: Date }) authOtpLastRequestAt?: Date;
  @Prop({ type: Date }) authOtpConsumedAt?: Date;
  @Prop() authLastDeviceId?: string;

  /** Shift-start selfie/liveness state (Chunk 5.3); raw captures/nonces never stored. */
  @Prop({ type: Date }) shiftSelfieVerifiedAt?: Date;
  @Prop({ type: Date }) shiftSelfieExpiresAt?: Date;
  @Prop({ type: Date }) shiftSelfieLastAttemptAt?: Date;
  @Prop() shiftSelfieLastStatus?: string;
  @Prop() shiftSelfieLastReason?: string;
  @Prop() shiftSelfieLastDeviceId?: string;
  @Prop() shiftSelfieLastReferenceHash?: string;
  @Prop({ type: Date }) shiftSelfieFailedAt?: Date;
  @Prop() shiftSelfieChallengeHash?: string;
  @Prop({ type: Date }) shiftSelfieChallengeExpiresAt?: Date;
  @Prop() shiftSelfieChallengeDeviceId?: string;

  /**
   * Controlled pilot ops import provenance (non-synthetic). Present only on
   * rows created by the audited ops import CLI; used for idempotency/audit.
   */
  @Prop({ type: Object }) opsImport?: Record<string, any>;
}

export const RiderSchema = SchemaFactory.createForClass(Rider);
// Keep index names/keys in sync with delivery-index-manifest.ts (`riders`).
RiderSchema.index({ companyId: 1, phone: 1 }, { unique: true, name: 'ux_riders_company_phone' });
RiderSchema.index({ companyId: 1, status: 1 }, { name: 'ix_riders_company_status' });
RiderSchema.index({ companyId: 1, kycStatus: 1 }, { name: 'ix_riders_company_kyc' });
