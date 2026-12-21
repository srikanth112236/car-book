import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type RideManualPayoutBatchDocument = HydratedDocument<RideManualPayoutBatch>;

export interface RideManualPayoutBatchItem {
  itemId: string;
  riderId: string;
  amountPaise: number;
  status: string;
  providerReference?: string;
  ledgerEntryId?: string;
  destinationMasked?: string;
  ledgerError?: string;
  balanceAfterPaise?: number;
}

/**
 * Local Rides manual batch payout record (Phase 5.6, collection
 * `settlement_manual_payout_batches`).
 *
 * Only created through the explicitly legal/finance-approved manual batch
 * payout path (existing rider payout adapter). One document per batch with
 * embedded per-rider items; each item links to exactly one append-only
 * `payout` ledger debit (`referenceType: 'payout'`, `referenceId: batchId`).
 * Raw bank/UPI destinations are never stored or exposed here; only masked
 * destinations + approval evidence refs are persisted.
 *
 * Collection + index names/keys MUST match
 * `src/rides/schemas/rides-index-manifest.ts`.
 */
@Schema({ timestamps: true, collection: 'settlement_manual_payout_batches' })
export class RideManualPayoutBatch {
  @Prop({ required: true }) batchId: string;
  @Prop({ required: true }) idempotencyKey: string;
  @Prop({ required: true }) companyId: string;
  @Prop({ required: true }) zoneId: string;
  @Prop({ required: true, enum: ['bank', 'upi'] }) method: string;
  @Prop({ required: true }) status: string;
  @Prop({ default: 'INR' }) currency: string;
  @Prop({ required: true, min: 0 }) totalAmountPaise: number;
  @Prop({ required: true, min: 0 }) riderCount: number;
  @Prop({ required: true }) provider: string;
  @Prop({ required: true }) providerReference: string;
  @Prop({ default: false }) live: boolean;
  @Prop({ default: true }) devMode: boolean;
  @Prop() disclosure?: string;
  @Prop() notes?: string;
  @Prop({ type: Object, default: {} }) approvals: Record<string, any>;
  @Prop({ type: [Object], default: [] }) items: RideManualPayoutBatchItem[];
  @Prop() ledgerPostError?: string;
  @Prop() createdBy?: string;
  @Prop({ default: 0 }) version: number;
  createdAt?: Date;
  updatedAt?: Date;
}

export const RideManualPayoutBatchSchema = SchemaFactory.createForClass(RideManualPayoutBatch);

// Keep index names/keys in sync with rides-index-manifest.ts.
RideManualPayoutBatchSchema.index(
  { batchId: 1 },
  { unique: true, name: 'ux_settlement_manual_payout_batches_batch_id' },
);
RideManualPayoutBatchSchema.index(
  { idempotencyKey: 1 },
  { unique: true, name: 'ux_settlement_manual_payout_batches_idempotency' },
);
RideManualPayoutBatchSchema.index(
  { companyId: 1, status: 1, createdAt: -1 },
  { name: 'ix_settlement_manual_payout_batches_company_status_created' },
);
RideManualPayoutBatchSchema.index(
  { companyId: 1, zoneId: 1, createdAt: -1 },
  { name: 'ix_settlement_manual_payout_batches_company_zone_created' },
);
