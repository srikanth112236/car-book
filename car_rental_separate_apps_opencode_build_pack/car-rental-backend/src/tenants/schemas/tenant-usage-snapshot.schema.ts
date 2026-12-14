import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type TenantUsageSnapshotDocument = HydratedDocument<TenantUsageSnapshot>;

@Schema({ timestamps: true, collection: 'tenantusagesnapshots' })
export class TenantUsageSnapshot {
  @Prop({ required: true, index: true }) companyId: string;
  @Prop({ required: true, index: true }) day: string;
  @Prop({ default: 0 }) bookings: number;
  @Prop({ default: 0 }) customers: number;
  @Prop({ default: 0 }) vehicles: number;
  @Prop({ default: 0 }) staff: number;
  @Prop({ default: 0 }) storageBytes: number;
  @Prop({ default: 0 }) estimatedCostINR: number;
  @Prop({ default: 0 }) budgetINR: number;
  @Prop({ type: [String], default: [] }) costTags: string[];
  @Prop({ type: [String], default: [] }) alerts: string[];
}

export const TenantUsageSnapshotSchema = SchemaFactory.createForClass(TenantUsageSnapshot);
TenantUsageSnapshotSchema.index({ companyId: 1, day: 1 }, { unique: true });
