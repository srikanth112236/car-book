import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type MetaLeadEventDocument = HydratedDocument<MetaLeadEvent>;

@Schema({ timestamps: true, collection: 'metaleadevents' })
export class MetaLeadEvent {
  @Prop({ required: true, unique: true, index: true }) leadgenId: string;
  @Prop({ index: true }) companyId?: string;
  @Prop({ index: true }) pageId?: string;
  @Prop() formId?: string;
  @Prop({ default: 'received', enum: ['received', 'unmapped', 'pending_token', 'created', 'failed', 'duplicate'] }) status: string;
  @Prop() leadId?: string;
  @Prop() error?: string;
  @Prop({ type: Object, default: {} }) payload?: Record<string, any>;
  @Prop() processedAt?: Date;
}

export const MetaLeadEventSchema = SchemaFactory.createForClass(MetaLeadEvent);
MetaLeadEventSchema.index({ createdAt: -1 });
