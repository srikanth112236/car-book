import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';
import { DELIVERY_VEHICLE_CLASSES } from '../../contracts/common.dto';

export type DeliverySlotDocument = HydratedDocument<DeliverySlot>;

/**
 * Delivery slot capacity row (Chunk 2.1, collection `deliveryslots`).
 * `vehicleClasses` is the DTO contract field; `vehicleClassRules` mirrors it
 * for the collection key sketch in the plan. `booked` is reserved for the
 * booking chunks (2.6/2.7) and never directly writable through admin DTOs.
 */
@Schema({ timestamps: true, collection: 'deliveryslots' })
export class DeliverySlot {
  @Prop({ required: true }) slotId: string;
  @Prop({ required: true }) companyId: string;
  @Prop({ required: true }) zoneId: string;
  @Prop({ required: true }) date: string;
  @Prop({ required: true }) startTime: string;
  @Prop({ required: true }) endTime: string;
  @Prop({ required: true, min: 1, max: 10000 }) capacity: number;
  @Prop({ default: 0, min: 0 }) booked: number;
  @Prop() cutoffAt?: Date;
  @Prop({ type: [String], enum: DELIVERY_VEHICLE_CLASSES, default: [] }) vehicleClasses: string[];
  @Prop({ type: [String], enum: DELIVERY_VEHICLE_CLASSES, default: [] }) vehicleClassRules: string[];
  @Prop() createdBy?: string;
  @Prop() updatedBy?: string;
}

export const DeliverySlotSchema = SchemaFactory.createForClass(DeliverySlot);
// Keep index names/keys in sync with delivery-index-manifest.ts (`deliveryslots`).
DeliverySlotSchema.index(
  { zoneId: 1, date: 1, startTime: 1, endTime: 1 },
  { unique: true, name: 'ux_deliveryslots_zone_window' },
);
DeliverySlotSchema.index({ zoneId: 1, date: 1, startTime: 1 }, { name: 'ix_deliveryslots_zone_date' });
