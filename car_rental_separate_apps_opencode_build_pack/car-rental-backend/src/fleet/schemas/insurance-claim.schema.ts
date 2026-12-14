import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type InsuranceClaimDocument = HydratedDocument<InsuranceClaim>;

@Schema({ timestamps: true, collection: 'insuranceclaims' })
export class InsuranceClaim {
  @Prop({ required: true, index: true }) companyId: string;
  @Prop({ index: true }) branchId?: string;
  @Prop({ required: true, index: true }) vehicleId: string;
  @Prop() incidentId?: string;
  @Prop({ required: true }) claimNumber: string;
  @Prop() insurer?: string;
  @Prop() policyNo?: string;
  @Prop({ default: 'accident' }) claimType: string;
  @Prop({ default: 0, min: 0 }) claimedAmount: number;
  @Prop({ default: 0, min: 0 }) approvedAmount: number;
  @Prop({ default: 'filed', enum: ['filed', 'survey', 'approved', 'settled', 'closed', 'rejected'], index: true })
  status: string;
  @Prop() surveyorName?: string;
  @Prop() surveyorPhone?: string;
  @Prop() surveyedAt?: Date;
  @Prop() settledAt?: Date;
  @Prop() settlementRef?: string;
  @Prop() settlementId?: string;
  @Prop() settledAmount?: number;
  @Prop({ type: [Object], default: [] }) documents: Record<string, any>[];
  @Prop() notes?: string;
  @Prop() createdBy?: string;
}

export const InsuranceClaimSchema = SchemaFactory.createForClass(InsuranceClaim);
InsuranceClaimSchema.index({ companyId: 1, claimNumber: 1 }, { unique: true });
InsuranceClaimSchema.index({ companyId: 1, vehicleId: 1, createdAt: -1 });
