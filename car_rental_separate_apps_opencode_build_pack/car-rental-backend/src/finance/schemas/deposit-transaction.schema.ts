import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type DepositTransactionDocument = HydratedDocument<DepositTransaction>;

@Schema({ timestamps: true, collection: 'deposittransactions' })
export class DepositTransaction {
  @Prop({ required: true, index: true }) companyId: string;
  @Prop({ index: true }) branchId?: string;
  @Prop({ required: true, index: true }) bookingId: string;
  @Prop({ required: true, enum: ['hold', 'release', 'forfeit', 'refund'] }) type: string;
  @Prop({ default: 0 }) amount: number;
  @Prop({ default: 'manual' }) method: string;
  @Prop() providerReference?: string;
  @Prop({ default: 'completed', enum: ['pending', 'completed', 'failed'] }) status: string;
  @Prop() notes?: string;
  @Prop() createdBy?: string;
}

export const DepositTransactionSchema = SchemaFactory.createForClass(DepositTransaction);
DepositTransactionSchema.set('strict', 'throw');
DepositTransactionSchema.index({ companyId: 1, bookingId: 1, createdAt: -1 });
