import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';
import { RIDE_SPLIT_INVITE_STATUSES } from '../ride-split-fare.rules';

export type RideSplitInviteDocument = HydratedDocument<RideSplitInvite>;

/**
 * Local Rides split-fare invite (P2.1, collection `ride_split_invites`).
 *
 * Stores only `inviteePhoneHash` (SHA-256) — never the raw phone number.
 * Status moves `pending -> paid | expired | failed | cancelled -> refunded`.
 * Unpaid shares at `expiresAt` (or failed payments) move to the inviter under
 * the `inviter_covers` policy so total collection still equals the ride fare.
 *
 * Collection + index names/keys MUST match
 * `src/rides/schemas/rides-index-manifest.ts` (`ride_split_invites`).
 */
@Schema({ timestamps: true, collection: 'ride_split_invites' })
export class RideSplitInvite {
  @Prop({ required: true }) inviteId: string;
  @Prop({ required: true }) splitId: string;
  @Prop({ required: true }) companyId: string;
  @Prop({ required: true }) rideId: string;
  @Prop({ required: true }) inviterId: string;
  @Prop({ required: true }) inviteePhoneHash: string;
  @Prop({ required: true, min: 1 }) sharePaise: number;
  @Prop({ required: true, enum: RIDE_SPLIT_INVITE_STATUSES, default: 'pending' }) status: string;
  @Prop({ required: true, type: Date }) expiresAt: Date;
  @Prop() paymentId?: string;
  @Prop() provider?: string;
  @Prop() providerOrderId?: string;
  @Prop() providerPaymentId?: string;
  @Prop({ type: Date }) paidAt?: Date;
  @Prop() receiptId?: string;
  @Prop({ default: 0, min: 0 }) refundedPaise: number;
  @Prop({ maxlength: 300 }) failureReason?: string;
  @Prop({ default: 0 }) version: number;
  createdAt?: Date;
  updatedAt?: Date;
}

export const RideSplitInviteSchema = SchemaFactory.createForClass(RideSplitInvite);

// Keep index names/keys in sync with rides-index-manifest.ts (`ride_split_invites`).
RideSplitInviteSchema.index(
  { inviteId: 1 },
  { unique: true, name: 'ux_ride_split_invites_invite_id' },
);
RideSplitInviteSchema.index(
  { splitId: 1, inviteePhoneHash: 1 },
  { unique: true, name: 'ux_ride_split_invites_split_phone' },
);
RideSplitInviteSchema.index(
  { companyId: 1, rideId: 1, createdAt: -1 },
  { name: 'ix_ride_split_invites_company_ride_created' },
);
RideSplitInviteSchema.index(
  { status: 1, expiresAt: 1 },
  { name: 'ix_ride_split_invites_status_expires' },
);
