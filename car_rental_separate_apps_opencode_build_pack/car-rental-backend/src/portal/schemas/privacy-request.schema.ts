import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type PrivacyRequestDocument = HydratedDocument<PrivacyRequest>;

@Schema({ timestamps: true, collection: 'privacyrequests' })
export class PrivacyRequest {
  @Prop({ required: true, index: true }) companyId: string;
  @Prop({ required: true, index: true }) customerId: string;
  @Prop() userId?: string;
  @Prop({ required: true, enum: ['export', 'erasure', 'rectification'] }) type: string;
  @Prop({ default: 'pending', enum: ['pending', 'processing', 'completed', 'rejected'] }) status: string;
  @Prop() notes?: string;
  @Prop() completedAt?: Date;
  @Prop() handledBy?: string;
}

export const PrivacyRequestSchema = SchemaFactory.createForClass(PrivacyRequest);
PrivacyRequestSchema.index({ companyId: 1, customerId: 1, createdAt: -1 });
