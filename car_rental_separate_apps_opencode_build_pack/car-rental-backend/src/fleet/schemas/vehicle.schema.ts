import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type VehicleDocument = HydratedDocument<Vehicle>;

@Schema({ timestamps: true })
export class Vehicle {
  @Prop({ required: true, index: true }) companyId: string;
  @Prop() branchId?: string;
  @Prop({ required: true }) registrationNumber: string;
  @Prop() make?: string;
  @Prop() model?: string;
  @Prop() variant?: string;
  @Prop() year?: number;
  @Prop() color?: string;
  @Prop() fuelType?: string;
  @Prop() transmission?: string;
  @Prop() seats?: number;
  @Prop() luggageCapacity?: number;
  @Prop() categoryId?: string;
  @Prop({ type: [String], default: [] }) featureIds: string[];
  @Prop({ default: 'Available', enum: ['Available', 'Reserved', 'Assigned', 'On Trip', 'Maintenance', 'Inactive', 'Retired'] })
  status: string;
  @Prop({ default: 0 }) currentKm?: number;
  @Prop() notes?: string;
  @Prop({ type: [Object], default: [] }) documents?: any[];
  @Prop({ type: [Object], default: [] }) maintenance?: any[];
}

export const VehicleSchema = SchemaFactory.createForClass(Vehicle);
VehicleSchema.index({ companyId: 1, registrationNumber: 1 }, { unique: true });
VehicleSchema.index({ companyId: 1, status: 1 });
