import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type InspectionDocument = HydratedDocument<Inspection>;

@Schema({ timestamps: true })
export class Inspection {
  @Prop({ required: true, index: true }) companyId: string;
  @Prop({ index: true }) branchId?: string;
  @Prop({ required: true, index: true }) bookingId: string;
  @Prop() vehicleId?: string;
  @Prop() driverId?: string;
  @Prop() customerId?: string;
  @Prop({ required: true, enum: ['kyc', 'pickup', 'return'] }) type: string;
  @Prop({ required: true, enum: ['draft', 'submitted', 'approved', 'rejected'], default: 'submitted' })
  status: string;
  @Prop({ default: 'v1' }) templateVersion: string;
  @Prop({ type: Object, default: {} }) checklist: Record<string, any>;
  @Prop({ type: Object, default: {} }) media: Record<string, any>;
  @Prop({ type: Object, default: {} }) signatures: Record<string, any>;
  @Prop() odometer?: number;
  @Prop() meterReading?: number;
  @Prop({ enum: ['km', 'hours'] }) meterType?: string;
  @Prop() fuelLevel?: number;
  @Prop() batteryLevel?: number;
  @Prop() notes?: string;
  @Prop({ type: [Object], default: [] }) damage: any[];
  /** Self-drive 360 inspection evidence: photo set, checks, damage links, e-sign state (Chunk 6.3). */
  @Prop({ type: Object }) selfDrive?: Record<string, any>;
  @Prop({ type: Object, default: { status: 'none' } }) damageClaim: Record<string, any>;
  @Prop({ type: Object, default: {} }) dispute: Record<string, any>;
  @Prop({ default: 'staff' }) submittedByRole: string;
  @Prop() submittedById?: string;
  @Prop() approvedBy?: string;
  @Prop() approvedAt?: Date;
  @Prop() rejectedBy?: string;
  @Prop() rejectedAt?: Date;
  @Prop() rejectionReason?: string;
  @Prop() selfApprovalReason?: string;
  @Prop({ type: [Object], default: [] }) supplementalMerges: any[];
  @Prop() immutableHash?: string;
}

export const InspectionSchema = SchemaFactory.createForClass(Inspection);
InspectionSchema.set('strict', 'throw');
InspectionSchema.index({ companyId: 1, bookingId: 1, type: 1, createdAt: -1 });
InspectionSchema.index({ companyId: 1, branchId: 1, status: 1 });
