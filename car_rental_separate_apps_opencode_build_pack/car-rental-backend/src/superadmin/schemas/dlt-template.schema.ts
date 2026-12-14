import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type DltTemplateDocument = HydratedDocument<DltTemplate>;

@Schema({ timestamps: true, collection: 'dlttemplates' })
export class DltTemplate {
  @Prop({ required: true }) provider: string;
  @Prop({ required: true }) templateName: string;
  @Prop() templateId?: string;
  @Prop() entityId?: string;
  @Prop() category?: string;
  @Prop() language?: string;
  @Prop({ required: true }) sampleText: string;
  @Prop({ default: 'PENDING_APPROVAL' }) status: string;
  @Prop({ default: true }) active: boolean;
  @Prop() updatedBy?: string;
}

export const DltTemplateSchema = SchemaFactory.createForClass(DltTemplate);
DltTemplateSchema.index({ provider: 1, templateName: 1 }, { unique: true });
