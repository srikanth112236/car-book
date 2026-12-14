import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type VendorDocument = HydratedDocument<Vendor>;

@Schema({ timestamps: true, collection: 'vendors' })
export class Vendor {
  @Prop({ required: true, index: true }) companyId: string;
  @Prop({ index: true }) branchId?: string;
  @Prop({ required: true }) name: string;
  @Prop({ default: 'workshop', enum: ['workshop', 'parts', 'fuel', 'towing', 'insurance', 'other'] }) type: string;
  @Prop() contactName?: string;
  @Prop() phone?: string;
  @Prop() email?: string;
  @Prop() gstin?: string;
  @Prop() address?: string;
  @Prop({ default: 0, min: 0 }) paymentTermsDays: number;
  @Prop({ default: 0, min: 0, max: 5 }) rating: number;
  @Prop({ default: true }) active: boolean;
  @Prop() contractStart?: Date;
  @Prop() contractEnd?: Date;
  @Prop() contractRef?: string;
  @Prop({ type: [String], default: [] }) complianceDocs?: string[];
  @Prop() notes?: string;
  @Prop() createdBy?: string;
}

export const VendorSchema = SchemaFactory.createForClass(Vendor);
VendorSchema.index({ companyId: 1, branchId: 1, name: 1 });
VendorSchema.index({ companyId: 1, active: 1 });
