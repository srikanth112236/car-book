import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';
import { DELIVERY_VEHICLE_CLASSES } from '../../contracts/common.dto';

export type ServiceZoneDocument = HydratedDocument<ServiceZone>;

/**
 * Delivery service zone (Chunk 2.1, collection `servicezones`, indexes in
 * delivery-index-manifest.ts). A zone defines covered PINs, optional polygon,
 * max road-distance cap (<= 40 km), enabled vehicle classes and order cutoff.
 */
@Schema({ timestamps: true, collection: 'servicezones' })
export class ServiceZone {
  @Prop({ required: true }) zoneId: string;
  @Prop({ required: true }) companyId: string;
  @Prop({ required: true }) name: string;
  @Prop({ required: true }) city: string;
  @Prop({ type: [String], required: true, default: [] }) pincodes: string[];
  @Prop({ type: Object }) polygonGeoJson?: Record<string, any>;
  @Prop({ type: Object }) bbox?: { minLng: number; minLat: number; maxLng: number; maxLat: number };
  @Prop({ default: 40, min: 1, max: 40 }) maxRoadKm: number;
  @Prop({ type: [String], enum: DELIVERY_VEHICLE_CLASSES, default: ['2W', '3W'] }) vehicleClasses: string[];
  @Prop({ default: '21:00' }) cutoffTime: string;
  @Prop({ default: 'Asia/Kolkata' }) timezone: string;
  @Prop({ default: true }) active: boolean;
  @Prop({ default: false }) allowApproximateDistance: boolean;
  @Prop() createdBy?: string;
  @Prop() updatedBy?: string;
}

export const ServiceZoneSchema = SchemaFactory.createForClass(ServiceZone);
// Keep index names/keys in sync with delivery-index-manifest.ts (`servicezones`).
ServiceZoneSchema.index({ companyId: 1, zoneId: 1 }, { unique: true, name: 'ux_servicezones_company_zone' });
ServiceZoneSchema.index({ companyId: 1, active: 1 }, { name: 'ix_servicezones_company_active' });
