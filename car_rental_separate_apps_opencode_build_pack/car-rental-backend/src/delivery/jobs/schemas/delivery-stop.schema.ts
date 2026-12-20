import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type DeliveryStopDocument = HydratedDocument<DeliveryStop>;

export const DELIVERY_STOP_TYPES = ['pickup', 'drop'] as const;
export const DELIVERY_STOP_STATUSES = ['pending', 'arrived', 'completed', 'skipped', 'failed'] as const;

/**
 * Delivery stop (Chunk 2.5, collection `deliverystops`). D1 enforces exactly
 * one pickup (sequence 1) and one drop (sequence 2) per job via unique
 * (jobId, sequence) and (jobId, type) indexes in the manifest.
 */
@Schema({ timestamps: true, collection: 'deliverystops' })
export class DeliveryStop {
  @Prop({ required: true }) stopId: string;
  @Prop({ required: true }) jobId: string;
  @Prop({ required: true }) companyId: string;
  @Prop({ required: true, min: 1 }) sequence: number;
  @Prop({ required: true, enum: DELIVERY_STOP_TYPES }) type: string;
  @Prop({ type: Object, required: true, default: {} }) address: Record<string, any>;
  @Prop({ type: Object, default: {} }) geo: Record<string, any>;
  @Prop({ type: Object, default: {} }) contact: Record<string, any>;
  @Prop() otpHash?: string;
  @Prop({ default: 'pending', enum: DELIVERY_STOP_STATUSES }) status: string;
  @Prop({ type: Date }) arrivedAt?: Date;
  @Prop({ type: Object }) arrivalGeo?: Record<string, any>;
  @Prop() arrivalAccuracyM?: number;
  @Prop() arrivalDistanceM?: number;
  @Prop() arrivalGeofenceRadiusM?: number;
  @Prop({ type: Date }) arrivalVerifiedAt?: Date;
  @Prop({ type: Date }) completedAt?: Date;
  @Prop({ type: [String], default: [] }) proofRefs: string[];
  @Prop() notes?: string;
}

export const DeliveryStopSchema = SchemaFactory.createForClass(DeliveryStop);
// Keep index names/keys in sync with delivery-index-manifest.ts (`deliverystops`).
DeliveryStopSchema.index({ jobId: 1, sequence: 1 }, { unique: true, name: 'ux_deliverystops_job_sequence' });
DeliveryStopSchema.index({ jobId: 1, type: 1 }, { unique: true, name: 'ux_deliverystops_job_type' });
