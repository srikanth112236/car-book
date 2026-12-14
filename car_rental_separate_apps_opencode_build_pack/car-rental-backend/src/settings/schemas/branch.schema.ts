import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type BranchDocument = HydratedDocument<Branch>;

@Schema({ timestamps: true })
export class Branch {
  @Prop({ required: true, index: true }) companyId: string;
  @Prop({ required: true }) name: string;
  @Prop() code?: string;
  @Prop() city?: string;
  @Prop() address?: string;
  @Prop() phone?: string;
  @Prop() email?: string;
  @Prop({ default: true }) active: boolean;
  @Prop({ default: false }) isDefault?: boolean;
  @Prop({ type: [String], default: [] }) assignedStaffIds?: string[];
  @Prop({ default: true }) allowSettingsAccess?: boolean;
  @Prop({ default: 'Asia/Kolkata' }) timezone?: string;
  @Prop({ index: true }) parentBranchId?: string;
  @Prop() invoicePrefix?: string;
  @Prop() gstin?: string;
  @Prop() stateCode?: string;
  @Prop({ default: 'active', enum: ['active', 'inactive', 'deleted'] }) status: string;
}

export const BranchSchema = SchemaFactory.createForClass(Branch);
BranchSchema.index({ companyId: 1, name: 1 }, { unique: true });
