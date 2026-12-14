import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type TelematicsPositionDocument = HydratedDocument<TelematicsPosition>;

@Schema({ timestamps: true, collection: 'telematicspositions' })
export class TelematicsPosition {
  @Prop({ required: true, index: true }) companyId: string;
  @Prop({ index: true }) branchId?: string;
  @Prop({ required: true, index: true }) vehicleId: string;
  @Prop({ required: true }) at: Date;
  @Prop({ default: 'webhook' }) provider: string;
  @Prop() lat?: number;
  @Prop() lng?: number;
  @Prop({ default: 0 }) speedKph: number;
  @Prop({ default: 0 }) odometer: number;
  @Prop({ default: 0 }) engineHours: number;
  @Prop() fuelLevelPct?: number;
  @Prop() fuelLitres?: number;
  @Prop({ default: false }) ignition: boolean;
  @Prop({ type: Object }) raw?: Record<string, any>;
}

export const TelematicsPositionSchema = SchemaFactory.createForClass(TelematicsPosition);
TelematicsPositionSchema.index({ companyId: 1, vehicleId: 1, at: -1 });
TelematicsPositionSchema.index({ at: 1 }, { expireAfterSeconds: 60 * 60 * 24 * 180 });
