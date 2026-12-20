import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';
import {
  RIDER_PAYOUT_METHODS,
  RIDER_PAYOUT_STATUSES,
} from '../rider-finance.rules';

export type RiderPayoutDocument = HydratedDocument<RiderPayout>;

export interface RiderPayoutItem {
  /** Per-rider payout record id (RiderPayoutDto.payoutId). */
  payoutId: string;
  itemId: string;
  riderId: string;
  amount: number;
  status: string;
  reference?: string;
  ledgerEntryId?: string;
  balanceAfter?: number;
  method?: string;
  destinationMasked?: string;
}

/**
 * Rider payout batch (Chunk 5.9, collection `riderpayouts`). One document per
 * batch with embedded per-rider items; each item links to exactly one
 * append-only payout ledger entry (`referenceType: 'payout_batch'`,
 * `referenceId: payoutId`, type `payout`). Provider reference comes from the
 * payout adapter (dev no-op outside production; production fails closed until
 * Track 8.1 live payouts). Indexes match `delivery-index-manifest.ts`.
 */
@Schema({ timestamps: true, collection: 'riderpayouts' })
export class RiderPayout {
  /** Batch id; also exposed as batchId in DTOs. */
  @Prop({ required: true }) payoutId: string;
  @Prop({ required: true }) companyId: string;
  @Prop({ required: true, enum: RIDER_PAYOUT_STATUSES, default: 'pending' }) status: string;
  @Prop({ required: true, enum: RIDER_PAYOUT_METHODS }) method: string;
  @Prop({ required: true }) periodFrom: Date;
  @Prop({ required: true }) periodTo: Date;
  @Prop({ required: true, min: 0 }) totalAmount: number;
  @Prop({ required: true, min: 0 }) riderCount: number;
  @Prop({ required: true }) provider: string;
  @Prop({ required: true }) providerReference: string;
  @Prop({ default: false }) live: boolean;
  @Prop({ default: true }) devMode: boolean;
  @Prop() disclosure?: string;
  @Prop() notes?: string;
  @Prop({ type: [Object], default: [] }) items: RiderPayoutItem[];
  @Prop() createdBy?: string;
}

export const RiderPayoutSchema = SchemaFactory.createForClass(RiderPayout);

// Keep index names/keys in sync with delivery-index-manifest.ts (`riderpayouts`).
RiderPayoutSchema.index(
  { payoutId: 1 },
  { unique: true, name: 'ux_riderpayouts_payout_id' },
);
RiderPayoutSchema.index(
  { companyId: 1, status: 1, createdAt: -1 },
  { name: 'ix_riderpayouts_company_status_created' },
);
