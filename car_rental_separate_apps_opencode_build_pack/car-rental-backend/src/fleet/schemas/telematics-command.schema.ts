import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type TelematicsCommandDocument = HydratedDocument<TelematicsCommand>;

@Schema({ timestamps: true, collection: 'telematicscommands' })
export class TelematicsCommand {
  @Prop({ required: true, index: true }) companyId: string;
  @Prop({ required: true, index: true }) vehicleId: string;
  @Prop() deviceId?: string;
  @Prop({ required: true, enum: ['immobilize', 'restore'] }) command: string;
  @Prop({ default: 'queued', enum: ['queued', 'sent', 'acknowledged', 'failed', 'cancelled'] }) status: string;
  @Prop() reason?: string;
  @Prop() requestedBy?: string;
  @Prop() acknowledgedAt?: Date;
  @Prop() providerReference?: string;
  @Prop({ type: Object, default: {} }) metadata?: Record<string, any>;
}

export const TelematicsCommandSchema = SchemaFactory.createForClass(TelematicsCommand);
TelematicsCommandSchema.index({ companyId: 1, vehicleId: 1, createdAt: -1 });
