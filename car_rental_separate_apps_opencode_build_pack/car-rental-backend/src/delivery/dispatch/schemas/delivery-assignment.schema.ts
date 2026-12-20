import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';
import { DELIVERY_ACTIVE_ASSIGNMENT_STATUSES } from '../../schemas/delivery-index-manifest';

export type DeliveryAssignmentDocument = HydratedDocument<DeliveryAssignment>;

export const ASSIGNMENT_ACTIVE_STATUSES = [...DELIVERY_ACTIVE_ASSIGNMENT_STATUSES] as const;
export type AssignmentActiveStatus = (typeof ASSIGNMENT_ACTIVE_STATUSES)[number];

export const ASSIGNMENT_TERMINAL_STATUSES = [
  'delivered',
  'completed',
  'cancelled',
  'reassigned',
  'expired',
  'failed',
] as const;
export type AssignmentTerminalStatus = (typeof ASSIGNMENT_TERMINAL_STATUSES)[number];

export const ASSIGNMENT_STATUSES = [
  ...ASSIGNMENT_ACTIVE_STATUSES,
  ...ASSIGNMENT_TERMINAL_STATUSES,
] as const;
export type AssignmentStatus = (typeof ASSIGNMENT_STATUSES)[number];

export function isActiveAssignmentStatus(status: string): status is AssignmentActiveStatus {
  return (ASSIGNMENT_ACTIVE_STATUSES as readonly string[]).includes(String(status));
}

export function isTerminalAssignmentStatus(status: string): status is AssignmentTerminalStatus {
  return (ASSIGNMENT_TERMINAL_STATUSES as readonly string[]).includes(String(status));
}

/**
 * Rider-job assignment + lease (Chunk 3.1, collection `deliveryassignments`).
 *
 * Anti-double-booking invariant (Plan Section 7.4 Layer 2): `isActive` is true
 * only for the active statuses (assigned..arrived_drop) and false for all
 * terminal/reassigned outcomes. Two unique PARTIAL indexes on
 * `{ jobId }` and `{ riderId }` filtered by `{ isActive: true }` guarantee at
 * most one active assignment per job and per rider at the database level.
 * The pre-validate hook keeps `isActive` consistent with `status`.
 */
@Schema({ timestamps: true, collection: 'deliveryassignments' })
export class DeliveryAssignment {
  @Prop({ required: true }) assignmentId: string;
  @Prop({ required: true }) companyId: string;
  @Prop({ required: true }) jobId: string;
  @Prop({ required: true }) riderId: string;
  @Prop() offerId?: string;
  @Prop() vehicleId?: string;
  @Prop({ required: true, enum: ASSIGNMENT_STATUSES, default: 'assigned' }) status: string;
  @Prop({ default: true }) isActive: boolean;

  /** Short-lived assignment lease (Chunk 3.5 atomic accept + lease tokens). */
  @Prop() leaseToken?: string;
  @Prop({ type: Date }) leaseIssuedAt?: Date;
  @Prop({ type: Date }) leaseExpiresAt?: Date;
  @Prop({ type: Date }) leaseRevokedAt?: Date;

  @Prop({ type: Date, default: () => new Date() }) assignedAt: Date;
  @Prop({ type: Date }) acceptedAt?: Date;
  @Prop({ type: Date }) pickedUpAt?: Date;
  @Prop({ type: Date }) deliveredAt?: Date;
  @Prop({ type: Date }) endedAt?: Date;
  @Prop() assignedBy?: string;
  @Prop() reassignmentReason?: string;
  /** Rider device bound at offer acceptance (Chunk 7.4 mid-job device-change guard). */
  @Prop() deviceId?: string;
  /** Optimistic concurrency counter. */
  @Prop({ default: 0, min: 0 }) version: number;
}

export const DeliveryAssignmentSchema = SchemaFactory.createForClass(DeliveryAssignment);

DeliveryAssignmentSchema.pre('validate', function () {
  const doc = this as any;
  if (typeof doc.status === 'string') {
    doc.isActive = isActiveAssignmentStatus(doc.status);
  }
});

// Keep index names/keys/partial filters in sync with delivery-index-manifest.ts.
DeliveryAssignmentSchema.index(
  { jobId: 1 },
  {
    unique: true,
    partialFilterExpression: { isActive: true },
    name: 'ux_deliveryassignments_active_job',
  },
);
DeliveryAssignmentSchema.index(
  { riderId: 1 },
  {
    unique: true,
    partialFilterExpression: { isActive: true },
    name: 'ux_deliveryassignments_active_rider',
  },
);
DeliveryAssignmentSchema.index({ jobId: 1, createdAt: -1 }, { name: 'ix_deliveryassignments_job_created' });
DeliveryAssignmentSchema.index({ riderId: 1, createdAt: -1 }, { name: 'ix_deliveryassignments_rider_created' });
