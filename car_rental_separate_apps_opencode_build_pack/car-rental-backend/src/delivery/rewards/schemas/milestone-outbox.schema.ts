import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type MilestoneOutboxDocument = HydratedDocument<MilestoneOutbox>;

/**
 * Reliable outbox for trip/rating/reversal events feeding the milestone engine
 * (collection `milestone_outbox`). Appended in the same DB session as the
 * source mutation; processed by the Phase 3 worker.
 */
@Schema({ timestamps: true, collection: 'milestone_outbox' })
export class MilestoneOutbox {
  @Prop({ required: true }) eventId: string;
  @Prop({ required: true }) companyId: string;
  @Prop({ required: true }) type: string;
  @Prop({ type: Object, default: {} }) payload: Record<string, any>;
  @Prop({
    required: true,
    enum: ['pending', 'processing', 'processed', 'failed', 'dead_letter'],
    default: 'pending',
  })
  status: string;
  @Prop({ default: 0, min: 0 }) attempts: number;
  @Prop({ type: Date, default: () => new Date() }) nextAttemptAt: Date;
  @Prop({ type: Date }) processedAt?: Date;
  @Prop() lastError?: string;
}

export const MilestoneOutboxSchema = SchemaFactory.createForClass(MilestoneOutbox);

MilestoneOutboxSchema.index({ eventId: 1 }, { unique: true, name: 'ux_milestone_outbox_event' });
MilestoneOutboxSchema.index(
  { status: 1, nextAttemptAt: 1 },
  { name: 'ix_milestone_outbox_status_next' },
);
