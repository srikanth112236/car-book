import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';
import { RIDER_DOCUMENT_TYPES } from '../../contracts/common.dto';

export type RiderDocumentRecordDocument = HydratedDocument<RiderDocumentRecord>;

export const RIDER_DOCUMENT_STATUSES = ['pending', 'verified', 'approved', 'rejected', 'expired'] as const;
export type RiderDocumentStatus = (typeof RIDER_DOCUMENT_STATUSES)[number];

/**
 * Rider KYC / vehicle document metadata (Chunk 3.2 supporting model;
 * collection `riderdocuments`). The gate treats `verified` and `approved` as
 * valid until `expiresAt`; expired/missing/rejected documents block offers.
 * Indexes match `delivery-index-manifest.ts`.
 */
@Schema({ timestamps: true, collection: 'riderdocuments' })
export class RiderDocumentRecord {
  @Prop({ required: true }) documentId: string;
  @Prop({ required: true }) riderId: string;
  @Prop({ required: true }) companyId: string;
  @Prop() vehicleId?: string;
  @Prop({ required: true, enum: RIDER_DOCUMENT_TYPES }) type: string;
  @Prop({ required: true, enum: RIDER_DOCUMENT_STATUSES, default: 'pending' }) status: string;
  @Prop() numberMasked?: string;
  @Prop({ required: true }) fileReference: string;
  @Prop({ type: Date }) expiresAt?: Date;
  @Prop({ type: Date }) verifiedAt?: Date;
  @Prop() rejectionReason?: string;
  /** Chunk 5.2 provider metadata (raw document number never stored). */
  @Prop() verificationProvider?: string;
  @Prop() verificationReasonCode?: string;
  @Prop({ default: false }) manualReview: boolean;
  /** Chunk 8.2: opaque provider reference for rechecks (never raw document number). */
  @Prop() providerReference?: string;
  /** Chunk 8.2: manual-review SLA tracking + scheduled recheck metadata. */
  @Prop({ type: Date }) manualReviewDueAt?: Date;
  @Prop({ type: Date }) manualReviewSlaBreachedAt?: Date;
  @Prop({ type: Date }) recheckAt?: Date;
  @Prop({ type: Date }) lastRecheckAt?: Date;
  @Prop({ maxlength: 300 }) lastRecheckError?: string;
  /** Chunk 8.2: bounded processed webhook event ids for replay idempotency. */
  @Prop({ type: [String], default: [] }) processedWebhookEvents: string[];
  @Prop({ type: Date, default: () => new Date() }) uploadedAt: Date;
  /** Controlled pilot ops import provenance (non-synthetic, audited). */
  @Prop({ type: Object }) opsImport?: Record<string, any>;
}

export const RiderDocumentRecordSchema = SchemaFactory.createForClass(RiderDocumentRecord);
// Keep index names/keys in sync with delivery-index-manifest.ts (`riderdocuments`).
RiderDocumentRecordSchema.index({ riderId: 1, type: 1 }, { name: 'ix_riderdocuments_rider_type' });
RiderDocumentRecordSchema.index(
  { companyId: 1, status: 1, expiresAt: 1 },
  { name: 'ix_riderdocuments_company_status_expiry' },
);
