import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type RideTipDocument = HydratedDocument<RideTip>;
export type RideTipPaymentMode = 'upi' | 'card' | 'cash' | 'wallet';
export type RideTipStatus = 'pending' | 'paid' | 'failed';

@Schema({ collection: 'ride_tips', timestamps: true })
export class RideTip {
  @Prop({ required: true, index: true })
  companyId: string;

  @Prop({ required: true, index: true })
  rideId: string;

  @Prop({ required: true, index: true })
  customerId: string;

  @Prop({ required: true, index: true })
  riderId: string;

  @Prop({ required: true, min: 1000, max: 50000 })
  amountPaise: number;

  @Prop({ required: true, enum: ['upi', 'card', 'cash', 'wallet'], default: 'upi' })
  paymentMode: RideTipPaymentMode;

  @Prop({ required: true, enum: ['pending', 'paid', 'failed'], default: 'pending' })
  status: RideTipStatus;

  @Prop({ required: true })
  idempotencyKey: string;

  @Prop({ default: '' })
  note: string;
}

export const RideTipSchema = SchemaFactory.createForClass(RideTip);
RideTipSchema.index({ companyId: 1, idempotencyKey: 1 }, { unique: true });
RideTipSchema.index({ companyId: 1, rideId: 1, customerId: 1 }, { unique: true });
RideTipSchema.index({ companyId: 1, riderId: 1, createdAt: -1 });
