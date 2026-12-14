import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type PrivacyRequestDocument = HydratedDocument<PrivacyRequest>;

@Schema({ timestamps: true, collection: 'privacyrequests' })
export class PrivacyRequest {
  @Prop({ required: true, index: true }) companyId: string;
  @Prop({ required: true, index: true }) customerId: string;
  @Prop() userId?: string;
  @Prop({ required: true, enum: ['export', 'erasure', 'rectification'] }) type: string;
  @Prop({ default: 'pending', enum: ['pending', 'processing', 'in_progress', 'completed', 'rejected'] }) status: string;
  @Prop() notes?: string;
  @Prop() completedAt?: Date;
  @Prop() handledBy?: string;
  @Prop() ownerEmail?: string;
  @Prop({ default: false }) legalHold?: boolean;
  @Prop() resolutionNote?: string;
  @Prop() executedAt?: Date;
  @Prop({ default: () => new Date(Date.now() + 30 * 24 * 3600 * 1000) }) dueAt?: Date;
  @Prop({ type: [Object], default: [] }) audit?: Record<string, any>[];
}

export const PrivacyRequestSchema = SchemaFactory.createForClass(PrivacyRequest);
PrivacyRequestSchema.index({ companyId: 1, customerId: 1, createdAt: -1 });
