import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export const RTO_CASE_STATUSES = [
  'timer_running',
  'no_show',
  'rto_in_progress',
  'rto_completed',
  'overridden',
  'cancelled',
] as const;
export type RtoCaseStatus = (typeof RTO_CASE_STATUSES)[number];

export type RtoCaseDocument = HydratedDocument<RtoCase>;

/**
 * RTO / no-show case skeleton (Chunk 2.8, collection `rtocases`).
 *
 * Created when a customer-unreachable/wrong-address timer starts or a
 * post-pickup self-fail moves the job into RTO. Keeps masked contact attempts,
 * provisional fee/return-fare breakdown, waiver records, proof refs and an
 * append-only timeline. Indexes match `delivery-index-manifest.ts`.
 */
@Schema({ timestamps: true, collection: 'rtocases' })
export class RtoCase {
  @Prop({ required: true }) rtoId: string;
  @Prop({ required: true }) companyId: string;
  @Prop({ required: true }) jobId: string;
  @Prop() stopId?: string;
  @Prop({ required: true }) reason: string;
  @Prop({ required: true, enum: ['pickup', 'drop'], default: 'pickup' }) stage: string;
  @Prop({ required: true, enum: RTO_CASE_STATUSES, default: 'timer_running' }) status: string;
  @Prop({ type: Date }) timerStartedAt?: Date;
  @Prop({ type: Date }) timerDeadlineAt?: Date;
  @Prop({ type: [Object], default: [] }) attempts: Array<Record<string, any>>;
  @Prop({ default: 0, min: 0 }) returnFare: number;
  @Prop({ default: 0, min: 0 }) noShowFee: number;
  @Prop({ default: 0, min: 0 }) waitingFee: number;
  @Prop({ type: Object, default: {} }) waiver: Record<string, any>;
  @Prop({ type: [String], default: [] }) proofRefs: string[];
  @Prop({ type: Object, default: {} }) feeBreakdown: Record<string, any>;
  @Prop({ type: Object, default: {} }) refundQuote: Record<string, any>;
  /** Chunk 6.6 return OTP for RTO completion (hash-only; raw OTP never stored). */
  @Prop() returnOtpHash?: string;
  @Prop({ type: Date }) returnOtpExpiresAt?: Date;
  @Prop({ default: 0, min: 0 }) returnOtpAttempts: number;
  @Prop({ type: Date }) returnOtpSentAt?: Date;
  @Prop({ type: Date }) returnOtpConsumedAt?: Date;
  @Prop() returnOtpChannel?: string;
  @Prop({ default: false }) returnOtpRequired: boolean;
  @Prop() notes?: string;
  @Prop({ type: Date }) resolvedAt?: Date;
  @Prop({ type: Date }) completedAt?: Date;
  @Prop() overriddenBy?: string;
  @Prop() overrideReason?: string;
  @Prop({ type: [Object], default: [] }) timeline: Array<Record<string, any>>;
}

export const RtoCaseSchema = SchemaFactory.createForClass(RtoCase);
// Keep index names/keys in sync with delivery-index-manifest.ts (`rtocases`).
RtoCaseSchema.index({ rtoId: 1 }, { unique: true, name: 'ux_rtocases_rto_id' });
RtoCaseSchema.index({ jobId: 1, status: 1 }, { name: 'ix_rtocases_job_status' });
RtoCaseSchema.index(
  { companyId: 1, status: 1, createdAt: -1 },
  { name: 'ix_rtocases_company_status_created' },
);
