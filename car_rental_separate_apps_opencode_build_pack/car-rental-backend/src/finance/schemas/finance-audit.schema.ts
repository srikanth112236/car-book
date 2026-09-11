import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type FinanceAuditDocument = HydratedDocument<FinanceAudit>;

@Schema({ timestamps: { createdAt: true, updatedAt: false } })
export class FinanceAudit {
  @Prop({ required: true, index: true }) companyId: string;
  @Prop({ required: true }) action: string;
  @Prop() entityId?: string;
  @Prop() entityType?: string;
  @Prop({ type: Object }) detail?: Record<string, any>;
  @Prop() actor?: string;
}

export const FinanceAuditSchema = SchemaFactory.createForClass(FinanceAudit);
