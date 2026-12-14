import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type RecurringBookingDocument = HydratedDocument<RecurringBooking>;

@Schema({ timestamps: true, collection: 'recurringbookings' })
export class RecurringBooking {
  @Prop({ required: true, index: true }) companyId: string;
  @Prop({ index: true }) branchId?: string;
  @Prop({ required: true }) name: string;
  @Prop({ required: true, enum: ['weekly', 'monthly'] }) frequency: string;
  @Prop({ default: 1, min: 1 }) interval: number;
  @Prop({ default: 12, min: 1, max: 52 }) count: number;
  @Prop({ required: true }) startAt: Date;
  @Prop({ required: true, type: Object }) template: Record<string, any>;
  @Prop({ default: 'active', enum: ['active', 'paused', 'cancelled'] }) status: string;
  @Prop({ type: [String], default: [] }) generatedBookingIds: string[];
  @Prop({ default: 0 }) generatedCount: number;
  @Prop() lastRunAt?: Date;
  @Prop() lastError?: string;
  @Prop() createdBy?: string;
}

export const RecurringBookingSchema = SchemaFactory.createForClass(RecurringBooking);
RecurringBookingSchema.index({ companyId: 1, status: 1, createdAt: -1 });
