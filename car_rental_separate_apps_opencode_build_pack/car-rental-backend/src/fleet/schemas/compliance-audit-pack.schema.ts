import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type ComplianceAuditPackDocument = HydratedDocument<ComplianceAuditPack>;

@Schema({ timestamps: true, collection: 'complianceauditpacks' })
export class ComplianceAuditPack {
  @Prop({ required: true, index: true }) companyId: string;
  @Prop({ index: true }) branchId?: string;
  @Prop({ required: true }) generatedBy: string;
  @Prop({ required: true }) generatedAt: Date;
  @Prop({ required: true }) sha256: string;
  @Prop({ required: true }) signature: string;
  @Prop({ default: 'v1' }) version: string;
  @Prop({ default: 7 * 365 * 24 * 3600 }) retentionSeconds: number;
  @Prop() retentionUntil?: Date;
  @Prop({ default: false }) legalHold: boolean;
  @Prop() legalHoldReason?: string;
  @Prop({ type: Object, required: true }) payload: Record<string, any>;
}

export const ComplianceAuditPackSchema = SchemaFactory.createForClass(ComplianceAuditPack);
ComplianceAuditPackSchema.index({ companyId: 1, generatedAt: -1 });
