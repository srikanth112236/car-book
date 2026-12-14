import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type PrivacyRetentionRunDocument = HydratedDocument<PrivacyRetentionRun>;

/**
 * A retention sweep report. This phase records reports only: destructive
 * deletion stays behind an explicit owner sign-off.
 */
@Schema({ timestamps: true, collection: 'privacyretentionruns' })
export class PrivacyRetentionRun {
  @Prop({ required: true, index: true }) companyId: string;
  @Prop({ default: true }) dryRun: boolean;
  @Prop({ required: true }) runAt: Date;
  @Prop({ default: 0 }) total: number;
  @Prop({ default: 0 }) bytes: number;
  @Prop({ default: 0 }) legalHoldSkipped: number;
  @Prop({ type: [Object], default: [] }) categories: Record<string, any>[];
  @Prop() createdBy?: string;
  @Prop() notes?: string;
}

export const PrivacyRetentionRunSchema = SchemaFactory.createForClass(PrivacyRetentionRun);
PrivacyRetentionRunSchema.index({ companyId: 1, runAt: -1 });
