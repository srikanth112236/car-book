import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';
import {
  RIDE_PAYMENT_MODES,
  RIDE_PAYMENT_STATUSES,
  RIDE_STATUSES,
  RIDE_VEHICLE_CLASSES,
} from '../../contracts/ride-domain';
import type { RideRealtimeEvent, RideTimelineEntry } from '../ride-state';

export type RideDocument = HydratedDocument<Ride>;

/**
 * Local Rides ride aggregate (Phase 2.2, collection `rides`).
 *
 * Status values come from locked RIDE_STATUSES; all status changes go through
 * the pure `planRideTransition` state machine (`../ride-state.ts`), which also
 * appends `timeline` + realtime `events` and emits audit events. `version` is
 * the optimistic lock and `eventSequence` the monotonic tracking event counter.
 *
 * Collection + index names/keys MUST match
 * `src/rides/schemas/rides-index-manifest.ts` (`rides`).
 */
@Schema({ timestamps: true, collection: 'rides' })
export class Ride {
  @Prop({ required: true }) rideId: string;
  @Prop() rideNumber?: string;
  @Prop({ required: true }) companyId: string;
  @Prop() customerId?: string;
  @Prop() customerUserId?: string;
  @Prop({ required: true }) zoneId: string;
  @Prop({ required: true, enum: RIDE_VEHICLE_CLASSES }) vehicleClass: string;
  @Prop({ enum: RIDE_PAYMENT_MODES }) paymentMode?: string;
  @Prop({ required: true, enum: RIDE_STATUSES, default: 'searching_driver' }) status: string;
  @Prop({ enum: RIDE_PAYMENT_STATUSES, default: 'pending' }) paymentStatus: string;
  @Prop() quoteId?: string;

  // Route + immutable fare snapshot from the consumed quote
  @Prop({ type: Object, default: {} }) pickup: Record<string, any>;
  @Prop({ type: Object, default: {} }) drop: Record<string, any>;
  @Prop({ type: Date }) pickupAt?: Date;
  @Prop({ min: 0 }) distanceKm?: number;
  @Prop({ min: 0 }) durationMin?: number;
  @Prop({ default: false }) approximate: boolean;
  @Prop() distanceSource?: string;
  @Prop() rateCardId?: string;
  @Prop({ min: 1 }) rateCardVersion?: number;
  @Prop({ type: Object, default: {} }) rateCardSnapshot: Record<string, any>;
  @Prop({ type: Object, default: {} }) fareSnapshot: Record<string, any>;
  @Prop({ type: Object, default: {} }) appliedSnapshot: Record<string, any>;
  @Prop({ min: 0 }) commissionBasePaise?: number;
  @Prop({ default: false }) passApplied: boolean;
  @Prop({ default: false }) platformFeeWaived: boolean;
  @Prop({ type: [String], default: [] }) allowedPaymentModes: string[];
  @Prop({ type: Object, default: {} }) cancellationPolicy: Record<string, any>;

  // Payment
  @Prop({ type: Object, default: {} }) payment: Record<string, any>;
  @Prop({ min: 0 }) amountDuePaise?: number;
  @Prop({ min: 0 }) amountPaidPaise?: number;
  @Prop({ type: Date }) paidAt?: Date;

  // Assignment snapshot (indexed by assignment.riderId) + dispatch metadata
  @Prop({ type: Object, default: {} }) assignment: Record<string, any>;
  @Prop({ type: Object, default: {} }) dispatch: Record<string, any>;

  // Handover OTP hashes (raw OTPs are never stored) + verification evidence
  @Prop() pickupOtpHash?: string;
  @Prop() dropOtpHash?: string;
  @Prop({ type: Date }) pickupOtpExpiresAt?: Date;
  @Prop({ type: Date }) dropOtpExpiresAt?: Date;
  @Prop({ type: Date }) pickupOtpVerifiedAt?: Date;
  @Prop({ type: Date }) dropOtpVerifiedAt?: Date;
  @Prop({ default: 0, min: 0 }) pickupOtpAttempts: number;
  @Prop({ default: 0, min: 0 }) dropOtpAttempts: number;

  // Trip evidence: arrival geofence, route/trip timers, waiting, tracking share
  @Prop({ type: Object, default: {} }) arrival: Record<string, any>;
  @Prop({ type: Object, default: {} }) trip: Record<string, any>;
  @Prop({ type: Object, default: {} }) waiting: Record<string, any>;
  @Prop({ type: Object, default: {} }) pickupCompensation: Record<string, any>;
  @Prop({ type: Object, default: {} }) fareFinalization: Record<string, any>;
  @Prop({ type: Object, default: {} }) tracking: Record<string, any>;

  // Cancellation / refund / dispute / rating / safety feedback (Phase 6.5)
  @Prop({ type: Object, default: {} }) cancellation: Record<string, any>;
  @Prop({ type: Object, default: {} }) refund: Record<string, any>;
  @Prop({ type: Object }) dispute?: Record<string, any>;
  @Prop({ type: Number, min: 1, max: 5 }) rating?: number;
  @Prop({ type: Date }) ratedAt?: Date;
  @Prop() ratingComment?: string;
  @Prop({ type: [String], default: [] }) ratingTags: string[];
  @Prop({ type: [Object], default: [] }) chatMessages: Record<string, any>[];
  @Prop({ type: [Object], default: [] }) callSessions: Record<string, any>[];
  @Prop({ type: Object, default: {} }) safety: Record<string, any>;
  @Prop({ type: [Object], default: [] }) smoothDriverSignals: Record<string, any>[];
  @Prop({ type: Object, default: {} }) smoothDriverSummary: Record<string, any>;

  // Lifecycle evidence
  @Prop({ type: [Object], default: [] }) timeline: RideTimelineEntry[];
  @Prop({ type: [Object], default: [] }) events: RideRealtimeEvent[];
  @Prop({ type: Date }) assignedAt?: Date;
  @Prop({ type: Date }) arrivedPickupAt?: Date;
  @Prop({ type: Date }) startedAt?: Date;
  @Prop({ type: Date }) arrivedDropAt?: Date;
  @Prop({ type: Date }) paymentPendingAt?: Date;
  @Prop({ type: Date }) completedAt?: Date;
  @Prop({ type: Date }) closedAt?: Date;
  @Prop({ type: Date }) cancelledAt?: Date;
  @Prop({ type: Date }) expiredAt?: Date;
  @Prop({ type: Date }) disputedAt?: Date;
  @Prop({ type: Date }) refundedAt?: Date;

  @Prop() createdBy?: string;
  @Prop() correlationId?: string;
  /** Optimistic lock version, starts at 0 and increments on every transition. */
  @Prop({ default: 0, min: 0 }) version: number;
  /** Last realtime event sequence written to `events` (starts at 1 after ride.created). */
  @Prop({ default: 0, min: 0 }) eventSequence: number;
  createdAt?: Date;
  updatedAt?: Date;
}

export const RideSchema = SchemaFactory.createForClass(Ride);

// Keep index names/keys in sync with rides-index-manifest.ts (`rides`).
RideSchema.index({ rideId: 1 }, { unique: true, name: 'ux_rides_ride_id' });
RideSchema.index({ companyId: 1, status: 1, createdAt: -1 }, { name: 'ix_rides_company_status_created' });
RideSchema.index({ companyId: 1, customerId: 1, createdAt: -1 }, { name: 'ix_rides_company_customer_created' });
RideSchema.index({ zoneId: 1, status: 1 }, { name: 'ix_rides_zone_status' });
RideSchema.index({ 'assignment.riderId': 1, status: 1 }, { name: 'ix_rides_assigned_rider_status' });
RideSchema.index({ companyId: 1, createdAt: -1 }, { name: 'ix_rides_company_created' });
