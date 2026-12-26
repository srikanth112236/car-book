import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';
import {
  ENGAGEMENT_ACTIONS,
  ENGAGEMENT_PUSH_CHANNELS,
  ENGAGEMENT_PUSH_STATUSES,
  ENGAGEMENT_SUBJECT_TYPES,
} from '../engagement-push.rules';

export type EngagementPushLogDocument = HydratedDocument<EngagementPushLog>;

/**
 * Engagement push attempt / feedback log (Phase 1, collection
 * `engagement_push_logs`).
 *
 * One row per deterministic dedupeKey `{subjectId}:{templateId}:{istDate}`
 * (claimed before sending so cron retries never double-send). Daily cap
 * counts rows for a subject/istDate; feedback updates `actionTaken`;
 * `channel`, `templateId` and `sentAt` support admin engagement metrics.
 *
 * Collection + index names/keys MUST match
 * `src/rides/schemas/rides-index-manifest.ts` (`engagement_push_logs`).
 */
@Schema({ timestamps: true, collection: 'engagement_push_logs' })
export class EngagementPushLog {
  @Prop({ required: true }) companyId: string;
  @Prop({ required: true, enum: [...ENGAGEMENT_SUBJECT_TYPES] }) subjectType: string;
  @Prop({ required: true }) subjectId: string;
  @Prop({ required: true }) templateId: string;
  @Prop({ required: true }) dedupeKey: string;
  @Prop({ required: true }) istDate: string;

  @Prop({ required: true, enum: [...ENGAGEMENT_PUSH_CHANNELS], default: 'in_app' }) channel: string;
  @Prop({ required: true, enum: [...ENGAGEMENT_PUSH_STATUSES], default: 'pending' }) status: string;
  @Prop({ enum: [...ENGAGEMENT_ACTIONS] }) actionTaken?: string;
  @Prop({ type: Date }) sentAt?: Date;
  @Prop({ type: Date }) actionAt?: Date;

  @Prop() inAppNotificationId?: string;
  @Prop({ default: 0, min: 0 }) deviceCount: number;
  @Prop() reason?: string;
  @Prop({ type: Object, default: {} }) metadata: Record<string, any>;
  @Prop({ default: 1, min: 1 }) version: number;
  createdAt?: Date;
  updatedAt?: Date;
}

export const EngagementPushLogSchema = SchemaFactory.createForClass(EngagementPushLog);

// Keep index names/keys in sync with rides-index-manifest.ts (`engagement_push_logs`).
EngagementPushLogSchema.index(
  { dedupeKey: 1 },
  { unique: true, name: 'ux_engagement_push_logs_dedupe_key' },
);
EngagementPushLogSchema.index(
  { subjectType: 1, subjectId: 1, istDate: 1 },
  { name: 'ix_engagement_push_logs_subject_date' },
);
EngagementPushLogSchema.index(
  { companyId: 1, subjectType: 1, subjectId: 1, istDate: 1 },
  { name: 'ix_engagement_push_logs_company_subject_date' },
);
EngagementPushLogSchema.index(
  { templateId: 1, sentAt: -1 },
  { name: 'ix_engagement_push_logs_template_sent' },
);
