import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';
import {
  RIDE_SOS_ACTOR_ROLES,
  RIDE_SOS_STATUSES,
  type RideSosStatus,
} from '../ride-safety.rules';

export type RideSafetyEventDocument = HydratedDocument<RideSafetyEvent>;

export const RIDE_SAFETY_EVENT_TYPES = ['sos'] as const;
export type RideSafetyEventType = (typeof RIDE_SAFETY_EVENT_TYPES)[number];

/**
 * Local Rides safety alert/evidence record (Phase 6.5, collection
 * `ride_safety_events`). One row per SOS alert with a bounded location
 * snapshot (honest unavailable/stale/mock flags), actor role, ride status and
 * ops acknowledgement/resolution state. No raw phone numbers or provider
 * secrets are stored. Index names/keys MUST match
 * `src/rides/schemas/rides-index-manifest.ts`.
 */
@Schema({ timestamps: true, collection: 'ride_safety_events' })
export class RideSafetyEvent {
  @Prop({ required: true }) eventId: string;
  @Prop({ required: true }) companyId: string;
  @Prop({ required: true }) rideId: string;
  @Prop() customerId?: string;
  @Prop() riderId?: string;
  @Prop() zoneId?: string;
  @Prop({ required: true, enum: RIDE_SAFETY_EVENT_TYPES, default: 'sos' }) type: string;
  @Prop({ required: true, enum: RIDE_SOS_STATUSES, default: 'open' as RideSosStatus }) status: string;
  @Prop({ default: 'critical' }) priority: string;
  @Prop({ required: true, enum: RIDE_SOS_ACTOR_ROLES }) actorRole: string;
  @Prop() actorId?: string;
  @Prop() rideStatus?: string;
  @Prop({ type: Object, default: {} }) locationSnapshot: Record<string, any>;
  @Prop() note?: string;
  @Prop() resolutionNote?: string;
  @Prop({ type: Object, default: {} }) evidence: Record<string, any>;
  @Prop({ type: Date }) acknowledgedAt?: Date;
  @Prop() acknowledgedBy?: string;
  @Prop({ type: Date }) resolvedAt?: Date;
  @Prop() resolvedBy?: string;
  @Prop({ type: Date, default: () => new Date() }) at: Date;
  createdAt?: Date;
  updatedAt?: Date;
}

export const RideSafetyEventSchema = SchemaFactory.createForClass(RideSafetyEvent);

RideSafetyEventSchema.index({ eventId: 1 }, { unique: true, name: 'ux_ride_safety_events_event_id' });
RideSafetyEventSchema.index(
  { companyId: 1, type: 1, status: 1, createdAt: -1 },
  { name: 'ix_ride_safety_events_company_type_status_created' },
);
RideSafetyEventSchema.index(
  { companyId: 1, rideId: 1, createdAt: -1 },
  { name: 'ix_ride_safety_events_company_ride_created' },
);
