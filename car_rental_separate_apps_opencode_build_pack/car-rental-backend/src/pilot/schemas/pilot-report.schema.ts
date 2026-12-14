import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type PilotReportDocument = HydratedDocument<PilotReport>;

@Schema({ timestamps: true, collection: 'pilot_reconciliation_reports' })
export class PilotReport {
  @Prop({ required: true, index: true }) companyId: string;
  @Prop({ required: true }) date: string;
  @Prop({ default: false }) passed: boolean;
  @Prop({ type: Object, default: {} }) metrics: Record<string, any>;
  @Prop({ type: Object, default: {} }) before: Record<string, any>;
  @Prop({ type: Object, default: {} }) after: Record<string, any>;
  @Prop({ type: Object, default: {} }) healing: Record<string, any>;
  @Prop({ type: Object, default: {} }) evidence: Record<string, any>;
  @Prop() createdBy?: string;
}

export const PilotReportSchema = SchemaFactory.createForClass(PilotReport);
PilotReportSchema.index({ companyId: 1, date: 1 }, { unique: true });
