import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type VehicleDocument = HydratedDocument<Vehicle>;

@Schema({ timestamps: true })
export class Vehicle {
  @Prop({ required: true, index: true }) companyId: string;
  @Prop() branchId?: string;
  @Prop({ required: true }) registrationNumber: string;
  // Full-fleet asset classification. Existing rows default to a car.
  @Prop({
    default: 'car',
    index: true,
    enum: ['car', 'bike', 'threeWheeler', 'tempo', 'bus', 'truck', 'trailer', 'jcb', 'crane', 'equipment'],
  })
  assetClass: string;
  @Prop() assetType?: string;
  @Prop({ default: 'owned', enum: ['owned', 'leased', 'vendor'] }) ownership: string;
  @Prop() vendorId?: string;
  @Prop() vendorName?: string;
  @Prop() projectSiteId?: string;
  @Prop({ default: 'km', enum: ['km', 'hours'] }) meterType: string;
  @Prop({ default: 0 }) engineHours?: number;
  @Prop({ type: Object, default: {} }) attrs?: Record<string, any>;
  @Prop({ type: Object, default: {} }) compliance?: Record<string, any>;
  @Prop({ default: 0 }) depositAmount?: number;
  @Prop({ type: Object, default: {} }) financials?: Record<string, any>;
  @Prop({ type: Object, default: {} }) telematics?: Record<string, any>;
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
  @Prop() mainImage?: string;
  @Prop({ type: [String], default: [] }) images?: string[];
  @Prop() pricePerDay?: number;
  @Prop({ type: [Object], default: [] }) documents?: any[];
  @Prop({ type: [Object], default: [] }) maintenance?: any[];
  @Prop({ type: [Object], default: [] }) lifecycle?: any[];
}

export const VehicleSchema = SchemaFactory.createForClass(Vehicle);
VehicleSchema.index({ companyId: 1, registrationNumber: 1 }, { unique: true });
VehicleSchema.index({ companyId: 1, branchId: 1, status: 1 });
VehicleSchema.index({ companyId: 1, status: 1 });
VehicleSchema.index({ companyId: 1, assetClass: 1, status: 1 });
