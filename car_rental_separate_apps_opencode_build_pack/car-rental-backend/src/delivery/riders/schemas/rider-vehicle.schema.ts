import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';
import { DELIVERY_VEHICLE_CLASSES } from '../../contracts/common.dto';

export type RiderVehicleDocument = HydratedDocument<RiderVehicle>;

export const RIDER_VEHICLE_STATUSES = ['active', 'inactive', 'suspended', 'expired'] as const;
export type RiderVehicleStatus = (typeof RIDER_VEHICLE_STATUSES)[number];

/**
 * Rider delivery vehicle (Chunk 3.2 supporting model; collection `ridervehicles`).
 * Capacity + class status are evaluated by the hard eligibility gate. Indexes
 * match `delivery-index-manifest.ts`.
 */
@Schema({ timestamps: true, collection: 'ridervehicles' })
export class RiderVehicle {
  @Prop({ required: true }) vehicleId: string;
  @Prop({ required: true }) riderId: string;
  @Prop({ required: true }) companyId: string;
  @Prop({ required: true, enum: DELIVERY_VEHICLE_CLASSES }) vehicleClass: string;
  @Prop({ required: true }) registrationNumber: string;
  @Prop({ required: true, min: 1, max: 3000 }) capacityKg: number;
  @Prop({ min: 0, max: 100 }) capacityCbm?: number;
  @Prop() make?: string;
  @Prop() model?: string;
  @Prop({ required: true, enum: RIDER_VEHICLE_STATUSES, default: 'active' }) status: string;
  @Prop({ type: [String], default: [] }) documentIds: string[];
  @Prop({ type: Date }) verifiedAt?: Date;
}

export const RiderVehicleSchema = SchemaFactory.createForClass(RiderVehicle);
RiderVehicleSchema.pre('validate', function () {
  const doc = this as any;
  if (typeof doc.registrationNumber === 'string') {
    doc.registrationNumber = doc.registrationNumber.trim().toUpperCase();
  }
});
// Keep index names/keys in sync with delivery-index-manifest.ts (`ridervehicles`).
RiderVehicleSchema.index(
  { companyId: 1, registrationNumber: 1 },
  { unique: true, name: 'ux_ridervehicles_company_registration' },
);
RiderVehicleSchema.index(
  { riderId: 1, vehicleClass: 1, status: 1 },
  { name: 'ix_ridervehicles_rider_class_status' },
);
