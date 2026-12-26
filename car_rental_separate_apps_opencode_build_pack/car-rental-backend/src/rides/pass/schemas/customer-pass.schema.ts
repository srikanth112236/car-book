import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';
import { RIDE_PASS_INTERNAL_STATUSES } from '../ride-pass.rules';

export type CustomerPassDocument = HydratedDocument<CustomerPass>;

/**
 * Local Rides Kwiqdo Pass purchase/renewal record (Phase 6.1, collection
 * `customer_passes`).
 *
 * One document per pass cycle (single current/active pass per customer via
 * partial unique index `isActive: true`); renewals extend `periodEnd` on the
 * same active row from the previous `periodEnd` and append a receipt. Pending
 * purchase orders are stored with `status: 'pending_payment'` and only a
 * verified gateway webhook may activate/renew/refund the pass.
 *
 * Collection + index names/keys MUST match
 * `src/rides/schemas/rides-index-manifest.ts` (`customer_passes`).
 */
@Schema({ timestamps: true, collection: 'customer_passes' })
export class CustomerPass {
  @Prop({ required: true }) passId: string;
  @Prop({ required: true }) companyId: string;
  @Prop({ required: true }) customerId: string;
  @Prop({ required: true }) planId: string;
  @Prop({ type: Object, default: {} }) planSnapshot: Record<string, any>;
  @Prop({ required: true, min: 1 }) pricePaise: number;
  @Prop({ default: 'INR' }) currency: string;
  @Prop({ required: true, enum: RIDE_PASS_INTERNAL_STATUSES, default: 'pending_payment' })
  status: string;
  @Prop({ default: true }) autoRenew: boolean;
  @Prop({ required: true, type: Date }) periodStart: Date;
  @Prop({ required: true, type: Date }) periodEnd: Date;
  @Prop({ default: false }) isActive: boolean;

  /** Latest gateway order snapshot (pending or paid); receipts keep payment history. */
  @Prop({ type: Object, default: {} }) order: Record<string, any>;
  @Prop() providerPaymentId?: string;
  @Prop() paymentReference?: string;
  @Prop({ type: Date }) paidAt?: Date;
  @Prop({ type: Date }) failedAt?: Date;
  @Prop() failureReason?: string;
  @Prop({ type: Date }) cancelledAt?: Date;
  /** P1.5 failure grace: entitlement stays active until this instant after a failed renewal charge. */
  @Prop({ type: Date }) graceUntil?: Date;
  @Prop() refundId?: string;
  @Prop({ min: 0 }) refundedPaise?: number;
  @Prop() refundStatus?: string;
  @Prop({ type: Date }) refundedAt?: Date;
  @Prop({ type: [Object], default: [] }) receipts: Record<string, any>[];
  @Prop() renewalOfPassId?: string;
  @Prop() createdBy?: string;
  @Prop({ default: 0 }) version: number;
  createdAt?: Date;
  updatedAt?: Date;
}

export const CustomerPassSchema = SchemaFactory.createForClass(CustomerPass);

// Keep index names/keys in sync with rides-index-manifest.ts (`customer_passes`).
CustomerPassSchema.index({ passId: 1 }, { unique: true, name: 'ux_customer_passes_pass_id' });
CustomerPassSchema.index(
  { companyId: 1, customerId: 1 },
  {
    unique: true,
    partialFilterExpression: { isActive: true },
    name: 'ux_customer_passes_active_customer',
  },
);
CustomerPassSchema.index(
  { companyId: 1, customerId: 1, createdAt: -1 },
  { name: 'ix_customer_passes_company_customer_created' },
);
CustomerPassSchema.index(
  { companyId: 1, status: 1, periodEnd: 1 },
  { name: 'ix_customer_passes_company_status_period_end' },
);
