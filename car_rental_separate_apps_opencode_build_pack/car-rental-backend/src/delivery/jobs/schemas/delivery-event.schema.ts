import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Schema as MongooseSchema } from 'mongoose';

export type DeliveryEventDocument = HydratedDocument<DeliveryEvent>;

/**
 * Append-only delivery event log (Chunk 2.5, collection `deliveryevents`).
 * Monotonic sequence per job is enforced by unique (jobId, sequence).
 * Application code must only insert; never update/delete.
 */
@Schema({ timestamps: true, collection: 'deliveryevents' })
export class DeliveryEvent {
  @Prop({ required: true }) eventId: string;
  @Prop({ required: true }) jobId: string;
  @Prop({ required: true }) companyId: string;
  @Prop({ required: true }) type: string;
  @Prop({ type: MongooseSchema.Types.Mixed, default: {} }) actor: Record<string, any> | string;
  @Prop({ type: Date, default: () => new Date() }) at: Date;
  @Prop({ type: Object, default: {} }) payload: Record<string, any>;
  @Prop({ required: true, min: 1 }) sequence: number;
  @Prop() correlationId?: string;
}

export const DeliveryEventSchema = SchemaFactory.createForClass(DeliveryEvent);
// Keep index names/keys in sync with delivery-index-manifest.ts (`deliveryevents`).
DeliveryEventSchema.index({ jobId: 1, sequence: 1 }, { unique: true, name: 'ux_deliveryevents_job_sequence' });
DeliveryEventSchema.index({ jobId: 1, at: 1 }, { name: 'ix_deliveryevents_job_at' });
