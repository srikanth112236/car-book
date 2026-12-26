import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type CustomerDiscountUsageDocument = HydratedDocument<CustomerDiscountUsage>;

export interface CustomerDiscountEntry {
  discountId: string;
  rideId: string;
  status: 'reserved' | 'applied' | 'reversed';
  passActive: boolean;
  rideOrdinal: number;
  farePaise: number;
  rateBps: number;
  appliedPaise: number;
  /** P1.2 referral bonus drawn on this ride (outside monthly discount caps). */
  referralCreditPaise?: number;
  ruleLabel: string;
  reservedAt: Date;
  appliedAt?: Date;
  reversedAt?: Date;
  reversedReason?: string;
}

/** Monthly customer instant ride-discount usage + per-ride reservations. */
@Schema({ timestamps: true, collection: 'customer_discount_usages' })
export class CustomerDiscountUsage {
  @Prop({ required: true }) companyId: string;
  @Prop({ required: true }) customerId: string;
  @Prop({ required: true }) monthKey: string;
  @Prop({ default: false }) passActive: boolean;
  @Prop({ default: 0, min: 0 }) usedPaise: number;
  @Prop({ default: 0, min: 0 }) reservedPaise: number;
  @Prop({ type: [Object], default: [] }) entries: CustomerDiscountEntry[];
  @Prop({ default: 1, min: 1 }) version: number;
  createdAt?: Date;
  updatedAt?: Date;
}

export const CustomerDiscountUsageSchema = SchemaFactory.createForClass(CustomerDiscountUsage);

CustomerDiscountUsageSchema.index(
  { companyId: 1, customerId: 1, monthKey: 1 },
  { unique: true, name: 'ux_customer_discount_usages_month' },
);
CustomerDiscountUsageSchema.index(
  { companyId: 1, customerId: 1, 'entries.rideId': 1 },
  { name: 'ix_customer_discount_usages_ride' },
);
