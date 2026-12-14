import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type SaasWebhookEventDocument = HydratedDocument<SaasWebhookEvent>;

@Schema({ timestamps: true, collection: 'saas-webhook-events' })
export class SaasWebhookEvent {
  @Prop({ required: true, unique: true, index: true })
  dedupeKey: string;

  @Prop()
  eventId?: string;

  @Prop({ required: true })
  event: string;

  @Prop()
  companyId?: string;

  @Prop()
  orderId?: string;

  @Prop()
  paymentId?: string;

  @Prop({
    default: 'received',
    enum: ['received', 'processed', 'failed', 'retry_requested', 'ignored'],
  })
  status: string;

  @Prop({ default: 0 })
  attempts: number;

  @Prop({ default: false })
  signatureValid: boolean;

  @Prop({ type: Object })
  payload?: Record<string, any>;

  @Prop()
  error?: string;

  @Prop()
  processedAt?: Date;
}

export const SaasWebhookEventSchema = SchemaFactory.createForClass(SaasWebhookEvent);
SaasWebhookEventSchema.index({ createdAt: -1 });
