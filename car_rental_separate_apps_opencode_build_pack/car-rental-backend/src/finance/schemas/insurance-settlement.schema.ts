import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type InsuranceSettlementDocument = HydratedDocument<InsuranceSettlement>;

/**
 * Money recovered from an insurer. Kept as a dedicated ledger entry so it is
 * never mistaken for customer revenue or an operating expense.
 */
@Schema({ timestamps: true, collection: 'insurancesettlements' })
export class InsuranceSettlement {
  @Prop({ required: true, index: true }) companyId: string;
  @Prop({ index: true }) branchId?: string;
  @Prop({ required: true, unique: true, index: true }) claimId: string;
  @Prop({ required: true }) claimNumber: string;
  @Prop({ required: true, index: true }) vehicleId: string;
  @Prop({ required: true, min: 0 }) amount: number;
  @Prop({ default: () => new Date() }) receivedAt: Date;
  @Prop() reference?: string;
  @Prop() createdBy?: string;
}

export const InsuranceSettlementSchema = SchemaFactory.createForClass(InsuranceSettlement);
InsuranceSettlementSchema.index({ companyId: 1, receivedAt: -1 });
