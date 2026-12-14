import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type ComplianceRenewalTaskDocument = HydratedDocument<ComplianceRenewalTask>;

@Schema({ timestamps: true, collection: 'compliancerenewaltasks' })
export class ComplianceRenewalTask {
  @Prop({ required: true, index: true }) companyId: string;
  @Prop({ index: true }) branchId?: string;
  @Prop({ required: true, enum: ['vehicle', 'driver'] }) assetType: string;
  @Prop({ required: true, index: true }) assetId: string;
  @Prop() assetLabel?: string;
  @Prop({ required: true, index: true }) docType: string;
  @Prop({ required: true, index: true }) dueAt: Date;
  @Prop({ default: 'open', enum: ['open', 'in_progress', 'done', 'escalated', 'cancelled'], index: true })
  status: string;
  @Prop() owner?: string;
  @Prop() escalationDays?: number;
  @Prop() escalatedAt?: Date;
  @Prop() documentId?: string;
  @Prop() notes?: string;
  @Prop() completedAt?: Date;
  @Prop() createdBy?: string;
}

export const ComplianceRenewalTaskSchema = SchemaFactory.createForClass(ComplianceRenewalTask);
ComplianceRenewalTaskSchema.index({ companyId: 1, status: 1, dueAt: 1 });
ComplianceRenewalTaskSchema.index({ companyId: 1, assetType: 1, assetId: 1, docType: 1 }, { unique: true });
