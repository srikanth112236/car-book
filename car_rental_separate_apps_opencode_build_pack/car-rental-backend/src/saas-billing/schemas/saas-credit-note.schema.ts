import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type SaasCreditNoteDocument = HydratedDocument<SaasCreditNote>;

@Schema({ timestamps: true, collection: 'saas-credit-notes' })
export class SaasCreditNote {
  @Prop({ required: true, index: true })
  companyId: string;

  @Prop({ required: true })
  creditNoteNumber: string;

  @Prop({ required: true, index: true })
  invoiceId: string;

  @Prop()
  invoiceNumber?: string;

  @Prop({ default: 0 })
  amount: number;

  @Prop({ default: 0 })
  cgst: number;

  @Prop({ default: 0 })
  sgst: number;

  @Prop({ default: 0 })
  igst: number;

  @Prop({ default: 0 })
  tax: number;

  @Prop()
  reason?: string;

  @Prop({ default: 'issued', enum: ['issued', 'applied', 'void'] })
  status: string;

  @Prop()
  issuedAt?: Date;

  @Prop()
  createdBy?: string;
}

export const SaasCreditNoteSchema = SchemaFactory.createForClass(SaasCreditNote);
SaasCreditNoteSchema.index({ companyId: 1, creditNoteNumber: 1 }, { unique: true });
