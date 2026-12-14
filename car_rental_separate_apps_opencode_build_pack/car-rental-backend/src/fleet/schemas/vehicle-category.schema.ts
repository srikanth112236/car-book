import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type VehicleCategoryDocument = HydratedDocument<VehicleCategory>;

@Schema({ timestamps: true })
export class VehicleCategory {
  @Prop({ required: true, index: true }) companyId: string;
  @Prop({ required: true }) name: string;
  @Prop({ required: true }) code: string;
  @Prop() description?: string;
  @Prop({ default: 0 }) baseDailyRate: number;
  @Prop({ default: 'Any', enum: ['Automatic', 'Manual', 'Any'] }) transmission: string;
  @Prop({ default: 5 }) seats: number;
  @Prop({ default: 'Active', enum: ['Active', 'Inactive'] }) status: string;
  @Prop({ default: 'car' }) assetClass: string;
  @Prop({ default: false }) isDefault: boolean;
}

export const VehicleCategorySchema = SchemaFactory.createForClass(VehicleCategory);
VehicleCategorySchema.index({ companyId: 1, code: 1 }, { unique: true });
