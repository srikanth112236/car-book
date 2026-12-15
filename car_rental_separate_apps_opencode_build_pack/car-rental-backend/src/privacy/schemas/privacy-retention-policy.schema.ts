import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type PrivacyRetentionPolicyDocument = HydratedDocument<PrivacyRetentionPolicy>;

/**
 * Owner sign-off for destructive privacy retention sweeps.
 *
 * Approval is a standing policy (not a one-off click): once a tenant
 * administrator signs off, the daily scheduler may delete expired, non-legal-hold
 * media until the approval expires or is revoked. Every approval, revocation and
 * destructive sweep is audited.
 */
@Schema({ timestamps: true, collection: 'privacyretentionpolicies' })
export class PrivacyRetentionPolicy {
  @Prop({ required: true, unique: true, index: true }) companyId: string;
  @Prop({ default: false }) destructiveDeletionApproved: boolean;
  @Prop() approvedBy?: string;
  @Prop() approvedAt?: Date;
  @Prop() approvalNote?: string;
  @Prop() expiresAt?: Date;
  @Prop() revokedBy?: string;
  @Prop() revokedAt?: Date;
  @Prop() lastExecutedAt?: Date;
  @Prop({ default: 0 }) lastDeleted?: number;
  @Prop({ default: 0 }) totalDeleted?: number;
}

export const PrivacyRetentionPolicySchema = SchemaFactory.createForClass(PrivacyRetentionPolicy);
