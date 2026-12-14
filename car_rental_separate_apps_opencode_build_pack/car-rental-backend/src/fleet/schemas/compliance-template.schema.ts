import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type ComplianceTemplateDocument = HydratedDocument<ComplianceTemplate>;

@Schema({ timestamps: true, collection: 'compliancetemplates' })
export class ComplianceTemplate {
  @Prop({ required: true, index: true }) companyId: string;
  @Prop({ index: true }) branchId?: string;
  @Prop({ required: true, index: true }) assetClass: string;
  @Prop({ type: [String], default: [] }) requiredDocs: string[];
  @Prop({ default: 30, min: 1 }) alertDays: number;
  @Prop({ default: true }) blockDispatch: boolean;
  @Prop({ default: true }) active: boolean;
  @Prop() createdBy?: string;
  @Prop() updatedBy?: string;
}

export const ComplianceTemplateSchema = SchemaFactory.createForClass(ComplianceTemplate);
ComplianceTemplateSchema.index({ companyId: 1, branchId: 1, assetClass: 1 }, { unique: true });
