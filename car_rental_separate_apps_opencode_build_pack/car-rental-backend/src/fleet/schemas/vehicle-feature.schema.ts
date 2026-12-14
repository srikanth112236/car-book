import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type VehicleFeatureDocument = HydratedDocument<VehicleFeature>;

@Schema({ timestamps: true })
export class VehicleFeature {
  @Prop({ required: true, index: true }) companyId: string;
  @Prop({ required: true }) name: string;
  @Prop() code?: string;
  @Prop() description?: string;
  @Prop({ default: false }) isPopular?: boolean;
  @Prop() category?: string;
  @Prop({ default: 'Active', enum: ['Active', 'Inactive'] }) status: string;
  @Prop({ default: false }) isDefault: boolean;
}

export const VehicleFeatureSchema = SchemaFactory.createForClass(VehicleFeature);
VehicleFeatureSchema.index({ companyId: 1, name: 1 }, { unique: true });
