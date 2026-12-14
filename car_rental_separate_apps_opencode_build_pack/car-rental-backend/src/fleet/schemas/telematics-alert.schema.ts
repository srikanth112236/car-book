import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type TelematicsAlertDocument = HydratedDocument<TelematicsAlert>;

export const TELEMATICS_ALERT_TYPES = [
  'overspeed',
  'idle',
  'geofence_enter',
  'geofence_exit',
  'immobilizer',
  'fuel_drop',
] as const;

@Schema({ timestamps: true, collection: 'telematicsalerts' })
export class TelematicsAlert {
  @Prop({ required: true, index: true }) companyId: string;
  @Prop({ index: true }) branchId?: string;
  @Prop({ required: true, index: true }) vehicleId: string;
  @Prop() deviceId?: string;
  @Prop({ required: true, enum: TELEMATICS_ALERT_TYPES }) type: string;
  @Prop({ default: 'warning', enum: ['info', 'warning', 'critical'] }) severity: string;
  @Prop({ required: true }) message: string;
  @Prop({ default: Date.now, index: true }) at: Date;
  @Prop() lat?: number;
  @Prop() lng?: number;
  @Prop({ default: 'open', enum: ['open', 'acknowledged', 'resolved'], index: true }) status: string;
  @Prop() acknowledgedBy?: string;
  @Prop() acknowledgedAt?: Date;
  @Prop() resolvedBy?: string;
  @Prop() resolvedAt?: Date;
  @Prop({ type: Object, default: {} }) metadata?: Record<string, any>;
}

export const TelematicsAlertSchema = SchemaFactory.createForClass(TelematicsAlert);
TelematicsAlertSchema.index({ companyId: 1, status: 1, at: -1 });
TelematicsAlertSchema.index({ companyId: 1, vehicleId: 1, at: -1 });
