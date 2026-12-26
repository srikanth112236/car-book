import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document } from 'mongoose';

export type RidePushDeliveryStatus = 'pending' | 'sent' | 'failed' | 'skipped' | 'dead';

@Schema({ collection: 'ridepushdeliveries', timestamps: true })
export class RidePushDelivery extends Document {
  @Prop({ required: true })
  notificationId: string;

  @Prop({ required: true, index: true })
  rideId: string;

  @Prop({ required: true, index: true })
  companyId: string;

  @Prop({ type: String, required: true, enum: ['customer', 'captain'] })
  principalType: 'customer' | 'captain';

  @Prop({ required: true })
  principalId: string;

  @Prop({ required: true })
  deviceId: string;

  @Prop({ type: String, required: true, enum: ['android', 'ios'] })
  platform: 'android' | 'ios';

  @Prop({ required: true })
  type: string;

  @Prop({ required: true })
  tier: string;

  @Prop({ required: true })
  seq: number;

  @Prop({ required: true })
  channel: string;

  @Prop({ type: String, required: true, enum: ['pending', 'sent', 'failed', 'skipped', 'dead'], default: 'pending' })
  status: RidePushDeliveryStatus;

  @Prop()
  providerMessageId?: string;

  @Prop({ default: 0 })
  attempts: number;

  @Prop()
  lastErrorCode?: string;

  @Prop({ type: Date })
  lastErrorAt?: Date;

  @Prop({ type: Date })
  sentAt?: Date;
}

export const RidePushDeliverySchema = SchemaFactory.createForClass(RidePushDelivery);

RidePushDeliverySchema.index({ notificationId: 1, deviceId: 1 }, { unique: true });
RidePushDeliverySchema.index({ status: 1, updatedAt: -1 });
RidePushDeliverySchema.index({ createdAt: 1 }, { expireAfterSeconds: 60 * 24 * 3600 });
