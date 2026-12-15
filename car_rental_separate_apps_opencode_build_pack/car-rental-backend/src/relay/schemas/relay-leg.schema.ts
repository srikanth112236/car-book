import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type RelayLegDocument = HydratedDocument<RelayLeg>;

export const RELAY_LEG_FLOW = [
  'Scheduled',
  'Driver Assigned',
  'Driver Accepted',
  'Driver Arrived',
  'In Progress',
  'Completed',
];

export const RELAY_LEG_TERMINAL = ['Completed', 'Cancelled', 'Replaced', 'Failed'];
export const RELAY_LEG_ACTIVE = [
  'Scheduled',
  'Driver Assigned',
  'Driver Accepted',
  'Driver Arrived',
  'In Progress',
  'Escalated',
];

const RELAY_LEG_TRANSITIONS: Record<string, string[]> = {
  Scheduled: ['Driver Assigned', 'Cancelled', 'Escalated'],
  'Driver Assigned': ['Driver Accepted', 'Scheduled', 'Cancelled', 'No Show', 'Escalated'],
  'Driver Accepted': ['Driver Arrived', 'Cancelled', 'No Show', 'Escalated'],
  'Driver Arrived': ['In Progress', 'Cancelled', 'No Show', 'Escalated'],
  'In Progress': ['Completed', 'Escalated', 'Cancelled'],
  Escalated: ['In Progress', 'Failed', 'Cancelled', 'Replaced'],
  'No Show': ['Escalated', 'Cancelled', 'Replaced'],
  Failed: ['Replaced', 'Cancelled'],
  Cancelled: ['Replaced'],
  Completed: [],
  Replaced: [],
};

export function canTransitionRelayLeg(from: string, to: string): boolean {
  return (RELAY_LEG_TRANSITIONS[from] ?? []).includes(to);
}

/**
 * A child leg of a relay journey. The parent Booking stores the customer,
 * single invoice/pricing and master tracking; legs carry their own
 * vehicle/driver, handoff QR tokens, per-leg tracking expiry and settlement.
 */
@Schema({ timestamps: true })
export class RelayLeg {
  @Prop({ required: true, index: true }) companyId: string;
  @Prop({ required: true, index: true }) bookingId: string;
  @Prop({ required: true }) bookingNumber: string;
  @Prop() branchId?: string;
  /** Route order (1-based). A replacement leg inherits the original sequence. */
  @Prop({ required: true, min: 1 }) sequence: number;
  /** Unique per-booking leg reference; replacement legs get the next number. */
  @Prop({ required: true, min: 1 }) legNumber: number;

  @Prop() fromHubId?: string;
  @Prop({ type: Object }) fromHub?: Record<string, any>;
  @Prop() toHubId?: string;
  @Prop({ type: Object }) toHub?: Record<string, any>;
  @Prop({ required: true }) pickupAddress: string;
  @Prop({ required: true }) dropoffAddress: string;
  @Prop({ required: true }) scheduledAt: Date;
  @Prop({ default: 4 }) estimatedHours: number;
  @Prop({ default: 0 }) estimatedKm: number;

  @Prop() vehicleId?: string;
  @Prop() driverId?: string;
  @Prop({ default: 'Scheduled' }) status: string;
  @Prop({ default: 0 }) statusVersion: number;

  @Prop({ default: 0 }) fareShare: number;
  @Prop({ default: 'INR' }) currency: string;

  /** Purpose-bound handover QR secrets for this leg only. */
  @Prop() pickupQrToken?: string;
  @Prop() dropoffQrToken?: string;
  @Prop() pickupVerifiedAt?: Date;
  @Prop() dropoffVerifiedAt?: Date;
  @Prop({ type: Object, default: {} }) handover?: Record<string, any>;

  /** Expiry of the stateless signed per-leg tracking token. */
  @Prop({ required: true }) trackingTokenExpiresAt: Date;

  @Prop({
    type: Object,
    default: { customerFareShare: 0, driverPayable: 0, status: 'pending' },
  })
  settlement?: Record<string, any>;

  @Prop({
    type: Object,
    default: { status: 'none' },
  })
  escalation?: Record<string, any>;
  @Prop({ type: [Object], default: [] }) escalations?: Record<string, any>[];

  @Prop() replacedLegId?: string;
  @Prop() replacedByLegId?: string;
  @Prop() replacesLegNumber?: number;
  @Prop() replacementReason?: string;
  @Prop() notes?: string;
  @Prop() startedAt?: Date;
  @Prop() completedAt?: Date;
  @Prop({ type: [Object], default: [] }) history?: Record<string, any>[];
}

export const RelayLegSchema = SchemaFactory.createForClass(RelayLeg);
RelayLegSchema.index({ companyId: 1, bookingId: 1, sequence: 1, legNumber: 1 });
RelayLegSchema.index({ companyId: 1, bookingId: 1, legNumber: 1 }, { unique: true });
RelayLegSchema.index({ companyId: 1, vehicleId: 1, scheduledAt: 1 });
RelayLegSchema.index({ companyId: 1, driverId: 1, scheduledAt: 1 });
RelayLegSchema.index({ companyId: 1, status: 1, scheduledAt: 1 });
