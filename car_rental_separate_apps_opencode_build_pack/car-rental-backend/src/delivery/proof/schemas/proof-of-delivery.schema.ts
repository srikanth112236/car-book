import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type ProofOfDeliveryDocument = HydratedDocument<ProofOfDelivery>;

export const PROOF_OF_DELIVERY_STAGES = ['pickup', 'drop', 'rto'] as const;
export type ProofOfDeliveryStage = (typeof PROOF_OF_DELIVERY_STAGES)[number];

/**
 * Handover / return proof record (Chunk 5.8; expanded by Chunk 6.2 asset
 * pipeline). Collection `proofofdelivery`. Photos are stored as media
 * references (`photoIds` / `photos`) supplied by the authenticated client;
 * raw bytes hashing, watermarking and duplicate-image detection arrive in the
 * dedicated proof pipeline chunk. Index names/keys match the manifest.
 */
@Schema({ timestamps: true, collection: 'proofofdelivery' })
export class ProofOfDelivery {
  @Prop({ required: true }) proofId: string;
  @Prop({ required: true }) companyId: string;
  @Prop({ required: true }) jobId: string;
  @Prop() stopId?: string;
  @Prop({ required: true, enum: PROOF_OF_DELIVERY_STAGES }) stage: string;
  @Prop({ default: false }) otpVerified: boolean;
  @Prop({ type: [String], default: [] }) photos: string[];
  @Prop({ type: [String], default: [] }) photoIds: string[];
  @Prop() signatureId?: string;
  @Prop() receiverName?: string;
  @Prop() note?: string;
  @Prop({ type: Object, default: {} }) geo: Record<string, any>;
  @Prop({ required: true, type: Date, default: () => new Date() }) capturedAt: Date;
  @Prop({ required: true }) capturedBy: string;
  @Prop() deviceId?: string;
  @Prop({ type: Object, default: {} }) watermark: Record<string, any>;
  /** SHA-256 of the canonical proof payload (never raw OTPs/PII). */
  @Prop() hash?: string;
  /** Reserved for the Chunk 6.2 uploaded-image hash duplicate detector. */
  @Prop() imageHash?: string;
}

export const ProofOfDeliverySchema = SchemaFactory.createForClass(ProofOfDelivery);
// Keep index names/keys in sync with delivery-index-manifest.ts (`proofofdelivery`).
ProofOfDeliverySchema.index({ jobId: 1, stage: 1 }, { name: 'ix_proofofdelivery_job_stage' });
ProofOfDeliverySchema.index({ jobId: 1, imageHash: 1 }, { name: 'ix_proofofdelivery_job_image_hash' });
ProofOfDeliverySchema.index({ capturedAt: 1 }, { name: 'ix_proofofdelivery_captured_at' });
