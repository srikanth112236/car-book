import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type CreditNoteDocument = HydratedDocument<CreditNote>;

@Schema({ timestamps: true, collection: 'creditnotes' })
export class CreditNote {
  @Prop({ required: true, index: true }) companyId: string;
  @Prop({ index: true }) branchId?: string;
  @Prop({ required: true }) creditNoteNumber: string;
  @Prop({ required: true, index: true }) invoiceId: string;
  @Prop() invoiceNumber?: string;
  @Prop({ index: true }) bookingId?: string;
  @Prop({ index: true }) customerId?: string;
  @Prop({ default: 0 }) amount: number;
  @Prop({ default: 0 }) cgst: number;
  @Prop({ default: 0 }) sgst: number;
  @Prop({ default: 0 }) igst: number;
  @Prop({ default: 0 }) tax: number;
  @Prop() reason?: string;
  @Prop({ default: 'Issued', enum: ['Issued', 'Applied', 'Void'] }) status: string;
  @Prop() issuedAt?: Date;
  @Prop() createdBy?: string;
}

export const CreditNoteSchema = SchemaFactory.createForClass(CreditNote);
CreditNoteSchema.set('strict', 'throw');
CreditNoteSchema.index({ companyId: 1, creditNoteNumber: 1 }, { unique: true });
CreditNoteSchema.index({ companyId: 1, invoiceId: 1, createdAt: -1 });
