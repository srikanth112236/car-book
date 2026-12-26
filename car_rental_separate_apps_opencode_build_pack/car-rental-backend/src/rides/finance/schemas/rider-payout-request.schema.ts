import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';
import { RIDE_PAYOUT_REQUEST_STATUSES } from '../ride-payout-request.rules';

export type RidePayoutRequestDocument = HydratedDocument<RidePayoutRequest>;

/**
 * Rider instant-payout request (P1.1, collection `rider_payout_requests`).
 *
 * One row per client Idempotency-Key. `amountPaise` is the gross withdrawable
 * amount reserved from the settled ledger payable balance; the provider
 * transfer pays `netPayoutPaise = amount - fee`. Ledger debits (`payout` +
 * `payout_fee`) post exactly once when the payout reaches `paid` (provider
 * release response or verified webhook); failures never post ledger entries
 * and simply release the reservation.
 *
 * Collection + index names/keys MUST match
 * `src/rides/schemas/rides-index-manifest.ts` (`rider_payout_requests`).
 */
@Schema({ timestamps: true, collection: 'rider_payout_requests' })
export class RidePayoutRequest {
  @Prop({ required: true }) payoutId: string;
  @Prop({ required: true }) idempotencyKey: string;

  @Prop({ required: true }) companyId: string;
  @Prop({ required: true }) riderId: string;

  @Prop({ required: true, min: 1 }) amountPaise: number;
  @Prop({ default: 0, min: 0 }) feePaise: number;
  @Prop({ required: true, min: 0 }) netPayoutPaise: number;
  @Prop({ default: 'INR' }) currency: string;

  @Prop({ required: true, enum: RIDE_PAYOUT_REQUEST_STATUSES, default: 'requested' })
  status: string;
  @Prop({ default: 'instant' }) payoutSpeed: string;
  /** Payout speed slab: instant_15m | t_plus_1 | t_plus_2. */
  @Prop({ default: 'instant_15m' }) speedSlab: string;
  /** Earliest provider release time (T+1/T+2 scheduled release; now for instant). */
  @Prop({ type: Date }) eligibleAt?: Date;
  @Prop({ default: false }) freeInstantApplied: boolean;

  @Prop() provider?: string;
  @Prop() providerReference?: string;
  @Prop() providerAccountId?: string;
  @Prop({ default: false }) live: boolean;
  @Prop({ default: false }) devMode: boolean;
  @Prop() disclosure?: string;

  @Prop() failureReason?: string;
  @Prop() ledgerEntryId?: string;
  @Prop() payoutFeeLedgerEntryId?: string;
  @Prop({ type: [String], default: [] }) appliedEventIds: string[];
  @Prop({ type: Date }) settledAt?: Date;
  @Prop({ type: Date }) lastCheckedAt?: Date;
  @Prop({ type: Object, default: {} }) policySnapshot: Record<string, any>;
  @Prop() createdBy?: string;
  @Prop({ default: 0 }) version: number;

  createdAt?: Date;
  updatedAt?: Date;
}

export const RidePayoutRequestSchema = SchemaFactory.createForClass(RidePayoutRequest);

// Keep index names/keys in sync with rides-index-manifest.ts (`rider_payout_requests`).
RidePayoutRequestSchema.index(
  { payoutId: 1 },
  { unique: true, name: 'ux_rider_payout_requests_payout_id' },
);
RidePayoutRequestSchema.index(
  { companyId: 1, idempotencyKey: 1 },
  { unique: true, name: 'ux_rider_payout_requests_company_idem' },
);
RidePayoutRequestSchema.index(
  { companyId: 1, riderId: 1, createdAt: -1 },
  { name: 'ix_rider_payout_requests_company_rider_created' },
);
RidePayoutRequestSchema.index(
  { companyId: 1, status: 1, createdAt: -1 },
  { name: 'ix_rider_payout_requests_company_status_created' },
);
RidePayoutRequestSchema.index(
  { providerReference: 1 },
  { name: 'ix_rider_payout_requests_provider_reference' },
);
