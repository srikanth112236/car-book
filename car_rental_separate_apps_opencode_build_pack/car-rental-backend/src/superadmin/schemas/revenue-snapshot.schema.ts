import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type RevenueSnapshotDocument = HydratedDocument<RevenueSnapshot>;

@Schema({ timestamps: true, collection: 'revenuesnapshots' })
export class RevenueSnapshot {
  /** Calendar month, YYYY-MM. One snapshot per period. */
  @Prop({ required: true }) period: string;
  @Prop({ default: 'INR' }) currency: string;
  @Prop({ default: 0 }) mrr: number;
  @Prop({ default: 0 }) arr: number;
  @Prop({ default: 0 }) arpu: number;
  @Prop({ default: 0 }) activeTenants: number;
  @Prop({ default: 0 }) activePaidTenants: number;
  @Prop({ default: 0 }) activeTrialTenants: number;
  @Prop({ default: 0 }) suspendedTenants: number;
  @Prop({ default: 0 }) newTenants: number;
  @Prop({ default: 0 }) churnedTenants: number;
  @Prop({ default: 0 }) churnRate: number;
  @Prop({ default: 0 }) trialConversionRate: number;
  @Prop({ default: 0 }) totalGmv: number;
  @Prop({ type: [String], default: [], select: false }) activeTenantIds: string[];
  @Prop() generatedBy?: string;
  @Prop({ default: Date.now }) generatedAt: Date;
}

export const RevenueSnapshotSchema = SchemaFactory.createForClass(RevenueSnapshot);
RevenueSnapshotSchema.index({ period: 1 }, { unique: true });
