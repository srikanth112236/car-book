import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type RecurringRideDocument = HydratedDocument<RecurringRide>;
export type RecurringRideStatus = 'active' | 'paused' | 'cancelled';

@Schema({ collection: 'recurring_rides', timestamps: true })
export class RecurringRide {
  @Prop({ required: true, index: true })
  companyId: string;

  @Prop({ required: true, index: true })
  customerId: string;

  @Prop({ type: Object, required: true })
  pickup: { address: string; lat?: number; lng?: number };

  @Prop({ type: Object, required: true })
  drop: { address: string; lat?: number; lng?: number };

  @Prop({ required: true, default: 'CAB_MINI' })
  vehicleClass: string;

  /** 0 = Sunday ... 6 = Saturday */
  @Prop({ type: [Number], required: true, default: [1, 2, 3, 4, 5] })
  daysOfWeek: number[];

  /** 24h local time string, e.g. "09:00" */
  @Prop({ required: true })
  timeLocal: string;

  @Prop({ default: 'Asia/Kolkata' })
  timezone: string;

  @Prop({ default: '' })
  preferredRiderId: string;

  @Prop({ default: 'upi' })
  paymentMode: string;

  @Prop({ required: true, enum: ['active', 'paused', 'cancelled'], default: 'active', index: true })
  status: RecurringRideStatus;

  /** Local YYYY-MM-DD skipped by the customer for a single occurrence. */
  @Prop({ default: '' })
  skipDateLocal: string;

  @Prop({ default: '' })
  lastRideId: string;
}

export const RecurringRideSchema = SchemaFactory.createForClass(RecurringRide);
RecurringRideSchema.index({ companyId: 1, customerId: 1, status: 1 });
RecurringRideSchema.index({ companyId: 1, preferredRiderId: 1, status: 1 });
