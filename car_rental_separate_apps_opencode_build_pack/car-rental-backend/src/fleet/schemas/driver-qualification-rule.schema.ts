import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type DriverQualificationRuleDocument = HydratedDocument<DriverQualificationRule>;

@Schema({ timestamps: true, collection: 'driverqualificationrules' })
export class DriverQualificationRule {
  @Prop({ required: true, index: true }) companyId: string;
  @Prop({ index: true }) branchId?: string;
  @Prop({ required: true, index: true }) assetClass: string;
  @Prop({ type: [String], default: [] }) licencePatterns: string[];
  @Prop({ type: [String], default: [] }) requiredCertifications: string[];
  @Prop({ default: false }) requireBadge: boolean;
  @Prop({ default: true }) requireMedical: boolean;
  @Prop({ default: true }) requirePoliceVerification: boolean;
  @Prop({ default: true }) active: boolean;
  @Prop() updatedBy?: string;
}

export const DriverQualificationRuleSchema = SchemaFactory.createForClass(DriverQualificationRule);
DriverQualificationRuleSchema.index({ companyId: 1, branchId: 1, assetClass: 1 }, { unique: true });
