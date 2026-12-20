import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';
import { COD_COLLECTION_METHODS, COD_COLLECTION_STATUSES } from '../cod.rules';

export type CodCollectionDocument = HydratedDocument<CodCollection>;

/**
 * COD collection ledger record (Chunk 6.5, collection `codcollections`).
 * One immutable job-scoped ledger row plus state transitions
 * pending -> collected -> remitted. Amounts are INR rupees rounded to paise.
 * Indexes match `delivery-index-manifest.ts`.
 */
@Schema({ timestamps: true, collection: 'codcollections' })
export class CodCollection {
  @Prop({ required: true }) collectionId: string;
  @Prop({ required: true }) companyId: string;
  @Prop() branchId?: string;
  @Prop({ required: true }) jobId: string;
  @Prop() jobNumber?: string;
  @Prop() riderId?: string;
  @Prop() customerId?: string;
  @Prop({ default: 'INR' }) currency: string;
  @Prop({ required: true, min: 0 }) amountDue: number;
  @Prop({ default: 0, min: 0 }) amountCollected: number;
  @Prop({ default: 0 }) variance: number;
  @Prop({ default: false }) mismatch: boolean;
  @Prop({ required: true, enum: COD_COLLECTION_STATUSES, default: 'pending' }) status: string;
  @Prop({ enum: COD_COLLECTION_METHODS }) method?: string;
  @Prop() upiRef?: string;
  @Prop() qrId?: string;
  @Prop() upiUri?: string;
  @Prop() qrProvider?: string;
  @Prop({ type: Date }) qrCreatedAt?: Date;
  @Prop({ type: Date }) qrExpiresAt?: Date;
  @Prop() paymentVerified?: boolean;
  @Prop() devMode?: boolean;
  @Prop() live?: boolean;
  @Prop() disclosure?: string;
  @Prop({ default: false }) otpVerified: boolean;
  @Prop({ type: Date }) otpConfirmedAt?: Date;
  @Prop({ type: Date }) collectedAt?: Date;
  @Prop() collectedBy?: string;
  @Prop({ type: Date }) collectedAtClient?: Date;
  @Prop({ type: Date }) remittedAt?: Date;
  @Prop() remittanceId?: string;
  @Prop() remittanceRef?: string;
  @Prop({ type: [String], default: [] }) riskFlags: string[];
}

export const CodCollectionSchema = SchemaFactory.createForClass(CodCollection);
// Keep index names/keys in sync with delivery-index-manifest.ts (`codcollections`).
CodCollectionSchema.index({ jobId: 1 }, { unique: true, name: 'ux_codcollections_job' });
CodCollectionSchema.index(
  { companyId: 1, remittedAt: 1 },
  { name: 'ix_codcollections_company_remitted' },
);
CodCollectionSchema.index(
  { companyId: 1, riderId: 1, status: 1, collectedAt: -1 },
  { name: 'ix_codcollections_company_rider_status' },
);
