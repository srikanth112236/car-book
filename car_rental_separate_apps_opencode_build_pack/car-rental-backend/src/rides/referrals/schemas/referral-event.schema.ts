import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';
import {
  RIDE_REFERRAL_EVENT_STATUSES,
  RIDE_REFERRAL_OWNER_TYPES,
} from '../referral.rules';

export type ReferralEventDocument = HydratedDocument<ReferralEvent>;

/**
 * Referral application + qualification/reward record (P1.2, collection
 * `referral_events`). One event per referee per tenant (unique
 * company+referee). Rewards credit exactly once at qualification:
 * captain owners via incentive ledger entries, customer owners via
 * ride-discount credit balances (drawn by the v3 discount engine).
 * Only SHA-256 device/phone hashes are stored, never raw values.
 *
 * Collection + index names/keys MUST match
 * `src/rides/schemas/rides-index-manifest.ts` (`referral_events`).
 */
@Schema({ timestamps: true, collection: 'referral_events' })
export class ReferralEvent {
  @Prop({ required: true }) eventId: string;
  @Prop({ required: true }) companyId: string;
  @Prop({ required: true }) codeId: string;
  @Prop({ required: true }) code: string;

  @Prop({ required: true, enum: RIDE_REFERRAL_OWNER_TYPES }) referrerType: string;
  @Prop({ required: true }) referrerId: string;
  @Prop({ required: true, enum: RIDE_REFERRAL_OWNER_TYPES }) refereeType: string;
  @Prop({ required: true }) refereeId: string;

  @Prop({ required: true, enum: RIDE_REFERRAL_EVENT_STATUSES, default: 'pending' })
  status: string;
  @Prop({ required: true }) qualificationRule: string;
  @Prop({ default: 0, min: 0 }) qualificationProgress: number;

  @Prop() refereeVehicleClass?: string;
  @Prop({ default: 0, min: 0 }) referrerRewardPaise: number;
  @Prop({ default: 0, min: 0 }) refereeRewardPaise: number;
  @Prop({ type: Date }) referrerRewardedAt?: Date;
  @Prop({ type: Date }) refereeRewardedAt?: Date;
  @Prop() referrerLedgerEntryId?: string;
  @Prop() refereeLedgerEntryId?: string;

  @Prop() deviceFingerprintHash?: string;
  @Prop() phoneHash?: string;
  @Prop() secondaryPhoneHash?: string;
  /** Hashed payout account/UPI/card signal (same-bank/UPI anti-fraud graph). */
  @Prop() accountHash?: string;
  /** Hashed normalized address/pincode cluster (address-cluster graph block). */
  @Prop() addressClusterHash?: string;
  @Prop({ type: Date }) qualifiedAt?: Date;
  @Prop({ type: Date }) rewardedAt?: Date;
  @Prop() rejectionReason?: string;
  /** Set when monthly platform budget cap pauses reward payout until next IST cycle. */
  @Prop() pauseReason?: string;
  @Prop({ type: Date }) pausedAt?: Date;
  @Prop({ default: 0 }) version: number;

  createdAt?: Date;
  updatedAt?: Date;
}

export const ReferralEventSchema = SchemaFactory.createForClass(ReferralEvent);

// Keep index names/keys in sync with rides-index-manifest.ts (`referral_events`).
ReferralEventSchema.index(
  { eventId: 1 },
  { unique: true, name: 'ux_referral_events_event_id' },
);
ReferralEventSchema.index(
  { companyId: 1, refereeType: 1, refereeId: 1 },
  { unique: true, name: 'ux_referral_events_company_referee' },
);
ReferralEventSchema.index(
  { companyId: 1, referrerType: 1, referrerId: 1, createdAt: -1 },
  { name: 'ix_referral_events_company_referrer_created' },
);
ReferralEventSchema.index(
  { companyId: 1, status: 1, createdAt: -1 },
  { name: 'ix_referral_events_company_status_created' },
);
ReferralEventSchema.index(
  { companyId: 1, deviceFingerprintHash: 1 },
  { name: 'ix_referral_events_company_device_hash' },
);
ReferralEventSchema.index(
  { companyId: 1, phoneHash: 1 },
  { name: 'ix_referral_events_company_phone_hash' },
);
