import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type TenantCustomDiscountDocument = HydratedDocument<TenantCustomDiscount>;

@Schema({ timestamps: true })
export class TenantCustomDiscount {
  @Prop({ required: true, lowercase: true, trim: true, index: true })
  adminEmail: string;

  @Prop({ required: true, index: true })
  companyId: string;

  @Prop({ min: 0, max: 100 })
  discountPercentage?: number;

  @Prop({ min: 0 })
  customPriceMonthly?: number;

  @Prop()
  reason?: string;

  @Prop({ default: true })
  active: boolean;

  @Prop()
  createdBy?: string;
}

export const TenantCustomDiscountSchema = SchemaFactory.createForClass(TenantCustomDiscount);
TenantCustomDiscountSchema.index({ companyId: 1 }, { unique: true });
