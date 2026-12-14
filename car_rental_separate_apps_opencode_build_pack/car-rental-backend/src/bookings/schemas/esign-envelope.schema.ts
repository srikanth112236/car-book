import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type EsignEnvelopeDocument = HydratedDocument<EsignEnvelope>;

@Schema({ timestamps: true, collection: 'esignenvelopes' })
export class EsignEnvelope {
  @Prop({ required: true, index: true }) companyId: string;
  @Prop({ required: true, index: true }) bookingId: string;
  @Prop() customerId?: string;
  @Prop({ default: 'internal', enum: ['internal', 'digio', 'aadhaar', 'docusign'] }) provider: string;
  @Prop({ default: 'sent', enum: ['sent', 'viewed', 'signed', 'declined', 'expired'] }) status: string;
  @Prop() documentHash?: string;
  @Prop() signatureHash?: string;
  @Prop() signedAt?: Date;
  @Prop() signedIp?: string;
  @Prop() signedUserAgent?: string;
  @Prop({ default: false }) otpVerified: boolean;
  @Prop() pdfArchiveRef?: string;
  @Prop({ type: Object, default: {} }) metadata?: Record<string, any>;
}

export const EsignEnvelopeSchema = SchemaFactory.createForClass(EsignEnvelope);
EsignEnvelopeSchema.index({ companyId: 1, bookingId: 1, createdAt: -1 });
