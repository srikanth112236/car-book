import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type RideDisputeDocument = HydratedDocument<RideDispute>;

export const RIDE_DISPUTE_STATUSES = ['open', 'under_review', 'resolved', 'rejected'] as const;
export type RideDisputeStatus = (typeof RIDE_DISPUTE_STATUSES)[number];

export const RIDE_DISPUTE_ACTIONS = ['reject', 'refund', 'adjust', 'close'] as const;
export type RideDisputeAction = (typeof RIDE_DISPUTE_ACTIONS)[number];

/**
 * Local Rides ride dispute record (Phase 3.5, collection `ride_disputes`).
 * Evidence references are stored by reference (media policy elsewhere); all
 * resolution money impacts are append-only reversal/adjustment ledger entries
 * on the immutable ride financial record. Index names/keys MUST match
 * `src/rides/schemas/rides-index-manifest.ts`.
 */
@Schema({ timestamps: true, collection: 'ride_disputes' })
export class RideDispute {
  @Prop({ required: true }) disputeId: string;
  @Prop({ required: true }) companyId: string;
  @Prop({ required: true }) rideId: string;
  @Prop({ required: true }) customerId: string;
  @Prop() riderId?: string;
  @Prop({ required: true, enum: RIDE_DISPUTE_STATUSES, default: 'open' }) status: string;
  @Prop({ required: true }) reasonCode: string;
  @Prop({ required: true }) description: string;
  @Prop({ type: [String], default: [] }) evidenceRefs: string[];
  @Prop({ type: Object, default: {} }) evidenceSnapshot: Record<string, any>;
  @Prop() evidenceSnapshotHash?: string;
  @Prop({ type: Object }) resolutionSnapshot?: Record<string, any>;
  @Prop() resolution?: string;
  @Prop() action?: string;
  @Prop({ min: 0 }) refundPaise?: number;
  @Prop() adjustmentPaise?: number;
  @Prop({ min: 0 }) amountPaise?: number;
  @Prop({ type: [String], default: [] }) reversalEntryIds: string[];
  @Prop() adjustmentEntryId?: string;
  @Prop({ type: Object }) refundSnapshot?: Record<string, any>;
  @Prop({ type: Date, default: () => new Date() }) openedAt: Date;
  @Prop({ type: Date }) resolvedAt?: Date;
  @Prop() resolvedBy?: string;
  @Prop({ default: 0, min: 0 }) version: number;
  createdAt?: Date;
  updatedAt?: Date;
}

export const RideDisputeSchema = SchemaFactory.createForClass(RideDispute);

RideDisputeSchema.index({ disputeId: 1 }, { unique: true, name: 'ux_ride_disputes_dispute_id' });
RideDisputeSchema.index(
  { companyId: 1, status: 1, createdAt: -1 },
  { name: 'ix_ride_disputes_company_status_created' },
);
RideDisputeSchema.index({ companyId: 1, rideId: 1 }, { name: 'ix_ride_disputes_company_ride' });
RideDisputeSchema.index({ companyId: 1, riderId: 1 }, { name: 'ix_ride_disputes_company_rider' });
