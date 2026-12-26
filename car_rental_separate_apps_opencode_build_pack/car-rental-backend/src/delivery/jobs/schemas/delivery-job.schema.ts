import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';
import { DELIVERY_JOB_STATUSES, DELIVERY_VEHICLE_CLASSES } from '../../contracts/common.dto';

export type DeliveryJobDocument = HydratedDocument<DeliveryJob>;

export interface DeliveryJobTimelineEntry {
  status: string;
  at: Date;
  actor?: Record<string, any> | string;
  note?: string;
  reason?: string;
}

/**
 * Delivery job aggregate (Chunk 2.5, collection `deliveryjobs`, D1 single
 * pickup -> single drop). `version` is the optimistic lock; `eventSequence`
 * is the internal monotonic counter for append-only `deliveryevents`.
 */
@Schema({ timestamps: true, collection: 'deliveryjobs' })
export class DeliveryJob {
  @Prop({ required: true }) jobId: string;
  @Prop({ required: true }) jobNumber: string;
  @Prop({ required: true }) companyId: string;
  @Prop() customerId?: string;
  @Prop() customerUserId?: string;
  @Prop() sellerId?: string;
  @Prop({ required: true, enum: DELIVERY_JOB_STATUSES, default: 'quoted' }) status: string;
  @Prop({ type: Object, required: true, default: {} }) pickup: Record<string, any>;
  @Prop({ type: Object, required: true, default: {} }) drop: Record<string, any>;
  @Prop({ type: [Object], default: [] }) stops: Record<string, any>[];
  @Prop({ type: Object, default: {} }) parcel: Record<string, any>;
  @Prop({ required: true, enum: DELIVERY_VEHICLE_CLASSES }) vehicleClass: string;
  @Prop({ type: Object, default: {} }) schedule: Record<string, any>;
  @Prop({ type: Object, default: {} }) pricingSnapshot: Record<string, any>;
  @Prop() quoteId?: string;
  @Prop({ type: Object, default: {} }) payment: Record<string, any>;
  @Prop({ type: Object, default: {} }) assignment: Record<string, any>;
  @Prop({ type: Object, default: {} }) proofOfPickup: Record<string, any>;
  @Prop({ type: Object, default: {} }) proofOfDrop: Record<string, any>;
  /** Guest booking contact snapshot (Chunk 2.7); used for phone-verified lookup. */
  @Prop({ type: Object, default: {} }) customerContact: Record<string, any>;
  /** Job-scoped tracking token metadata (hash-only token, expiry, revocation). */
  @Prop({ type: Object, default: {} }) tracking: Record<string, any>;
  /** Edge-case policy state: timers, parcel flags, waivers, RTO/admin overrides. */
  @Prop({ type: Object, default: {} }) edgeCase: Record<string, any>;
  /** P2.2 combined Ride + Parcel linkage (unindexed additive). */
  @Prop() combinedId?: string;
  @Prop({ type: Object, default: {} }) combined: Record<string, any>;
  /** Geofence-verified pickup/drop arrival evidence (Chunk 4.4). */
  @Prop({ type: Object, default: {} }) arrival: Record<string, any>;
  /** Wave dispatch metadata (Chunk 3.4): startedAt, wave, waveStartedAt, offersIssued, redispatchCount, exhaustedAt. */
  @Prop({ type: Object, default: {} }) dispatch: Record<string, any>;
  /** Handover OTP hashes/expiry/attempt state (Chunk 5.8); raw OTPs are never stored. */
  @Prop() pickupOtpHash?: string;
  @Prop() dropOtpHash?: string;
  @Prop({ type: Date }) pickupOtpExpiresAt?: Date;
  @Prop({ type: Date }) dropOtpExpiresAt?: Date;
  @Prop({ default: 0, min: 0 }) pickupOtpAttempts: number;
  @Prop({ default: 0, min: 0 }) dropOtpAttempts: number;
  /** Masked rider job chat messages (embedded, capped; internal senderId is never emitted). */
  @Prop({ type: [Object], default: [] }) chatMessages: Record<string, any>[];
  /** Masked call sessions for this job (embedded, capped; masked relay number only, never raw phone). */
  @Prop({ type: [Object], default: [] }) callSessions: Record<string, any>[];
  /** Chunk 6.1 handover OTP delivery/consume state (raw OTPs are never stored). */
  @Prop({ type: Date }) pickupOtpSentAt?: Date;
  @Prop({ type: Date }) dropOtpSentAt?: Date;
  @Prop() pickupOtpChannel?: string;
  @Prop() dropOtpChannel?: string;
  @Prop({ default: 0, min: 0 }) pickupOtpResendCount: number;
  @Prop({ default: 0, min: 0 }) dropOtpResendCount: number;
  @Prop({ type: Date }) pickupOtpConsumedAt?: Date;
  @Prop({ type: Date }) dropOtpConsumedAt?: Date;
  /** Chunk 6.5 COD collection confirmation state (raw OTP never stored). */
  @Prop({ type: Date }) codOtpConfirmedAt?: Date;
  @Prop() codCollectionStatus?: string;
  @Prop() codCollectionId?: string;
  @Prop({ type: [Object], default: [] }) timeline: DeliveryJobTimelineEntry[];
  @Prop({ type: [String], default: [] }) riskFlags: string[];
  /** Chunk 6.8 public customer actions: cancellation fee/refund snapshot + rating. */
  @Prop({ type: Object }) cancellation?: Record<string, any>;
  @Prop({ type: Number, min: 1, max: 5 }) rating?: number;
  @Prop({ type: Date }) ratedAt?: Date;
  /** Immutable delivered timestamp used by milestone/free-day IST-day counting. */
  @Prop({ type: Date }) deliveredAt?: Date;
  @Prop() ratingComment?: string;
  @Prop({ type: [String] }) ratingTags?: string[];
  /** Optimistic lock version, starts at 0 and increments on every transition. */
  @Prop({ default: 0, min: 0 }) version: number;
  /** Internal monotonic event sequence (starts at 1 after job.created). */
  @Prop({ default: 0, min: 0 }) eventSequence: number;
}

export const DeliveryJobSchema = SchemaFactory.createForClass(DeliveryJob);
// Keep index names/keys in sync with delivery-index-manifest.ts (`deliveryjobs`).
DeliveryJobSchema.index({ companyId: 1, jobNumber: 1 }, { unique: true, name: 'ux_deliveryjobs_company_number' });
DeliveryJobSchema.index({ companyId: 1, status: 1, createdAt: -1 }, { name: 'ix_deliveryjobs_company_status_created' });
DeliveryJobSchema.index({ customerId: 1, createdAt: -1 }, { name: 'ix_deliveryjobs_customer_created' });
DeliveryJobSchema.index({ 'assignment.riderId': 1, status: 1 }, { name: 'ix_deliveryjobs_assigned_rider_status' });
