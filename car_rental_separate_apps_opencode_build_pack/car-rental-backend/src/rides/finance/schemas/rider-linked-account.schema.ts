import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';
import { fieldEncryptionPlugin } from '../../../common/security/field-encryption';

export type RiderLinkedAccountDocument = HydratedDocument<RiderLinkedAccount>;

/**
 * Local Rides rider payout linked account (Phase 5.1).
 *
 * One row per (companyId, riderId). Raw bank account number / IFSC / UPI id /
 * account holder name are stored encrypted (AES-256-GCM via
 * `fieldEncryptionPlugin` + service-side `encryptValue`) and are never exposed
 * by APIs or audits; only the masked destination/holder are persisted for
 * display. KYC status is the provider-verified lowercase enum.
 *
 * Index names/keys MUST match `src/rides/schemas/rides-index-manifest.ts`.
 */
@Schema({ timestamps: true, collection: 'rider_linked_accounts' })
export class RiderLinkedAccount {
  @Prop({ required: true }) companyId: string;
  @Prop({ required: true }) riderId: string;

  @Prop({ required: true }) provider: string;
  @Prop({ required: true }) providerAccountId: string;

  @Prop({ required: true, enum: ['bank', 'upi'] }) method: string;

  /** Encrypted account holder name (never returned raw). */
  @Prop({ required: true }) accountHolderName: string;
  /** Encrypted bank account number (bank method only). */
  @Prop() bankAccountNumber?: string;
  /** Encrypted IFSC code (bank method only). */
  @Prop() ifscCode?: string;
  /** Encrypted UPI id (upi method only). */
  @Prop() upiId?: string;

  @Prop({ required: true }) destinationMasked: string;
  @Prop({ required: true }) accountHolderNameMasked: string;
  @Prop({ required: true }) destinationFingerprint: string;

  @Prop({ required: true, enum: ['pending', 'submitted', 'verified', 'rejected'] }) kycStatus: string;
  @Prop({ type: Date }) kycVerifiedAt?: Date;
  @Prop() kycRejectionReason?: string;

  @Prop({ required: true, enum: ['pending_kyc', 'active', 'rejected'] }) status: string;
  @Prop({ default: false }) live: boolean;
  @Prop({ default: false }) devMode: boolean;
  @Prop() disclosure?: string;

  @Prop() createdBy?: string;
  @Prop() updatedBy?: string;
  @Prop({ default: 0 }) version: number;
}

export const RiderLinkedAccountSchema = SchemaFactory.createForClass(RiderLinkedAccount);
RiderLinkedAccountSchema.plugin(fieldEncryptionPlugin);
RiderLinkedAccountSchema.index(
  { companyId: 1, riderId: 1 },
  { unique: true, name: 'ux_rider_linked_accounts_company_rider' },
);
RiderLinkedAccountSchema.index(
  { provider: 1, providerAccountId: 1 },
  { name: 'ix_rider_linked_accounts_provider_account' },
);
RiderLinkedAccountSchema.index(
  { companyId: 1, kycStatus: 1, updatedAt: -1 },
  { name: 'ix_rider_linked_accounts_company_kyc_updated' },
);
