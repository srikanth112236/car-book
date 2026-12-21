import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';
import { RIDE_PENALTY_STATUSES, RIDE_PENALTY_TYPES } from '../ride-penalty.rules';

export type RidePenaltyDocument = HydratedDocument<RidePenalty>;

/**
 * Local Rides driver penalty + appeal record (Phase 6.3, collection
 * `ride_penalties`).
 *
 * One row per `(companyId, rideId, type)` (`penaltyKey` unique) created when
 * a zone policy applies a driver penalty for a post-accept cancellation or a
 * confirmed driver no-show. The penalty debit is posted to the append-only
 * `mobility_ledger_entries` as type `penalty`; appeal state is
 * `applied -> appealed -> upheld | waived` and a waiver posts a reversal credit
 * (never edits the original debit). Cooldown is stored on the rider compliance
 * state keyed `driver_penalty:<penaltyId>`.
 *
 * Collection + index names/keys MUST match `src/rides/schemas/rides-index-manifest.ts`
 * (`ride_penalties`).
 */
@Schema({ timestamps: true, collection: 'ride_penalties' })
export class RidePenalty {
  @Prop({ required: true }) penaltyId: string;
  @Prop({ required: true }) penaltyKey: string;
  @Prop({ required: true }) companyId: string;
  @Prop({ required: true }) riderId: string;
  @Prop() rideId?: string;
  @Prop({ required: true, enum: RIDE_PENALTY_TYPES }) type: string;
  @Prop({ required: true, enum: RIDE_PENALTY_STATUSES, default: 'applied' }) status: string;
  @Prop({ required: true, min: 1 }) amountPaise: number;
  @Prop({ default: 'INR' }) currency: string;
  @Prop() reasonCode?: string;
  @Prop() rideStatus?: string;
  @Prop({ type: [String], default: [] }) evidenceRefs: string[];
  @Prop({ type: Object, default: {} }) policySnapshot: Record<string, any>;
  @Prop({ default: 0, min: 0 }) cooldownMinutes: number;
  @Prop({ type: Date }) cooldownUntil?: Date;
  @Prop() ledgerEntryId?: string;
  @Prop() reversalEntryId?: string;
  @Prop({ required: true, type: Date }) appealDeadlineAt: Date;
  @Prop() appealReason?: string;
  @Prop({ type: [String], default: [] }) appealEvidenceRefs: string[];
  @Prop({ type: Date }) appealSubmittedAt?: Date;
  @Prop() appealDecision?: string;
  @Prop({ type: Date }) appealResolvedAt?: Date;
  @Prop() appealResolvedBy?: string;
  @Prop() appealResolutionNote?: string;
  @Prop({ type: Date }) upheldAt?: Date;
  @Prop({ type: Date }) waivedAt?: Date;
  @Prop() createdBy?: string;
  @Prop({ default: 0, min: 0 }) version: number;
  createdAt?: Date;
  updatedAt?: Date;
}

export const RidePenaltySchema = SchemaFactory.createForClass(RidePenalty);

// Keep index names/keys in sync with rides-index-manifest.ts (`ride_penalties`).
RidePenaltySchema.index(
  { penaltyId: 1 },
  { unique: true, name: 'ux_ride_penalties_penalty_id' },
);
RidePenaltySchema.index(
  { penaltyKey: 1 },
  { unique: true, name: 'ux_ride_penalties_dedupe_key' },
);
RidePenaltySchema.index(
  { companyId: 1, riderId: 1, status: 1, createdAt: -1 },
  { name: 'ix_ride_penalties_company_rider_status_created' },
);
RidePenaltySchema.index(
  { companyId: 1, status: 1, createdAt: -1 },
  { name: 'ix_ride_penalties_company_status_created' },
);
