import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type SubscriptionPlanDocument = HydratedDocument<SubscriptionPlan>;

@Schema({ timestamps: true })
export class SubscriptionPlan {
  @Prop({ required: true, index: true })
  companyId: string;

  @Prop({ index: true })
  branchId?: string;

  @Prop({ required: true })
  name: string;

  @Prop({ required: true })
  code: string;

  @Prop({ required: true, enum: ['Economy', 'Executive', 'Luxury', 'Supercar'] })
  tier: string;

  @Prop({ required: true })
  monthlyFee: number;

  @Prop({ required: true, default: 2000 })
  includedKmPerMonth: number;

  @Prop({ required: true, default: 1 })
  allowedSwapsPerMonth: number;

  @Prop({ required: true, default: 15 })
  extraKmChargeRate: number;

  @Prop({ required: true, default: 500 })
  delayFeePerDay: number;

  @Prop({ required: true, default: 10000 })
  securityDeposit: number;

  @Prop({ type: [String], default: [] })
  eligibleVehicleClasses: string[];

  @Prop({ default: true })
  isActive: boolean;

  @Prop()
  description?: string;
}

export const SubscriptionPlanSchema = SchemaFactory.createForClass(SubscriptionPlan);
