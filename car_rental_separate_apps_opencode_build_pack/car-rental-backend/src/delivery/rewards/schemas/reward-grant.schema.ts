import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type RewardGrantDocument = HydratedDocument<RewardGrant>;

export const REWARD_GRANT_STATUSES = [
  'pending',
  'pending_review',
  'credited',
  'issued',
  'used',
  'expired',
  'revoked',
  'capped',
] as const;

/**
 * Idempotent reward grant record (collection `reward_grants`). Unique per
 * company + audience + subject + rule + period. Ledger credit / voucher /
 * cashback wallet creation is performed by the Phase 3/4 engine.
 */
@Schema({ timestamps: true, collection: 'reward_grants' })
export class RewardGrant {
  @Prop({ required: true }) grantId: string;
  @Prop({ required: true }) companyId: string;
  @Prop({ required: true, enum: ['captain', 'customer'] }) audience: string;
  @Prop({ required: true }) subjectId: string;
  @Prop({ required: true }) ruleId: string;
  @Prop({ required: true }) ruleCode: string;
  @Prop() programId?: string;
  @Prop() periodType?: string;
  @Prop({ required: true }) periodKey: string;
  @Prop({ required: true }) monthKey: string;
  @Prop({ required: true }) rewardType: string;
  @Prop({ min: 0 }) rewardValuePaise?: number;
  @Prop({ min: 0 }) rewardDays?: number;
  @Prop({ min: 0 }) maxRides?: number;
  @Prop({ required: true, enum: REWARD_GRANT_STATUSES, default: 'pending' }) status: string;
  @Prop() note?: string;
  /** Anti-fraud hold reason when status is `pending_review` (no raw PII). */
  @Prop() holdReason?: string;
  @Prop() ledgerEntryId?: string;
  @Prop() voucherId?: string;
  @Prop({ type: [String], default: [] }) creditIds: string[];
  @Prop({ type: Date }) grantedAt?: Date;
  @Prop({ type: Date }) revokedAt?: Date;
  @Prop() revokedBy?: string;
  @Prop() revokeReason?: string;
  @Prop({ default: 1, min: 1 }) version: number;
  @Prop() createdBy?: string;
}

export const RewardGrantSchema = SchemaFactory.createForClass(RewardGrant);

RewardGrantSchema.index(
  { companyId: 1, audience: 1, subjectId: 1, ruleId: 1, periodKey: 1 },
  { unique: true, name: 'ux_reward_grants_period' },
);
RewardGrantSchema.index(
  { companyId: 1, monthKey: 1, status: 1 },
  { name: 'ix_reward_grants_company_month_status' },
);
RewardGrantSchema.index(
  { companyId: 1, createdAt: -1 },
  { name: 'ix_reward_grants_company_created' },
);
