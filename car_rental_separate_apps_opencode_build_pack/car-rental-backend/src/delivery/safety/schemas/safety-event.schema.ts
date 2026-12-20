import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type SafetyEventDocument = HydratedDocument<SafetyEvent>;

export const SAFETY_EVENT_TYPES = ['sos', 'selfie_verification'] as const;
export type SafetyEventType = (typeof SAFETY_EVENT_TYPES)[number];

export const SAFETY_EVENT_STATUSES = ['open', 'acknowledged', 'resolved', 'verified', 'failed'] as const;
export type SafetyEventStatus = (typeof SAFETY_EVENT_STATUSES)[number];

/**
 * Rider safety evidence log (Chunk 5.3, collection `safetyevents`).
 *
 * One row per SOS alert or selfie/liveness verification attempt. Sensitive
 * inputs are stored as hashes/masked values in `evidence` (never raw selfie
 * capture references or raw phone numbers in logs/audit). SOS rows carry the
 * live location snapshot + location-share deadline and an open/acknowledged/
 * resolved status for ops. Matches manifest index definitions exactly.
 */
@Schema({ timestamps: true, collection: 'safetyevents' })
export class SafetyEvent {
  @Prop({ required: true }) eventId: string;
  @Prop({ required: true }) companyId: string;
  @Prop({ required: true }) riderId: string;
  @Prop({ required: true, enum: SAFETY_EVENT_TYPES }) type: string;
  @Prop({ required: true, enum: SAFETY_EVENT_STATUSES, default: 'open' }) status: string;
  @Prop() priority?: string;
  @Prop() jobId?: string;
  @Prop({ default: false }) jobLinked: boolean;
  @Prop({ type: [String], default: [] }) zoneIds: string[];
  @Prop({ type: Object }) geo?: { lat: number; lng: number };
  @Prop() accuracyM?: number;
  @Prop({ type: Date }) locationShareUntil?: Date;
  @Prop({ type: Date }) acknowledgedAt?: Date;
  @Prop({ type: Date }) resolvedAt?: Date;
  @Prop() resolvedBy?: string;
  @Prop({ type: Object, default: {} }) evidence: Record<string, any>;
  @Prop({ type: Date, default: () => new Date() }) at: Date;
}

export const SafetyEventSchema = SchemaFactory.createForClass(SafetyEvent);
SafetyEventSchema.index({ eventId: 1 }, { unique: true, name: 'ux_safetyevents_event_id' });
SafetyEventSchema.index(
  { companyId: 1, type: 1, status: 1, createdAt: -1 },
  { name: 'ix_safetyevents_company_type_status_created' },
);
