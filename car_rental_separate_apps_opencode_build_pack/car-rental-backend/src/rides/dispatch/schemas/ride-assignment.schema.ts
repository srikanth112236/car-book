import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';
import {
  RIDE_ASSIGNMENT_STATUSES,
  isActiveRideAssignmentStatus,
} from '../ride-assignment-state';

export type RideAssignmentDocument = HydratedDocument<RideAssignment>;

/**
 * Local Rides driver/vehicle assignment + lease (Phase 2.2, collection
 * `ride_assignments`).
 *
 * Anti-double-booking invariant (manifest + ADR-0004): `isActive` is true ONLY
 * while `status` is one of RIDE_ACTIVE_ASSIGNMENT_STATUSES (driver_assigned,
 * en_route_pickup, arrived_pickup, in_progress, arrived_drop, payment_pending).
 * Three unique PARTIAL indexes on `rideId`, `riderId` and `vehicleId` filtered
 * by `{ isActive: true }` guarantee at most one active ride, one active driver
 * and one active vehicle at the database level. The pre-validate hook keeps
 * `isActive` consistent with `status`.
 *
 * Collection + index names/keys MUST match
 * `src/rides/schemas/rides-index-manifest.ts` (`ride_assignments`).
 */
@Schema({ timestamps: true, collection: 'ride_assignments' })
export class RideAssignment {
  @Prop({ required: true }) assignmentId: string;
  @Prop({ required: true }) companyId: string;
  @Prop({ required: true }) rideId: string;
  @Prop({ required: true }) riderId: string;
  @Prop({ required: true }) vehicleId: string;
  @Prop() offerId?: string;
  @Prop({ required: true, enum: RIDE_ASSIGNMENT_STATUSES, default: 'driver_assigned' }) status: string;
  @Prop({ default: true }) isActive: boolean;

  /** Short-lived assignment lease (shared mobility lease semantics, Phase 2.1). */
  @Prop() leaseToken?: string;
  @Prop({ type: Date }) leaseIssuedAt?: Date;
  @Prop({ type: Date }) leaseExpiresAt?: Date;
  @Prop({ type: Date }) leaseRevokedAt?: Date;
  @Prop() leaseRevokeReason?: string;

  @Prop({ type: Date, default: () => new Date() }) assignedAt: Date;
  @Prop({ type: Date }) acceptedAt?: Date;
  @Prop({ type: Date }) arrivedPickupAt?: Date;
  @Prop({ type: Date }) startedAt?: Date;
  @Prop({ type: Date }) arrivedDropAt?: Date;
  @Prop({ type: Date }) endedAt?: Date;
  @Prop() assignedBy?: string;
  @Prop() reassignmentReason?: string;
  @Prop() deviceId?: string;
  /** Assignment-time driver location baseline (movement/cancellation evidence). */
  @Prop({ type: Object }) startLocation?: Record<string, any>;
  @Prop({ min: 0 }) pickupDistanceM?: number;
  @Prop({ type: Date }) pickupDistanceAt?: Date;
  /** Optimistic concurrency counter. */
  @Prop({ default: 0, min: 0 }) version: number;
  createdAt?: Date;
  updatedAt?: Date;
}

export const RideAssignmentSchema = SchemaFactory.createForClass(RideAssignment);

RideAssignmentSchema.pre('validate', function () {
  const doc = this as any;
  if (typeof doc.status === 'string') {
    doc.isActive = isActiveRideAssignmentStatus(doc.status);
  }
});

// Keep index names/keys/partial filters in sync with rides-index-manifest.ts.
RideAssignmentSchema.index({ assignmentId: 1 }, { unique: true, name: 'ux_ride_assignments_assignment_id' });
RideAssignmentSchema.index(
  { rideId: 1 },
  {
    unique: true,
    partialFilterExpression: { isActive: true },
    name: 'ux_ride_assignments_active_ride',
  },
);
RideAssignmentSchema.index(
  { riderId: 1 },
  {
    unique: true,
    partialFilterExpression: { isActive: true },
    name: 'ux_ride_assignments_active_rider',
  },
);
RideAssignmentSchema.index(
  { vehicleId: 1 },
  {
    unique: true,
    partialFilterExpression: { isActive: true },
    name: 'ux_ride_assignments_active_vehicle',
  },
);
RideAssignmentSchema.index({ rideId: 1, createdAt: -1 }, { name: 'ix_ride_assignments_ride_created' });
RideAssignmentSchema.index({ riderId: 1, createdAt: -1 }, { name: 'ix_ride_assignments_rider_created' });
