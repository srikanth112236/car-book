import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type MetaConnectionDocument = HydratedDocument<MetaConnection>;

@Schema({ timestamps: true, collection: 'metaconnections' })
export class MetaConnection {
  @Prop({ required: true, index: true }) companyId: string;
  @Prop({ required: true, index: true }) pageId: string;
  @Prop({ index: true }) formId?: string;
  @Prop({ default: true }) active: boolean;
  @Prop() name?: string;
  @Prop() createdBy?: string;
}

export const MetaConnectionSchema = SchemaFactory.createForClass(MetaConnection);
MetaConnectionSchema.index({ pageId: 1, formId: 1 });
