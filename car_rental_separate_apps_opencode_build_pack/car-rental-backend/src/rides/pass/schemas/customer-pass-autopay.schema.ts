import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';
import { RIDE_PASS_AUTOPAY_STATUSES } from '../ride-pass-autopay.rules';

export type CustomerPassAutopayDocument = HydratedDocument<CustomerPassAutopay>;

/**
 * Kwiqdo Pass UPI autopay mandate / subscription record (P1.5, collection
 * `customer_pass_autopays`).
 *
 * `isLive=true` (partial unique per customer) while a mandate is awaiting
 * authorization or actively collecting. Mandate activation and every renewal
 * charge arrive ONLY through verified provider webhooks; `charges` keeps the
 * receipt-linked history for audit. Cancel keeps benefits to period end and
 * blocks further charges; failure grace + retry metadata drive dunning.
 *
 * Collection + index names/keys MUST match
 * `src/rides/schemas/rides-index-manifest.ts` (`customer_pass_autopays`).
 */
@Schema({ timestamps: true, collection: 'customer_pass_autopays' })
export class CustomerPassAutopay {
  @Prop({ required: true }) autopayId: string;
  @Prop({ required: true }) companyId: string;
  @Prop({ required: true }) customerId: string;
  @Prop({ required: true, enum: RIDE_PASS_AUTOPAY_STATUSES, default: 'pending_authorization' })
  status: string;
  @Prop({ default: true }) isLive: boolean;
  @Prop({ required: true }) provider: string;
  @Prop({ required: true }) providerSubscriptionId: string;
  @Prop({ required: true }) planId: string;
  @Prop({ type: Object, default: {} }) planSnapshot: Record<string, any>;
  @Prop({ required: true, min: 1 }) amountPaise: number;
  @Prop({ default: 'INR' }) currency: string;
  @Prop({ default: 120, min: 1 }) maxCycles: number;
  @Prop({ default: false }) cancelAtPeriodEnd: boolean;
  @Prop() live?: boolean;
  @Prop() devMode?: boolean;
  @Prop({ type: Object, default: {} }) authorization: Record<string, any>;
  @Prop({ required: true, type: Date }) startedAt: Date;
  @Prop({ type: Date }) authorizedAt?: Date;
  @Prop({ type: Date }) cancelledAt?: Date;
  @Prop({ type: Date }) revokedAt?: Date;
  @Prop({ type: Date }) failedAt?: Date;
  @Prop({ type: Date }) lastChargeAt?: Date;
  @Prop() lastPaymentId?: string;
  @Prop({ min: 0 }) lastChargeAmountPaise?: number;
  @Prop({ maxlength: 300 }) lastFailureReason?: string;
  @Prop({ type: Date }) lastFailureAt?: Date;
  @Prop({ default: 0, min: 0 }) consecutiveFailures: number;
  @Prop({ type: Date }) nextRetryAt?: Date;
  @Prop({ type: Date }) graceUntil?: Date;
  @Prop({ type: Date }) nextChargeAt?: Date;
  @Prop({ type: [Object], default: [] }) charges: Record<string, any>[];
  @Prop() createdBy?: string;
  @Prop({ default: 0 }) version: number;
  createdAt?: Date;
  updatedAt?: Date;
}

export const CustomerPassAutopaySchema = SchemaFactory.createForClass(CustomerPassAutopay);

// Keep index names/keys in sync with rides-index-manifest.ts (`customer_pass_autopays`).
CustomerPassAutopaySchema.index(
  { autopayId: 1 },
  { unique: true, name: 'ux_customer_pass_autopays_autopay_id' },
);
CustomerPassAutopaySchema.index(
  { companyId: 1, customerId: 1 },
  {
    unique: true,
    partialFilterExpression: { isLive: true },
    name: 'ux_customer_pass_autopays_live_customer',
  },
);
CustomerPassAutopaySchema.index(
  { companyId: 1, customerId: 1, createdAt: -1 },
  { name: 'ix_customer_pass_autopays_company_customer_created' },
);
CustomerPassAutopaySchema.index(
  { providerSubscriptionId: 1 },
  { name: 'ix_customer_pass_autopays_provider_subscription' },
);
CustomerPassAutopaySchema.index(
  { status: 1, nextChargeAt: 1 },
  { name: 'ix_customer_pass_autopays_status_next_charge' },
);
