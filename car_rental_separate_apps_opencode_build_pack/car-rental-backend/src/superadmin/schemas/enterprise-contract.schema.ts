import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type EnterpriseContractDocument = HydratedDocument<EnterpriseContract>;

@Schema({ timestamps: true })
export class EnterpriseContract {
  @Prop({ required: true, unique: true }) contractNumber: string;
  @Prop({ required: true }) tenantName: string;
  @Prop({ required: true }) adminEmail: string;
  @Prop({ required: true }) companyId: string;
  @Prop({ required: true }) contractValueINR: number;
  @Prop({ default: 'yearly', enum: ['monthly', 'yearly', 'custom'] }) billingCycle: string;
  @Prop({ default: '99.9%' }) slaUptime: string;
  @Prop({ required: true }) startDate: Date;
  @Prop({ required: true }) endDate: Date;
  @Prop() documentUrl?: string;
  @Prop({ default: 'active', enum: ['active', 'expired', 'renewed', 'terminated'] }) status: string;
  @Prop() accountManager?: string;
  @Prop({ default: 30 }) renewalReminderDays?: number;
  @Prop() lastReminderAt?: Date;
  @Prop() terminatedAt?: Date;
  @Prop() terminationReason?: string;
  @Prop({ type: [Object], default: [] }) renewalHistory?: Record<string, any>[];
  @Prop({ default: 0 }) slaCreditINR?: number;
  @Prop({ type: [String], default: [] }) linkedInvoiceIds?: string[];
  @Prop({ type: [String], default: [] }) linkedCreditNoteIds?: string[];
  @Prop({ type: [Object], default: [] }) reminders?: Record<string, any>[];
  @Prop() slaCreditReason?: string;
  @Prop() slaCreditIssuedAt?: Date;
  @Prop() slaCreditNoteId?: string;
}

export const EnterpriseContractSchema = SchemaFactory.createForClass(EnterpriseContract);
EnterpriseContractSchema.index({ status: 1, endDate: 1 });
