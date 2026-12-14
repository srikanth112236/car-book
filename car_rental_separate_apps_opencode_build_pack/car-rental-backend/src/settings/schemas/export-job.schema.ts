import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type ExportJobDocument = HydratedDocument<ExportJob>;

@Schema({ timestamps: true })
export class ExportJob {
  @Prop({ required: true }) exportNumber: string;
  @Prop({ required: true, index: true }) companyId: string;
  @Prop() branchId?: string;
  @Prop({ required: true }) requestedBy: string;
  @Prop() requestedByEmail?: string;
  @Prop({ type: Object, default: {} }) scope?: Record<string, any>;
  @Prop({ default: 'xlsx', enum: ['xlsx', 'json'] }) format: string;
  @Prop() range?: string;
  @Prop() from?: string;
  @Prop() to?: string;
  @Prop({ default: 'Pending', enum: ['Pending', 'Running', 'Completed', 'Failed'] }) status: string;
  @Prop({ default: 0 }) attempts?: number;
  @Prop() error?: string;
  @Prop() fileName?: string;
  @Prop() mime?: string;
  @Prop() fileRef?: string;
  @Prop() size?: number;
  @Prop() sha256?: string;
  @Prop() signature?: string;
  @Prop() signatureAlgorithm?: string;
  @Prop() completedAt?: Date;
  @Prop() startedAt?: Date;
  @Prop() expiresAt?: Date;
}

export const ExportJobSchema = SchemaFactory.createForClass(ExportJob);
ExportJobSchema.index({ companyId: 1, exportNumber: 1 }, { unique: true });
ExportJobSchema.index({ companyId: 1, createdAt: -1 });
ExportJobSchema.index({ companyId: 1, branchId: 1, createdAt: -1 });
ExportJobSchema.index({ companyId: 1, status: 1, createdAt: 1 });
