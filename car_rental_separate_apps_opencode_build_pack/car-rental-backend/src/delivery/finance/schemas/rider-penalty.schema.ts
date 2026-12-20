import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';
import {
  RIDER_PENALTY_STATUSES,
  RIDER_PENALTY_TYPES,
} from '../rider-finance.rules';

export type RiderPenaltyDocument = HydratedDocument<RiderPenalty>;

/**
 * Rider penalty + appeal workflow record (Chunk 5.9, collection `riderpenalties`).
 *
 * Money effect is always an append-only ledger debit (`ledgerEntryId`), and a
 * waived appeal appends a reversing credit (`reversalEntryId`) — penalty docs
 * only move through the guarded `applied -> appealed -> upheld|waived` states.
 * Indexes match `delivery-index-manifest.ts`.
 */
@Schema({ timestamps: true, collection: 'riderpenalties' })
export class RiderPenalty {
  @Prop({ required: true }) penaltyId: string;
  @Prop({ required: true }) companyId: string;
  @Prop({ required: true }) riderId: string;
  @Prop({ required: true, enum: RIDER_PENALTY_TYPES }) type: string;
  @Prop({ required: true, min: 0, max: 100000 }) amount: number;
  @Prop({ required: true }) reason: string;
  @Prop({ type: [String], default: [] }) evidenceRefs: string[];
  @Prop({ default: 0, min: 0, max: 10080 }) cooldownMinutes: number;
  @Prop({ required: true, enum: RIDER_PENALTY_STATUSES, default: 'applied' }) status: string;

  @Prop() ledgerEntryId?: string;
  @Prop() reversalEntryId?: string;
  @Prop({ type: Date }) cooldownUntil?: Date;
  @Prop({ type: Date }) penaltyHoldUntil?: Date;

  /** Rider appeal fields (single appeal per penalty). */
  @Prop() appealReason?: string;
  @Prop({ type: [String], default: [] }) appealEvidenceRefs: string[];
  @Prop({ type: Date }) appealSubmittedAt?: Date;
  @Prop({ type: Date }) appealResolvedAt?: Date;
  @Prop() appealResolvedBy?: string;
  @Prop() appealResolutionNote?: string;

  @Prop() createdBy?: string;
  @Prop() updatedBy?: string;
  @Prop({ default: 0, min: 0 }) version: number;
}

export const RiderPenaltySchema = SchemaFactory.createForClass(RiderPenalty);

// Keep index names/keys in sync with delivery-index-manifest.ts (`riderpenalties`).
RiderPenaltySchema.index(
  { penaltyId: 1 },
  { unique: true, name: 'ux_riderpenalties_penalty_id' },
);
RiderPenaltySchema.index(
  { riderId: 1, status: 1, createdAt: -1 },
  { name: 'ix_riderpenalties_rider_status_created' },
);
