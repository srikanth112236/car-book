import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';
import { RIDE_REFERRAL_OWNER_TYPES } from '../referral.rules';

export type ReferralCodeDocument = HydratedDocument<ReferralCode>;

/**
 * Referral code per owner (P1.2, collection `referral_codes`).
 * One active code per (companyId, ownerType, ownerId); codes are globally
 * unique per tenant for unambiguous deep-link resolution.
 *
 * Collection + index names/keys MUST match
 * `src/rides/schemas/rides-index-manifest.ts` (`referral_codes`).
 */
@Schema({ timestamps: true, collection: 'referral_codes' })
export class ReferralCode {
  @Prop({ required: true }) codeId: string;
  @Prop({ required: true }) companyId: string;
  @Prop({ required: true, enum: RIDE_REFERRAL_OWNER_TYPES }) ownerType: string;
  @Prop({ required: true }) ownerId: string;
  @Prop({ required: true }) code: string;
  @Prop({ default: true }) active: boolean;

  createdAt?: Date;
  updatedAt?: Date;
}

export const ReferralCodeSchema = SchemaFactory.createForClass(ReferralCode);

// Keep index names/keys in sync with rides-index-manifest.ts (`referral_codes`).
ReferralCodeSchema.index(
  { codeId: 1 },
  { unique: true, name: 'ux_referral_codes_code_id' },
);
ReferralCodeSchema.index(
  { companyId: 1, code: 1 },
  { unique: true, name: 'ux_referral_codes_company_code' },
);
ReferralCodeSchema.index(
  { companyId: 1, ownerType: 1, ownerId: 1 },
  { unique: true, name: 'ux_referral_codes_company_owner' },
);
