import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document } from 'mongoose';

export type RetentionConfigDocument = RetentionConfig & Document;

@Schema({ collection: 'retention_engine_config', timestamps: true })
export class RetentionConfig {
  @Prop({ required: true, unique: true, default: 'global' })
  scope!: string;

  @Prop({ default: false })
  enabled!: boolean;

  @Prop({ default: true })
  dryRun!: boolean;

  @Prop({ default: 100, min: 0, max: 100 })
  rolloutPct!: number;

  @Prop({ default: 5000, min: 0 })
  weeklyBudgetCapRs!: number;

  @Prop({ default: 0, min: 0 })
  weeklyPromoSpentRs!: number;

  @Prop({ default: '22:00' })
  quietStart!: string;

  @Prop({ default: '07:00' })
  quietEnd!: string;

  @Prop({ default: 30, min: 5, max: 1440 })
  cronIntervalMinutes!: number;

  @Prop({ type: Date, default: null })
  lastRunAt?: Date | null;

  @Prop({ type: Object, default: null })
  lastSummary?: Record<string, any> | null;
}

export const RetentionConfigSchema = SchemaFactory.createForClass(RetentionConfig);
