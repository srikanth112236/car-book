import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type ConsentRecordDocument = HydratedDocument<ConsentRecord>;

@Schema({ timestamps: true, collection: 'consentrecords' })
export class ConsentRecord {
  @Prop({ required: true, index: true })
  companyId: string;

  @Prop({ required: true, index: true })
  consentId: string;

  @Prop({ default: true })
  necessary: boolean;

  @Prop({ default: false })
  analytics: boolean;

  @Prop({ default: false })
  marketing: boolean;

  @Prop({ default: '2026-11-06' })
  policyVersion: string;

  @Prop()
  userAgent?: string;

  @Prop()
  ip?: string;
}

export const ConsentRecordSchema = SchemaFactory.createForClass(ConsentRecord);

ConsentRecordSchema.index({ companyId: 1, createdAt: -1 });
