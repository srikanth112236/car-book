import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type ProofMediaDocument = HydratedDocument<ProofMedia>;

export const PROOF_MEDIA_STAGES = ['pickup', 'drop', 'rto'] as const;
export const PROOF_MEDIA_KINDS = ['photo', 'signature'] as const;

/**
 * Uploaded proof photo/signature record (Chunk 6.2, collection `proofmedia`).
 *
 * Binary media is stored privately via `StorageProvider` (local disk in dev,
 * Azure Blob in production) and served only through short-lived signed URLs.
 * Only metadata/hashes are stored here; `imageHash` is unique per tenant for
 * duplicate-image detection and `proofHash` chains the image hash with the
 * GPS/timestamp watermark. `linkedProofId` links verified media to the
 * `proofofdelivery` stage record; unlinked rows are purged by cleanup after
 * the orphan TTL unless `legalHold` is set. Indexes match
 * `delivery-index-manifest.ts`.
 */
@Schema({ timestamps: true, collection: 'proofmedia' })
export class ProofMedia {
  @Prop({ required: true }) mediaId: string;
  @Prop({ required: true }) companyId: string;
  @Prop({ required: true }) jobId: string;
  @Prop({ required: true }) riderId: string;
  @Prop({ required: true, enum: PROOF_MEDIA_STAGES }) stage: string;
  @Prop({ required: true, enum: PROOF_MEDIA_KINDS }) kind: string;
  @Prop({ required: true }) mimeType: string;
  @Prop({ required: true, min: 1 }) sizeBytes: number;
  @Prop({ required: true }) fileName: string;

  /** Private storage reference (`private/<category>/<yyyy>/<mm>/<uuid>.<ext>`). */
  @Prop({ required: true }) fileRef: string;
  @Prop() storageProvider?: string;

  /** SHA-256 of the uploaded raw bytes; unique per tenant for duplicate detection. */
  @Prop({ required: true }) imageHash: string;
  /** SHA-256 over imageHash + watermark/geo/timestamp metadata. */
  @Prop({ required: true }) proofHash: string;
  @Prop({ type: Object, default: {} }) watermark: Record<string, any>;
  @Prop({ type: Object, default: {} }) geo: Record<string, any>;
  @Prop() accuracyM?: number;
  @Prop() deviceId?: string;

  @Prop({ required: true, type: Date }) capturedAt: Date;
  @Prop({ type: Date }) clientCapturedAt?: Date;
  @Prop({ required: true, type: Date, default: () => new Date() }) uploadedAt: Date;
  @Prop({ required: true }) uploadedBy: string;

  /** Set when this media is referenced by a verified pickup/drop/rto proof. */
  @Prop() linkedProofId?: string;
  @Prop({ type: Date }) linkedAt?: Date;
  @Prop({ default: false }) legalHold: boolean;
  /** Audit action written on upload (audit-chain link; entityId = mediaId). */
  @Prop() auditAction?: string;
}

export const ProofMediaSchema = SchemaFactory.createForClass(ProofMedia);

// Keep index names/keys in sync with delivery-index-manifest.ts (`proofmedia`).
ProofMediaSchema.index({ mediaId: 1 }, { unique: true, name: 'ux_proofmedia_media_id' });
ProofMediaSchema.index(
  { companyId: 1, jobId: 1, stage: 1, uploadedAt: -1 },
  { name: 'ix_proofmedia_company_job_stage_uploaded' },
);
ProofMediaSchema.index(
  { companyId: 1, imageHash: 1 },
  { unique: true, name: 'ux_proofmedia_company_image_hash' },
);
ProofMediaSchema.index({ uploadedAt: 1 }, { name: 'ix_proofmedia_uploaded_at' });
