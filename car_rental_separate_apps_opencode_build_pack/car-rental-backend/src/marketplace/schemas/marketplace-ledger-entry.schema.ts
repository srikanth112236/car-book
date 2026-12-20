import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type MarketplaceLedgerEntryDocument = HydratedDocument<MarketplaceLedgerEntry>;

export const LEDGER_TYPES = ['rental', 'tax', 'commission', 'deposit', 'refund', 'adjustment'] as const;
export const LEDGER_DIRECTIONS = ['credit', 'debit'] as const;

/**
 * Append-only marketplace money ledger. One row per economic event; rows are
 * never edited or deleted. A settlement only claims rows by writing
 * settlementId - the amounts themselves stay immutable.
 *
 * Idempotency: the unique (bookingId, type, direction) index means replaying a
 * webhook/action can never double-post the same entry.
 */
@Schema({ timestamps: true, collection: 'marketplace_ledger_entries' })
export class MarketplaceLedgerEntry {
  @Prop({ required: true, unique: true }) entryId: string;
  @Prop({ required: true, index: true }) ownerCompanyId: string;
  @Prop({ required: true, index: true }) sellerId: string;
  @Prop({ index: true }) bookingId?: string;
  @Prop() bookingNumber?: string;
  @Prop({ required: true, enum: LEDGER_TYPES }) type: string;
  @Prop({ required: true, enum: LEDGER_DIRECTIONS }) direction: string;
  @Prop({ required: true, min: 0 }) amount: number;
  @Prop({ default: 'INR' }) currency: string;
  /** Set when the entry is included in a settlement batch. */
  @Prop({ index: true }) settlementId?: string;
  @Prop({ type: Object, default: {} }) meta?: Record<string, any>;
  @Prop() createdBy?: string;
}

export const MarketplaceLedgerEntrySchema = SchemaFactory.createForClass(MarketplaceLedgerEntry);
MarketplaceLedgerEntrySchema.index(
  { bookingId: 1, type: 1, direction: 1 },
  { unique: true, partialFilterExpression: { bookingId: { $exists: true } } },
);
MarketplaceLedgerEntrySchema.index({ sellerId: 1, settled: 1, createdAt: -1 });
MarketplaceLedgerEntrySchema.index({ sellerId: 1, settlementId: 1 });
