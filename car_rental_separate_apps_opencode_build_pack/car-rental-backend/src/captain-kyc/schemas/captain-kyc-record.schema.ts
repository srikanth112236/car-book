import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';
import {
  KYC_CONSENT_PURPOSES,
  KYC_DEFAULTS,
  KYC_STATUSES,
  type KycConsentPurpose,
  type KycStatus,
} from '../captain-kyc.constants';

export type CaptainKycRecordDocument = HydratedDocument<CaptainKycRecord>;

/**
 * Captain KYC record (collection `captain_kyc_records`).
 *
 * Data minimization by design: only peppered hashes, masked references,
 * provider metadata and consent audit timestamps are stored. Raw DL/RC
 * numbers, bank account/IFSC/UPI values and ID images are never fields here.
 *
 * Indexes MUST stay in sync with `delivery-index-manifest.ts`
 * (`captainkycrecords`).
 */
@Schema({ timestamps: true, collection: 'captain_kyc_records' })
export class CaptainKycRecord {
  @Prop({ required: true }) recordId: string;
  @Prop({ required: true }) companyId: string;
  @Prop({ required: true }) captainId: string;

  @Prop({ required: true, type: String, enum: KYC_STATUSES, default: 'unverified' }) status: KycStatus;
  @Prop({ default: false }) identityVerified: boolean;
  @Prop({ type: Date, default: null }) identityVerifiedAt?: Date | null;
  @Prop({ default: false }) bankVerified: boolean;
  @Prop({ type: Date, default: null }) bankVerifiedAt?: Date | null;

  /** Deterministic peppered hashes used only for duplicate/fraud checks and bank cache. */
  @Prop({ select: false, index: false }) dlHash?: string;
  @Prop({ select: false, index: false }) rcHash?: string;
  @Prop({ select: false, index: false }) bankOrUpiHash?: string;
  /** Hash confirmed by the bank verification provider (cache marker). */
  @Prop({ select: false, index: false }) bankVerifiedForHash?: string;

  /** Safe display masks (never raw identifiers). */
  @Prop() dlMasked?: string;
  @Prop() rcMasked?: string;
  @Prop() bankOrUpiMasked?: string;
  /** Non-sensitive verified card display snapshots returned by API Sathi. */
  @Prop({ type: Object, default: null }) verifiedCards?: Record<string, any> | null;

  /** Cross-match score between normalized DL and RC holder names (0..1). */
  @Prop({ type: Number, default: null, min: 0, max: 1 }) nameMatchScore?: number | null;

  /** Non-sensitive verification metadata / opaque provider references. */
  @Prop() provider?: string;
  @Prop() providerRefId?: string;
  /** Pending DigiLocker session reference (opaque, cleared on completion). */
  @Prop() digilockerSessionRef?: string;
  @Prop({ type: Date }) digilockerSessionExpiresAt?: Date;
  @Prop() rejectionReasonCode?: string;
  @Prop() reviewReason?: string;

  /** Explicit itemized consent audit (no consent defaults to true). */
  @Prop({ type: Date, default: null }) consentGivenAt: Date | null;
  @Prop({ required: true, default: KYC_DEFAULTS.consentVersion }) consentVersion: string;
  @Prop({ type: [{ type: String, enum: KYC_CONSENT_PURPOSES }], default: [] })
  consentPurposes: KycConsentPurpose[];
  @Prop({ type: Date, default: null }) consentWithdrawnAt: Date | null;
  @Prop({ type: Date, default: null }) lastVerifiedAt: Date | null;
  /** TTL retention timestamp for unverified/abandoned records; null once identity_verified. */
  @Prop({ type: Date, default: null }) expiresAt: Date | null;

  @Prop({ default: 0, min: 0 }) version: number;
}

export const CaptainKycRecordSchema = SchemaFactory.createForClass(CaptainKycRecord);

// Keep names/keys in sync with delivery-index-manifest.ts (`captainkycrecords`).
CaptainKycRecordSchema.index(
  { companyId: 1, captainId: 1 },
  { unique: true, name: 'ux_captainkycrecords_company_captain' },
);
CaptainKycRecordSchema.index(
  { companyId: 1, dlHash: 1, status: 1 },
  { name: 'ix_captainkycrecords_company_dl_hash' },
);
CaptainKycRecordSchema.index(
  { companyId: 1, rcHash: 1, status: 1 },
  { name: 'ix_captainkycrecords_company_rc_hash' },
);
CaptainKycRecordSchema.index(
  { companyId: 1, bankOrUpiHash: 1 },
  { name: 'ix_captainkycrecords_company_bank_hash' },
);
CaptainKycRecordSchema.index(
  { status: 1, expiresAt: 1 },
  { name: 'ix_captainkycrecords_expiry_status' },
);
