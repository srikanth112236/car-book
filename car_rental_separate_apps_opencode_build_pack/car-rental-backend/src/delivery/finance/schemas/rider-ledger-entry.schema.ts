import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';
import {
  RIDER_LEDGER_DIRECTIONS,
  RIDER_LEDGER_ENTRY_TYPES,
} from '../rider-finance.rules';

export type RiderLedgerEntryDocument = HydratedDocument<RiderLedgerEntry>;

/**
 * Append-only rider financial ledger (Chunk 5.9, collection `riderledgerentries`).
 *
 * Entries are only inserted, never edited or deleted. Corrections (penalty
 * waivers, adjustments) are new reversing entries linked via
 * `reversalOfEntryId`. Idempotency: unique entryId + unique
 * `(riderId, referenceType, referenceId, type)` ensures duplicate completion
 * or webhook effects never double-credit the rider. `amount` is signed:
 * positive = credit, negative = debit. `balanceAfter` snapshots the running
 * available balance after the entry. Indexes match `delivery-index-manifest.ts`.
 */
@Schema({ timestamps: true, collection: 'riderledgerentries' })
export class RiderLedgerEntry {
  @Prop({ required: true }) entryId: string;
  @Prop({ required: true }) companyId: string;
  @Prop({ required: true }) riderId: string;
  @Prop({ required: true, enum: RIDER_LEDGER_ENTRY_TYPES }) type: string;
  @Prop({ required: true, enum: RIDER_LEDGER_DIRECTIONS }) direction: string;
  @Prop({ required: true }) amount: number;
  @Prop({ default: 'INR' }) currency: string;
  @Prop({ required: true }) balanceAfter: number;
  @Prop({ required: true }) referenceType: string;
  @Prop({ required: true }) referenceId: string;
  @Prop() jobId?: string;
  @Prop() penaltyId?: string;
  @Prop() payoutId?: string;
  @Prop() reversalOfEntryId?: string;
  @Prop() description?: string;
  @Prop({ type: Object, default: {} }) snapshot: Record<string, any>;
  @Prop() createdBy?: string;
  @Prop({ type: Date, default: () => new Date() }) occurredAt: Date;
}

export const RiderLedgerEntrySchema = SchemaFactory.createForClass(RiderLedgerEntry);

// Keep index names/keys in sync with delivery-index-manifest.ts (`riderledgerentries`).
RiderLedgerEntrySchema.index(
  { entryId: 1 },
  { unique: true, name: 'ux_riderledgerentries_entry_id' },
);
RiderLedgerEntrySchema.index(
  { riderId: 1, createdAt: -1 },
  { name: 'ix_riderledgerentries_rider_created' },
);
RiderLedgerEntrySchema.index(
  { riderId: 1, referenceType: 1, referenceId: 1, type: 1 },
  { unique: true, name: 'ux_riderledgerentries_idempotency' },
);
