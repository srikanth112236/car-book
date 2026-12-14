import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type SaaSPlanDocument = HydratedDocument<SaaSPlan>;

@Schema({ timestamps: true })
export class SaaSPlan {
  @Prop({ required: true }) name: string;
  @Prop({ required: true, unique: true, lowercase: true, trim: true }) code: string;
  @Prop({ default: 1, min: 1 }) version: number;
  @Prop() description?: string;

  @Prop({ required: true, min: 0 }) priceMonthlyINR: number;
  @Prop({ required: true, min: 0 }) priceYearlyINR: number;

  @Prop({ default: 'single', enum: ['single', 'multi'] })
  locationAccessMode: string;

  @Prop({ default: 1 })
  maxLocations: number; // 1 for single, N for multi (-1 for unlimited)

  // Fleet / team / usage entitlements (0 = unlimited)
  @Prop({ default: 0 }) maxVehicles: number;
  @Prop({ default: 0 }) maxDrivers: number;
  @Prop({ default: 0 }) maxStaff: number;
  @Prop({ default: 0 }) maxBookingsPerMonth: number;
  @Prop({ default: 0 }) maxCustomers: number;
  @Prop({ default: 0 }) maxLeads: number;
  @Prop({ default: 0 }) storageMb: number;
  @Prop({ default: 0 }) apiCallsPerMonth: number;

  @Prop({ type: [String], default: [] })
  features: string[];

  // Persisted per-plan feature gates used by the superadmin matrix and the
  // runtime entitlement resolver. Keys are stable feature codes.
  @Prop({ type: Object, default: {} })
  featureMatrix?: Record<string, boolean>;

  @Prop({ default: true })
  active: boolean;

  @Prop()
  razorpayPlanIdMonthly?: string;

  @Prop()
  razorpayPlanIdYearly?: string;
}

export const SaaSPlanSchema = SchemaFactory.createForClass(SaaSPlan);
