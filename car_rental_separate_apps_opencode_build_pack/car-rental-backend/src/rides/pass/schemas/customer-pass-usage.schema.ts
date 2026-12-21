import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type CustomerPassUsageDocument = HydratedDocument<CustomerPassUsage>;

/**
 * Local Rides WheelHouse Pass usage counters per customer per IST calendar
 * month (Phase 6.1, collection `customer_pass_usages`).
 *
 * Counters reset at IST month boundaries (`YYYY-MM`); `appliedReferences`
 * makes usage increments idempotent per ride/cancellation/coupon/claim. The
 * entitlement service enforces plan limits; P6.2 wires the ride/cancel flows.
 *
 * Collection + index names/keys MUST match
 * `src/rides/schemas/rides-index-manifest.ts` (`customer_pass_usages`).
 */
@Schema({ timestamps: true, collection: 'customer_pass_usages' })
export class CustomerPassUsage {
  @Prop({ required: true }) usageId: string;
  @Prop({ required: true }) companyId: string;
  @Prop({ required: true }) customerId: string;
  @Prop({ required: true }) istMonthKey: string;
  @Prop({ required: true, type: Date }) periodStart: Date;
  @Prop({ required: true, type: Date }) periodEnd: Date;
  @Prop({ default: 0, min: 0 }) feeWaivedRidesUsed: number;
  @Prop({ default: 0, min: 0 }) freeCancellationsUsed: number;
  @Prop({ default: 0, min: 0 }) rentalCouponsUsed: number;
  @Prop({ default: 0, min: 0 }) deliveryInsuranceClaimsUsed: number;
  @Prop({ type: [String], default: [] }) appliedReferences: string[];
  @Prop({ default: 0 }) version: number;
  createdAt?: Date;
  updatedAt?: Date;
}

export const CustomerPassUsageSchema = SchemaFactory.createForClass(CustomerPassUsage);

// Keep index names/keys in sync with rides-index-manifest.ts (`customer_pass_usages`).
CustomerPassUsageSchema.index(
  { usageId: 1 },
  { unique: true, name: 'ux_customer_pass_usages_usage_id' },
);
CustomerPassUsageSchema.index(
  { companyId: 1, customerId: 1, istMonthKey: 1 },
  { unique: true, name: 'ux_customer_pass_usages_company_customer_month' },
);
CustomerPassUsageSchema.index(
  { companyId: 1, istMonthKey: 1, updatedAt: -1 },
  { name: 'ix_customer_pass_usages_company_month_updated' },
);
