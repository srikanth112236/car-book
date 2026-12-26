import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';
import { RIDE_COMBINED_STATUSES } from '../ride-combined.rules';

export type CombinedBookingDocument = HydratedDocument<CombinedBooking>;

/**
 * Local Rides combined Ride + Parcel booking (P2.2, collection
 * `combined_bookings`).
 *
 * Links one passenger ride (`rides`) and one parcel delivery job
 * (`deliveryjobs`) handled by the same captain sequentially. Each leg keeps
 * its own pricing snapshot, OTPs/proof and lifecycle; this aggregate stores the
 * combined fare breakdown, sequence, policy and derived status. A combined job
 * completes only when both legs are verified (ride completed + parcel
 * delivered).
 *
 * Collection + index names/keys MUST match
 * `src/rides/schemas/rides-index-manifest.ts` (`combined_bookings`).
 */
@Schema({ timestamps: true, collection: 'combined_bookings' })
export class CombinedBooking {
  @Prop({ required: true }) combinedId: string;
  @Prop({ required: true }) companyId: string;
  @Prop({ required: true }) customerId: string;
  @Prop() customerUserId?: string;
  @Prop({ required: true }) rideId: string;
  @Prop({ required: true }) jobId: string;
  @Prop({ required: true, enum: RIDE_COMBINED_STATUSES, default: 'searching_captain' })
  status: string;
  @Prop() rideQuoteId?: string;
  @Prop() jobQuoteId?: string;
  @Prop({ type: Object, default: {} }) fareBreakdown: Record<string, any>;
  @Prop({ type: [Object], default: [] }) sequence: Record<string, any>[];
  @Prop({ type: Object, default: {} }) policy: Record<string, any>;
  @Prop() riderId?: string;
  @Prop() rideAssignmentId?: string;
  @Prop() deliveryAssignmentId?: string;
  @Prop({ type: Date }) parcelPickedUpAt?: Date;
  @Prop({ type: Date }) assignedAt?: Date;
  @Prop({ type: Date }) completedAt?: Date;
  @Prop({ type: Date }) cancelledAt?: Date;
  @Prop({ type: Date }) partialFailureAt?: Date;
  @Prop({ type: Object }) cancellation?: Record<string, any>;
  /** Latest observed leg statuses (synced on reads/hooks; derived status is authoritative). */
  @Prop() rideStatus?: string;
  @Prop() parcelStatus?: string;
  @Prop({ type: [Object], default: [] }) timeline: Record<string, any>[];
  @Prop({ default: 0 }) version: number;
  createdAt?: Date;
  updatedAt?: Date;
}

export const CombinedBookingSchema = SchemaFactory.createForClass(CombinedBooking);

// Keep index names/keys in sync with rides-index-manifest.ts (`combined_bookings`).
CombinedBookingSchema.index(
  { combinedId: 1 },
  { unique: true, name: 'ux_combined_bookings_combined_id' },
);
CombinedBookingSchema.index(
  { companyId: 1, rideId: 1 },
  { unique: true, name: 'ux_combined_bookings_company_ride' },
);
CombinedBookingSchema.index(
  { companyId: 1, jobId: 1 },
  { unique: true, name: 'ux_combined_bookings_company_job' },
);
CombinedBookingSchema.index(
  { companyId: 1, customerId: 1, createdAt: -1 },
  { name: 'ix_combined_bookings_company_customer_created' },
);
CombinedBookingSchema.index(
  { status: 1, updatedAt: -1 },
  { name: 'ix_combined_bookings_status_updated' },
);
