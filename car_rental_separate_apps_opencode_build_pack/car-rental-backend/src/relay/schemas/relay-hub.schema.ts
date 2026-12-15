import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type RelayHubDocument = HydratedDocument<RelayHub>;

/**
 * Tenant-configured relay handoff point. Legs snapshot the hub address/name
 * so later hub edits never rewrite a booked journey.
 */
@Schema({ timestamps: true })
export class RelayHub {
  @Prop({ required: true, index: true }) companyId: string;
  @Prop({ required: true }) name: string;
  @Prop({ required: true, uppercase: true, trim: true }) code: string;
  @Prop() branchId?: string;
  @Prop() city?: string;
  @Prop() state?: string;
  @Prop({ required: true }) address: string;
  @Prop() lat?: number;
  @Prop() lng?: number;
  @Prop() contactName?: string;
  @Prop() contactPhone?: string;
  @Prop({ default: 30, min: 0, max: 720 }) bufferMinutes: number;
  @Prop({ default: true }) active: boolean;
  @Prop() notes?: string;
  @Prop() createdBy?: string;
}

export const RelayHubSchema = SchemaFactory.createForClass(RelayHub);
RelayHubSchema.index({ companyId: 1, code: 1 }, { unique: true });
RelayHubSchema.index({ companyId: 1, active: 1, city: 1 });
