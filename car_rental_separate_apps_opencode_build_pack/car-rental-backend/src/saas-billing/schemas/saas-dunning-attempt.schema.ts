import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type SaasDunningAttemptDocument = HydratedDocument<SaasDunningAttempt>;

@Schema({ timestamps: true, collection: 'saas-dunning-attempts' })
export class SaasDunningAttempt {
  @Prop({ required: true, index: true }) companyId: string;
  @Prop() subscriptionId?: string;
  @Prop() invoiceId?: string;
  @Prop({ required: true }) attemptNo: number;
  @Prop({ default: 'pending', enum: ['pending', 'retrying', 'recovered', 'failed'] }) status: string;
  @Prop() reason?: string;
  @Prop() nextRetryAt?: Date;
  @Prop() error?: string;
  @Prop({ type: Object, default: {} }) metadata?: Record<string, any>;
}

export const SaasDunningAttemptSchema = SchemaFactory.createForClass(SaasDunningAttempt);
SaasDunningAttemptSchema.index({ companyId: 1, createdAt: -1 });
