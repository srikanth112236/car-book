import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';
import { RIDE_PASS_TRIAL_STATUSES } from '../ride-pass-autopay.rules';

export type CustomerPassTrialDocument = HydratedDocument<CustomerPassTrial>;

/**
 * Kwiqdo Pass trial eligibility + lifecycle record (P1.5, collection
 * `customer_pass_trials`).
 *
 * One row per `(companyId, customerId)` (unique) enforces one lifetime trial
 * claim per customer. A claimed trial points at its `passId` in
 * `customer_passes` (same monthly benefits, short `periodEnd`); status moves
 * `pending_payment -> active -> converted | expired | refunded`.
 *
 * Collection + index names/keys MUST match
 * `src/rides/schemas/rides-index-manifest.ts` (`customer_pass_trials`).
 */
@Schema({ timestamps: true, collection: 'customer_pass_trials' })
export class CustomerPassTrial {
  @Prop({ required: true }) trialId: string;
  @Prop({ required: true }) companyId: string;
  @Prop({ required: true }) customerId: string;
  @Prop({ required: true }) passId: string;
  @Prop({ required: true }) planId: string;
  @Prop({ required: true, min: 0 }) pricePaise: number;
  @Prop({ required: true, min: 1 }) trialDays: number;
  @Prop({ default: true }) autoConvert: boolean;
  @Prop({ required: true, enum: RIDE_PASS_TRIAL_STATUSES, default: 'pending_payment' })
  status: string;
  @Prop({ required: true, type: Date }) periodStart: Date;
  @Prop({ required: true, type: Date }) periodEnd: Date;
  @Prop({ type: Date }) activatedAt?: Date;
  @Prop({ type: Date }) convertedAt?: Date;
  @Prop() convertedPassId?: string;
  @Prop({ type: Date }) expiredAt?: Date;
  @Prop({ type: Date }) refundedAt?: Date;
  @Prop() createdBy?: string;
  @Prop({ default: 0 }) version: number;
  createdAt?: Date;
  updatedAt?: Date;
}

export const CustomerPassTrialSchema = SchemaFactory.createForClass(CustomerPassTrial);

// Keep index names/keys in sync with rides-index-manifest.ts (`customer_pass_trials`).
CustomerPassTrialSchema.index(
  { trialId: 1 },
  { unique: true, name: 'ux_customer_pass_trials_trial_id' },
);
CustomerPassTrialSchema.index(
  { companyId: 1, customerId: 1 },
  { unique: true, name: 'ux_customer_pass_trials_customer' },
);
CustomerPassTrialSchema.index(
  { companyId: 1, passId: 1 },
  { name: 'ix_customer_pass_trials_company_pass' },
);
CustomerPassTrialSchema.index(
  { status: 1, periodEnd: 1 },
  { name: 'ix_customer_pass_trials_status_period_end' },
);
