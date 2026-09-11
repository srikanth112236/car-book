import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type SaaSPlanDocument = HydratedDocument<SaaSPlan>;

@Schema({ timestamps: true })
export class SaaSPlan {
  @Prop({ required: true }) name: string;
  @Prop({ required: true, unique: true, lowercase: true, trim: true }) code: string;
  @Prop() description?: string;

  @Prop({ required: true, min: 0 }) priceMonthlyINR: number;
  @Prop({ required: true, min: 0 }) priceYearlyINR: number;

  @Prop({ default: 'single', enum: ['single', 'multi'] })
  locationAccessMode: string;

  @Prop({ default: 1 })
  maxLocations: number; // 1 for single, N for multi (-1 for unlimited)

  @Prop({ type: [String], default: [] })
  features: string[];

  @Prop({ default: true })
  active: boolean;

  @Prop()
  razorpayPlanIdMonthly?: string;

  @Prop()
  razorpayPlanIdYearly?: string;
}

export const SaaSPlanSchema = SchemaFactory.createForClass(SaaSPlan);
