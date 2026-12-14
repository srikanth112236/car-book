import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type DriverAllowanceDocument = HydratedDocument<DriverAllowance>;

@Schema({ timestamps: true, collection: 'driverallowances' })
export class DriverAllowance {
  @Prop({ required: true, index: true }) companyId: string;
  @Prop({ index: true }) branchId?: string;
  @Prop({ required: true, index: true }) driverId: string;
  @Prop({ index: true }) bookingId?: string;
  @Prop({ required: true, enum: ['food', 'night', 'overtime', 'other'] }) type: string;
  @Prop({ required: true, min: 0 }) amount: number;
  @Prop({ default: Date.now, index: true }) date: Date;
  @Prop({ default: 'pending', enum: ['pending', 'approved', 'rejected', 'paid'] }) status: string;
  @Prop() notes?: string;
  @Prop() approvedBy?: string;
  @Prop() approvedAt?: Date;
  @Prop() createdBy?: string;
}

export const DriverAllowanceSchema = SchemaFactory.createForClass(DriverAllowance);
DriverAllowanceSchema.index({ companyId: 1, driverId: 1, date: -1 });
