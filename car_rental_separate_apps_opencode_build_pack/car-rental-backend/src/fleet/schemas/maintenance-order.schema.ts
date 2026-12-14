import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type MaintenanceOrderDocument = HydratedDocument<MaintenanceOrder>;

@Schema({ timestamps: true })
export class MaintenanceOrder {
  @Prop({ required: true, index: true }) companyId: string;
  @Prop({ index: true }) branchId?: string;
  @Prop({ required: true, index: true }) vehicleId: string;
  @Prop({ default: 'service', enum: ['service', 'repair', 'tyre', 'fuel', 'inspection', 'other'] }) type: string;
  @Prop({ required: true }) title: string;
  @Prop() description?: string;
  @Prop({ default: 'Open', enum: ['Open', 'In Progress', 'Completed', 'Cancelled'] }) status: string;
  @Prop({ default: 'approved', enum: ['pending', 'approved', 'rejected'] })
  approvalStatus: string;
  @Prop() approvedBy?: string;
  @Prop() approvedAt?: Date;
  @Prop() rejectionReason?: string;
  @Prop() odometer?: number;
  @Prop() engineHours?: number;
  @Prop() vendor?: string;
  @Prop({ default: 0, min: 0 }) cost?: number;
  @Prop() scheduledAt?: Date;
  @Prop() completedAt?: Date;
  @Prop() planId?: string;
  @Prop() downtimeStart?: Date;
  @Prop() downtimeEnd?: Date;
  @Prop() blockId?: string;
  @Prop() expenseId?: string;
  @Prop({ type: [Object], default: [] }) parts?: Record<string, any>[];
  @Prop() notes?: string;
  @Prop() createdBy?: string;
  @Prop() completedBy?: string;
}

export const MaintenanceOrderSchema = SchemaFactory.createForClass(MaintenanceOrder);
MaintenanceOrderSchema.index({ companyId: 1, vehicleId: 1, createdAt: -1 });
MaintenanceOrderSchema.index({ companyId: 1, status: 1 });
