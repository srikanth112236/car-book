import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';
import { COD_REMITTANCE_METHODS, COD_REMITTANCE_STATUSES } from '../cod.rules';

export type CodRemittanceDocument = HydratedDocument<CodRemittance>;

/**
 * COD remittance batch/reconciliation record (Chunk 6.5, collection
 * `codremittances`). Records the amount actually remitted by a rider for a
 * collection period and compares it with the expected ledger sum.
 * Indexes match `delivery-index-manifest.ts`.
 */
@Schema({ timestamps: true, collection: 'codremittances' })
export class CodRemittance {
  @Prop({ required: true }) remittanceId: string;
  @Prop({ required: true }) companyId: string;
  @Prop() branchId?: string;
  @Prop({ required: true }) riderId: string;
  @Prop({ required: true, type: Date }) periodFrom: Date;
  @Prop({ required: true, type: Date }) periodTo: Date;
  @Prop({ required: true, min: 0 }) amount: number;
  @Prop({ required: true, min: 0 }) expectedAmount: number;
  @Prop({ required: true }) variance: number;
  @Prop({ default: 'INR' }) currency: string;
  @Prop({ required: true, min: 0 }) collectionCount: number;
  @Prop({ type: [String], default: [] }) collectionIds: string[];
  @Prop({ type: [String], default: [] }) jobIds: string[];
  @Prop({ required: true, enum: COD_REMITTANCE_METHODS, default: 'bank' }) method: string;
  @Prop({ required: true }) remittanceRef: string;
  @Prop({ required: true, enum: COD_REMITTANCE_STATUSES, default: 'matched' }) status: string;
  @Prop() recordedBy?: string;
  @Prop({ default: 'admin_recorded' }) source: string;
  @Prop({ required: true, type: Date }) remittedAt: Date;
  @Prop({ required: true, type: Date }) recordedAt: Date;
  @Prop() notes?: string;
}

export const CodRemittanceSchema = SchemaFactory.createForClass(CodRemittance);
// Keep index names/keys in sync with delivery-index-manifest.ts (`codremittances`).
CodRemittanceSchema.index({ remittanceId: 1 }, { unique: true, name: 'ux_codremittances_remittance_id' });
CodRemittanceSchema.index(
  { companyId: 1, remittanceRef: 1 },
  { unique: true, name: 'ux_codremittances_company_ref' },
);
CodRemittanceSchema.index(
  { companyId: 1, riderId: 1, recordedAt: -1 },
  { name: 'ix_codremittances_company_rider_recorded' },
);
CodRemittanceSchema.index(
  { companyId: 1, status: 1, recordedAt: -1 },
  { name: 'ix_codremittances_company_status_recorded' },
);
