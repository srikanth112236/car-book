import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';
import { DELIVERY_DISPUTE_STATUSES } from '../dispute.rules';

export type DeliveryDisputeDocument = HydratedDocument<DeliveryDispute>;

/**
 * Delivery dispute record (Chunk 6.7, collection `deliverydisputes`).
 *
 * Stores the customer-opened dispute, append-only evidence references/uploads
 * (private storage refs + hashes only; binary media lives in StorageProvider),
 * SLA deadline/breach state, resolution/refund/reserve quote and append-only
 * timeline. Resolution `penaltyId` links an optional rider penalty created via
 * the append-only ledger. Indexes match `delivery-index-manifest.ts`.
 */
@Schema({ timestamps: true, collection: 'deliverydisputes' })
export class DeliveryDispute {
  @Prop({ required: true }) disputeId: string;
  @Prop({ required: true }) companyId: string;
  @Prop({ required: true }) jobId: string;
  @Prop() jobNumber?: string;
  @Prop({ required: true }) reason: string;
  @Prop({ required: true }) description: string;
  @Prop({ required: true, enum: DELIVERY_DISPUTE_STATUSES, default: 'open' }) status: string;

  @Prop({ required: true, default: 'customer' }) openedByRole: string;
  @Prop() openedByActorId?: string;
  @Prop() riderId?: string;
  @Prop() customerId?: string;

  @Prop({ type: [Object], default: [] }) evidence: Array<Record<string, any>>;
  @Prop({ type: [String], default: [] }) evidenceRefs: string[];

  @Prop({ required: true, type: Date }) slaDeadline: Date;
  @Prop({ default: 48 }) slaHours: number;
  @Prop({ default: false }) slaBreached: boolean;
  @Prop({ type: Date }) slaBreachedAt?: Date;
  @Prop({ type: Date }) slaEscalatedAt?: Date;

  @Prop() resolution?: string;
  @Prop() reviewNote?: string;
  @Prop() resolvedBy?: string;
  @Prop({ type: Date }) resolvedAt?: Date;
  @Prop({ default: 0, min: 0 }) refundAmount: number;
  @Prop({ default: 0, min: 0 }) reserveAmount: number;
  @Prop({ type: Object, default: {} }) resolutionQuote: Record<string, any>;
  @Prop() penaltyId?: string;
  @Prop() jobStatusBefore?: string;
  @Prop() jobStatusAfter?: string;

  @Prop({ type: [Object], default: [] }) timeline: Array<Record<string, any>>;
  @Prop({ default: 0, min: 0 }) version: number;
  @Prop() createdBy?: string;
  @Prop() updatedBy?: string;
}

export const DeliveryDisputeSchema = SchemaFactory.createForClass(DeliveryDispute);

// Keep index names/keys in sync with delivery-index-manifest.ts (`deliverydisputes`).
DeliveryDisputeSchema.index({ disputeId: 1 }, { unique: true, name: 'ux_deliverydisputes_dispute_id' });
DeliveryDisputeSchema.index(
  { companyId: 1, status: 1, slaDeadline: 1 },
  { name: 'ix_deliverydisputes_company_status_sla' },
);
DeliveryDisputeSchema.index(
  { companyId: 1, jobId: 1, createdAt: -1 },
  { name: 'ix_deliverydisputes_company_job_created' },
);
