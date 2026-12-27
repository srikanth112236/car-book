import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document } from 'mongoose';

export type RetentionDecisionLogDocument = RetentionDecisionLog & Document;

@Schema({ collection: 'retention_decision_logs', timestamps: true })
export class RetentionDecisionLog {
  @Prop({ required: true, index: true })
  companyId!: string;

  @Prop({ required: true, index: true })
  userId!: string;

  @Prop({ required: true, enum: ['customer', 'captain'], index: true })
  audience!: 'customer' | 'captain';

  @Prop({ required: true, index: true })
  segment!: string;

  @Prop({ default: 0 })
  rfmScore!: number;

  @Prop({ default: 'low' })
  churnRisk!: string;

  @Prop({ default: 18 })
  bestHour!: number;

  @Prop({ default: 'default' })
  armId!: string;

  @Prop({ required: true })
  trigger!: string;

  @Prop({ required: true, index: true })
  dedupKey!: string;

  @Prop({ required: true })
  channel!: string;

  @Prop({ required: true })
  action!: string;

  @Prop({ default: 0 })
  incentiveRs!: number;

  @Prop({ default: 0 })
  fatigueScore!: number;

  @Prop({ default: '' })
  title!: string;

  @Prop({ default: '' })
  body!: string;

  @Prop({ default: true })
  dryRun!: boolean;

  @Prop({ default: false })
  dispatched!: boolean;

  @Prop({ default: 'pending' })
  outcome!: string;
}

export const RetentionDecisionLogSchema = SchemaFactory.createForClass(RetentionDecisionLog);
RetentionDecisionLogSchema.index({ createdAt: -1 });
RetentionDecisionLogSchema.index({ companyId: 1, dedupKey: 1, createdAt: -1 });
