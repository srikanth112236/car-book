import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type TelematicsRuleDocument = HydratedDocument<TelematicsRule>;

@Schema({ timestamps: true, collection: 'telematicsrules' })
export class TelematicsRule {
  @Prop({ required: true, index: true }) companyId: string;
  @Prop({ index: true }) branchId?: string;
  @Prop({ default: 80, min: 20, max: 200 }) overspeedKph: number;
  @Prop({ default: 10, min: 1, max: 240 }) idleMinutes: number;
  @Prop({ default: 15, min: 1, max: 100 }) fuelDropPct: number;
  @Prop({ default: true }) geofenceAlerts: boolean;
  @Prop({ default: true }) immobilizerAlerts: boolean;
  @Prop({ default: true }) active: boolean;
  @Prop() updatedBy?: string;
}

export const TelematicsRuleSchema = SchemaFactory.createForClass(TelematicsRule);
TelematicsRuleSchema.index({ companyId: 1, branchId: 1, active: 1 });
