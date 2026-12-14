import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type UploadDocument = HydratedDocument<Upload>;

@Schema({ timestamps: { createdAt: true, updatedAt: false }, collection: 'uploads' })
export class Upload {
  @Prop({ required: true, index: true }) companyId: string;
  @Prop({ index: true }) ownerId?: string;
  @Prop({ required: true }) filename: string;
  @Prop({ required: true }) fileRef: string;
  @Prop() mime?: string;
  @Prop() size?: number;
  @Prop() sha256?: string;
  @Prop({ default: 'pending', enum: ['pending', 'clean', 'rejected', 'not_scanned'] }) avStatus?: string;
  @Prop() avCheckedAt?: Date;
  @Prop() avEngine?: string;
  @Prop({ default: false }) legalHold?: boolean;
  @Prop() retentionUntil?: Date;
  @Prop({ index: true }) purpose?: string;
  @Prop({ default: () => new Date() }) createdAt: Date;
}

export const UploadSchema = SchemaFactory.createForClass(Upload);
UploadSchema.index({ companyId: 1, createdAt: -1 });
