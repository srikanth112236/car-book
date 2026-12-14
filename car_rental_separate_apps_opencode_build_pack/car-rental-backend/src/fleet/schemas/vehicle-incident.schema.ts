import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type VehicleIncidentDocument = HydratedDocument<VehicleIncident>;

export const INCIDENT_TYPES = ['breakdown', 'accident', 'tyre', 'electrical', 'other'] as const;
export const INCIDENT_STATUSES = ['Open', 'Dispatched', 'Resolved', 'Closed'] as const;

@Schema({ timestamps: true, collection: 'vehicleincidents' })
export class VehicleIncident {
  @Prop({ required: true, index: true }) companyId: string;
  @Prop({ index: true }) branchId?: string;
  @Prop({ index: true }) vehicleId?: string;
  @Prop({ index: true }) driverId?: string;
  @Prop({ index: true }) bookingId?: string;
  @Prop({ required: true }) ticketNumber: string;
  @Prop({ default: Date.now }) reportedAt: Date;
  @Prop({ default: 'breakdown', enum: INCIDENT_TYPES }) type: string;
  @Prop({ default: 'medium', enum: ['low', 'medium', 'high', 'critical'] }) severity: string;
  @Prop({ default: 'Open', enum: INCIDENT_STATUSES }) status: string;
  @Prop({ required: true }) description: string;
  @Prop() location?: string;
  @Prop() vendorId?: string;
  @Prop() vendorName?: string;
  @Prop() assignedTo?: string;
  @Prop() downtimeStart?: Date;
  @Prop() downtimeEnd?: Date;
  @Prop() resolution?: string;
  @Prop({ default: 0, min: 0 }) cost: number;
  @Prop() blockId?: string;
  @Prop() expenseId?: string;
  @Prop() createdBy?: string;
  @Prop() resolvedBy?: string;
  @Prop() slaMinutes?: number;
  @Prop() slaDueAt?: Date;
  @Prop({ default: false }) slaBreached?: boolean;
  @Prop() escalatedAt?: Date;
}

export const VehicleIncidentSchema = SchemaFactory.createForClass(VehicleIncident);
VehicleIncidentSchema.index({ companyId: 1, status: 1, reportedAt: -1 });
VehicleIncidentSchema.index({ companyId: 1, vehicleId: 1, reportedAt: -1 });
VehicleIncidentSchema.index({ companyId: 1, ticketNumber: 1 }, { unique: true });
