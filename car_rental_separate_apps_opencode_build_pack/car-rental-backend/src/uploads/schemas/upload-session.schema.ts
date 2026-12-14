import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type UploadSessionDocument = HydratedDocument<UploadSession>;

@Schema({ timestamps: true, collection: 'upload_sessions' })
export class UploadSession {
  @Prop({ required: true, index: true }) companyId: string;
  @Prop({ required: true, index: true }) userId: string;
  @Prop({ required: true, enum: ['video', 'photo'] }) kind: string;
  @Prop({ required: true }) filename: string;
  @Prop({ required: true }) mime: string;
  @Prop({ required: true }) size: number;
  @Prop({ required: true }) chunkSize: number;
  @Prop({ required: true }) totalChunks: number;
  @Prop({ type: [Number], default: [] }) received: number[];
  @Prop({ default: 'uploading', enum: ['uploading', 'complete', 'aborted', 'failed'] }) status: string;
  @Prop({ default: '' }) tempDir: string;
  @Prop() fileRef?: string;
  @Prop() url?: string;
  @Prop() sha256?: string;
  @Prop() error?: string;
  @Prop({ required: true }) expiresAt: Date;
}

export const UploadSessionSchema = SchemaFactory.createForClass(UploadSession);
UploadSessionSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
