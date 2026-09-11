import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type DiscountDocument = HydratedDocument<Discount>;

@Schema({ timestamps: true })
export class Discount {
  @Prop({ required: true, index: true }) companyId: string;
  @Prop({ required: true }) code: string;
  @Prop({ required: true, enum: ['fixed', 'percentage'] }) kind: string;
  @Prop({ required: true }) value: number;
  @Prop({ default: 0 }) minAmount?: number;
  @Prop() maxDiscount?: number;
  @Prop() usageLimit?: number;
  @Prop({ default: 0 }) usedCount?: number;
  @Prop({ default: 1 }) perCustomerLimit?: number;
  @Prop({ type: [String], default: [] }) usedByCustomerIds?: string[];
  @Prop() customerId?: string; // customer-specific
  @Prop() vehicleCategory?: string;
  @Prop() packageId?: string;
  @Prop() validFrom?: Date;
  @Prop() validTo?: Date;
  @Prop({ default: true }) active: boolean;
}

export const DiscountSchema = SchemaFactory.createForClass(Discount);
DiscountSchema.index({ companyId: 1, code: 1 }, { unique: true });
