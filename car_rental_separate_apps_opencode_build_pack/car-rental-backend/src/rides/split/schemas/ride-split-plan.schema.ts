import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';
import { RIDE_SPLIT_PLAN_STATUSES } from '../ride-split-fare.rules';

export type RideSplitPlanDocument = HydratedDocument<RideSplitPlan>;

/**
 * Local Rides split-fare plan (P2.1, collection `ride_split_plans`).
 *
 * One plan per `(companyId, rideId)` (unique): divides the locked ride payable
 * into invitee shares (see `ride_split_invites`) plus the inviter's remainder.
 * Each share is paid through its own gateway order stored in `payments[]`;
 * the ride is finalized only when `collectedPaise === totalPayablePaise`.
 * Unpaid invites expire per `expiresAt`; policy `inviter_covers` shifts the
 * unpaid share to the inviter. Refund allocations are recorded proportionally.
 *
 * Collection + index names/keys MUST match
 * `src/rides/schemas/rides-index-manifest.ts` (`ride_split_plans`).
 */
@Schema({ timestamps: true, collection: 'ride_split_plans' })
export class RideSplitPlan {
  @Prop({ required: true }) splitId: string;
  @Prop({ required: true }) companyId: string;
  @Prop({ required: true }) rideId: string;
  @Prop({ required: true }) customerId: string;
  @Prop({ required: true, min: 1 }) totalPayablePaise: number;
  @Prop({ required: true, min: 0 }) inviterSharePaise: number;
  @Prop({ required: true, min: 0 }) invitedTotalPaise: number;
  @Prop({ default: 0, min: 0 }) inviterPaidPaise: number;
  @Prop({ default: 0, min: 0 }) invitedPaidPaise: number;
  @Prop({ default: 0, min: 0 }) collectedPaise: number;
  @Prop({ default: 0, min: 0 }) totalRefundedPaise: number;
  @Prop({ required: true, enum: RIDE_SPLIT_PLAN_STATUSES, default: 'pending' }) status: string;
  @Prop({ required: true, default: 'inviter_covers' }) failurePolicy: string;
  @Prop({ required: true, default: 'INR' }) currency: string;
  @Prop({ required: true, type: Date }) expiresAt: Date;
  @Prop({ type: [Object], default: [] }) payments: Record<string, any>[];
  @Prop({ type: [Object], default: [] }) refunds: Record<string, any>[];
  @Prop({ type: Date }) paidAt?: Date;
  @Prop({ type: Date }) cancelledAt?: Date;
  @Prop({ type: Date }) failedAt?: Date;
  @Prop({ maxlength: 300 }) failureReason?: string;
  @Prop() createdBy?: string;
  @Prop({ default: 0 }) version: number;
  createdAt?: Date;
  updatedAt?: Date;
}

export const RideSplitPlanSchema = SchemaFactory.createForClass(RideSplitPlan);

// Keep index names/keys in sync with rides-index-manifest.ts (`ride_split_plans`).
RideSplitPlanSchema.index(
  { splitId: 1 },
  { unique: true, name: 'ux_ride_split_plans_split_id' },
);
RideSplitPlanSchema.index(
  { companyId: 1, rideId: 1 },
  { unique: true, name: 'ux_ride_split_plans_company_ride' },
);
RideSplitPlanSchema.index(
  { companyId: 1, customerId: 1, createdAt: -1 },
  { name: 'ix_ride_split_plans_company_customer_created' },
);
RideSplitPlanSchema.index(
  { status: 1, expiresAt: 1 },
  { name: 'ix_ride_split_plans_status_expires' },
);
