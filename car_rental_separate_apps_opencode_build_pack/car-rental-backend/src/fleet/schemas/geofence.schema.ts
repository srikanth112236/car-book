import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type GeofenceDocument = HydratedDocument<Geofence>;

@Schema({ timestamps: true, collection: 'geofences' })
export class Geofence {
  @Prop({ required: true, index: true }) companyId: string;
  @Prop({ index: true }) branchId?: string;
  @Prop({ required: true }) name: string;
  @Prop({ default: 'circle', enum: ['circle', 'polygon'] }) type: string;
  @Prop() centerLat?: number;
  @Prop() centerLng?: number;
  @Prop() radiusM?: number;
  @Prop({ type: [Object], default: [] }) points?: Array<{ lat: number; lng: number }>;
  @Prop({ default: true }) alertOnEnter: boolean;
  @Prop({ default: true }) alertOnExit: boolean;
  @Prop({ default: true }) active: boolean;
  @Prop() createdBy?: string;
}

export const GeofenceSchema = SchemaFactory.createForClass(Geofence);
GeofenceSchema.index({ companyId: 1, active: 1, branchId: 1 });
