import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type FuelLogDocument = HydratedDocument<FuelLog>;

@Schema({ timestamps: true, collection: 'fuellogs' })
export class FuelLog {
  @Prop({ required: true, index: true }) companyId: string;
  @Prop({ index: true }) branchId?: string;
  @Prop({ required: true, index: true }) vehicleId: string;
  @Prop({ default: Date.now }) date: Date;
  @Prop({ required: true, min: 0 }) litres: number;
  @Prop({ default: 0, min: 0 }) amount: number;
  @Prop({ default: 0, min: 0 }) odometer: number;
  @Prop({ default: 0, min: 0 }) engineHours: number;
  @Prop() station?: string;
  @Prop() fuelType?: string;
  @Prop({ default: true }) fullTank: boolean;
  @Prop() receiptRef?: string;
  @Prop() notes?: string;
  @Prop() expenseId?: string;
  @Prop() createdBy?: string;
}

export const FuelLogSchema = SchemaFactory.createForClass(FuelLog);
FuelLogSchema.index({ companyId: 1, vehicleId: 1, date: -1 });
FuelLogSchema.index({ companyId: 1, branchId: 1, date: -1 });
