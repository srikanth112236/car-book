import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type InspectionTemplateDocument = HydratedDocument<InspectionTemplate>;

@Schema({ timestamps: true })
export class InspectionTemplate {
  @Prop({ required: true, index: true }) companyId: string;
  @Prop({ required: true }) name: string;
  @Prop() vehicleCategoryId?: string;
  @Prop({ index: true }) assetClass?: string;
  @Prop({ default: 'rental', enum: ['rental', 'caas', 'chauffeur', 'return'] }) rentalType: string;
  @Prop({ default: 'v1' }) version: string;
  @Prop({ type: [Object], default: [] }) items: any[];
  @Prop({ default: true }) active: boolean;
}

export const InspectionTemplateSchema = SchemaFactory.createForClass(InspectionTemplate);
InspectionTemplateSchema.index({ companyId: 1, name: 1, version: 1 }, { unique: true });
