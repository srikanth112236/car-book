import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type DriverShiftRequestDocument = HydratedDocument<DriverShiftRequest>;

@Schema({ timestamps: true, collection: 'drivershiftrequests' })
export class DriverShiftRequest {
  @Prop({ required: true, index: true }) companyId: string;
  @Prop({ index: true }) branchId?: string;
  @Prop({ required: true, index: true }) driverId: string;
  @Prop({ required: true, enum: ['leave', 'swap'] }) type: string;
  @Prop({ required: true }) fromDate: Date;
  @Prop({ required: true }) toDate: Date;
  @Prop({ index: true }) targetDriverId?: string;
  @Prop({ required: true }) reason: string;
  @Prop({
    default: 'pending',
    enum: ['pending', 'approved', 'rejected', 'cancelled'],
    index: true,
  })
  status: string;
  @Prop() adminNote?: string;
  @Prop() reviewedBy?: string;
  @Prop() reviewedAt?: Date;
}

export const DriverShiftRequestSchema = SchemaFactory.createForClass(DriverShiftRequest);
DriverShiftRequestSchema.index({ companyId: 1, driverId: 1, fromDate: -1 });
DriverShiftRequestSchema.index({ companyId: 1, status: 1, createdAt: -1 });
