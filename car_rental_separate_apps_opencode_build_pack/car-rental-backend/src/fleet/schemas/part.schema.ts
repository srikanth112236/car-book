import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type PartDocument = HydratedDocument<Part>;

@Schema({ timestamps: true, collection: 'parts' })
export class Part {
  @Prop({ required: true, index: true }) companyId: string;
  @Prop({ index: true }) branchId?: string;
  @Prop({ required: true }) name: string;
  @Prop() partNumber?: string;
  @Prop() category?: string;
  @Prop({ default: 'unit' }) unit: string;
  @Prop({ default: 0, min: 0 }) unitCost: number;
  @Prop({ default: 0, min: 0 }) stockQty: number;
  @Prop({ default: 0, min: 0 }) reorderLevel: number;
  @Prop() vendorId?: string;
  @Prop({ default: true }) active: boolean;
  @Prop() notes?: string;
}

export const PartSchema = SchemaFactory.createForClass(Part);
PartSchema.index({ companyId: 1, partNumber: 1 });
PartSchema.index({ companyId: 1, name: 1 });
