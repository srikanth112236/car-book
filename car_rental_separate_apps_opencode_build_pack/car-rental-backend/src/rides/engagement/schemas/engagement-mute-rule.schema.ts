import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';
import { ENGAGEMENT_SUBJECT_TYPES } from '../engagement-push.rules';

export type EngagementMuteRuleDocument = HydratedDocument<EngagementMuteRule>;

/**
 * Per-subject/per-template engagement auto-mute state (Phase 1, collection
 * `engagement_mute_rules`). Two consecutive IST-day `Skip Today` actions on
 * the same template set `mutedUntil = now + 7 days`; scheduler checks this
 * before any send.
 *
 * Collection + index names/keys MUST match
 * `src/rides/schemas/rides-index-manifest.ts` (`engagement_mute_rules`).
 */
@Schema({ timestamps: true, collection: 'engagement_mute_rules' })
export class EngagementMuteRule {
  @Prop({ required: true }) companyId: string;
  @Prop({ required: true, enum: [...ENGAGEMENT_SUBJECT_TYPES] }) subjectType: string;
  @Prop({ required: true }) subjectId: string;
  @Prop({ required: true }) templateId: string;

  @Prop({ default: 0, min: 0 }) consecutiveSkipDays: number;
  @Prop() lastSkipIstDate?: string;
  @Prop({ type: Date }) mutedAt?: Date;
  @Prop({ type: Date }) mutedUntil?: Date;
  @Prop() reason?: string;
  @Prop({ default: 1, min: 1 }) version: number;
  createdAt?: Date;
  updatedAt?: Date;
}

export const EngagementMuteRuleSchema = SchemaFactory.createForClass(EngagementMuteRule);

// Keep index names/keys in sync with rides-index-manifest.ts (`engagement_mute_rules`).
EngagementMuteRuleSchema.index(
  { companyId: 1, subjectType: 1, subjectId: 1, templateId: 1 },
  { unique: true, name: 'ux_engagement_mute_rules_subject_template' },
);
EngagementMuteRuleSchema.index(
  { mutedUntil: 1 },
  { name: 'ix_engagement_mute_rules_muted_until' },
);
