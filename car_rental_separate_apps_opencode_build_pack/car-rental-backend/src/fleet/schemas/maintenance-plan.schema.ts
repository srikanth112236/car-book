import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type MaintenancePlanDocument = HydratedDocument<MaintenancePlan>;

@Schema({ timestamps: true, collection: 'maintenanceplans' })
export class MaintenancePlan {
  @Prop({ required: true, index: true }) companyId: string;
  @Prop({ index: true }) branchId?: string;
  @Prop({ required: true, index: true }) vehicleId: string;
  @Prop({ required: true }) name: string;
  @Prop({ default: 'service', enum: ['service', 'repair', 'tyre', 'inspection', 'other'] }) type: string;
  @Prop({ default: 0, min: 0 }) intervalKm: number;
  @Prop({ default: 0, min: 0 }) intervalHours: number;
  @Prop({ default: 0, min: 0 }) intervalDays: number;
  @Prop({ default: 0, min: 0 }) lastServiceKm: number;
  @Prop({ default: 0, min: 0 }) lastServiceHours: number;
  @Prop() lastServiceAt?: Date;
  @Prop({ default: 0, min: 0 }) nextDueKm: number;
  @Prop({ default: 0, min: 0 }) nextDueHours: number;
  @Prop() nextDueAt?: Date;
  @Prop({ default: true }) active: boolean;
  @Prop() notes?: string;
  @Prop() createdBy?: string;
}

export const MaintenancePlanSchema = SchemaFactory.createForClass(MaintenancePlan);
MaintenancePlanSchema.index({ companyId: 1, vehicleId: 1, active: 1 });
MaintenancePlanSchema.index({ companyId: 1, branchId: 1, nextDueAt: 1 });
