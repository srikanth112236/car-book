import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';
import {
  DELIVERY_VEHICLE_CLASSES,
  RIDER_PLAN_DURATION_TYPES,
} from '../../contracts/common.dto';
import {
  RIDER_PLAN_DEFAULT_PRIORITY_WEIGHT,
  RIDER_PLAN_DEFAULT_QUOTA,
  RIDER_PLAN_LAUNCH_CLASSES,
  normalizeRiderPlanCode,
} from '../rider-plan.rules';

export type RiderPlanDocument = HydratedDocument<RiderPlan>;

/**
 * Admin-configurable rider plan catalog (Chunk 5.5, collection `riderplans`).
 * Plan validity uses rolling hour windows from activation (D5: daily=24h,
 * weekly=168h, monthly=720h). Price is base INR rupees; GST is stored as a
 * percentage and tax/total are derived (see `computeRiderPlanTotals`).
 * Indexes match `delivery-index-manifest.ts`.
 */
@Schema({ timestamps: true, collection: 'riderplans' })
export class RiderPlan {
  @Prop({ required: true }) planId: string;
  @Prop({ required: true }) companyId: string;
  @Prop({ required: true }) code: string;
  @Prop({ required: true }) name: string;
  @Prop({ required: true, enum: RIDER_PLAN_DURATION_TYPES }) durationType: string;
  @Prop({ required: true, min: 1, max: 8760 }) durationHours: number;
  @Prop({ required: true, min: 0, max: 1000000 }) price: number;
  @Prop({ required: true, min: 0, max: 100 }) gstPct: number;
  @Prop({ type: [String], enum: DELIVERY_VEHICLE_CLASSES, default: RIDER_PLAN_LAUNCH_CLASSES })
  vehicleClasses: string[];
  /** Empty array means all tenant zones; non-empty ids must reference tenant service zones. */
  @Prop({ type: [String], default: [] }) zoneIds: string[];
  @Prop({ default: RIDER_PLAN_DEFAULT_QUOTA, min: 0, max: 1000 }) jobQuotaFairUse: number;
  @Prop({ min: 0, max: 100 }) commissionRate?: number;
  @Prop({ default: RIDER_PLAN_DEFAULT_PRIORITY_WEIGHT, min: 0, max: 10 }) priorityDispatchWeight: number;
  @Prop({ default: false }) autoRenewAllowed: boolean;
  @Prop({ default: 0, min: 0, max: 720 }) gracePeriodHours: number;
  @Prop() refundPolicy?: string;
  @Prop({ type: Date }) activeFrom?: Date;
  @Prop({ type: Date }) activeTo?: Date;
  @Prop({ default: true }) active: boolean;
  @Prop() createdBy?: string;
  @Prop() updatedBy?: string;
}

export const RiderPlanSchema = SchemaFactory.createForClass(RiderPlan);

RiderPlanSchema.pre('validate', function () {
  const doc = this as any;
  if (typeof doc.code === 'string') doc.code = normalizeRiderPlanCode(doc.code);
});

RiderPlanSchema.index(
  { companyId: 1, code: 1 },
  { unique: true, name: 'ux_riderplans_company_code' },
);
RiderPlanSchema.index({ companyId: 1, active: 1 }, { name: 'ix_riderplans_company_active' });
