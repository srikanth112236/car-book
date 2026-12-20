import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';
import { RIDE_MOBILITY_LEDGER_TYPES } from '../mobility-ledger.rules';

export type MobilityLedgerEntryDocument = HydratedDocument<MobilityLedgerEntry>;

/**
 * Append-only Local Rides mobility ledger (Phase 3.2, collection
 * `mobility_ledger_entries`).
 *
 * Sign convention: positive `amountPaise` = credit (platform owes rider /
 * payable); negative = debit (rider dues). Entries are insert-only; corrections
 * use `reversal` entries referencing `reversalOfEntryId`. Unique
 * `(riderId, referenceType, referenceId, type)` ensures exactly-once posting.
 *
 * Collection + index names/keys MUST match
 * `src/rides/schemas/rides-index-manifest.ts` (`mobility_ledger_entries`).
 */
@Schema({ timestamps: { createdAt: true, updatedAt: false }, collection: 'mobility_ledger_entries' })
export class MobilityLedgerEntry {
  @Prop({ required: true }) entryId: string;
  @Prop({ required: true }) companyId: string;
  @Prop({ required: true }) riderId: string;
  @Prop({ required: true, enum: RIDE_MOBILITY_LEDGER_TYPES }) type: string;
  @Prop({ required: true, type: Number }) amountPaise: number;
  @Prop({ required: true }) referenceType: string;
  @Prop({ required: true }) referenceId: string;
  @Prop() rideId?: string;
  @Prop({ maxlength: 500 }) description?: string;
  @Prop({ required: true, type: Date, default: () => new Date() }) occurredAt: Date;
  @Prop() createdBy?: string;
  @Prop() reversalOfEntryId?: string;
  @Prop({ type: Object, default: {} }) metadata: Record<string, any>;
  createdAt?: Date;
}

export const MobilityLedgerEntrySchema = SchemaFactory.createForClass(MobilityLedgerEntry);

const immutableLedgerError = () =>
  new Error('mobility_ledger_entries is append-only; create a reversal entry instead');
MobilityLedgerEntrySchema.pre('save', function () {
  if (!this.isNew) throw immutableLedgerError();
});
for (const hook of [
  'updateOne',
  'updateMany',
  'findOneAndUpdate',
  'replaceOne',
  'deleteOne',
  'deleteMany',
  'findOneAndDelete',
] as const) {
  MobilityLedgerEntrySchema.pre(hook as any, function () {
    throw immutableLedgerError();
  });
}

// Keep index names/keys in sync with rides-index-manifest.ts (`mobility_ledger_entries`).
MobilityLedgerEntrySchema.index({ entryId: 1 }, { unique: true, name: 'ux_mobility_ledger_entries_entry_id' });
MobilityLedgerEntrySchema.index(
  { riderId: 1, referenceType: 1, referenceId: 1, type: 1 },
  { unique: true, name: 'ux_mobility_ledger_entries_idempotency' },
);
MobilityLedgerEntrySchema.index(
  { companyId: 1, riderId: 1, occurredAt: -1 },
  { name: 'ix_mobility_ledger_entries_company_rider_occurred' },
);
MobilityLedgerEntrySchema.index({ companyId: 1, rideId: 1 }, { name: 'ix_mobility_ledger_entries_company_ride' });
MobilityLedgerEntrySchema.index(
  { companyId: 1, type: 1, occurredAt: -1 },
  { name: 'ix_mobility_ledger_entries_company_type_occurred' },
);
