import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type PushSubscriptionDocument = HydratedDocument<PushSubscription>;

@Schema({ timestamps: true })
export class PushSubscription {
  @Prop({ required: true, index: true })
  companyId: string;

  @Prop({ required: true, index: true })
  userId: string;

  @Prop({ required: true, unique: true })
  endpoint: string;

  @Prop({ type: Object, required: true })
  keys: { p256dh: string; auth: string };

  @Prop() userAgent?: string;

  @Prop({ default: 'active', enum: ['active', 'disabled'] })
  status: string;

  @Prop({ default: 0 })
  failureCount: number;

  @Prop() lastUsedAt?: Date;

  @Prop() lastFailureAt?: Date;
}

export const PushSubscriptionSchema = SchemaFactory.createForClass(PushSubscription);
PushSubscriptionSchema.index({ companyId: 1, userId: 1, status: 1 });
