import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type OutboxEventDocument = HydratedDocument<OutboxEvent>;

@Schema({ timestamps: true, collection: 'outboxevents' })
export class OutboxEvent {
  @Prop({ required: true, unique: true, index: true }) eventId: string;
  @Prop({ required: true, index: true }) type: string;
  @Prop({ required: true, index: true }) companyId: string;
  @Prop({ type: Object, default: {} }) payload: Record<string, any>;
  @Prop({ default: 'pending', enum: ['pending', 'published', 'failed', 'dead'], index: true }) status: string;
  @Prop({ default: 0 }) attempts: number;
  @Prop({ default: () => new Date(), index: true }) availableAt: Date;
  @Prop() lockedAt?: Date;
  @Prop() publishedAt?: Date;
  @Prop() deadLetteredAt?: Date;
  @Prop() error?: string;
  @Prop({ type: [Object], default: [] }) deliveryResults?: Record<string, any>[];
}

export const OutboxEventSchema = SchemaFactory.createForClass(OutboxEvent);
OutboxEventSchema.index({ status: 1, availableAt: 1 });
