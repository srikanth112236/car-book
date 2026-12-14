import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type CustomerHealthSnapshotDocument = HydratedDocument<CustomerHealthSnapshot>;

export const HEALTH_BANDS = ['healthy', 'watch', 'at-risk', 'churned', 'unknown'] as const;
export type HealthBand = (typeof HEALTH_BANDS)[number];

/**
 * One immutable daily score per customer. The customer document keeps the
 * latest value; this ledger makes trend/queue reporting possible without
 * recomputing history.
 */
@Schema({ timestamps: true, collection: 'customerhealthsnapshots' })
export class CustomerHealthSnapshot {
  @Prop({ required: true, index: true }) companyId: string;
  @Prop({ required: true, index: true }) customerId: string;
  /** UTC day key, YYYY-MM-DD. */
  @Prop({ required: true, index: true }) day: string;
  @Prop({ required: true, min: 0, max: 100 }) score: number;
  @Prop({ required: true, enum: HEALTH_BANDS, type: String }) band: HealthBand;
  @Prop({ type: Object, default: {} }) factors: Record<string, any>;
}

export const CustomerHealthSnapshotSchema = SchemaFactory.createForClass(CustomerHealthSnapshot);
CustomerHealthSnapshotSchema.index({ companyId: 1, customerId: 1, day: 1 }, { unique: true });
CustomerHealthSnapshotSchema.index({ companyId: 1, band: 1, day: -1 });
