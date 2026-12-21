import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';
import {
  RIDE_PAYMENT_MODES,
  RIDE_PAYOUT_SPEEDS,
  RIDE_SETTLEMENT_MODES,
} from '../../contracts/ride-domain';
import { RIDE_SETTLEMENT_TRANSFER_STATUSES } from '../ride-settlement-transfer.rules';

export type RideSettlementTransferDocument = HydratedDocument<RideSettlementTransfer>;

/**
 * Local Rides settlement transfer record (Phase 5.3, collection
 * `settlement_transfers`).
 *
 * One row per deterministic ride/payment/mode split transfer (`transferId`,
 * unique `idempotencyKey` shared with the Phase 5.2 split instruction). The
 * immutable amounts are derived from the ride financial snapshot + dues at
 * capture; state moves deterministically through the transfer state machine
 * (`on_hold -> processing -> paid|failed`, `paid -> reversed`, un-paid ->
 * `cancelled`) only from provider responses/verified webhooks.
 *
 * Collection + index names/keys MUST match
 * `src/rides/schemas/rides-index-manifest.ts` (`settlement_transfers`).
 */
@Schema({ timestamps: true, collection: 'settlement_transfers' })
export class RideSettlementTransfer {
  @Prop({ required: true }) transferId: string;
  @Prop({ required: true }) idempotencyKey: string;
  @Prop() instructionId?: string;

  @Prop({ required: true }) companyId: string;
  @Prop({ required: true }) rideId: string;
  @Prop({ required: true }) riderId: string;
  @Prop() paymentId?: string;
  @Prop({ required: true, enum: RIDE_PAYMENT_MODES }) paymentMode: string;
  @Prop({ default: 'INR' }) currency: string;

  // Immutable split amounts (integer paise)
  @Prop({ default: 0, min: 0 }) fareSubtotalPaise: number;
  @Prop({ required: true, min: 0 }) commissionPaise: number;
  @Prop({ default: 0, min: 0 }) platformFeeChargePaise: number;
  @Prop({ default: 0, min: 0 }) taxPaise: number;
  @Prop({ default: 0, min: 0 }) passThroughPaise: number;
  @Prop({ required: true, min: 0 }) grossChargePaise: number;
  @Prop({ default: 0, min: 0 }) riderSharePaise: number;
  @Prop({ default: 0, min: 0 }) priorDuesPaise: number;
  @Prop({ default: 0, min: 0 }) duesOffsetPaise: number;
  @Prop({ required: true, min: 0 }) platformSharePaise: number;
  @Prop({ required: true, min: 0 }) riderTransferPaise: number;
  @Prop({ default: 0, min: 0 }) remainingDuesPaise: number;

  @Prop({ required: true, enum: RIDE_SETTLEMENT_MODES }) settlementMode: string;
  @Prop({ required: true, enum: RIDE_SETTLEMENT_TRANSFER_STATUSES, default: 'on_hold' }) status: string;

  // Payout speed + fee policy (Phase 5.4; layered after split/dues offset)
  @Prop({ enum: RIDE_PAYOUT_SPEEDS, default: 'standard' }) payoutSpeed: string;
  @Prop({ default: 0, min: 0 }) payoutFeePaise: number;
  @Prop({ min: 0 }) netPayoutPaise?: number;
  @Prop({ default: false }) freeInstantApplied: boolean;
  @Prop({ default: true }) payoutPolicyApplied: boolean;
  @Prop() payoutSpeedBlockedReason?: string;
  @Prop({ type: Object, default: {} }) payoutPolicySnapshot: Record<string, any>;

  // Provider execution context (never raw bank/UPI data)
  @Prop() provider?: string;
  @Prop() providerReference?: string;
  @Prop() providerAccountId?: string;
  @Prop({ default: false }) live: boolean;
  @Prop({ default: false }) devMode: boolean;
  @Prop() disclosure?: string;

  // Release / lifecycle timestamps + retry/DLQ metadata
  @Prop({ type: Date }) heldAt?: Date;
  @Prop({ type: Date }) releaseRequestedAt?: Date;
  @Prop({ type: Date }) releasedAt?: Date;
  @Prop({ type: Date }) paidAt?: Date;
  @Prop({ type: Date }) failedAt?: Date;
  @Prop({ type: Date }) reversedAt?: Date;
  @Prop({ type: Date }) cancelledAt?: Date;
  @Prop({ default: 0, min: 0 }) releaseAttempts: number;
  @Prop() releaseEvidence?: string;
  @Prop({ type: Date }) releaseVerifiedAt?: Date;
  @Prop() releaseBlockedReason?: string;
  @Prop() lastProviderStatus?: string;
  @Prop({ type: Date }) lastProviderStatusCheckedAt?: Date;
  @Prop() lastProviderError?: string;
  @Prop() failureReason?: string;
  @Prop({ default: 0, min: 0 }) reversalAttempts: number;
  @Prop() reversalError?: string;
  @Prop() ledgerEntryId?: string;
  @Prop() ledgerPostError?: string;
  @Prop() payoutFeeLedgerEntryId?: string;
  @Prop() reversalLedgerEntryId?: string;
  @Prop() reversalPayoutFeeEntryId?: string;
  @Prop({ type: [String], default: [] }) appliedEventIds: string[];
  @Prop({ default: 0 }) version: number;

  createdAt?: Date;
  updatedAt?: Date;
}

export const RideSettlementTransferSchema =
  SchemaFactory.createForClass(RideSettlementTransfer);

// Keep index names/keys in sync with rides-index-manifest.ts (`settlement_transfers`).
RideSettlementTransferSchema.index(
  { transferId: 1 },
  { unique: true, name: 'ux_settlement_transfers_transfer_id' },
);
RideSettlementTransferSchema.index(
  { idempotencyKey: 1 },
  { unique: true, name: 'ux_settlement_transfers_idempotency' },
);
RideSettlementTransferSchema.index(
  { companyId: 1, status: 1, createdAt: -1 },
  { name: 'ix_settlement_transfers_company_status_created' },
);
RideSettlementTransferSchema.index(
  { companyId: 1, riderId: 1, createdAt: -1 },
  { name: 'ix_settlement_transfers_company_rider_created' },
);
RideSettlementTransferSchema.index(
  { companyId: 1, rideId: 1 },
  { name: 'ix_settlement_transfers_company_ride' },
);
RideSettlementTransferSchema.index(
  { providerReference: 1 },
  { name: 'ix_settlement_transfers_provider_reference' },
);
