import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type ComplianceDocumentDocument = HydratedDocument<ComplianceDocument>;

@Schema({ timestamps: true, collection: 'compliancedocuments' })
export class ComplianceDocument {
  @Prop({ required: true, index: true }) companyId: string;
  @Prop({ index: true }) branchId?: string;
  @Prop({ required: true, enum: ['vehicle', 'driver'], index: true }) assetType: string;
  @Prop({ required: true, index: true }) assetId: string;
  @Prop({ required: true, index: true }) docType: string;
  @Prop() number?: string;
  @Prop() issuer?: string;
  @Prop() validFrom?: Date;
  @Prop({ index: true }) validTo?: Date;
  @Prop() fileRef?: string;
  @Prop({ default: 'pending', enum: ['pending', 'verified', 'rejected', 'expired', 'superseded', 'deleted'] })
  status: string;
  @Prop() verifiedBy?: string;
  @Prop() verifiedAt?: Date;
  @Prop() notes?: string;
  @Prop({ default: 1 }) version: number;
  @Prop() supersedesId?: string;
  @Prop() supersededAt?: Date;
  @Prop() supersededBy?: string;
  @Prop() deletedAt?: Date;
  @Prop() deletedBy?: string;
  @Prop() deleteReason?: string;
  @Prop() immutableHash?: string;
  @Prop({ type: Object, default: {} }) metadata?: Record<string, any>;
  @Prop() createdBy?: string;
}

export const ComplianceDocumentSchema = SchemaFactory.createForClass(ComplianceDocument);
ComplianceDocumentSchema.index({ companyId: 1, assetType: 1, assetId: 1, docType: 1, createdAt: -1 });
ComplianceDocumentSchema.index({ companyId: 1, validTo: 1 });
