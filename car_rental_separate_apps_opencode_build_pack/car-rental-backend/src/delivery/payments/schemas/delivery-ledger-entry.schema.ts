import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type DeliveryLedgerEntryDocument = HydratedDocument<DeliveryLedgerEntry>;

export const DELIVERY_LEDGER_ENTRY_TYPES = ['booking_payment'] as const;
export const DELIVERY_LEDGER_ENTRY_STATUSES = ['stub_pending', 'posted', 'reversed'] as const;

/**
 * Append-only delivery booking ledger stub (Chunk 2.7, collection
 * `deliveryledgerentries`). A booking writes exactly one `booking_payment`
 * entry with status `stub_pending`; it is never marked `posted`/paid without a
 * verified payment webhook (Track 8). Corrections must be new reversal entries.
 */
@Schema({ timestamps: true, collection: 'deliveryledgerentries' })
export class DeliveryLedgerEntry {
  @Prop({ required: true }) entryId: string;
  @Prop({ required: true }) companyId: string;
  @Prop({ required: true }) jobId: string;
  @Prop({ required: true }) jobNumber: string;
  @Prop({ required: true }) quoteId: string;
  @Prop({ required: true }) intentId: string;
  @Prop({ required: true, enum: DELIVERY_LEDGER_ENTRY_TYPES, default: 'booking_payment' }) type: string;
  @Prop({ required: true, enum: ['debit', 'credit'], default: 'debit' }) direction: string;
  @Prop({ required: true, min: 0 }) amount: number;
  @Prop({ required: true, default: 'INR' }) currency: string;
  @Prop({ required: true, enum: DELIVERY_LEDGER_ENTRY_STATUSES, default: 'stub_pending' }) status: string;
  @Prop({ required: true }) provider: string;
  @Prop({ required: true }) providerOrderId: string;
  @Prop({ default: false }) devMode: boolean;
  @Prop({ default: false }) live: boolean;
  @Prop({ required: true, maxlength: 500 }) disclosure: string;
  @Prop({ required: true, maxlength: 300 }) memo: string;
  @Prop({ type: Date, default: () => new Date() }) occurredAt: Date;
  /** Chunk 8.1: only set when a verified live payment webhook posts capture. */
  @Prop({ type: Date }) postedAt?: Date;
  @Prop() paymentReference?: string;
  @Prop() paymentEventId?: string;
}

export const DeliveryLedgerEntrySchema = SchemaFactory.createForClass(DeliveryLedgerEntry);
// Keep index names/keys in sync with delivery-index-manifest.ts (`deliveryledgerentries`).
DeliveryLedgerEntrySchema.index({ entryId: 1 }, { unique: true, name: 'ux_deliveryledgerentries_entry_id' });
DeliveryLedgerEntrySchema.index({ jobId: 1, type: 1 }, { unique: true, name: 'ux_deliveryledgerentries_job_type' });
DeliveryLedgerEntrySchema.index({ companyId: 1, createdAt: -1 }, { name: 'ix_deliveryledgerentries_company_created' });
